-- PENDING (not applied; needs approval): staff alerts (e-mail and WhatsApp) in each member's own interface language.
-- The language a user picks in the app is saved on their account (auth user metadata "lang", set by the app itself, no new
-- table or column). Staff deliveries use it, falling back to the company's default language as before. Customer messages
-- are unchanged (they follow the booking's contract language). Only the language of queued staff alerts changes.
-- Rollback: supabase/rollback/20261205_staff_alert_language_rollback.sql (verified to restore the previous definition exactly).

-- a member's language: their saved choice if it is a supported language, else the company default
create or replace function private.member_lang(meta jsonb, company_locale text) returns text
language sql immutable set search_path = '' as $$
  select case when meta->>'lang' in ('ar', 'en') then meta->>'lang' when company_locale in ('ar', 'en') then company_locale else 'ar' end
$$;
revoke execute on function private.member_lang(jsonb, text) from public, anon, authenticated;

create or replace function private.queue_deliveries() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer := 0; k integer;
begin
  -- staff e-mail alerts: unresolved notifications of the last 24h, for members who enabled e-mail,
  -- did not mute the type, have the permission and branch the notification requires
  insert into public.notification_deliveries (company_id, channel, audience, notification_id, user_id, recipient, payload, dedupe_key)
  select n.company_id, 'email', 'staff', n.id, m.user_id, u.email,
         jsonb_build_object('type', n.type, 'params', n.params, 'priority', n.priority, 'lang', private.member_lang(u.raw_user_meta_data, c.locale), 'company', c.name, 'currency', c.currency, 'timezone', c.timezone),
         'email:' || n.id || ':' || m.user_id
    from public.notifications n
    join public.companies c on c.id = n.company_id and c.plan <> 'inactive'
    join public.memberships m on m.company_id = n.company_id
    join public.notification_prefs p on p.company_id = m.company_id and p.user_id = m.user_id and p.email_enabled and not (n.type = any (p.muted_types))
    join auth.users u on u.id = m.user_id and u.email is not null
   where n.resolved_at is null and n.created_at > now() - interval '1 day'
     and (n.required_perm is null or m.role = 'owner'
          or exists (select 1 from public.role_permissions rp where rp.company_id = m.company_id and rp.role = m.role and rp.permission = n.required_perm))
     and (n.branch_id is null or m.branch_id is null or m.branch_id = n.branch_id)
     and exists (select 1 from private.integration_credentials ic where ic.company_id = n.company_id and ic.provider = 'email_resend' and ic.secret is not null)
  on conflict (company_id, dedupe_key) do nothing;
  get diagnostics k = row_count; n := n + k;

  -- staff WhatsApp alerts (round 4): members who saved a phone number, opted in (consent time recorded), did not mute
  -- the type and whose minimum priority is reached; the company must enable the Meta "staff_alert" template
  insert into public.notification_deliveries (company_id, channel, audience, notification_id, user_id, recipient, template_key, payload, dedupe_key)
  select n.company_id, 'whatsapp', 'staff', n.id, m.user_id, m.phone, 'staff_alert',
         jsonb_build_object('type', n.type, 'params', n.params, 'priority', n.priority, 'lang', private.member_lang(wu.raw_user_meta_data, c.locale), 'company', c.name, 'currency', c.currency, 'timezone', c.timezone,
                            'country_code', coalesce(c.settings->>'phone_country_code', '961')),
         'wa:staff:' || n.id || ':' || m.user_id
    from public.notifications n
    join public.companies c on c.id = n.company_id and c.plan <> 'inactive'
    join public.memberships m on m.company_id = n.company_id and m.phone is not null
    left join auth.users wu on wu.id = m.user_id
    join public.notification_prefs p on p.company_id = m.company_id and p.user_id = m.user_id and p.whatsapp_enabled and p.whatsapp_opt_in_at is not null
         and not (n.type = any (p.muted_types))
         and coalesce(array_position(array['low','normal','high','critical'], n.priority), 2) >= coalesce(array_position(array['low','normal','high','critical'], p.whatsapp_min_priority), 3)
   where n.resolved_at is null and n.created_at > now() - interval '1 day'
     and (n.required_perm is null or m.role = 'owner'
          or exists (select 1 from public.role_permissions rp where rp.company_id = m.company_id and rp.role = m.role and rp.permission = n.required_perm))
     and (n.branch_id is null or m.branch_id is null or m.branch_id = n.branch_id)
     and coalesce((c.settings->'auto_whatsapp'->'staff_alert'->>'enabled')::boolean, false)
     and private.has_feature(c.id, 'whatsapp_api')
     and exists (select 1 from private.integration_credentials ic where ic.company_id = c.id and ic.provider = 'whatsapp_cloud' and ic.secret is not null)
  on conflict (company_id, dedupe_key) do nothing;
  get diagnostics k = row_count; n := n + k;

  -- customer WhatsApp reminders (Meta template messages), only for companies that enabled them
  insert into public.notification_deliveries (company_id, channel, audience, rental_id, recipient, template_key, payload, dedupe_key)
  select r.company_id, 'whatsapp', 'customer', r.id, r.customer_phone, x.key,
         jsonb_build_object('lang', coalesce(r.contract_language, c.locale), 'timezone', c.timezone, 'country_code', coalesce(c.settings->>'phone_country_code', '961'),
           'vars', jsonb_build_object('customer', r.customer_name, 'contract_no', r.contract_no, 'car', ca.name || ' ' || ca.plate,
                                      'return', r.return_due_at, 'balance', round(coalesce(r.total, 0) - r.paid_total, 2), 'currency', c.currency, 'company', c.name)),
         x.dedupe
    from public.rentals r
    join public.companies c on c.id = r.company_id and c.plan <> 'inactive'
    join public.cars ca on ca.id = r.car_id
    cross join lateral (values
      ('return_reminder', 'wa:ret:' || r.id,
        r.status = 'active' and r.return_due_at between now() + interval '12 hours' and now() + interval '36 hours'),
      ('overdue_notice', 'wa:ovd:' || r.id || ':' || to_char(now() at time zone c.timezone, 'YYYYMMDD'),
        r.status = 'active' and r.return_due_at < now() - interval '2 hours'),
      ('payment_reminder', 'wa:pay:' || r.id || ':' || to_char(now() at time zone c.timezone, 'IYYYIW'),
        r.status = 'returned' and coalesce(r.total, 0) - r.paid_total > 0.009 and r.returned_at <= (now() at time zone c.timezone)::date - 3)
    ) as x(key, dedupe, due)
   where x.due and r.customer_phone is not null
     and coalesce((c.settings->'auto_whatsapp'->x.key->>'enabled')::boolean, false)
     and private.has_feature(c.id, 'whatsapp_api')
     and exists (select 1 from private.integration_credentials ic where ic.company_id = c.id and ic.provider = 'whatsapp_cloud' and ic.secret is not null)
  on conflict (company_id, dedupe_key) do nothing;
  get diagnostics k = row_count; n := n + k;
  return n;
end $$;
revoke execute on function private.queue_deliveries() from public, anon, authenticated;
