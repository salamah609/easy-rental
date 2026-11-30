-- Fleet: vehicle profile + status lifecycle, branch transfers, maintenance, insurance extensions, documents.

-- ---------------------------------------------------------------- cars
alter table public.cars
  add column if not exists brand text,
  add column if not exists model text,
  add column if not exists trim_level text,
  add column if not exists vin text,
  add column if not exists engine text,
  add column if not exists transmission text,
  add column if not exists fuel_type text,
  add column if not exists seats smallint,
  add column if not exists purchase_date date,
  add column if not exists purchase_price numeric(12,2),
  add column if not exists hourly_rate numeric(10,2),
  add column if not exists weekly_rate numeric(10,2),
  add column if not exists monthly_rate numeric(10,2),
  add column if not exists status text not null default 'available',
  add column if not exists sold_date date,
  add column if not exists sold_price numeric(12,2),
  add column if not exists depreciation_method text not null default 'straight_line',
  add column if not exists depreciation_rate numeric(5,2),       -- % per year (declining balance)
  add column if not exists useful_life_years numeric(4,1),        -- straight line
  add column if not exists salvage_value numeric(12,2),
  add column if not exists branch_id uuid,
  add column if not exists photo_path text,                      -- public-assets bucket (shown on booking page)
  add column if not exists public_listing boolean not null default true,
  add column if not exists qr_token uuid not null default gen_random_uuid(),
  add column if not exists gps_provider text,
  add column if not exists gps_device_id text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'cars_status_check') then
    alter table public.cars
      add constraint cars_status_check check (status in ('available','reserved','rented','maintenance','out_of_service','sold')),
      add constraint cars_transmission_check check (transmission is null or transmission in ('automatic','manual','cvt','other')),
      add constraint cars_fuel_type_check check (fuel_type is null or fuel_type in ('gasoline','diesel','hybrid','electric','lpg','other')),
      add constraint cars_depr_method_check check (depreciation_method in ('straight_line','declining_balance','none')),
      add constraint cars_money_check check (coalesce(purchase_price,0) >= 0 and coalesce(hourly_rate,0) >= 0 and coalesce(weekly_rate,0) >= 0
                                             and coalesce(monthly_rate,0) >= 0 and coalesce(salvage_value,0) >= 0 and coalesce(sold_price,0) >= 0),
      add constraint cars_depr_rate_check check (depreciation_rate is null or depreciation_rate between 0 and 100),
      add constraint cars_life_check check (useful_life_years is null or useful_life_years between 0.5 and 50),
      add constraint cars_seats_check check (seats is null or seats between 1 and 60),
      add constraint cars_text_len check (char_length(brand) <= 60 and char_length(model) <= 60 and char_length(trim_level) <= 60
                                          and char_length(vin) <= 40 and char_length(engine) <= 60 and char_length(photo_path) <= 300
                                          and char_length(gps_provider) <= 40 and char_length(gps_device_id) <= 100),
      add constraint cars_branch_fkey foreign key (branch_id, company_id) references public.branches(id, company_id) on delete set null (branch_id);
  end if;
end $$;
create unique index if not exists cars_qr_token_key on public.cars (qr_token);
create unique index if not exists cars_company_vin_key on public.cars (company_id, upper(vin)) where vin is not null and vin <> '';
create index if not exists cars_company_status_idx on public.cars (company_id, status);
create index if not exists cars_branch_idx on public.cars (branch_id);
update public.cars set status = 'maintenance' where maintenance and status = 'available';

drop trigger if exists cars_limit on public.cars;
create trigger cars_limit before insert on public.cars for each row execute function private.enforce_plan_limit('vehicles');

-- Keep the legacy "maintenance" boolean and the new status in sync (older app versions use the boolean).
create or replace function private.cars_status_sync() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.maintenance is distinct from old.maintenance and new.status is not distinct from old.status then
    new.status := case when new.maintenance then 'maintenance' else 'available' end;
  elsif tg_op = 'INSERT' and new.maintenance and new.status = 'available' then
    new.status := 'maintenance';
  end if;
  new.maintenance := new.status = 'maintenance';
  return new;
