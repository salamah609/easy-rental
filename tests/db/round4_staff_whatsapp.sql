-- Round 4 / Phase 4: staff phone numbers, WhatsApp opt-in and the staff WhatsApp delivery queue.
-- Run inside a transaction that is rolled back, AFTER applying (in the same transaction) sections 1–3 of
-- supabase/pending/20261130000000_notification_delivery.sql, 20261201000000_audit_fixes.sql and 20261202000000_round4.sql.
-- Uses the helper functions pg_temp.as_user / as_admin / ok from tests/db/security_and_logic.sql (defined again here).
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
  uo uuid := gen_random_uuid(); ur uuid := gen_random_uuid(); um uuid := gen_random_uuid(); ux uuid := gen_random_uuid();
  ca uuid; cx uuid; failed boolean; n int; v text; opt timestamptz;
begin
  insert into auth.users (id, email, aud, role, instance_id) select u, u || '@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
    from unnest(array[uo, ur, um, ux]) u;
  perform pg_temp.as_user(uo); ca := public.create_company('WA Co', '$', 'en', 'Owner');
  perform pg_temp.as_user(ux); cx := public.create_company('Other Co', '$', 'en', 'Other');
  perform pg_temp.as_admin();
  update public.companies set plan = 'enterprise' where id = ca; -- has whatsapp_api
  insert into public.memberships (company_id, user_id, role, display_name) values (ca, ur, 'receptionist', 'Recep'), (ca, um, 'maintenance', 'Mech');

  -- ---------------------------------------------------------- phone numbers
  perform pg_temp.as_user(ur);
  v := public.set_member_phone(ca, ur, '+961 (70) 111-222');
  perform pg_temp.ok(v = '+96170111222', 'member saves own number (normalized)');
  begin perform public.set_member_phone(ca, ur, 'abc'); failed := false; exception when others then failed := sqlerrm = 'invalid phone number'; end;
  perform pg_temp.ok(failed, 'invalid number rejected');
  begin perform public.set_member_phone(ca, um, '70333444'); failed := false; exception when others then failed := sqlstate = '42501'; end;
  perform pg_temp.ok(failed, 'receptionist cannot set a colleague''s number');
  begin update public.memberships set phone = '70999999' where company_id = ca and user_id = ur; failed := false; exception when insufficient_privilege then failed := true; end;
  perform pg_temp.ok(failed, 'no direct column write to phone');
  perform pg_temp.as_user(ux);
  begin perform public.set_member_phone(ca, ur, '70999999'); failed := false; exception when others then failed := sqlstate in ('42501', 'P0002'); end;
  perform pg_temp.ok(failed, 'other company cannot set the number');
  perform pg_temp.ok((select count(*) from public.memberships where company_id = ca) = 0, 'other company cannot read members/phones');
  perform pg_temp.as_user(uo);
  perform public.set_member_phone(ca, um, '70333444');
  perform pg_temp.ok((select phone from public.memberships where company_id = ca and user_id = um) = '70333444', 'owner (team.manage) sets a staff number');

  -- ---------------------------------------------------------- opt-in
  perform pg_temp.as_user(ur);
  insert into public.notification_prefs (company_id, user_id, muted_types, whatsapp_enabled, whatsapp_min_priority) values (ca, ur, '{}', true, 'high');
  select whatsapp_opt_in_at into opt from public.notification_prefs where company_id = ca and user_id = ur;
  perform pg_temp.ok(opt is not null, 'opt-in time recorded by the server');
  update public.notification_prefs set whatsapp_opt_in_at = now() - interval '1 year' where user_id = ur; -- the trigger keeps the server time
  perform pg_temp.ok((select whatsapp_opt_in_at from public.notification_prefs where company_id = ca and user_id = ur) = opt, 'consent time cannot be forged');
  perform pg_temp.as_user(uo);
  begin insert into public.notification_prefs (company_id, user_id, whatsapp_enabled) values (ca, uo, true); failed := false; exception when others then failed := sqlerrm like '%mobile number%'; end;
  perform pg_temp.ok(failed, 'opt-in without a number rejected');
  perform pg_temp.as_user(um);
  insert into public.notification_prefs (company_id, user_id, muted_types, whatsapp_enabled, whatsapp_min_priority) values (ca, um, '{}', true, 'low');

  -- ---------------------------------------------------------- queue
  perform pg_temp.as_admin();
  insert into private.integration_credentials (company_id, provider, config, secret) values (ca, 'whatsapp_cloud', '{"phone_number_id":"1"}', 'tok');
  insert into public.notifications (company_id, type, priority, params, required_perm, dedupe_key) values
    (ca, 'rental_overdue', 'high', '{"contract_no":1}', 'rentals.view', 't1'),
    (ca, 'maintenance_due', 'normal', '{}', null, 't2');
  perform private.queue_deliveries();
  perform pg_temp.ok((select count(*) from public.notification_deliveries where company_id = ca and audience = 'staff' and channel = 'whatsapp') = 0, 'nothing queued until the company enables the staff template');
  update public.companies set settings = settings || '{"auto_whatsapp":{"staff_alert":{"enabled":true,"template":"staff_alert"}}}' where id = ca;
  perform private.queue_deliveries();
  perform pg_temp.ok((select count(*) from public.notification_deliveries where company_id = ca and audience = 'staff' and channel = 'whatsapp' and user_id = ur and recipient = '+96170111222' and template_key = 'staff_alert') = 1,
    'receptionist gets the high-priority rental alert on WhatsApp');
  perform pg_temp.ok((select count(*) from public.notification_deliveries where company_id = ca and user_id = ur and payload->>'type' = 'maintenance_due') = 0, 'below the member''s minimum priority: not sent');
  perform pg_temp.ok((select count(*) from public.notification_deliveries where company_id = ca and user_id = um and payload->>'type' = 'maintenance_due') = 1, 'mechanic (min priority low) gets the maintenance alert');
  perform pg_temp.ok((select count(*) from public.notification_deliveries where company_id = ca and user_id = um and payload->>'type' = 'rental_overdue') = 0, 'mechanic without rentals.view does not get rental alerts');
  perform private.queue_deliveries();
  perform pg_temp.ok((select count(*) from public.notification_deliveries where company_id = ca and audience = 'staff' and channel = 'whatsapp') = 2, 'no duplicates on the next run');

  -- changing the number withdraws consent
  perform pg_temp.as_user(uo);
  perform public.set_member_phone(ca, ur, '70555666');
  perform pg_temp.as_admin();
  perform pg_temp.ok((select not whatsapp_enabled and whatsapp_opt_in_at is null from public.notification_prefs where company_id = ca and user_id = ur), 'new number → opt-in withdrawn');
  insert into public.notifications (company_id, type, priority, params, required_perm, dedupe_key) values (ca, 'rental_overdue', 'critical', '{}', 'rentals.view', 't3');
  perform private.queue_deliveries();
  perform pg_temp.ok((select count(*) from public.notification_deliveries where company_id = ca and user_id = ur) = 1, 'no alerts after consent is withdrawn');
  perform pg_temp.as_user(ur);
  perform pg_temp.ok((select count(*) from public.notification_deliveries) = 0, 'receptionist cannot read the delivery log');
end $$;
