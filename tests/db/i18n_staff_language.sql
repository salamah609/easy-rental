-- Staff alerts in each member's own language (supabase/pending/20261205000000_staff_alert_language.sql).
-- Skipped (passes) when that pending file is not applied. Rolled back.
create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;

do $$
declare uo uuid := gen_random_uuid(); ue uuid := gen_random_uuid(); ca uuid;
begin
  if to_regprocedure('private.member_lang(jsonb, text)') is null then raise notice 'skipped: staff alert language not installed'; return; end if;
  perform pg_temp.ok(private.member_lang('{"lang":"en"}', 'ar') = 'en', 'saved English preference wins over the company default');
  perform pg_temp.ok(private.member_lang('{}', 'ar') = 'ar' and private.member_lang('{"lang":"fr"}', 'en') = 'en', 'no or unsupported preference: company default');
  perform pg_temp.ok(private.member_lang(null, null) = 'ar', 'nothing set: Arabic');

  insert into auth.users (id, email, aud, role, instance_id, raw_user_meta_data) values
    (uo, uo || '@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{"lang":"ar"}'),
    (ue, ue || '@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{"lang":"en"}');
  perform set_config('request.jwt.claims', json_build_object('sub', uo, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  ca := public.create_company('Lang Co', '$', 'ar', 'Owner');
  execute 'reset role'; perform set_config('request.jwt.claims', '', true);
  update public.companies set plan = 'enterprise', settings = settings || '{"auto_whatsapp":{"staff_alert":{"enabled":true,"template":"staff_alert"}}}' where id = ca;
  insert into public.memberships (company_id, user_id, role, display_name, phone) values (ca, ue, 'manager', 'English manager', '+96170000001');
  update public.memberships set phone = '+96170000002' where company_id = ca and user_id = uo;
  insert into public.notification_prefs (company_id, user_id, muted_types, email_enabled, whatsapp_enabled, whatsapp_min_priority)
    values (ca, uo, '{}', true, true, 'low'), (ca, ue, '{}', true, true, 'low');
  insert into private.integration_credentials (company_id, provider, config, secret) values
    (ca, 'email_resend', '{"from":"a@b.c"}', 'k'), (ca, 'whatsapp_cloud', '{"phone_number_id":"1"}', 'tok');
  insert into public.notifications (company_id, type, priority, params, required_perm, dedupe_key) values (ca, 'maintenance_due', 'high', '{}', null, 'lang1');
  perform private.queue_deliveries();
  perform pg_temp.ok((select count(*) from public.notification_deliveries where company_id = ca and audience = 'staff' and user_id = ue and payload->>'lang' = 'en') = 2,
    'English-speaking manager gets e-mail and WhatsApp alerts in English');
  perform pg_temp.ok((select count(*) from public.notification_deliveries where company_id = ca and audience = 'staff' and user_id = uo and payload->>'lang' = 'ar') = 2,
    'Arabic-speaking owner gets them in Arabic');
end $$;