end $$;
drop trigger if exists cars_status_sync on public.cars;
create trigger cars_status_sync before insert or update on public.cars for each row execute function private.cars_status_sync();

-- ---------------------------------------------------------------- transfers between branches
create table if not exists public.vehicle_transfers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  car_id uuid not null,
  from_branch_id uuid,
  to_branch_id uuid not null,
  transferred_at timestamptz not null default now(),
  odometer_km integer check (odometer_km between 0 and 5000000),
  note text check (char_length(note) <= 500),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (car_id, company_id) references public.cars(id, company_id) on delete cascade,
  foreign key (to_branch_id, company_id) references public.branches(id, company_id),
  foreign key (from_branch_id, company_id) references public.branches(id, company_id) on delete set null (from_branch_id)
);
create index if not exists vehicle_transfers_car_idx on public.vehicle_transfers (car_id, company_id);
create index if not exists vehicle_transfers_company_idx on public.vehicle_transfers (company_id, transferred_at desc);
alter table public.vehicle_transfers enable row level security;

create or replace function private.apply_transfer() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select branch_id into new.from_branch_id from public.cars where id = new.car_id and company_id = new.company_id;
  update public.cars set branch_id = new.to_branch_id,
         odometer_km = greatest(coalesce(odometer_km, 0), coalesce(new.odometer_km, 0))
   where id = new.car_id and company_id = new.company_id;
  return new;
end $$;
drop trigger if exists vehicle_transfers_apply on public.vehicle_transfers;
create trigger vehicle_transfers_apply before insert on public.vehicle_transfers for each row execute function private.apply_transfer();

-- ---------------------------------------------------------------- maintenance
create table if not exists public.maintenance_categories (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  key text not null check (key ~ '^[a-z0-9_]{2,40}$'),
  name_ar text not null check (char_length(name_ar) between 1 and 80),
  name_en text not null check (char_length(name_en) between 1 and 80),
  default_interval_km integer check (default_interval_km between 1 and 1000000),
  default_interval_days integer check (default_interval_days between 1 and 3650),
  active boolean not null default true,
  sort smallint not null default 100,
  created_at timestamptz not null default now(),
  unique (company_id, key),
  unique (id, company_id)
);
alter table public.maintenance_categories enable row level security;

create table if not exists public.maintenance_records (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  car_id uuid not null,
  category_id uuid not null,
  description text check (char_length(description) <= 1000),
  service_date date not null default current_date,
  odometer_km integer check (odometer_km between 0 and 5000000),
  cost numeric(12,2) not null default 0 check (cost >= 0),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  exchange_rate numeric(14,4) not null default 1 check (exchange_rate > 0),
  payment_method text not null default 'cash' check (payment_method in ('cash','bank','card','cheque','other','unpaid')),
  garage text check (char_length(garage) <= 120),
  invoice_path text check (char_length(invoice_path) <= 300),
  next_due_date date,
  next_due_km integer check (next_due_km between 0 and 5000000),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (car_id, company_id) references public.cars(id, company_id) on delete cascade,
  foreign key (category_id, company_id) references public.maintenance_categories(id, company_id),
  unique (id, company_id)
);
create index if not exists maintenance_records_car_idx on public.maintenance_records (car_id, service_date desc);
create index if not exists maintenance_records_company_idx on public.maintenance_records (company_id, service_date desc);
create index if not exists maintenance_records_category_idx on public.maintenance_records (category_id);
alter table public.maintenance_records enable row level security;

-- One schedule per car and category; configurable intervals; next due values maintained by trigger.
create table if not exists public.maintenance_schedules (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  car_id uuid not null,
  category_id uuid not null,
  interval_km integer check (interval_km between 1 and 1000000),
  interval_days integer check (interval_days between 1 and 3650),
  last_service_date date,
  last_service_km integer,
  next_due_date date,
  next_due_km integer,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (car_id, category_id),
  foreign key (car_id, company_id) references public.cars(id, company_id) on delete cascade,
  foreign key (category_id, company_id) references public.maintenance_categories(id, company_id) on delete cascade
);
create index if not exists maintenance_schedules_company_idx on public.maintenance_schedules (company_id);
alter table public.maintenance_schedules enable row level security;

