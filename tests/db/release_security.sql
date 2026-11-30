-- Release security suite: privilege escalation, Super Admin protection, subscription tampering, anonymous access,
-- cross-tenant reads of business and financial records. Runs in a transaction that is rolled back.
-- Requires the pending install (round 4). Local: tests/db/local/run.sh --pending
create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true); execute 'set local role authenticated'; end $$;
create or replace function pg_temp.as_anon() returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claims', '{"role":"anon"}', true); execute 'set local role anon'; end $$;
create or replace function pg_temp.as_admin() returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claims', '', true); end $$;
create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;
-- true when the statement is refused (any error) or affects no row
create or replace function pg_temp.refused(stmt text) returns boolean language plpgsql as $$
declare n bigint;
begin
  execute stmt; get diagnostics n = row_count; return n = 0;
exception when others then return true;
end $$;

do $$
declare
  uo uuid := gen_random_uuid(); um uuid := gen_random_uuid(); ux uuid := gen_random_uuid(); usa uuid := gen_random_uuid();
  ca uuid; cx uuid; car uuid; cu uuid; r uuid; inv uuid; t text; ok_dummy_bool boolean;
begin
  insert into auth.users (id, email, aud, role, instance_id) select u, u || '@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
    from unnest(array[uo, um, ux, usa]) u;
  insert into public.platform_admins (user_id) values (usa);
  perform pg_temp.as_user(uo); ca := public.create_company('Sec A', '$', 'en', 'Owner A');
  perform pg_temp.as_user(ux); cx := public.create_company('Sec X', '$', 'en', 'Owner X');
  perform pg_temp.as_admin();
  insert into public.memberships (company_id, user_id, role, display_name) values (ca, um, 'manager', 'Manager');
  update public.plans set price_monthly = 49 where id = 'professional';

  -- business data in company A
  perform pg_temp.as_user(uo);
  insert into public.cars (company_id, name, plate, daily_rate) values (ca, 'Kia', 'SEC-1', 30) returning id into car;
  insert into public.customers (company_id, name, phone) values (ca, 'Private Customer', '+961 1') returning id into cu;
  insert into public.rentals (company_id, car_id, customer_id, customer_name, status, pickup_at, return_due_at, start_date, due_date, daily_rate, rental_amount, created_by)
    values (ca, car, cu, 'Private Customer', 'active', now(), now() + interval '2 days', current_date, current_date, 30, 60, uo) returning id into r;
  insert into public.payments (company_id, rental_id, kind, method, amount) values (ca, r, 'payment', 'cash', 40);
  insert into public.expenses (company_id, category, amount, method, expense_date, created_by) values (ca, 'cleaning', 10, 'cash', current_date, uo);
  inv := public.request_subscription(ca, 'professional', 'monthly');

  -- 1. Super Admin cannot be self-granted (owner, manager, other tenant)
  foreach t in array array[uo::text, um::text, ux::text] loop
    perform pg_temp.as_user(t::uuid);
    perform pg_temp.ok(pg_temp.refused(format('insert into public.platform_admins (user_id) values (%L)', t)), 'tenant user cannot make themselves Super Admin');
    perform pg_temp.ok(not private.is_platform_admin(), 'tenant user is not Super Admin');
    perform pg_temp.ok(pg_temp.refused(format('delete from public.platform_admins where user_id = %L', usa)), 'tenant user cannot remove a Super Admin');
  end loop;

  -- 2. platform functions are refused to tenants (even owners)
  perform pg_temp.as_user(uo);
  perform pg_temp.ok(pg_temp.refused('select public.admin_companies()'), 'owner cannot list all companies');
  perform pg_temp.ok(pg_temp.refused(format('select public.admin_set_plan(%L, %L, null, null)', ca, 'enterprise')), 'owner cannot set own plan');
  perform pg_temp.ok(pg_temp.refused(format('select public.admin_mark_invoice_paid(%L, %L)', inv, 'fake')), 'owner cannot mark own invoice paid');
  perform pg_temp.ok(pg_temp.refused($q$select public.admin_update_plan('professional', 0, 0, 'USD', null, null, null, array['gps'])$q$), 'owner cannot change plan prices');
  perform pg_temp.ok(pg_temp.refused($q$select public.admin_update_platform_settings(true, 'x', 'x')$q$), 'owner cannot change platform settings');
  perform pg_temp.ok(pg_temp.refused(format($q$select public.billing_record_payment('stripe', 'evt_x', 'checkout.session.completed', %L, 'cs_x', '{}')$q$, inv)), 'owner cannot fake a card payment webhook');

  -- 3. subscription fields cannot be tampered with directly
  perform pg_temp.ok(pg_temp.refused(format('update public.companies set plan = %L where id = %L', 'enterprise', ca)), 'owner cannot change plan directly');
  perform pg_temp.ok(pg_temp.refused(format('update public.companies set subscription_ends_at = now() + interval ''10 years'' where id = %L', ca)), 'owner cannot extend subscription');
  perform pg_temp.ok(pg_temp.refused(format('update public.companies set trial_ends_at = now() + interval ''10 years'' where id = %L', ca)), 'owner cannot extend trial');
  perform pg_temp.ok(pg_temp.refused(format('update public.subscription_invoices set status = %L where id = %L', 'paid', inv)), 'owner cannot mark invoice paid directly');
  perform pg_temp.ok(pg_temp.refused(format('insert into public.subscription_invoices (company_id, plan_id, cycle, amount, currency, status) values (%L, %L, %L, 0, %L, %L)', ca, 'enterprise', 'yearly', 'USD', 'paid')), 'owner cannot create a paid invoice');
  perform pg_temp.ok(pg_temp.refused($q$update public.plans set price_monthly = 0 where id = 'professional'$q$), 'owner cannot edit plans');
  perform pg_temp.as_admin();
  perform pg_temp.ok((select plan from public.companies where id = ca) = 'trial', 'plan unchanged after tampering attempts');

  -- 4. role escalation inside a company
  perform pg_temp.as_user(um);
  perform pg_temp.ok(pg_temp.refused(format('update public.memberships set role = %L where company_id = %L and user_id = %L', 'owner', ca, um)), 'manager cannot promote themselves');
  perform pg_temp.ok(pg_temp.refused(format('update public.memberships set role = %L where company_id = %L and user_id = %L', 'manager', ca, uo)), 'manager cannot demote the owner');
  perform pg_temp.ok(pg_temp.refused(format('delete from public.memberships where company_id = %L and user_id = %L', ca, uo)), 'manager cannot remove the owner');
  perform pg_temp.ok(pg_temp.refused(format('insert into public.invitations (company_id, role) values (%L, %L)', ca, 'owner')), 'manager cannot invite a new owner');
  perform pg_temp.ok(pg_temp.refused(format('insert into public.role_permissions (company_id, role, permission) values (%L, %L, %L)', ca, 'manager', 'settings.manage')), 'manager cannot grant permissions');
  perform pg_temp.ok(pg_temp.refused(format('insert into public.memberships (company_id, user_id, role) values (%L, %L, %L)', cx, um, 'owner')), 'user cannot join another company');

  -- 5. other tenant sees nothing of company A (business and financial records)
  perform pg_temp.as_user(ux);
  foreach t in array array['cars', 'customers', 'rentals', 'payments', 'expenses', 'car_insurances', 'rental_installments', 'subscription_invoices',
                           'memberships', 'notifications', 'audit_log', 'documents', 'inspections', 'rental_contracts', 'vehicle_locations', 'branches'] loop
    execute format('select count(*) = 0 from public.%I where company_id = %L', t, ca) into strict ok_dummy_bool;
    perform pg_temp.ok(ok_dummy_bool, 'other tenant cannot read company A ' || t);
  end loop;
  perform pg_temp.ok(pg_temp.refused(format('update public.rentals set total = 0 where id = %L', r)), 'other tenant cannot change company A booking');
  perform pg_temp.ok(pg_temp.refused(format('delete from public.customers where id = %L', cu)), 'other tenant cannot delete company A customer');
  perform pg_temp.ok(pg_temp.refused(format('select public.finance_summary(%L, current_date - 30, current_date)', ca)), 'other tenant cannot read company A finances');

  -- 6. anonymous (signed-out) callers
  perform pg_temp.as_anon();
  foreach t in array array['companies', 'cars', 'customers', 'rentals', 'payments', 'expenses', 'memberships', 'platform_admins', 'subscription_invoices'] loop
    begin execute format('select count(*) = 0 from public.%I', t) into strict ok_dummy_bool; exception when others then ok_dummy_bool := true; end;
    perform pg_temp.ok(ok_dummy_bool, 'anon reads nothing from ' || t);
  end loop;
  perform pg_temp.ok(pg_temp.refused($q$select public.create_company('Anon Co')$q$), 'anon cannot create a company');
  perform pg_temp.ok(pg_temp.refused('select public.admin_companies()'), 'anon cannot call admin functions');
  perform pg_temp.ok(pg_temp.refused(format($q$select public.request_subscription(%L, 'professional', 'monthly')$q$, ca)), 'anon cannot request a subscription');

  -- positive controls: the same statements succeed for someone allowed (so the refusals above come from security rules, not typos)
  perform pg_temp.as_admin();
  perform pg_temp.ok(not pg_temp.refused(format('insert into public.platform_admins (user_id) values (%L)', uo)), 'control: database admin can add a Super Admin');
  delete from public.platform_admins where user_id = uo;
  perform pg_temp.ok(not pg_temp.refused(format('update public.companies set plan = plan where id = %L', ca)), 'control: plan update statement is valid');
  perform pg_temp.ok(not pg_temp.refused(format('update public.subscription_invoices set paid_note = paid_note where id = %L', inv)), 'control: invoice update statement is valid');
  perform pg_temp.as_user(uo);
  perform pg_temp.ok(not pg_temp.refused(format('update public.memberships set role = %L where company_id = %L and user_id = %L', 'receptionist', ca, um)), 'control: owner can change a manager role');
  perform pg_temp.ok(not pg_temp.refused(format('insert into public.invitations (company_id, role) values (%L, %L)', ca, 'staff')), 'control: owner can invite staff');
  perform pg_temp.ok(not pg_temp.refused(format('update public.rentals set notes = %L where id = %L', 'ok', r)), 'control: owner can edit own booking');
  perform pg_temp.ok((select count(*) from public.customers where company_id = ca) = 1, 'control: owner reads own customers');
  perform pg_temp.ok(not pg_temp.refused(format('select public.finance_summary(%L, current_date - 30, current_date)', ca)), 'control: owner reads own finances');

  -- 7. the real Super Admin works
  perform pg_temp.as_user(usa);
  perform pg_temp.ok((select count(*) from public.admin_companies()) >= 2, 'Super Admin lists companies');
  perform public.admin_mark_invoice_paid(inv, 'TRX');
  perform pg_temp.as_admin();
  perform pg_temp.ok((select plan from public.companies where id = ca) = 'professional', 'Super Admin activates a paid plan');
end $$;
