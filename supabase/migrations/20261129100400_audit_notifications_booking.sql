-- Audit log, notification center, message templates + integration credentials, GPS ingestion,
-- public online booking, and per-company default data.

-- ---------------------------------------------------------------- protect counters too
create or replace function private.protect_company_fields() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    if not private.is_platform_admin() and (
         new.plan is distinct from old.plan
      or new.trial_ends_at is distinct from old.trial_ends_at
      or new.subscription_ends_at is distinct from old.subscription_ends_at
      or new.next_contract_no is distinct from old.next_contract_no
      or new.next_receipt_no is distinct from old.next_receipt_no) then
      raise exception 'subscription fields can only be changed by the platform' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- audit log
-- company_id is intentionally not a foreign key: audit rows must survive deletions.
create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  company_id uuid not null,
  table_name text not null,
  record_id text,
  action text not null check (action in ('INSERT','UPDATE','DELETE')),
  old_data jsonb,
  new_data jsonb,
  changed_fields text[],
  user_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists audit_log_company_idx on public.audit_log (company_id, created_at desc);
create index if not exists audit_log_record_idx on public.audit_log (company_id, table_name, record_id);
alter table public.audit_log enable row level security;
drop policy if exists audit_log_select on public.audit_log;
create policy audit_log_select on public.audit_log for select to authenticated using ((select private.has_perm(company_id, 'audit.view')));
-- no insert/update/delete policies: written only by the trigger, never editable

create or replace function private.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare o jsonb; n jsonb; cid uuid; rid text; changed text[]; noise text[] := array['paid_total','deposit_held','next_contract_no','next_receipt_no'];
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old) - 'customer_signature' - 'snapshot'; end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new) - 'customer_signature' - 'snapshot'; end if;
  cid := case when tg_table_name = 'companies' then coalesce(n->>'id', o->>'id')::uuid
              else coalesce(n->>'company_id', o->>'company_id')::uuid end;
  rid := coalesce(n->>'id', o->>'id', n->>'user_id', o->>'user_id', n->>'role', o->>'role');
  if tg_op = 'UPDATE' then
    select array_agg(k) into changed from jsonb_object_keys(n) k where n->k is distinct from o->k;
    if changed is null or changed <@ noise then return null; end if;
  end if;
  insert into public.audit_log (company_id, table_name, record_id, action, old_data, new_data, changed_fields, user_id)
  values (cid, tg_table_name, rid, tg_op, o, n, changed, (select auth.uid()));
  return null;
end $$;

do $$ declare t text; begin
  foreach t in array array['cars','customers','rentals','payments','expenses','maintenance_records','car_insurances','memberships',
                           'role_permissions','branches','companies','inspections','vehicle_transfers','contract_templates',
                           'maintenance_schedules','rental_contracts'] loop
    execute format('drop trigger if exists audit_%1$s on public.%1$I', t);
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$I for each row execute function private.audit()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- notifications
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid,
  type text not null check (char_length(type) <= 40),
  priority text not null default 'normal' check (priority in ('low','normal','high','critical')),
  entity_type text check (char_length(entity_type) <= 30),
  entity_id uuid,
  params jsonb not null default '{}'::jsonb,
  required_perm text,
  dedupe_key text not null,
  due_at timestamptz,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (company_id, dedupe_key)
);
create index if not exists notifications_company_open_idx on public.notifications (company_id, created_at desc) where resolved_at is null;
create index if not exists notifications_company_idx on public.notifications (company_id, created_at desc);
alter table public.notifications enable row level security;
drop policy if exists notifications_select on public.notifications;
create policy notifications_select on public.notifications for select to authenticated
  using ((select private.is_member(company_id)) and (required_perm is null or (select private.has_perm(company_id, required_perm)))
         and (select private.in_branch(company_id, branch_id)));

create table if not exists public.notification_reads (
  notification_id uuid not null references public.notifications(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  read_at timestamptz not null default now(),
  primary key (notification_id, user_id)
);
create index if not exists notification_reads_user_idx on public.notification_reads (user_id);
alter table public.notification_reads enable row level security;
drop policy if exists notification_reads_own on public.notification_reads;
create policy notification_reads_own on public.notification_reads for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and exists (select 1 from public.notifications n
              where n.id = notification_id and (select private.is_member(n.company_id))));

create table if not exists public.notification_prefs (
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  muted_types text[] not null default '{}',
  email_enabled boolean not null default false,
  whatsapp_enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (company_id, user_id)
);
alter table public.notification_prefs enable row level security;
drop policy if exists notification_prefs_own on public.notification_prefs;
create policy notification_prefs_own on public.notification_prefs for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and (select private.is_member(company_id)));

create or replace function private.notify(p_company uuid, p_type text, p_priority text, p_entity_type text, p_entity uuid,
                                          p_params jsonb, p_key text, p_perm text default null, p_branch uuid default null) returns void
