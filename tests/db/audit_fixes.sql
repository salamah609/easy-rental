-- Audit fixes H1, M1, M2, M4 (supabase/pending/20261206000000_audit_fixes_h1_m1_m4.sql). Skipped when not installed. Rolled back.
create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true); execute 'set local role authenticated'; end $$;
create or replace function pg_temp.as_admin() returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claims', '', true); end $$;
create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;

do $$
declare
  uo uuid := gen_random_uuid(); ur uuid := gen_random_uuid(); ua uuid := gen_random_uuid(); um uuid := gen_random_uuid();
  ca uuid; car uuid; car2 uuid; r uuid; ra uuid; p uuid; mc uuid; err text; hint text; n int;
begin
  if to_regprocedure('private.check_exchange_rate()') is null then raise notice 'skipped: audit fixes not installed'; return; end if;
  insert into auth.users (id, email, aud, role, instance_id) select x, x || '@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
    from unnest(array[uo, ur, ua, um]) x;
  perform pg_temp.as_user(uo); ca := public.create_company('Audit Co', '$', 'en', 'Owner');
  perform pg_temp.as_admin();
  update public.companies set plan = 'enterprise', settings = settings || '{"exchange_rates":{"LBP":89500}}' where id = ca;
  insert into public.memberships (company_id, user_id, role, display_name) values (ca, ur, 'receptionist', 'Recep'), (ca, ua, 'accountant', 'Acc'), (ca, um, 'manager', 'Mgr');
  perform pg_temp.as_user(uo);
  insert into public.cars (company_id, name, plate, daily_rate) values (ca, 'Kia', 'AF-1', 50) returning id into car;
  insert into public.rentals (company_id, car_id, customer_name, status, pickup_at, return_due_at, start_date, due_date, daily_rate, rental_amount, deposit, created_by)
    values (ca, car, 'Client', 'active', now() - interval '3 days', now() + interval '1 day', current_date, current_date, 50, 200, 100, uo) returning id into r;

  -- ------------------------------------------------------------------ H1 exchange rates
  perform pg_temp.as_user(ur);
  begin insert into public.payments (company_id, rental_id, kind, method, currency, exchange_rate, amount) values (ca, r, 'payment', 'cash', 'LBP', 1, 895000); hint := 'accepted';
  exception when others then get stacked diagnostics hint = pg_exception_hint; end;
  perform pg_temp.ok(hint = 'rate_range', 'LBP 895,000 at rate 1 refused (was recorded as USD 895,000)');
  perform pg_temp.ok((select paid_total from public.rentals where id = r) = 0, 'nothing added to the booking');
  insert into public.payments (company_id, rental_id, kind, method, currency, exchange_rate, amount) values (ca, r, 'payment', 'cash', 'LBP', 89500, 895000) returning id into p;
  perform pg_temp.ok((select amount_base from public.payments where id = p) = 10 and (select paid_total from public.rentals where id = r) = 10, 'LBP 895,000 at 89,500 = USD 10.00 paid');
  insert into public.payments (company_id, rental_id, kind, method, currency, exchange_rate, amount) values (ca, r, 'payment', 'cash', 'LBP', 100000, 1000000);
  perform pg_temp.ok((select paid_total from public.rentals where id = r) = 20, 'market rate within range (100,000) accepted: USD 10.00');
  begin insert into public.payments (company_id, rental_id, kind, method, currency, exchange_rate, amount) values (ca, r, 'payment', 'cash', 'USD', 0.01, 10); hint := 'accepted';
  exception when others then get stacked diagnostics hint = pg_exception_hint; end;
  perform pg_temp.ok(hint = 'base_rate', 'USD at rate 0.01 refused (would count USD 10 as USD 1,000)');
  insert into public.payments (company_id, rental_id, kind, method, currency, exchange_rate, amount) values (ca, r, 'payment', 'cash', 'USD', 1, 30);
  perform pg_temp.ok((select paid_total from public.rentals where id = r) = 50, 'USD at rate 1 accepted');
  insert into public.payments (company_id, rental_id, kind, method, currency, exchange_rate, amount) values (ca, r, 'deposit_in', 'cash', 'EUR', 0.9, 90);
  perform pg_temp.ok((select deposit_held from public.rentals where id = r) = 100, 'currency without a configured rate: any positive rate (EUR 90 at 0.9 = USD 100)');
  -- a payment can still be voided (immutability rules unchanged)
  perform pg_temp.as_user(uo);
  update public.payments set voided_at = now(), void_reason = 'test' where id = p;
  perform pg_temp.ok((select paid_total from public.rentals where id = r) = 40, 'void still works and reverses the ledger');
  begin insert into public.expenses (company_id, category, amount, currency, exchange_rate, method, expense_date) values (ca, 'fuel', 2000000, 'LBP', 1, 'cash', current_date); hint := 'accepted';
  exception when others then get stacked diagnostics hint = pg_exception_hint; end;
  perform pg_temp.ok(hint = 'rate_range', 'expense in LBP at rate 1 refused');
  insert into public.expenses (company_id, category, amount, currency, exchange_rate, method, expense_date) values (ca, 'fuel', 1790000, 'LBP', 89500, 'cash', current_date);
  perform pg_temp.ok((select amount_base from public.expenses where company_id = ca and currency = 'LBP') = 20, 'expense LBP 1,790,000 = USD 20.00');
  select id into mc from public.maintenance_categories where company_id = ca limit 1;
  begin insert into public.maintenance_records (company_id, car_id, category_id, service_date, cost, currency, exchange_rate) values (ca, car, mc, current_date, 4475000, 'LBP', 1); hint := 'accepted';
  exception when others then get stacked diagnostics hint = pg_exception_hint; end;
  perform pg_temp.ok(hint = 'rate_range', 'maintenance cost in LBP at rate 1 refused');
  insert into public.maintenance_records (company_id, car_id, category_id, service_date, cost, currency, exchange_rate) values (ca, car, mc, current_date, 0, 'LBP', 1);
  perform pg_temp.ok(true, 'maintenance record without a cost is not checked');
  begin insert into public.car_insurances (company_id, car_id, kind, start_date, end_date, cost, currency, exchange_rate) values (ca, car, 'CP', current_date, current_date + 365, 100, 'USD', 89500); hint := 'accepted';
  exception when others then get stacked diagnostics hint = pg_exception_hint; end;
  perform pg_temp.ok(hint = 'base_rate', 'insurance cost in USD with a non-1 rate refused');

  -- ------------------------------------------------------------------ M2 return before pick-up
  begin update public.rentals set status = 'returned', actual_return_at = pickup_at - interval '1 hour' where id = r; err := 'accepted';
  exception when others then err := sqlerrm; end;
  perform pg_temp.ok(err like '%rentals_return_after_pickup%', 'return time before pick-up refused');

  -- receptionist returns the car normally (active -> returned is not locked)
  perform pg_temp.as_user(ur);
  update public.rentals set status = 'returned', actual_return_at = now(), in_km = null, total = 200 where id = r;
  perform pg_temp.ok((select status from public.rentals where id = r) = 'returned', 'receptionist can return a car');

  -- ------------------------------------------------------------------ M1 settled bookings
  begin update public.rentals set total = 1 where id = r; hint := 'accepted';
  exception when others then get stacked diagnostics hint = pg_exception_hint; end;
  perform pg_temp.ok(hint = 'settled_locked' and (select total from public.rentals where id = r) = 200, 'receptionist cannot change the total of a settled booking');
  begin update public.rentals set status = 'active' where id = r; hint := 'accepted';
  exception when others then get stacked diagnostics hint = pg_exception_hint; end;
  perform pg_temp.ok(hint = 'settled_locked', 'receptionist cannot reopen a returned booking');
  begin update public.rentals set actual_return_at = now() - interval '1 day' where id = r; hint := 'accepted';
  exception when others then get stacked diagnostics hint = pg_exception_hint; end;
  perform pg_temp.ok(hint = 'settled_locked', 'receptionist cannot change the return time');
  update public.rentals set notes = 'customer called', customer_phone = '+96170000000' where id = r;
  perform pg_temp.ok((select notes from public.rentals where id = r) = 'customer called', 'receptionist can still edit notes and contact details');
  insert into public.payments (company_id, rental_id, kind, method, amount) values (ca, r, 'payment', 'cash', 160);
  perform pg_temp.ok((select paid_total from public.rentals where id = r) = 200, 'receptionist can still record the final payment (ledger total recalculated)');
  -- accountants cannot edit bookings at all by default (no rentals.manage: row-level security, unchanged);
  -- a company that gives them rentals.manage lets them correct settled bookings through finance.manage
  perform pg_temp.as_user(ua);
  update public.rentals set discount = 10, total = 190 where id = r;
  perform pg_temp.ok((select total from public.rentals where id = r) = 200, 'accountant without rentals.manage: no change (default permissions)');
  perform pg_temp.as_admin();
  insert into public.role_permissions (company_id, role, permission) values (ca, 'accountant', 'rentals.manage') on conflict do nothing;
  perform pg_temp.as_user(ua);
  update public.rentals set discount = 10, total = 190 where id = r;
  perform pg_temp.ok((select total from public.rentals where id = r) = 190, 'accountant (finance.manage) can correct a settled booking');
  perform pg_temp.as_user(um);
  update public.rentals set late_fee = 5, total = 195 where id = r;
  perform pg_temp.ok((select total from public.rentals where id = r) = 195, 'manager can correct a settled booking');
  perform pg_temp.as_user(uo);
  update public.rentals set status = 'active', actual_return_at = null where id = r;
  perform pg_temp.ok((select status from public.rentals where id = r) = 'active', 'owner can reopen a returned booking');
  select count(*) into n from public.audit_log where table_name = 'rentals' and record_id::text = r::text and action = 'UPDATE';
  perform pg_temp.ok(n >= 4, 'every change is in the audit log');

  -- ------------------------------------------------------------------ M4 vehicle deletion
  insert into public.cars (company_id, name, plate, daily_rate) values (ca, 'Rio', 'AF-2', 40) returning id into car2;
  insert into public.rentals (company_id, car_id, customer_name, status, pickup_at, return_due_at, start_date, due_date, daily_rate, rental_amount, created_by)
    values (ca, car2, 'Gone', 'reserved', now() + interval '5 days', now() + interval '6 days', current_date, current_date, 40, 40, uo) returning id into ra;
  update public.rentals set status = 'cancelled', cancel_reason = 'x' where id = ra;
  begin delete from public.cars where id = car2; hint := 'accepted';
  exception when others then get stacked diagnostics hint = pg_exception_hint; end;
  perform pg_temp.ok(hint = 'car_has_bookings' and exists (select 1 from public.rentals where id = ra), 'vehicle with a (cancelled) booking cannot be deleted; booking kept');
  delete from public.rentals where id = ra;
  delete from public.cars where id = car2;
  perform pg_temp.ok(not exists (select 1 from public.cars where id = car2), 'vehicle without bookings can still be deleted');
  -- deleting a whole company (platform, cascade) is not blocked
  perform pg_temp.as_admin();
  delete from public.companies where id = ca;
  perform pg_temp.ok(not exists (select 1 from public.cars where company_id = ca), 'company deletion cascade still works');
end $$;