-- recompute next due from interval when the schedule itself changes
create or replace function private.schedule_compute() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.interval_km is distinct from old.interval_km or new.interval_days is distinct from old.interval_days
     or new.last_service_date is distinct from old.last_service_date or new.last_service_km is distinct from old.last_service_km then
    if new.interval_days is not null and new.last_service_date is not null then
      new.next_due_date := new.last_service_date + new.interval_days;
    end if;
    if new.interval_km is not null and new.last_service_km is not null then
      new.next_due_km := new.last_service_km + new.interval_km;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists maintenance_schedules_compute on public.maintenance_schedules;
create trigger maintenance_schedules_compute before insert or update on public.maintenance_schedules
  for each row execute function private.schedule_compute();

-- A new service record updates the schedule (creating it from category defaults if needed),
-- the car odometer, and the legacy next oil-change km.
create or replace function private.maintenance_after_record() returns trigger
language plpgsql security definer set search_path = '' as $$
declare cat public.maintenance_categories%rowtype; sch public.maintenance_schedules%rowtype;
begin
  select * into cat from public.maintenance_categories where id = new.category_id;
  select * into sch from public.maintenance_schedules where car_id = new.car_id and category_id = new.category_id;
  -- only move the schedule forward if this is the latest service for that category
  if sch.id is null or sch.last_service_date is null or new.service_date >= sch.last_service_date then
    insert into public.maintenance_schedules (company_id, car_id, category_id, interval_km, interval_days, last_service_date, last_service_km)
    values (new.company_id, new.car_id, new.category_id, cat.default_interval_km, cat.default_interval_days, new.service_date, new.odometer_km)
    on conflict (car_id, category_id) do update
      set last_service_date = excluded.last_service_date,
          last_service_km = coalesce(excluded.last_service_km, public.maintenance_schedules.last_service_km);
    -- explicit "next due" values on the record override the interval calculation
    update public.maintenance_schedules
       set next_due_date = coalesce(new.next_due_date, next_due_date),
           next_due_km = coalesce(new.next_due_km, next_due_km)
     where car_id = new.car_id and category_id = new.category_id;
  end if;
  if new.odometer_km is not null then
    update public.cars set odometer_km = greatest(coalesce(odometer_km, 0), new.odometer_km)
     where id = new.car_id and company_id = new.company_id;
  end if;
  if cat.key = 'oil_change' then
    update public.cars c set next_service_km = s.next_due_km
      from public.maintenance_schedules s
     where s.car_id = new.car_id and s.category_id = new.category_id and c.id = new.car_id and s.next_due_km is not null;
  end if;
  return null;
end $$;
drop trigger if exists maintenance_records_after on public.maintenance_records;
create trigger maintenance_records_after after insert or update of service_date, odometer_km, next_due_date, next_due_km, category_id
  on public.maintenance_records for each row execute function private.maintenance_after_record();

-- ---------------------------------------------------------------- insurance
alter table public.car_insurances
  add column if not exists payment_date date,
  add column if not exists currency text not null default 'USD',
  add column if not exists exchange_rate numeric(14,4) not null default 1,
  add column if not exists payment_method text not null default 'cash',
  add column if not exists document_path text,
  add column if not exists created_by uuid default auth.uid();
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'car_insurances_currency_check') then
    alter table public.car_insurances
      add constraint car_insurances_currency_check check (currency ~ '^[A-Z]{3}$'),
      add constraint car_insurances_rate_check check (exchange_rate > 0),
      add constraint car_insurances_method_check check (payment_method in ('cash','bank','card','cheque','other','unpaid')),
      add constraint car_insurances_doc_len check (char_length(document_path) <= 300);
  end if;
end $$;