language sql security definer set search_path = '' as $$
  insert into public.notifications (company_id, branch_id, type, priority, entity_type, entity_id, params, dedupe_key, required_perm)
  values (p_company, p_branch, p_type, p_priority, p_entity_type, p_entity, coalesce(p_params, '{}'::jsonb), p_key, p_perm)
  on conflict (company_id, dedupe_key) do nothing
$$;

-- Recomputes condition-based alerts for one company. Event alerts (new reservation, booking request, voided payment)
-- are created by triggers and are not auto-resolved.
create or replace function private.refresh_company_notifications(p_company uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s jsonb; tz text; today date;
  ins_days jsonb; warn_km integer; warn_days integer; lic_days integer;
  gen_types text[] := array['insurance_expiry','insurance_expired','maintenance_due','maintenance_overdue','oil_change_due',
                            'return_today','rental_overdue','pickup_upcoming','pickup_late','unpaid_balance','license_expiry',
                            'vehicle_unavailable'];
begin
  select settings, coalesce(timezone, 'Asia/Beirut') into s, tz from public.companies where id = p_company;
  if not found then return; end if;
  today := (now() at time zone tz)::date;
  ins_days := coalesce(s->'insurance_reminder_days', '[30,15,7,1]'::jsonb);
  warn_km := coalesce((s->>'maintenance_warn_km')::integer, 500);
  warn_days := coalesce((s->>'maintenance_warn_days')::integer, 14);
  lic_days := coalesce((s->>'license_warn_days')::integer, 30);

  -- time based car status (reservations within 24h -> reserved)
  update public.cars c set status = private.car_auto_status(c.id)
   where c.company_id = p_company and c.status in ('available','reserved','rented') and c.status <> private.car_auto_status(c.id);

  create temp table if not exists _cur (key text primary key, type text, priority text, entity_type text, entity_id uuid,
                                        params jsonb, due_at timestamptz, perm text, branch uuid) on commit drop;
  truncate _cur;

  -- insurance: latest policy per car + kind
  insert into _cur
  select case when x.left_days < 0 then 'ins:' || x.id || ':expired' else 'ins:' || x.id || ':' || x.threshold end,
         case when x.left_days < 0 then 'insurance_expired' else 'insurance_expiry' end,
         case when x.left_days < 0 then 'critical' when x.left_days <= 7 then 'high' else 'normal' end,
         'car', x.car_id,
         jsonb_build_object('car', x.car_name, 'plate', x.plate, 'kind', x.kind, 'end_date', x.end_date, 'days', x.left_days),
         x.end_date::timestamptz, null, x.branch_id
  from (
    select i.id, i.car_id, i.kind, i.end_date, c.name as car_name, c.plate, c.branch_id, (i.end_date - today) as left_days,
           (select min(d::int) from jsonb_array_elements_text(ins_days) d where d::int >= (i.end_date - today)) as threshold
    from (select distinct on (car_id, kind) * from public.car_insurances where company_id = p_company order by car_id, kind, end_date desc) i
    join public.cars c on c.id = i.car_id and c.status <> 'sold'
  ) x
  where x.left_days < 0 or x.threshold is not null
  on conflict do nothing;

  -- maintenance schedules
  insert into _cur
  select 'mnt:' || sc.id || ':' || coalesce(sc.next_due_km::text, '') || ':' || coalesce(sc.next_due_date::text, '') || ':' ||
           (case when ov then 'o' else 'd' end),
         case when ov then 'maintenance_overdue' when mc.key = 'oil_change' then 'oil_change_due' else 'maintenance_due' end,
         case when ov then 'high' else 'normal' end, 'car', c.id,
         jsonb_build_object('car', c.name, 'plate', c.plate, 'category_key', mc.key, 'category_ar', mc.name_ar, 'category_en', mc.name_en,
                            'due_km', sc.next_due_km, 'due_date', sc.next_due_date, 'km_left', km_left, 'days_left', days_left),
         sc.next_due_date::timestamptz, null, c.branch_id
  from public.maintenance_schedules sc
  join public.cars c on c.id = sc.car_id and c.status <> 'sold'
  join public.maintenance_categories mc on mc.id = sc.category_id
  cross join lateral (select sc.next_due_km - c.odometer_km as km_left, sc.next_due_date - today as days_left) l
  cross join lateral (select coalesce(l.km_left <= 0, false) or coalesce(l.days_left < 0, false) as ov) o
  where sc.company_id = p_company and sc.active
    and (coalesce(l.km_left <= warn_km, false) or coalesce(l.days_left <= warn_days, false))
  on conflict do nothing;

  -- legacy oil-change km on cars without an oil schedule
  insert into _cur
  select 'oil:' || c.id || ':' || c.next_service_km, 'oil_change_due',
         case when c.next_service_km <= c.odometer_km then 'high' else 'normal' end, 'car', c.id,
         jsonb_build_object('car', c.name, 'plate', c.plate, 'due_km', c.next_service_km, 'km_left', c.next_service_km - c.odometer_km),
         null, null, c.branch_id
  from public.cars c
  where c.company_id = p_company and c.status <> 'sold' and c.next_service_km is not null and c.odometer_km is not null
    and c.next_service_km - c.odometer_km <= warn_km
    and not exists (select 1 from public.maintenance_schedules sc join public.maintenance_categories mc on mc.id = sc.category_id
                    where sc.car_id = c.id and mc.key = 'oil_change' and sc.active)
  on conflict do nothing;

  -- rentals: due back today, overdue, upcoming and late pick-ups, vehicle unavailable for a booking
  insert into _cur
  select case when r.return_due_at < now() then 'ovd:' || r.id else 'ret:' || r.id || ':' || today end,
         case when r.return_due_at < now() then 'rental_overdue' else 'return_today' end,
         case when r.return_due_at < now() then 'critical' else 'normal' end, 'rental', r.id,
         jsonb_build_object('contract_no', r.contract_no, 'customer', r.customer_name, 'car', c.name, 'plate', c.plate, 'due', r.return_due_at),
         r.return_due_at, 'rentals.view', r.branch_id
  from public.rentals r join public.cars c on c.id = r.car_id
  where r.company_id = p_company and r.status = 'active'
    and (r.return_due_at < now() or (r.return_due_at at time zone tz)::date = today)
  on conflict do nothing;

  insert into _cur
  select case when r.pickup_at < now() then 'pkl:' || r.id else 'pku:' || r.id || ':' || r.pickup_at end,
         case when r.pickup_at < now() then 'pickup_late' else 'pickup_upcoming' end,
         case when r.pickup_at < now() then 'high' else 'normal' end, 'rental', r.id,
         jsonb_build_object('contract_no', r.contract_no, 'customer', r.customer_name, 'car', c.name, 'plate', c.plate, 'pickup', r.pickup_at),
         r.pickup_at, 'rentals.view', r.branch_id
  from public.rentals r join public.cars c on c.id = r.car_id
  where r.company_id = p_company and r.status = 'reserved' and r.pickup_at < now() + interval '24 hours'
  on conflict do nothing;

  insert into _cur
  select 'unav:' || r.id || ':' || c.status, 'vehicle_unavailable', 'high', 'rental', r.id,
         jsonb_build_object('contract_no', r.contract_no, 'customer', r.customer_name, 'car', c.name, 'plate', c.plate,
                            'status', c.status, 'pickup', r.pickup_at),
         r.pickup_at, 'rentals.view', r.branch_id
  from public.rentals r join public.cars c on c.id = r.car_id
  where r.company_id = p_company and r.status = 'reserved' and r.pickup_at < now() + interval '72 hours'
    and c.status in ('maintenance','out_of_service','sold')
  on conflict do nothing;

  -- unpaid balances on returned rentals
  insert into _cur
  select 'bal:' || r.id, 'unpaid_balance', case when r.returned_at < today - 30 then 'high' else 'normal' end, 'rental', r.id,
         jsonb_build_object('contract_no', r.contract_no, 'customer', r.customer_name, 'balance', round(r.total - r.paid_total, 2)),
         r.actual_return_at, 'payments.record', r.branch_id
  from public.rentals r
  where r.company_id = p_company and r.status = 'returned' and coalesce(r.total, 0) - r.paid_total > 0.009
  on conflict do nothing;

  -- driving licences expiring soon / recently, or expired with an open booking
  insert into _cur
  select 'lic:' || cu.id || ':' || cu.license_expiry, 'license_expiry',
         case when cu.license_expiry < today then 'high' else 'normal' end, 'customer', cu.id,
         jsonb_build_object('customer', cu.name, 'license_expiry', cu.license_expiry, 'days', cu.license_expiry - today),
         cu.license_expiry::timestamptz, 'customers.view', null
  from public.customers cu
  where cu.company_id = p_company and cu.license_expiry is not null
    and (cu.license_expiry between today - 30 and today + lic_days
         or (cu.license_expiry < today and exists (select 1 from public.rentals r where r.customer_id = cu.id and r.status in ('reserved','active'))))
  on conflict do nothing;

  insert into public.notifications (company_id, branch_id, type, priority, entity_type, entity_id, params, dedupe_key, due_at, required_perm)
  select p_company, branch, type, priority, entity_type, entity_id, params, key, due_at, perm from _cur
  on conflict (company_id, dedupe_key) do update set params = excluded.params, priority = excluded.priority, resolved_at = null;

  update public.notifications n set resolved_at = now()
   where n.company_id = p_company and n.resolved_at is null and n.type = any (gen_types)
     and not exists (select 1 from _cur c where c.key = n.dedupe_key);
end $$;

create or replace function public.refresh_notifications(p_company uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_member(p_company) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform private.refresh_company_notifications(p_company);
end $$;
revoke execute on function public.refresh_notifications(uuid) from public, anon;
grant execute on function public.refresh_notifications(uuid) to authenticated;

create or replace function private.refresh_all_notifications() returns void
language plpgsql security definer set search_path = '' as $$
declare c record;
begin
  for c in select id from public.companies where plan <> 'inactive' loop
    perform private.refresh_company_notifications(c.id);
  end loop;
end $$;

-- event notifications
create or replace function private.rentals_event_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.status = 'reserved' then
    perform private.notify(new.company_id, 'new_reservation', 'normal', 'rental', new.id,
      jsonb_build_object('contract_no', new.contract_no, 'customer', new.customer_name, 'pickup', new.pickup_at, 'source', new.source),
      'newres:' || new.id, 'rentals.view', new.branch_id);
  elsif tg_op = 'UPDATE' and new.status = 'cancelled' and old.status <> 'cancelled' then
    perform private.notify(new.company_id, 'reservation_cancelled', 'low', 'rental', new.id,
      jsonb_build_object('contract_no', new.contract_no, 'customer', new.customer_name), 'cancel:' || new.id, 'rentals.view', new.branch_id);
  end if;
  return null;
end $$;
drop trigger if exists rentals_event_notify on public.rentals;
create trigger rentals_event_notify after insert or update of status on public.rentals for each row execute function private.rentals_event_notify();

create or replace function private.payments_event_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.voided_at is not null and old.voided_at is null then
    perform private.notify(new.company_id, 'payment_voided', 'high', 'payment', new.id,
      jsonb_build_object('receipt_no', new.receipt_no, 'amount', new.amount, 'currency', new.currency, 'reason', new.void_reason),
      'void:' || new.id, 'finance.view', new.branch_id);
  end if;
  return null;
end $$;
drop trigger if exists payments_event_notify on public.payments;
create trigger payments_event_notify after update of voided_at on public.payments for each row execute function private.payments_event_notify();

-- ---------------------------------------------------------------- messaging
create table if not exists public.message_templates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  key text not null check (key in ('booking_confirmation','contract_sent','payment_receipt','return_reminder','overdue_notice','payment_reminder')),
  language text not null check (language in ('ar','en')),
  body text not null check (char_length(body) between 1 and 2000),
  updated_at timestamptz not null default now(),
  unique (company_id, key, language)
);
alter table public.message_templates enable row level security;
drop policy if exists message_templates_select on public.message_templates;
create policy message_templates_select on public.message_templates for select to authenticated using ((select private.is_member(company_id)));
drop policy if exists message_templates_write on public.message_templates;
create policy message_templates_write on public.message_templates for all to authenticated
  using ((select private.has_perm(company_id, 'settings.manage')))
  with check ((select private.has_perm(company_id, 'settings.manage')));

create table if not exists public.message_log (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  channel text not null check (channel in ('whatsapp_link','whatsapp_api','email')),
  template_key text,
  to_address text not null check (char_length(to_address) <= 120),
  body text check (char_length(body) <= 4000),
  status text not null check (status in ('opened','sent','failed')),
  provider_message_id text,
  error text check (char_length(error) <= 1000),
  rental_id uuid,
  customer_id uuid,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists message_log_company_idx on public.message_log (company_id, created_at desc);
alter table public.message_log enable row level security;
drop policy if exists message_log_select on public.message_log;
create policy message_log_select on public.message_log for select to authenticated using ((select private.has_perm(company_id, 'rentals.view')));
drop policy if exists message_log_insert on public.message_log;
create policy message_log_insert on public.message_log for insert to authenticated
  with check ((select private.is_member(company_id)) and channel = 'whatsapp_link' and status = 'opened' and created_by = (select auth.uid()));

-- integration credentials live in the private schema (not exposed through the API). Secrets are write-only.
create table if not exists private.integration_credentials (
  company_id uuid not null references public.companies(id) on delete cascade,
  provider text not null check (provider in ('whatsapp_cloud','gps_webhook')),
  config jsonb not null default '{}'::jsonb,
  secret text,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (company_id, provider)
);
create unique index if not exists integration_gps_token_key on private.integration_credentials (secret) where provider = 'gps_webhook';

create or replace function public.set_integration(p_company uuid, p_provider text, p_config jsonb, p_secret text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_perm(p_company, 'settings.manage') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_provider not in ('whatsapp_cloud') then raise exception 'unknown provider'; end if;
  insert into private.integration_credentials (company_id, provider, config, secret, updated_by)
  values (p_company, p_provider, coalesce(p_config, '{}'::jsonb), nullif(p_secret, ''), (select auth.uid()))
  on conflict (company_id, provider) do update
    set config = excluded.config, secret = coalesce(excluded.secret, private.integration_credentials.secret),
        updated_at = now(), updated_by = excluded.updated_by;
end $$;

create or replace function public.remove_integration(p_company uuid, p_provider text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_perm(p_company, 'settings.manage') then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from private.integration_credentials where company_id = p_company and provider = p_provider;
end $$;

-- GPS webhook token: generated server-side, shown once to the owner
create or replace function public.rotate_gps_token(p_company uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare tok text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if not private.has_perm(p_company, 'settings.manage') then raise exception 'forbidden' using errcode = '42501'; end if;
  if not private.has_feature(p_company, 'gps') then raise exception 'feature not in plan' using errcode = '42501', hint = 'plan_feature'; end if;
  insert into private.integration_credentials (company_id, provider, secret, updated_by)
  values (p_company, 'gps_webhook', tok, (select auth.uid()))
  on conflict (company_id, provider) do update set secret = excluded.secret, updated_at = now(), updated_by = excluded.updated_by;
  return tok;
end $$;

create or replace function public.get_integrations(p_company uuid) returns table (provider text, config jsonb, configured boolean, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_perm(p_company, 'settings.manage') then raise exception 'forbidden' using errcode = '42501'; end if;
  return query select ic.provider, ic.config, ic.secret is not null, ic.updated_at
    from private.integration_credentials ic where ic.company_id = p_company;
end $$;

-- only the service role (edge functions) can read secrets
create or replace function public.integration_secret(p_company uuid, p_provider text) returns table (config jsonb, secret text)
language sql stable security definer set search_path = '' as $$
  select config, secret from private.integration_credentials where company_id = p_company and provider = p_provider
$$;
revoke execute on function public.integration_secret(uuid, text) from public, anon, authenticated;
grant execute on function public.integration_secret(uuid, text) to service_role;
revoke execute on function public.set_integration(uuid, text, jsonb, text) from public, anon;
revoke execute on function public.remove_integration(uuid, text) from public, anon;
revoke execute on function public.rotate_gps_token(uuid) from public, anon;
revoke execute on function public.get_integrations(uuid) from public, anon;
grant execute on function public.set_integration(uuid, text, jsonb, text), public.remove_integration(uuid, text),
                         public.rotate_gps_token(uuid), public.get_integrations(uuid) to authenticated;

-- ---------------------------------------------------------------- GPS
create table if not exists public.vehicle_locations (
  id bigint generated always as identity primary key,
  company_id uuid not null references public.companies(id) on delete cascade,
  car_id uuid not null,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  speed_kmh numeric(6,1) check (speed_kmh between 0 and 500),
  heading smallint check (heading between 0 and 360),
  recorded_at timestamptz not null,
  received_at timestamptz not null default now(),
  foreign key (car_id, company_id) references public.cars(id, company_id) on delete cascade
);
create index if not exists vehicle_locations_car_idx on public.vehicle_locations (car_id, recorded_at desc);
alter table public.vehicle_locations enable row level security;
drop policy if exists vehicle_locations_select on public.vehicle_locations;
create policy vehicle_locations_select on public.vehicle_locations for select to authenticated using ((select private.has_perm(company_id, 'vehicles.manage')) or (select private.has_perm(company_id, 'rentals.view')));

create table if not exists public.geofences (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  center_lat double precision not null check (center_lat between -90 and 90),
  center_lng double precision not null check (center_lng between -180 and 180),
  radius_m integer not null check (radius_m between 50 and 2000000),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.geofences enable row level security;
drop policy if exists geofences_select on public.geofences;
create policy geofences_select on public.geofences for select to authenticated using ((select private.is_member(company_id)));
drop policy if exists geofences_write on public.geofences;
create policy geofences_write on public.geofences for all to authenticated
  using ((select private.has_perm(company_id, 'settings.manage')))
  with check ((select private.has_perm(company_id, 'settings.manage')));

-- Webhook endpoint for GPS providers that can forward positions over HTTP:
-- POST {SUPABASE_URL}/rest/v1/rpc/gps_ingest with the anon key and the company's webhook token.
create or replace function public.gps_ingest(p_token text, p_device_id text, p_lat double precision, p_lng double precision,
                                             p_speed_kmh numeric default null, p_heading smallint default null,
                                             p_recorded_at timestamptz default null) returns boolean
language plpgsql security definer set search_path = '' as $$
declare cid uuid; car public.cars%rowtype; g record; dist double precision; ts timestamptz := coalesce(p_recorded_at, now());
begin
  select company_id into cid from private.integration_credentials where provider = 'gps_webhook' and secret = p_token;
  if cid is null then raise exception 'invalid token' using errcode = '28000'; end if;
  if not private.has_feature(cid, 'gps') or not private.is_active(cid) then raise exception 'feature not in plan' using errcode = '42501'; end if;
  select * into car from public.cars where company_id = cid and gps_device_id = p_device_id;
  if car.id is null then return false; end if;
  if ts > now() + interval '5 minutes' or ts < now() - interval '30 days' then raise exception 'invalid timestamp'; end if;
  insert into public.vehicle_locations (company_id, car_id, lat, lng, speed_kmh, heading, recorded_at)
  values (cid, car.id, p_lat, p_lng, p_speed_kmh, p_heading, ts);
  -- movement while the car should be parked
  if coalesce(p_speed_kmh, 0) > 10 and car.status in ('available','maintenance','out_of_service') then
    perform private.notify(cid, 'unauthorized_movement', 'critical', 'car', car.id,
      jsonb_build_object('car', car.name, 'plate', car.plate, 'speed', p_speed_kmh, 'lat', p_lat, 'lng', p_lng),
      'move:' || car.id || ':' || to_char(ts, 'YYYYMMDDHH24'), 'vehicles.manage', car.branch_id);
  end if;
  for g in select * from public.geofences where company_id = cid and active loop
    dist := 6371000 * 2 * asin(sqrt(power(sin(radians(p_lat - g.center_lat) / 2), 2)
              + cos(radians(g.center_lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - g.center_lng) / 2), 2)));
    if dist > g.radius_m then
      perform private.notify(cid, 'geofence_exit', 'high', 'car', car.id,
        jsonb_build_object('car', car.name, 'plate', car.plate, 'zone', g.name, 'lat', p_lat, 'lng', p_lng),
        'geo:' || car.id || ':' || g.id || ':' || to_char(ts, 'YYYYMMDD'), 'vehicles.manage', car.branch_id);
    end if;
  end loop;
  return true;
end $$;
revoke execute on function public.gps_ingest(text, text, double precision, double precision, numeric, smallint, timestamptz) from public;
grant execute on function public.gps_ingest(text, text, double precision, double precision, numeric, smallint, timestamptz) to anon, authenticated;

-- ---------------------------------------------------------------- online booking
create table if not exists public.booking_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  car_id uuid not null,
  branch_id uuid,
  pickup_at timestamptz not null,
  return_at timestamptz not null check (return_at > pickup_at),
  pickup_location text check (char_length(pickup_location) <= 200),
  return_location text check (char_length(return_location) <= 200),
  customer_name text not null check (char_length(customer_name) between 2 and 120),
  phone text not null check (char_length(phone) between 6 and 40),
  email text check (char_length(email) <= 120),
  message text check (char_length(message) <= 1000),
  status text not null default 'new' check (status in ('new','accepted','rejected','cancelled')),
  rental_id uuid,
  handled_by uuid references auth.users(id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (car_id, company_id) references public.cars(id, company_id) on delete cascade
);
create index if not exists booking_requests_company_idx on public.booking_requests (company_id, status, created_at desc);
create index if not exists booking_requests_phone_idx on public.booking_requests (company_id, phone, created_at desc);
alter table public.booking_requests enable row level security;
drop policy if exists booking_requests_select on public.booking_requests;
create policy booking_requests_select on public.booking_requests for select to authenticated
  using ((select private.has_perm(company_id, 'booking.manage')) or (select private.has_perm(company_id, 'rentals.view')));
drop policy if exists booking_requests_update on public.booking_requests;
create policy booking_requests_update on public.booking_requests for update to authenticated
  using ((select private.has_perm(company_id, 'booking.manage')))
  with check ((select private.has_perm(company_id, 'booking.manage')));

create or replace function private.booking_company(p_slug text) returns uuid
language sql stable security definer set search_path = '' as $$
  select c.id from public.companies c
   where c.slug = lower(p_slug) and c.booking_enabled and private.is_active(c.id) and private.has_feature(c.id, 'online_booking')
$$;

create or replace function public.public_company_profile(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare cid uuid := private.booking_company(p_slug); r jsonb;
begin
  if cid is null then return null; end if;
  select jsonb_build_object('name', c.name, 'logo_path', c.logo_path, 'phone', c.phone, 'address', c.address, 'email', c.email,
           'currency', c.currency, 'locale', c.locale, 'timezone', c.timezone,
           'min_lead_hours', coalesce((c.settings->>'booking_min_lead_hours')::int, 2),
           'branches', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'address', b.address) order by b.is_main desc, b.name)
                                 from public.branches b where b.company_id = c.id and b.active), '[]'::jsonb))
    into r from public.companies c where c.id = cid;
  return r;
end $$;

create or replace function private.car_free(p_car uuid, p_from timestamptz, p_to timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.rentals r
    where r.car_id = p_car and r.status in ('reserved','active') and r.pickup_at < p_to
      and (case when r.status = 'active' then greatest(r.return_due_at, now()) else r.return_due_at end) > p_from)
$$;

create or replace function public.public_available_cars(p_slug text, p_from timestamptz, p_to timestamptz)
returns table (id uuid, name text, brand text, model text, year integer, color text, transmission text, fuel_type text, seats smallint,
               photo_path text, hourly_rate numeric, daily_rate numeric, weekly_rate numeric, monthly_rate numeric, deposit numeric,
               km_per_day integer, branch_id uuid)
language plpgsql stable security definer set search_path = '' as $$
declare cid uuid := private.booking_company(p_slug);
begin
  if cid is null then return; end if;
  if p_to <= p_from or p_from < now() - interval '1 hour' or p_to - p_from > interval '365 days' then return; end if;
  return query select c.id, c.name, c.brand, c.model, c.year, c.color, c.transmission, c.fuel_type, c.seats, c.photo_path,
                      c.hourly_rate, c.daily_rate, c.weekly_rate, c.monthly_rate, c.deposit, c.km_per_day, c.branch_id
    from public.cars c
   where c.company_id = cid and c.public_listing and c.status not in ('sold','out_of_service')
     and private.car_free(c.id, p_from, p_to)
   order by c.daily_rate, c.name;
end $$;

create or replace function public.public_submit_booking(p_slug text, p_car uuid, p_from timestamptz, p_to timestamptz,
  p_pickup_location text, p_return_location text, p_name text, p_phone text, p_email text default null, p_message text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare cid uuid := private.booking_company(p_slug); car public.cars%rowtype; rid uuid; lead int;
begin
  if cid is null then raise exception 'booking not available' using errcode = 'P0002'; end if;
  select coalesce((settings->>'booking_min_lead_hours')::int, 2) into lead from public.companies where id = cid;
  if p_to <= p_from or p_from < now() + make_interval(hours => lead) or p_to - p_from > interval '365 days' then
    raise exception 'invalid dates' using errcode = '22023', hint = 'invalid_dates';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) < 2 or btrim(coalesce(p_phone, '')) !~ '^\+?[0-9 ()-]{6,40}$' then
    raise exception 'invalid contact details' using errcode = '22023', hint = 'invalid_contact';
  end if;
  if p_email is not null and p_email <> '' and p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid email' using errcode = '22023', hint = 'invalid_contact';
  end if;
  select * into car from public.cars c where c.id = p_car and c.company_id = cid and c.public_listing and c.status not in ('sold','out_of_service');
  if car.id is null or not private.car_free(car.id, p_from, p_to) then
    raise exception 'vehicle not available' using errcode = 'P0001', hint = 'booking_conflict';
  end if;
  -- simple abuse protection
  if (select count(*) from public.booking_requests where company_id = cid and phone = btrim(p_phone) and created_at > now() - interval '1 day') >= 5
     or (select count(*) from public.booking_requests where company_id = cid and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'too many requests, please call us' using errcode = 'P0001', hint = 'rate_limited';
  end if;
  insert into public.booking_requests (company_id, car_id, branch_id, pickup_at, return_at, pickup_location, return_location,
                                       customer_name, phone, email, message)
  values (cid, car.id, car.branch_id, p_from, p_to, nullif(btrim(p_pickup_location), ''), nullif(btrim(p_return_location), ''),
          btrim(p_name), btrim(p_phone), nullif(btrim(p_email), ''), nullif(btrim(p_message), ''))
  returning id into rid;
  perform private.notify(cid, 'booking_request', 'high', 'booking_request', rid,
    jsonb_build_object('customer', btrim(p_name), 'phone', btrim(p_phone), 'car', car.name, 'pickup', p_from, 'return', p_to),
    'breq:' || rid, 'rentals.view', car.branch_id);
  return rid;
end $$;
revoke execute on function public.public_company_profile(text), public.public_available_cars(text, timestamptz, timestamptz),
  public.public_submit_booking(text, uuid, timestamptz, timestamptz, text, text, text, text, text, text) from public;
grant execute on function public.public_company_profile(text), public.public_available_cars(text, timestamptz, timestamptz),
  public.public_submit_booking(text, uuid, timestamptz, timestamptz, text, text, text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------- default data per company
create or replace function private.seed_company_defaults(cid uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.seed_role_permissions(cid);
  if not exists (select 1 from public.branches where company_id = cid) then
    insert into public.branches (company_id, name, is_main, address, phone)
    select cid, case when c.locale = 'ar' then 'الفرع الرئيسي' else 'Main branch' end, true, c.address, c.phone
      from public.companies c where c.id = cid;
  end if;
  insert into public.maintenance_categories (company_id, key, name_ar, name_en, default_interval_km, default_interval_days, sort) values
    (cid, 'oil_change',   'تغيير زيت',         'Oil change',            5000,  180,  1),
    (cid, 'oil_filter',   'فلتر زيت',          'Oil filter',            5000,  180,  2),
    (cid, 'air_filter',   'فلتر هوا',          'Air filter',           15000,  365,  3),
    (cid, 'brakes',       'فرامل (تيل وديسك)', 'Brake pads & discs',   30000,  null, 4),
    (cid, 'tires',        'دواليب',            'Tires',                40000, 1460,  5),
    (cid, 'battery',      'بطارية',            'Battery',               null,  730,  6),
    (cid, 'engine',       'موتير',             'Engine',                null,  null, 7),
    (cid, 'transmission', 'فيتاس',             'Transmission',         60000,  null, 8),
    (cid, 'general_repair','تصليح عام',        'General repair',        null,  null, 9),
    (cid, 'other',        'غير ذلك',           'Other',                 null,  null, 99)
  on conflict (company_id, key) do nothing;
  insert into public.contract_templates (company_id, name, language, is_default, payment_terms, mileage_policy, fuel_policy, damage_policy, late_policy)
  select cid, 'Standard', 'en', true,
    'Rental charges are payable in advance. Any balance is due on return of the vehicle.',
    'The daily mileage allowance is stated in this contract. Extra kilometres are charged at the stated rate.',
    'The vehicle must be returned with the same fuel level as at pick-up, otherwise refuelling is charged.',
    'The renter is responsible for any damage not recorded at pick-up. The deposit may be used to cover damage.',
    'Late returns are charged according to the company''s late-return policy.'
  where not exists (select 1 from public.contract_templates where company_id = cid and language = 'en');
  insert into public.contract_templates (company_id, name, language, is_default, payment_terms, mileage_policy, fuel_policy, damage_policy, late_policy)
  select cid, 'العقد الأساسي', 'ar', true,
    'تُدفع قيمة الإيجار مسبقاً، ويُسدَّد أي مبلغ متبقٍّ عند إرجاع السيارة.',
    'عدد الكيلومترات المسموح بها يومياً محدد في هذا العقد، وتُحتسب الكيلومترات الإضافية حسب السعر المذكور.',
    'يجب إرجاع السيارة بنفس مستوى البنزين عند الاستلام، وإلا تُحتسب كلفة التعبئة.',
    'المستأجر مسؤول عن أي ضرر غير مسجَّل عند الاستلام، ويحق للشركة استعمال التأمين النقدي لتغطية الأضرار.',
    'يُحتسب التأخير في الإرجاع حسب سياسة الشركة للتأخير.'
  where not exists (select 1 from public.contract_templates where company_id = cid and language = 'ar');
  insert into public.message_templates (company_id, key, language, body) values
    (cid, 'booking_confirmation', 'en', 'Hello {customer}, your booking #{contract_no} for {car} is confirmed from {pickup} to {return}. Total: {total}. Thank you, {company}.'),
    (cid, 'booking_confirmation', 'ar', 'مرحباً {customer}، تم تأكيد حجزك رقم {contract_no} للسيارة {car} من {pickup} إلى {return}. المجموع: {total}. شكراً، {company}.'),
    (cid, 'contract_sent', 'en', 'Hello {customer}, here is your rental contract #{contract_no} for {car}. {company}'),
    (cid, 'contract_sent', 'ar', 'مرحباً {customer}، هذا عقد الإيجار رقم {contract_no} للسيارة {car}. {company}'),
    (cid, 'payment_receipt', 'en', 'Hello {customer}, we received {amount} for contract #{contract_no} (receipt #{receipt_no}). Remaining balance: {balance}. {company}'),
    (cid, 'payment_receipt', 'ar', 'مرحباً {customer}، استلمنا {amount} للعقد رقم {contract_no} (إيصال رقم {receipt_no}). المبلغ المتبقي: {balance}. {company}'),
    (cid, 'return_reminder', 'en', 'Hello {customer}, a reminder that {car} is due back on {return}. Thank you, {company}.'),
    (cid, 'return_reminder', 'ar', 'مرحباً {customer}، نذكّرك بأن موعد إرجاع السيارة {car} هو {return}. شكراً، {company}.'),
    (cid, 'overdue_notice', 'en', 'Hello {customer}, {car} was due back on {return} and is now overdue. Please contact us. {company}'),
    (cid, 'overdue_notice', 'ar', 'مرحباً {customer}، كان موعد إرجاع السيارة {car} في {return} وقد تأخرت. يرجى التواصل معنا. {company}'),
    (cid, 'payment_reminder', 'en', 'Hello {customer}, there is an outstanding balance of {balance} on contract #{contract_no}. {company}'),
    (cid, 'payment_reminder', 'ar', 'مرحباً {customer}، يوجد مبلغ متبقٍّ قدره {balance} على العقد رقم {contract_no}. {company}')
  on conflict (company_id, key, language) do nothing;
end $$;

create or replace function public.create_company(p_name text, p_currency text default '$', p_locale text default 'ar', p_display_name text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  cid uuid;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if (select count(*) from public.memberships m where m.user_id = uid and m.role = 'owner') >= 5 then
    raise exception 'too many companies' using errcode = 'P0001';
  end if;
  insert into public.companies (name, currency, locale)
  values (trim(p_name), coalesce(nullif(trim(p_currency), ''), '$'), coalesce(p_locale, 'ar'))
  returning id into cid;
  insert into public.memberships (company_id, user_id, role, display_name)
  values (cid, uid, 'owner', nullif(trim(p_display_name), ''));
  perform private.seed_company_defaults(cid);
  return cid;
end $$;

-- backfill existing companies
do $$ declare c record; begin
  for c in select id from public.companies loop
    perform private.seed_company_defaults(c.id);
    update public.cars set branch_id = (select id from public.branches b where b.company_id = c.id and b.is_main)
     where company_id = c.id and branch_id is null;
  end loop;
end $$;
