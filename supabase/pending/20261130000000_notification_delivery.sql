-- PENDING — NOT APPLIED. Requires the owner's approval before running on the production project.
-- Email alerts to staff and automatic WhatsApp reminders to customers.
--
-- What it does:
--   1. allows an "email_resend" integration (write-only API key per company, like WhatsApp);
--   2. adds notification_deliveries (outbox: one row per message to send, deduplicated);
--   3. private.queue_deliveries() fills the outbox from notifications + preferences and from rentals
--      (return reminders, overdue notices, payment reminders) for companies that enabled them;
--   4. a pg_cron job queues every 15 minutes and calls the notify-dispatch Edge Function, which sends.
--
-- Before applying, create a random secret in Supabase Vault and give the same value to the Edge Function:
--   select vault.create_secret('<random 40+ chars>', 'notify_dispatch_secret');
--   supabase secrets set DISPATCH_SECRET=<same value>        (or Dashboard → Edge Functions → Secrets)
-- Then deploy supabase/pending/functions/notify-dispatch and apply this file.

-- 1. integration provider ---------------------------------------------------------------
alter table private.integration_credentials drop constraint if exists integration_credentials_provider_check;
alter table private.integration_credentials add constraint integration_credentials_provider_check
  check (provider in ('whatsapp_cloud', 'gps_webhook', 'email_resend'));

create or replace function public.set_integration(p_company uuid, p_provider text, p_config jsonb, p_secret text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_perm(p_company, 'settings.manage') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_provider not in ('whatsapp_cloud', 'email_resend') then raise exception 'unknown provider'; end if;
  insert into private.integration_credentials (company_id, provider, config, secret, updated_by)
  values (p_company, p_provider, coalesce(p_config, '{}'::jsonb), nullif(p_secret, ''), (select auth.uid()))
  on conflict (company_id, provider) do update
    set config = excluded.config, secret = coalesce(excluded.secret, private.integration_credentials.secret),
        updated_at = now(), updated_by = excluded.updated_by;
end $$;

-- 2. outbox ------------------------------------------------------------------------------
create table if not exists public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  channel text not null check (channel in ('email', 'whatsapp')),
  audience text not null check (audience in ('staff', 'customer')),
  notification_id uuid references public.notifications(id) on delete cascade,
  rental_id uuid,
  user_id uuid references auth.users(id) on delete cascade,
  recipient text not null check (char_length(recipient) <= 200),
  template_key text,
  payload jsonb not null default '{}'::jsonb,
  dedupe_key text not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'skipped')),
  attempts smallint not null default 0,
  error text check (char_length(error) <= 1000),
  provider_message_id text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (company_id, dedupe_key)
);
create index if not exists notification_deliveries_pending_idx on public.notification_deliveries (created_at) where status = 'pending';
create index if not exists notification_deliveries_company_idx on public.notification_deliveries (company_id, created_at desc);
create index if not exists notification_deliveries_notification_idx on public.notification_deliveries (notification_id);
create index if not exists notification_deliveries_user_idx on public.notification_deliveries (user_id);
alter table public.notification_deliveries enable row level security;
revoke all on public.notification_deliveries from anon, authenticated;
grant select on public.notification_deliveries to authenticated;
drop policy if exists notification_deliveries_select on public.notification_deliveries;
create policy notification_deliveries_select on public.notification_deliveries for select to authenticated
  using ((select private.has_perm(company_id, 'settings.manage')) or (select private.has_perm(company_id, 'audit.view')));
-- written only by private.queue_deliveries() and the service role (Edge Function)

-- 3. queue ------------------------------------------------------------------------------
create or replace function private.queue_deliveries() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer := 0; k integer;
begin
  -- staff e-mail alerts: unresolved notifications of the last 24h, for members who enabled e-mail,
  -- did not mute the type, have the permission and branch the notification requires
  insert into public.notification_deliveries (company_id, channel, audience, notification_id, user_id, recipient, payload, dedupe_key)
  select n.company_id, 'email', 'staff', n.id, m.user_id, u.email,
         jsonb_build_object('type', n.type, 'params', n.params, 'priority', n.priority, 'lang', c.locale, 'company', c.name, 'timezone', c.timezone),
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

-- 4. schedule ---------------------------------------------------------------------------
create extension if not exists pg_net;
select cron.unschedule('notify-dispatch') where exists (select 1 from cron.job where jobname = 'notify-dispatch');
select cron.schedule('notify-dispatch', '*/15 * * * *', $job$
  select private.queue_deliveries();
  select net.http_post(
    url := 'https://ovvfncpbasnerrpqngkh.supabase.co/functions/v1/notify-dispatch',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-dispatch-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'notify_dispatch_secret')),
    body := '{}'::jsonb);
$job$);