-- ---------------------------------------------------------------- documents (generic attachments)
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  entity_type text not null check (entity_type in ('car','customer','rental','insurance','maintenance','expense','inspection','company')),
  entity_id uuid not null,
  kind text not null default 'other' check (kind in ('photo','registration','id_card','passport','license','invoice','policy','contract','receipt','other')),
  path text not null check (char_length(path) <= 300),
  file_name text check (char_length(file_name) <= 200),
  mime text check (char_length(mime) <= 100),
  size_bytes integer check (size_bytes between 0 and 20000000),
  uploaded_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists documents_entity_idx on public.documents (company_id, entity_type, entity_id);
alter table public.documents enable row level security;

-- storage buckets: private documents, and public assets (logos + vehicle photos for the booking page)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 15728640, array['image/jpeg','image/png','image/webp','image/heic','application/pdf']),
       ('public-assets', 'public-assets', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

drop policy if exists documents_obj_select on storage.objects;
create policy documents_obj_select on storage.objects for select to authenticated
  using (bucket_id = 'documents' and (select private.is_member(((storage.foldername(name))[1])::uuid)));
drop policy if exists documents_obj_insert on storage.objects;
create policy documents_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and (select private.is_member(((storage.foldername(name))[1])::uuid))
              and (select private.is_active(((storage.foldername(name))[1])::uuid)));
drop policy if exists documents_obj_delete on storage.objects;
create policy documents_obj_delete on storage.objects for delete to authenticated
  using (bucket_id = 'documents' and (owner_id = (select auth.uid())::text or (select private.is_owner(((storage.foldername(name))[1])::uuid))));

drop policy if exists public_assets_insert on storage.objects;
create policy public_assets_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'public-assets' and ((select private.has_perm(((storage.foldername(name))[1])::uuid, 'vehicles.manage'))
              or (select private.has_perm(((storage.foldername(name))[1])::uuid, 'settings.manage')))
              and (select private.is_active(((storage.foldername(name))[1])::uuid)));
drop policy if exists public_assets_delete on storage.objects;
create policy public_assets_delete on storage.objects for delete to authenticated
  using (bucket_id = 'public-assets' and ((select private.has_perm(((storage.foldername(name))[1])::uuid, 'vehicles.manage'))
              or (select private.has_perm(((storage.foldername(name))[1])::uuid, 'settings.manage'))));

-- ---------------------------------------------------------------- policies (permission based)
drop policy if exists cars_select on public.cars;
create policy cars_select on public.cars for select to authenticated
  using ((select private.is_member(company_id)) and (select private.in_branch(company_id, branch_id)));
drop policy if exists cars_insert on public.cars;
create policy cars_insert on public.cars for insert to authenticated
  with check ((select private.has_perm(company_id, 'vehicles.manage')) and (select private.is_active(company_id)));
drop policy if exists cars_update on public.cars;
create policy cars_update on public.cars for update to authenticated
  using ((select private.has_perm(company_id, 'vehicles.manage')))
  with check ((select private.has_perm(company_id, 'vehicles.manage')) and (select private.is_active(company_id)));
drop policy if exists cars_delete on public.cars;
create policy cars_delete on public.cars for delete to authenticated using ((select private.has_perm(company_id, 'vehicles.delete')));

