-- Database test suite: tenant isolation, permissions, booking conflicts, payments ledger, maintenance, notifications.
-- Runs entirely inside a transaction that is rolled back: no data is left behind.
-- Run with:  psql "$DATABASE_URL" -f tests/db/security_and_logic.sql   (or paste into the Supabase SQL editor)
begin;

create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;
create or replace function pg_temp.as_admin() returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claims', '', true); end $$;
create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;

do $$
declare
  ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid(); ur uuid := gen_random_uuid(); um uuid := gen_random_uuid();
  ca uuid; cb uuid; car1 uuid; car2 uuid; cust uuid; r1 uuid; r2 uuid; r3 uuid; pay uuid; cat uuid; n int; v numeric; t text; failed boolean;
  base timestamptz := date_trunc('hour', now()) + interval '2 days';
begin
  insert into auth.users (id, email, aud, role, instance_id) values
    (ua, ua || '@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
    (ub, ub || '@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
    (ur, ur || '@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
    (um, um || '@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');

  -- ---------------------------------------------------------- company setup
  perform pg_temp.as_user(ua);
  ca := public.create_company('Test A', '$', 'en', 'Owner A');
  perform pg_temp.as_user(ub);
  cb := public.create_company('Test B', '$', 'en', 'Owner B');
  perform pg_temp.as_admin();
  perform pg_temp.ok((select count(*) from public.branches where company_id = ca and is_main) = 1, 'main branch seeded');
  perform pg_temp.ok((select count(*) from public.maintenance_categories where company_id = ca) >= 10, 'maintenance categories seeded');
  perform pg_temp.ok((select count(*) from public.role_permissions where company_id = ca) > 20, 'role permissions seeded');
  perform pg_temp.ok((select count(*) from public.message_templates where company_id = ca) = 12, 'message templates seeded');
  insert into public.memberships (company_id, user_id, role, display_name) values (ca, ur, 'receptionist', 'Recep'), (ca, um, 'maintenance', 'Mech');

  -- ---------------------------------------------------------- owner A creates data
  perform pg_temp.as_user(ua);
  insert into public.cars (company_id, name, plate, daily_rate, weekly_rate, odometer_km) values (ca, 'Kia Rio', 'A-1', 30, 180, 10000) returning id into car1;
  insert into public.cars (company_id, name, plate, daily_rate) values (ca, 'Picanto', 'A-2', 25) returning id into car2;
  insert into public.customers (company_id, name, phone, id_number) values (ca, 'John', '+961 1', 'ID-1') returning id into cust;

  -- duplicate customer protection
  begin
    insert into public.customers (company_id, name, id_number) values (ca, 'John again', ' id-1 ');
    failed := false;
  exception when unique_violation then failed := true; end;
  perform pg_temp.ok(failed, 'duplicate ID number rejected (case/space insensitive)');

  -- ---------------------------------------------------------- tenant isolation
  perform pg_temp.as_user(ub);
  perform pg_temp.ok((select count(*) from public.cars where company_id = ca) = 0, 'B cannot see A cars');
  perform pg_temp.ok((select count(*) from public.customers where company_id = ca) = 0, 'B cannot see A customers');
  perform pg_temp.ok((select count(*) from public.companies where id = ca) = 0, 'B cannot see company A');
  update public.cars set daily_rate = 1 where id = car1;
  get diagnostics n = row_count;
  perform pg_temp.ok(n = 0, 'B cannot update A car');
  begin
    insert into public.cars (company_id, name, plate, daily_rate) values (ca, 'Evil', 'X', 1);
    failed := false;
  exception when insufficient_privilege then failed := true; end;
  perform pg_temp.ok(failed, 'B cannot insert a car into A');
  begin
    insert into public.rentals (company_id, car_id, customer_name, start_date, due_date, daily_rate, created_by)
    values (cb, car1, 'x', current_date, current_date + 1, 1, ub);
    failed := false;
  exception when foreign_key_violation or insufficient_privilege then failed := true; end;
  perform pg_temp.ok(failed, 'B cannot book A car through its own company (composite FK)');
  begin
    perform public.refresh_notifications(ca);
    failed := false;
  exception when insufficient_privilege then failed := true; end;
  perform pg_temp.ok(failed, 'B cannot refresh A notifications');

  -- ---------------------------------------------------------- subscription protection
  perform pg_temp.as_user(ua);
  begin
    update public.companies set plan = 'enterprise' where id = ca;
    failed := false;
  exception when insufficient_privilege then failed := true; end;
  perform pg_temp.ok(failed, 'owner cannot upgrade own plan');
  begin
    update public.companies set trial_ends_at = now() + interval '10 years' where id = ca;
    failed := false;
  exception when insufficient_privilege then failed := true; end;
  perform pg_temp.ok(failed, 'owner cannot extend own trial');
  update public.companies set name = 'Test A renamed' where id = ca;
  perform pg_temp.ok((select name from public.companies where id = ca) = 'Test A renamed', 'owner can edit company profile');

  -- ---------------------------------------------------------- reservations & conflicts
  insert into public.rentals (company_id, car_id, customer_id, customer_name, status, pickup_at, return_due_at, start_date, due_date, daily_rate, created_by)
  values (ca, car1, cust, 'John', 'reserved', base, base + interval '3 days', current_date, current_date, 30, ua) returning id into r1;
  perform pg_temp.ok((select start_date from public.rentals where id = r1) = (base at time zone 'Asia/Beirut')::date, 'legacy dates derived from timestamps');
  perform pg_temp.ok((select contract_no from public.rentals where id = r1) = 1, 'contract numbering starts at 1');
  begin
    insert into public.rentals (company_id, car_id, customer_name, status, pickup_at, return_due_at, start_date, due_date, daily_rate, created_by)
    values (ca, car1, 'Overlap', 'reserved', base + interval '1 day', base + interval '5 days', current_date, current_date, 30, ua);
    failed := false;
  exception when raise_exception then failed := true; end;
  perform pg_temp.ok(failed, 'overlapping reservation rejected');
  begin
    insert into public.rentals (company_id, car_id, customer_name, status, pickup_at, return_due_at, start_date, due_date, daily_rate, created_by)
    values (ca, car1, 'Inside', 'reserved', base + interval '1 hour', base + interval '2 hours', current_date, current_date, 30, ua);
    failed := false;
  exception when raise_exception then failed := true; end;
  perform pg_temp.ok(failed, 'contained reservation rejected');
  insert into public.rentals (company_id, car_id, customer_name, status, pickup_at, return_due_at, start_date, due_date, daily_rate, created_by)
  values (ca, car1, 'Back to back', 'reserved', base + interval '3 days', base + interval '4 days', current_date, current_date, 30, ua) returning id into r2;
  perform pg_temp.ok(r2 is not null, 'back-to-back reservation allowed');
  -- extension into the next booking must fail
  begin
    update public.rentals set return_due_at = base + interval '3 days 5 hours' where id = r1;
    failed := false;
  exception when raise_exception then failed := true; end;
  perform pg_temp.ok(failed, 'extension conflicting with next booking rejected');
  update public.rentals set status = 'cancelled', cancel_reason = 'test' where id = r2;
  update public.rentals set return_due_at = base + interval '3 days 5 hours',
         extensions = jsonb_build_array(jsonb_build_object('from', base + interval '3 days', 'to', base + interval '3 days 5 hours')) where id = r1;
  perform pg_temp.ok((select return_due_at from public.rentals where id = r1) = base + interval '3 days 5 hours', 'extension allowed after cancellation frees the slot');

  -- maintenance status blocks pick-up
  update public.cars set status = 'maintenance' where id = car2;
  begin
    insert into public.rentals (company_id, car_id, customer_name, status, pickup_at, return_due_at, start_date, due_date, daily_rate, created_by)
    values (ca, car2, 'X', 'active', now(), now() + interval '1 day', current_date, current_date, 25, ua);
    failed := false;
  exception when raise_exception then failed := true; end;
  perform pg_temp.ok(failed, 'car in maintenance cannot be handed over');
  perform pg_temp.ok((select maintenance from public.cars where id = car2), 'legacy maintenance flag synced from status');
  update public.cars set status = 'available' where id = car2;

  -- legacy client path (date-only insert with advance_paid)
  insert into public.rentals (company_id, car_id, customer_name, start_date, due_date, daily_rate, advance_paid, created_by, paid_total)
  values (ca, car2, 'Legacy', current_date, current_date + 2, 25, 20, ua, 9999) returning id into r3;
  perform pg_temp.ok((select status from public.rentals where id = r3) = 'active', 'legacy insert becomes active rental');
  perform pg_temp.ok((select paid_total from public.rentals where id = r3) = 20, 'legacy advance mirrored into ledger; client paid_total ignored');
  perform pg_temp.ok((select status from public.cars where id = car2) = 'rented', 'car status auto-set to rented');

  -- ---------------------------------------------------------- payments ledger
  insert into public.payments (company_id, rental_id, kind, method, currency, amount, exchange_rate) values (ca, r3, 'payment', 'cash', 'LBP', 895000, 89500);
  insert into public.payments (company_id, rental_id, kind, method, amount) values (ca, r3, 'deposit_in', 'cash', 200) returning id into pay;
  perform pg_temp.ok((select paid_total from public.rentals where id = r3) = 30, 'LBP payment converted to base (20 + 10)');
  perform pg_temp.ok((select deposit_held from public.rentals where id = r3) = 200, 'deposit held separately, not counted as paid');
  insert into public.payments (company_id, rental_id, kind, method, amount) values (ca, r3, 'deposit_applied', 'other', 20);
  perform pg_temp.ok((select paid_total from public.rentals where id = r3) = 50 and (select deposit_held from public.rentals where id = r3) = 180,
                     'applying deposit moves it from held to paid');
  begin
    update public.payments set amount = 1 where id = pay;
    failed := false;
  exception when insufficient_privilege then failed := true; end;
  perform pg_temp.ok(failed, 'payment amount cannot be modified');
  begin
    delete from public.payments where id = pay;
    get diagnostics n = row_count;
    failed := n = 0;
  exception when insufficient_privilege then failed := true; end;
  perform pg_temp.ok(failed, 'payments cannot be deleted');
  update public.payments set voided_at = now(), void_reason = 'entered twice' where id = pay;
  perform pg_temp.ok((select deposit_held from public.rentals where id = r3) = -20, 'voided deposit excluded from held amount');
  perform pg_temp.ok((select count(*) from public.notifications where company_id = ca and type = 'payment_voided') = 1, 'voiding raises a financial notification');
  perform pg_temp.ok((select count(distinct receipt_no) from public.payments where company_id = ca) = (select count(*) from public.payments where company_id = ca),
                     'receipt numbers unique');

  -- return
  update public.rentals set status = 'returned', actual_return_at = now(), in_km = 10100, total = 75 where id = r3;
  perform pg_temp.ok((select returned_at from public.rentals where id = r3) is not null, 'returned_at date set on return');
  perform pg_temp.ok((select status from public.cars where id = car2) = 'available', 'car available again after return');
  perform pg_temp.ok((select odometer_km from public.cars where id = car2) = 10100, 'odometer updated on return');

  -- ---------------------------------------------------------- maintenance -> schedule, expense, oil km
  select id into cat from public.maintenance_categories where company_id = ca and key = 'oil_change';
  insert into public.maintenance_records (company_id, car_id, category_id, service_date, odometer_km, cost, garage)
  values (ca, car1, cat, current_date, 10500, 40, 'Garage X');
  perform pg_temp.ok((select next_due_km from public.maintenance_schedules where car_id = car1 and category_id = cat) = 15500, 'schedule next due km from interval');
  perform pg_temp.ok((select next_due_date from public.maintenance_schedules where car_id = car1 and category_id = cat) = current_date + 180, 'schedule next due date from interval');
  perform pg_temp.ok((select next_service_km from public.cars where id = car1) = 15500, 'legacy oil-change km updated');
  perform pg_temp.ok((select amount_base from public.expenses where company_id = ca and category = 'maintenance') = 40, 'maintenance cost in expense ledger');
  insert into public.car_insurances (company_id, car_id, kind, start_date, end_date, cost) values (ca, car1, 'CP', current_date - 360, current_date + 5, 150);
  perform pg_temp.ok((select count(*) from public.expenses where company_id = ca and category = 'insurance') = 1, 'insurance cost in expense ledger');

  -- ---------------------------------------------------------- notifications
  update public.cars set odometer_km = 15400 where id = car1;
  perform public.refresh_notifications(ca);
  perform pg_temp.ok((select count(*) from public.notifications where company_id = ca and type = 'insurance_expiry' and resolved_at is null) = 1, 'insurance expiry notification (7-day threshold)');
  perform pg_temp.ok((select dedupe_key from public.notifications where company_id = ca and type = 'insurance_expiry') like '%:7', 'insurance threshold bucket = 7 days');
  perform pg_temp.ok((select count(*) from public.notifications where company_id = ca and type = 'oil_change_due' and resolved_at is null) = 1, 'oil change due notification');
  perform pg_temp.ok((select count(*) from public.notifications where company_id = ca and type = 'unpaid_balance' and resolved_at is null) = 1, 'unpaid balance notification');
  perform pg_temp.ok((select count(*) from public.notifications where company_id = ca and type = 'new_reservation') >= 1, 'new reservation notification');
  insert into public.payments (company_id, rental_id, kind, method, amount) values (ca, r3, 'payment', 'card', 25);
  perform public.refresh_notifications(ca);
  perform pg_temp.ok((select resolved_at from public.notifications where company_id = ca and type = 'unpaid_balance') is not null, 'unpaid balance auto-resolved after payment');

  -- ---------------------------------------------------------- audit log
  perform pg_temp.ok((select count(*) from public.audit_log where company_id = ca and table_name = 'payments' and action = 'UPDATE') >= 1, 'void recorded in audit log');
  perform pg_temp.ok((select count(*) from public.audit_log where company_id = ca and table_name = 'cars') >= 2, 'car changes audited');

  -- ---------------------------------------------------------- role permissions
  perform pg_temp.as_user(ur);   -- receptionist
  perform pg_temp.ok((select count(*) from public.cars where company_id = ca) = 2, 'receptionist sees cars');
  perform pg_temp.ok((select count(*) from public.rentals where company_id = ca) >= 2, 'receptionist sees rentals');
  perform pg_temp.ok((select count(*) from public.expenses where company_id = ca) = 0, 'receptionist cannot see expenses');
  perform pg_temp.ok((select count(*) from public.audit_log where company_id = ca) = 0, 'receptionist cannot read audit log');
  begin
    insert into public.cars (company_id, name, plate, daily_rate) values (ca, 'Nope', 'R-1', 1);
    failed := false;
  exception when insufficient_privilege then failed := true; end;
  perform pg_temp.ok(failed, 'receptionist cannot add vehicles');
  insert into public.payments (company_id, rental_id, kind, method, amount, created_by) values (ca, r1, 'payment', 'cash', 10, ur);
  perform pg_temp.ok(true, 'receptionist can record payments');
  update public.payments set voided_at = now(), void_reason = 'x' where rental_id = r1;
  get diagnostics n = row_count;
  perform pg_temp.ok(n = 0, 'receptionist cannot void payments');
  begin
    update public.memberships set role = 'owner' where company_id = ca and user_id = um;
    get diagnostics n = row_count;
    failed := n = 0;
  exception when insufficient_privilege then failed := true; end;
  perform pg_temp.ok(failed, 'receptionist cannot change roles');

  perform pg_temp.as_user(um);   -- maintenance employee
  perform pg_temp.ok((select count(*) from public.customers where company_id = ca) = 0, 'maintenance employee cannot see customers');
  perform pg_temp.ok((select count(*) from public.rentals where company_id = ca) = 0, 'maintenance employee cannot see rentals');
  perform pg_temp.ok((select count(*) from public.payments where company_id = ca) = 0, 'maintenance employee cannot see payments');
  insert into public.maintenance_records (company_id, car_id, category_id, cost) values (ca, car2, cat, 0);
  perform pg_temp.ok(true, 'maintenance employee can add maintenance records');
  perform public.set_car_status(car2, 'maintenance');
  perform pg_temp.ok((select status from public.cars where id = car2) = 'maintenance', 'maintenance employee can change vehicle status via RPC');

  -- ---------------------------------------------------------- public booking (anon)
  perform pg_temp.as_admin();
  update public.companies set slug = 'test-a-co', booking_enabled = true where id = ca;
  update public.cars set status = 'available' where id = car2;
  execute 'set local role anon';
  perform pg_temp.ok(public.public_company_profile('test-a-co') ->> 'name' = 'Test A renamed', 'public profile by slug');
  perform pg_temp.ok(public.public_company_profile('nope-co') is null, 'unknown slug returns nothing');
  perform pg_temp.ok((select count(*) from public.public_available_cars('test-a-co', base, base + interval '1 day')) = 1, 'booked car hidden from public availability');
  perform pg_temp.ok(public.public_submit_booking('test-a-co', car2, base, base + interval '1 day', null, null, 'Web Client', '+961 70 000000') is not null, 'public booking request submitted');
  begin
    perform public.public_submit_booking('test-a-co', car1, base, base + interval '1 day', null, null, 'Web Client', '+961 70 000000');
    failed := false;
  exception when raise_exception then failed := true; end;
  perform pg_temp.ok(failed, 'public booking of an unavailable car rejected');
  begin
    perform count(*) from public.payments;
    failed := false;
  exception when insufficient_privilege then failed := true; end;
  perform pg_temp.ok(failed, 'anon has no access to payments table');
  perform pg_temp.as_admin();

  raise notice 'ALL TESTS PASSED';
end $$;

select 'ALL DB TESTS PASSED' as result;
rollback;
