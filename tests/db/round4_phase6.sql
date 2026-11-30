-- Round 4 / Phase 6: one free trial per account, trial branch limit, and the new alerts
-- (installment_overdue, subscription_expiring, invoice_open). Run in a rolled-back transaction AFTER applying
-- supabase/migrations/20261202000000_round4.sql (applied; needs rental_installments and subscription_invoices).
create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true); execute 'set local role authenticated'; end $$;
create or replace function pg_temp.as_admin() returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claims', '', true); end $$;
create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;

do $$
declare
  u uuid := gen_random_uuid(); ca uuid; cb uuid; car uuid; r uuid; inv uuid; n record;
begin
  insert into auth.users (id, email, aud, role, instance_id) values (u, u || '@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');
  perform pg_temp.as_user(u);
  ca := public.create_company('First', '$', 'en', 'Me');
  cb := public.create_company('Second', '$', 'en', 'Me');
  perform pg_temp.as_admin();
  perform pg_temp.ok((select trial_ends_at > now() + interval '1 day' from public.companies where id = ca), 'first company gets the free trial');
  perform pg_temp.ok(not private.is_active(cb), 'second company of the same owner: trial already used');
  perform pg_temp.ok((select max_branches from public.plans where id = 'trial') = 2, 'trial allows 2 branches (matches "multiple branches")');

  -- overdue installments
  perform pg_temp.as_user(u);
  insert into public.cars (company_id, name, plate, daily_rate) values (ca, 'Kia', 'P6-1', 30) returning id into car;
  insert into public.rentals (company_id, car_id, customer_name, status, pickup_at, return_due_at, start_date, due_date, daily_rate, rental_amount, created_by)
  values (ca, car, 'Monthly Client', 'active', now() - interval '25 days', now() + interval '65 days', current_date, current_date, 10, 900, u) returning id into r;
  insert into public.payments (company_id, rental_id, kind, method, amount) values (ca, r, 'payment', 'cash', 100);
  perform public.set_installment_plan(r, jsonb_build_array(
    jsonb_build_object('seq', 1, 'due_date', current_date - 20, 'amount', 300),
    jsonb_build_object('seq', 2, 'due_date', current_date - 5, 'amount', 300),
    jsonb_build_object('seq', 3, 'due_date', current_date + 25, 'amount', 300)));
  perform pg_temp.as_admin();
  perform private.refresh_company_notifications(ca);
  select * into n from public.notifications where company_id = ca and type = 'installment_overdue' and resolved_at is null;
  perform pg_temp.ok(n.id is not null and (n.params->>'amount')::numeric = 500 and n.priority = 'high' and n.required_perm = 'payments.record',
    'installment_overdue: 600 due − 100 paid = 500, high (oldest > 14 days)');
  perform pg_temp.as_user(u);
  insert into public.payments (company_id, rental_id, kind, method, amount) values (ca, r, 'payment', 'cash', 500);
  perform pg_temp.as_admin();
  perform private.refresh_company_notifications(ca);
  perform pg_temp.ok(not exists (select 1 from public.notifications where company_id = ca and type = 'installment_overdue' and resolved_at is null), 'paid up → alert resolved');

  -- subscription / trial ending soon
  update public.companies set trial_ends_at = now() + interval '2 days' where id = ca;
  perform private.refresh_company_notifications(ca);
  select * into n from public.notifications where company_id = ca and type = 'subscription_expiring' and resolved_at is null;
  perform pg_temp.ok(n.id is not null and n.priority = 'high' and (n.params->>'days')::int in (1, 2) and n.required_perm = 'settings.manage', 'trial ending in 2 days → high alert for owners/settings managers');
  update public.companies set trial_ends_at = now() + interval '20 days' where id = ca;
  perform private.refresh_company_notifications(ca);
  perform pg_temp.ok(not exists (select 1 from public.notifications where company_id = ca and type = 'subscription_expiring' and resolved_at is null), 'extended → alert resolved');

  -- open subscription invoice
  update public.plans set price_monthly = 49 where id = 'professional';
  perform pg_temp.as_user(u);
  inv := public.request_subscription(ca, 'professional', 'monthly');
  perform pg_temp.as_admin();
  perform private.refresh_company_notifications(ca);
  perform pg_temp.ok(exists (select 1 from public.notifications where company_id = ca and type = 'invoice_open' and resolved_at is null and (params->>'amount')::numeric = 49), 'open invoice alert');
  update public.subscription_invoices set status = 'void' where id = inv;
  perform private.refresh_company_notifications(ca);
  perform pg_temp.ok(not exists (select 1 from public.notifications where company_id = ca and type = 'invoice_open' and resolved_at is null), 'invoice closed → alert resolved');

  -- existing alerts unchanged
  update public.rentals set return_due_at = now() - interval '1 hour' where id = r;
  perform private.refresh_company_notifications(ca);
  perform pg_temp.ok(exists (select 1 from public.notifications where company_id = ca and type = 'rental_overdue' and resolved_at is null), 'existing rental_overdue alert still generated');
end $$;