-- status-only change for roles with vehicles.status (e.g. maintenance staff)
create or replace function public.set_car_status(p_car uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare cid uuid;
begin
  select company_id into cid from public.cars where id = p_car;
  if cid is null or not (private.has_perm(cid, 'vehicles.status') or private.has_perm(cid, 'vehicles.manage')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.is_active(cid) then raise exception 'subscription inactive' using errcode = '42501'; end if;
  if p_status not in ('available','maintenance','out_of_service','sold') then raise exception 'invalid status'; end if;
  if p_status <> 'available' and exists (select 1 from public.rentals where car_id = p_car and returned_at is null and coalesce(status,'active') = 'active') then
    raise exception 'car is currently rented' using errcode = 'P0001';
  end if;
  update public.cars set status = p_status where id = p_car;
end $$;
revoke execute on function public.set_car_status(uuid, text) from public, anon;
grant execute on function public.set_car_status(uuid, text) to authenticated;

drop policy if exists car_insurances_insert on public.car_insurances;
create policy car_insurances_insert on public.car_insurances for insert to authenticated
  with check ((select private.has_perm(company_id, 'insurance.manage')) and (select private.is_active(company_id)));
drop policy if exists car_insurances_update on public.car_insurances;
create policy car_insurances_update on public.car_insurances for update to authenticated
  using ((select private.has_perm(company_id, 'insurance.manage')))
  with check ((select private.has_perm(company_id, 'insurance.manage')) and (select private.is_active(company_id)));
drop policy if exists car_insurances_delete on public.car_insurances;
create policy car_insurances_delete on public.car_insurances for delete to authenticated using ((select private.has_perm(company_id, 'insurance.manage')));

drop policy if exists vehicle_transfers_select on public.vehicle_transfers;
create policy vehicle_transfers_select on public.vehicle_transfers for select to authenticated using ((select private.is_member(company_id)));
drop policy if exists vehicle_transfers_insert on public.vehicle_transfers;
create policy vehicle_transfers_insert on public.vehicle_transfers for insert to authenticated
  with check (((select private.has_perm(company_id, 'vehicles.manage')) or (select private.has_perm(company_id, 'branches.manage')))
              and (select private.is_active(company_id)) and created_by = (select auth.uid()));

drop policy if exists maintenance_categories_select on public.maintenance_categories;
create policy maintenance_categories_select on public.maintenance_categories for select to authenticated using ((select private.is_member(company_id)));
drop policy if exists maintenance_categories_write on public.maintenance_categories;
create policy maintenance_categories_write on public.maintenance_categories for all to authenticated
  using ((select private.has_perm(company_id, 'maintenance.manage')))
  with check ((select private.has_perm(company_id, 'maintenance.manage')) and (select private.is_active(company_id)));

drop policy if exists maintenance_records_select on public.maintenance_records;
create policy maintenance_records_select on public.maintenance_records for select to authenticated using ((select private.is_member(company_id)));
drop policy if exists maintenance_records_insert on public.maintenance_records;
create policy maintenance_records_insert on public.maintenance_records for insert to authenticated
  with check ((select private.has_perm(company_id, 'maintenance.manage')) and (select private.is_active(company_id)));
drop policy if exists maintenance_records_update on public.maintenance_records;
create policy maintenance_records_update on public.maintenance_records for update to authenticated
  using ((select private.has_perm(company_id, 'maintenance.manage')))
  with check ((select private.has_perm(company_id, 'maintenance.manage')) and (select private.is_active(company_id)));
drop policy if exists maintenance_records_delete on public.maintenance_records;
create policy maintenance_records_delete on public.maintenance_records for delete to authenticated
  using ((select private.has_perm(company_id, 'finance.manage')) or (select private.is_owner(company_id)));

drop policy if exists maintenance_schedules_select on public.maintenance_schedules;
create policy maintenance_schedules_select on public.maintenance_schedules for select to authenticated using ((select private.is_member(company_id)));
drop policy if exists maintenance_schedules_write on public.maintenance_schedules;
create policy maintenance_schedules_write on public.maintenance_schedules for all to authenticated
  using ((select private.has_perm(company_id, 'maintenance.manage')))
  with check ((select private.has_perm(company_id, 'maintenance.manage')) and (select private.is_active(company_id)));

drop policy if exists documents_select on public.documents;
create policy documents_select on public.documents for select to authenticated using ((select private.is_member(company_id)));
drop policy if exists documents_insert on public.documents;
create policy documents_insert on public.documents for insert to authenticated
  with check ((select private.is_member(company_id)) and (select private.is_active(company_id))
              and uploaded_by = (select auth.uid()) and path like company_id::text || '/%');
drop policy if exists documents_delete on public.documents;
create policy documents_delete on public.documents for delete to authenticated
  using (uploaded_by = (select auth.uid()) or (select private.is_owner(company_id)));
