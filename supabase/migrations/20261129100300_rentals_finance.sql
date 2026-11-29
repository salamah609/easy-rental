-- Reservations & rentals, payments ledger, expenses ledger, customers CRM, inspections, contracts.
-- Backward compatible with the previous app version (date-only rentals with advance_paid).

-- ---------------------------------------------------------------- customers
alter table public.customers
  add column if not exists email text,
  add column if not exists nationality text,
  add column if not exists address text,
  add column if not exists date_of_birth date,
  add column if not exists id_expiry date,
  add column if not exists license_expiry date,
  add column if not exists license_country text,
  add column if not exists blacklisted boolean not null default false,
  add column if not exists blacklist_reason text,
  add column if not exists created_by uuid default auth.uid();
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'customers_extra_len') then
    alter table public.customers add constraint customers_extra_len check (
      char_length(email) <= 120 and char_length(nationality) <= 60 and char_length(address) <= 200
      and char_length(license_country) <= 60 and char_length(blacklist_reason) <= 500);
  end if;
end $$;
-- duplicate protection: same ID/passport or licence number twice in one company is rejected
create unique index if not exists customers_company_idno_key on public.customers (company_id, upper(btrim(id_number)))
  where id_number is not null and btrim(id_number) <> '';
create unique index if not exists customers_company_license_key on public.customers (company_id, upper(btrim(license_no)))
  where license_no is not null and btrim(license_no) <> '';
create index if not exists customers_company_phone_idx on public.customers (company_id, phone);

drop policy if exists customers_select on public.customers;
create policy customers_select on public.customers for select to authenticated using ((select private.has_perm(company_id, 'customers.view')));
drop policy if exists customers_insert on public.customers;
create policy customers_insert on public.customers for insert to authenticated
  with check (((select private.has_perm(company_id, 'customers.manage')) or (select private.has_perm(company_id, 'rentals.create')))
              and (select private.is_active(company_id)));
drop policy if exists customers_update on public.customers;
create policy customers_update on public.customers for update to authenticated
  using ((select private.has_perm(company_id, 'customers.manage')))
  with check ((select private.has_perm(company_id, 'customers.manage')) and (select private.is_active(company_id)));
drop policy if exists customers_delete on public.customers;
create policy customers_delete on public.customers for delete to authenticated using ((select private.has_perm(company_id, 'customers.delete')));

-- ---------------------------------------------------------------- rentals: reservation lifecycle
alter table public.companies add column if not exists next_receipt_no integer not null default 1;

alter table public.rentals
  add column if not exists status text not null default 'active',
  add column if not exists pickup_at timestamptz,
  add column if not exists return_due_at timestamptz,
  add column if not exists actual_return_at timestamptz,
  add column if not exists pickup_location text,
  add column if not exists return_location text,
  add column if not exists branch_id uuid,
  add column if not exists return_branch_id uuid,
  add column if not exists pricing_mode text not null default 'daily',
  add column if not exists unit_rate numeric(12,2),
  add column if not exists units numeric(10,2),
  add column if not exists rental_amount numeric(12,2),
  add column if not exists discount numeric(12,2) not null default 0,
  add column if not exists late_fee numeric(12,2) not null default 0,
  add column if not exists charges jsonb not null default '[]'::jsonb,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancel_reason text,
  add column if not exists extensions jsonb not null default '[]'::jsonb,
  add column if not exists source text not null default 'office',
  add column if not exists paid_total numeric(12,2) not null default 0,
  add column if not exists deposit_held numeric(12,2) not null default 0,
  add column if not exists contract_language text;

update public.rentals r set
  status = case when r.returned_at is not null then 'returned' else 'active' end,
  pickup_at = coalesce(r.pickup_at, (r.start_date + time '10:00') at time zone c.timezone),
  return_due_at = coalesce(r.return_due_at, (r.due_date + time '10:00') at time zone c.timezone),
  actual_return_at = case when r.returned_at is not null then coalesce(r.actual_return_at, (r.returned_at + time '12:00') at time zone c.timezone) end,
  unit_rate = coalesce(r.unit_rate, r.daily_rate),
  units = coalesce(r.units, greatest(1, r.due_date - r.start_date)),
  rental_amount = coalesce(r.rental_amount, greatest(1, r.due_date - r.start_date) * r.daily_rate)
from public.companies c where c.id = r.company_id and r.pickup_at is null;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'rentals_status_check') then
    alter table public.rentals
      add constraint rentals_status_check check (status in ('reserved','active','returned','cancelled')),
      add constraint rentals_pricing_mode_check check (pricing_mode in ('hourly','daily','weekly','monthly','custom')),
      add constraint rentals_times_check check (return_due_at > pickup_at),
      add constraint rentals_money2_check check (discount >= 0 and late_fee >= 0 and coalesce(unit_rate,0) >= 0
                                                 and coalesce(units,0) >= 0 and coalesce(rental_amount,0) >= 0),
      add constraint rentals_text2_len check (char_length(pickup_location) <= 200 and char_length(return_location) <= 200
                                              and char_length(cancel_reason) <= 500),
      add constraint rentals_source_check check (source in ('office','online','phone','whatsapp','other')),
      add constraint rentals_charges_check check (jsonb_typeof(charges) = 'array' and jsonb_array_length(charges) <= 30),
      add constraint rentals_extensions_check check (jsonb_typeof(extensions) = 'array' and jsonb_array_length(extensions) <= 100),
      add constraint rentals_lang_check check (contract_language is null or contract_language in ('ar','en')),
      add constraint rentals_id_company_key unique (id, company_id),
      add constraint rentals_branch_fkey foreign key (branch_id, company_id) references public.branches(id, company_id) on delete set null (branch_id),
      add constraint rentals_return_branch_fkey foreign key (return_branch_id, company_id) references public.branches(id, company_id) on delete set null (return_branch_id);
  end if;
end $$;

-- Normalize timestamps <-> legacy date columns, status transitions, and availability checks.
create or replace function private.rentals_normalize() returns trigger
language plpgsql security definer set search_path = '' as $$
declare tz text; car public.cars%rowtype; conflict_no integer;
begin
  select coalesce(timezone, 'Asia/Beirut') into tz from public.companies where id = new.company_id;
  -- legacy clients only send dates
  if tg_op = 'UPDATE' then
    if new.start_date is distinct from old.start_date and new.pickup_at is not distinct from old.pickup_at then
      new.pickup_at := (new.start_date + (old.pickup_at at time zone tz)::time) at time zone tz;
    end if;
    if new.due_date is distinct from old.due_date and new.return_due_at is not distinct from old.return_due_at then
      new.return_due_at := (new.due_date + (old.return_due_at at time zone tz)::time) at time zone tz;
    end if;
    -- legacy return: sets returned_at only
    if new.returned_at is not null and old.returned_at is null and new.status = old.status and new.status = 'active' then
      new.status := 'returned';
    end if;
  end if;
  if new.pickup_at is null then new.pickup_at := (new.start_date + time '10:00') at time zone tz; end if;
  if new.return_due_at is null then new.return_due_at := (new.due_date + (new.pickup_at at time zone tz)::time) at time zone tz; end if;
  if new.return_due_at <= new.pickup_at then
    raise exception 'return time must be after pick-up time' using errcode = '23514';
  end if;
  new.start_date := (new.pickup_at at time zone tz)::date;
  new.due_date := (new.return_due_at at time zone tz)::date;

  if new.status = 'returned' then
    if new.actual_return_at is null then
      new.actual_return_at := case when new.returned_at is not null and new.returned_at <> (now() at time zone tz)::date
                                   then (new.returned_at + time '12:00') at time zone tz else now() end;
    end if;
    new.returned_at := (new.actual_return_at at time zone tz)::date;
    if new.returned_at < new.start_date then new.returned_at := new.start_date; end if;
  elsif new.status in ('reserved', 'cancelled') then
    new.returned_at := null; new.actual_return_at := null;
  end if;
  if new.status = 'cancelled' and new.cancelled_at is null then new.cancelled_at := now(); end if;
  if new.unit_rate is null then new.unit_rate := new.daily_rate; end if;

  -- availability: only when the booking occupies the car
  if new.status in ('reserved', 'active') and (tg_op = 'INSERT' or new.status is distinct from old.status
      or new.pickup_at is distinct from old.pickup_at or new.return_due_at is distinct from old.return_due_at or new.car_id is distinct from old.car_id) then
    select * into car from public.cars where id = new.car_id and company_id = new.company_id;
    if car.status in ('sold', 'out_of_service') then
      raise exception 'vehicle is not available (%)', car.status using errcode = 'P0001', hint = 'vehicle_unavailable';
    end if;
    if new.status = 'active' and car.status = 'maintenance' and (tg_op = 'INSERT' or old.status <> 'active') then
      raise exception 'vehicle is in maintenance' using errcode = 'P0001', hint = 'vehicle_unavailable';
    end if;
    select r.contract_no into conflict_no from public.rentals r
     where r.car_id = new.car_id and r.id <> new.id and r.status in ('reserved', 'active')
       and r.pickup_at < new.return_due_at
       and (case when r.status = 'active' then greatest(r.return_due_at, now()) else r.return_due_at end) > new.pickup_at
     limit 1;
    if found then
      raise exception 'vehicle already booked for these dates (contract #%)', conflict_no using errcode = 'P0001', hint = 'booking_conflict';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists rentals_normalize on public.rentals;
create trigger rentals_normalize before insert or update on public.rentals for each row execute function private.rentals_normalize();

alter table public.rentals alter column pickup_at set not null, alter column return_due_at set not null;

-- one active rental per car; no overlapping reservations (race-safe guard behind the trigger check)
drop index if exists public.rentals_one_open_per_car;
create unique index if not exists rentals_one_active_per_car on public.rentals (car_id) where status = 'active';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'rentals_no_overlap') then
    alter table public.rentals add constraint rentals_no_overlap exclude using gist
      (car_id with =, tstzrange(pickup_at, return_due_at, '[)') with &&) where (status in ('reserved', 'active'));
  end if;
end $$;
create index if not exists rentals_company_status_idx on public.rentals (company_id, status, pickup_at);
create index if not exists rentals_company_return_due_idx on public.rentals (company_id, return_due_at) where status = 'active';
create index if not exists rentals_branch_idx on public.rentals (branch_id);

-- automatic vehicle status from bookings (manual statuses maintenance / out_of_service / sold are kept)
create or replace function private.car_auto_status(p_car uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from public.rentals where car_id = p_car and status = 'active') then 'rented'
    when exists (select 1 from public.rentals where car_id = p_car and status = 'reserved' and pickup_at <= now() + interval '24 hours') then 'reserved'
    else 'available' end
$$;
create or replace function private.refresh_car_status(p_car uuid) returns void
language sql security definer set search_path = '' as $$
  update public.cars set status = private.car_auto_status(id)
   where id = p_car and status in ('available', 'reserved', 'rented') and status <> private.car_auto_status(id)
$$;

create or replace function private.sync_car_from_rental() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'active' and (tg_op = 'INSERT' or old.status <> 'active') then
    update public.cars c
       set odometer_km = case when new.out_km is null then c.odometer_km else greatest(coalesce(c.odometer_km, 0), new.out_km) end,
           fuel_level = coalesce(new.out_fuel, c.fuel_level)
     where c.id = new.car_id and c.company_id = new.company_id;
  elsif tg_op = 'UPDATE' and new.status = 'returned' and old.status <> 'returned' then
    update public.cars c
       set odometer_km = case when new.in_km is null then c.odometer_km else greatest(coalesce(c.odometer_km, 0), new.in_km) end,
           fuel_level = coalesce(new.in_fuel, c.fuel_level),
           damages = case when jsonb_array_length(new.in_damages) > 0 then new.in_damages else c.damages end,
           branch_id = coalesce(new.return_branch_id, c.branch_id)
     where c.id = new.car_id and c.company_id = new.company_id;
  end if;
  perform private.refresh_car_status(new.car_id);
  if tg_op = 'UPDATE' and old.car_id <> new.car_id then perform private.refresh_car_status(old.car_id); end if;
  return null;
end $$;
drop trigger if exists rentals_sync_car on public.rentals;
create trigger rentals_sync_car after insert or update on public.rentals for each row execute function private.sync_car_from_rental();

create or replace function private.rentals_after_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin perform private.refresh_car_status(old.car_id); return null; end $$;
drop trigger if exists rentals_after_delete on public.rentals;
create trigger rentals_after_delete after delete on public.rentals for each row execute function private.rentals_after_delete();

drop policy if exists rentals_select on public.rentals;
create policy rentals_select on public.rentals for select to authenticated
  using ((select private.has_perm(company_id, 'rentals.view')) and (select private.in_branch(company_id, branch_id)));
drop policy if exists rentals_insert on public.rentals;
create policy rentals_insert on public.rentals for insert to authenticated
  with check ((select private.has_perm(company_id, 'rentals.create')) and (select private.is_active(company_id))
              and created_by = (select auth.uid()));
drop policy if exists rentals_update on public.rentals;
create policy rentals_update on public.rentals for update to authenticated
  using ((select private.has_perm(company_id, 'rentals.manage')) and (select private.in_branch(company_id, branch_id)))
  with check ((select private.has_perm(company_id, 'rentals.manage')) and (select private.is_active(company_id)));
drop policy if exists rentals_delete on public.rentals;
create policy rentals_delete on public.rentals for delete to authenticated using ((select private.has_perm(company_id, 'rentals.delete')));

-- ---------------------------------------------------------------- payments ledger
-- kinds: payment (customer pays rental), refund (money back), deposit_in (security deposit received),
--        deposit_out (deposit returned), deposit_applied (deposit used to pay the rental: not new cash)
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid,
  rental_id uuid,
  customer_id uuid,
  kind text not null check (kind in ('payment','refund','deposit_in','deposit_out','deposit_applied')),
  method text not null default 'cash' check (method in ('cash','bank','card','cheque','other')),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  amount numeric(14,2) not null check (amount > 0),
  exchange_rate numeric(14,4) not null default 1 check (exchange_rate > 0),
  amount_base numeric(14,2) generated always as (round(amount / exchange_rate, 2)) stored,
  paid_at timestamptz not null default now(),
  receipt_no integer,
  reference text check (char_length(reference) <= 120),
  note text check (char_length(note) <= 500),
  voided_at timestamptz,
  voided_by uuid references auth.users(id) on delete set null,
  void_reason text check (char_length(void_reason) <= 500),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (rental_id, company_id) references public.rentals(id, company_id) on delete no action,
  foreign key (customer_id, company_id) references public.customers(id, company_id) on delete set null (customer_id),
  foreign key (branch_id, company_id) references public.branches(id, company_id) on delete set null (branch_id)
);
create index if not exists payments_rental_idx on public.payments (rental_id);
create index if not exists payments_customer_idx on public.payments (customer_id);
create index if not exists payments_company_date_idx on public.payments (company_id, paid_at desc);
create unique index if not exists payments_receipt_no_key on public.payments (company_id, receipt_no) where receipt_no is not null;
alter table public.payments enable row level security;

create or replace function private.payments_before() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.receipt_no is null then
      update public.companies set next_receipt_no = next_receipt_no + 1 where id = new.company_id
      returning next_receipt_no - 1 into new.receipt_no;
    end if;
    if new.rental_id is not null then
      select coalesce(new.customer_id, r.customer_id), coalesce(new.branch_id, r.branch_id)
        into new.customer_id, new.branch_id from public.rentals r where r.id = new.rental_id;
    end if;
    if new.kind in ('deposit_out', 'deposit_applied') and new.rental_id is null then
      raise exception 'deposit movements must be linked to a rental' using errcode = '23514';
    end if;
    return new;
  end if;
  -- payments are immutable: only voiding (once) is allowed, and only by authorized users (RLS)
  if old.voided_at is not null then raise exception 'payment already voided' using errcode = '42501'; end if;
  if (new.kind, new.method, new.currency, new.amount, new.exchange_rate, new.paid_at, new.rental_id, new.company_id)
     is distinct from (old.kind, old.method, old.currency, old.amount, old.exchange_rate, old.paid_at, old.rental_id, old.company_id) then
    raise exception 'payments cannot be modified; void and re-enter instead' using errcode = '42501';
  end if;
  if new.voided_at is not null then
    new.voided_by := (select auth.uid());
    if coalesce(btrim(new.void_reason), '') = '' then raise exception 'a reason is required to void a payment' using errcode = '23514'; end if;
  end if;
  return new;
end $$;
drop trigger if exists payments_before on public.payments;
create trigger payments_before before insert or update on public.payments for each row execute function private.payments_before();

-- keep rentals.paid_total / deposit_held in sync (base currency)
create or replace function private.rental_recalc_paid(p_rental uuid) returns void
language sql security definer set search_path = '' as $$
  update public.rentals r set
    paid_total = coalesce((select sum(case p.kind when 'payment' then p.amount_base when 'refund' then -p.amount_base
                                               when 'deposit_applied' then p.amount_base else 0 end)
                           from public.payments p where p.rental_id = r.id and p.voided_at is null), 0),
    deposit_held = coalesce((select sum(case p.kind when 'deposit_in' then p.amount_base when 'deposit_out' then -p.amount_base
                                                 when 'deposit_applied' then -p.amount_base else 0 end)
                             from public.payments p where p.rental_id = r.id and p.voided_at is null), 0)
  where r.id = p_rental
$$;
create or replace function private.payments_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' and old.rental_id is not null then perform private.rental_recalc_paid(old.rental_id); end if;
  if tg_op <> 'DELETE' and new.rental_id is not null then perform private.rental_recalc_paid(new.rental_id); end if;
  return null;
end $$;
drop trigger if exists payments_after on public.payments;
create trigger payments_after after insert or update or delete on public.payments for each row execute function private.payments_after();

-- legacy clients record the advance on the rental row: mirror it into the ledger once
create or replace function private.rentals_legacy_advance() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.advance_paid > 0 then
    insert into public.payments (company_id, rental_id, customer_id, kind, method, amount, note, created_by, paid_at)
    values (new.company_id, new.id, new.customer_id, 'payment', 'cash', new.advance_paid, 'advance', new.created_by, new.created_at);
  end if;
  return null;
end $$;
drop trigger if exists rentals_legacy_advance on public.rentals;
create trigger rentals_legacy_advance after insert on public.rentals for each row execute function private.rentals_legacy_advance();

-- backfill existing rentals into the ledger (idempotent: only rentals without payments)
insert into public.payments (company_id, rental_id, customer_id, kind, method, amount, note, created_by, paid_at)
select r.company_id, r.id, r.customer_id, 'payment', 'cash', r.advance_paid, 'advance (migrated)', r.created_by, r.created_at
  from public.rentals r where r.advance_paid > 0 and not exists (select 1 from public.payments p where p.rental_id = r.id);

drop policy if exists payments_select on public.payments;
create policy payments_select on public.payments for select to authenticated
  using (((select private.has_perm(company_id, 'finance.view')) or (select private.has_perm(company_id, 'rentals.view')))
         and (select private.in_branch(company_id, branch_id)));
drop policy if exists payments_insert on public.payments;
create policy payments_insert on public.payments for insert to authenticated
  with check ((select private.has_perm(company_id, 'payments.record')) and (select private.is_active(company_id))
              and created_by = (select auth.uid()) and voided_at is null);
drop policy if exists payments_update on public.payments;
create policy payments_update on public.payments for update to authenticated
  using ((select private.has_perm(company_id, 'finance.manage')))
  with check ((select private.has_perm(company_id, 'finance.manage')));
-- no delete policy: payments are never deleted, only voided

-- ---------------------------------------------------------------- expenses ledger
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid,
  car_id uuid,
  category text not null check (category in ('maintenance','insurance','registration','cleaning','salary','fuel','rent',
                                             'utilities','marketing','vehicle_purchase','tax','fines','other')),
  amount numeric(14,2) not null check (amount > 0),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  exchange_rate numeric(14,4) not null default 1 check (exchange_rate > 0),
  amount_base numeric(14,2) generated always as (round(amount / exchange_rate, 2)) stored,
  method text not null default 'cash' check (method in ('cash','bank','card','cheque','other','unpaid')),
  expense_date date not null default current_date,
  vendor text check (char_length(vendor) <= 120),
  description text check (char_length(description) <= 1000),
  document_path text check (char_length(document_path) <= 300),
  employee_user_id uuid references auth.users(id) on delete set null,
  employee_name text check (char_length(employee_name) <= 120),
  source_type text check (source_type in ('maintenance','insurance')),
  source_id uuid,
  voided_at timestamptz,
  void_reason text check (char_length(void_reason) <= 500),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (car_id, company_id) references public.cars(id, company_id) on delete set null (car_id),
  foreign key (branch_id, company_id) references public.branches(id, company_id) on delete set null (branch_id),
  unique (source_type, source_id)
);
create index if not exists expenses_company_date_idx on public.expenses (company_id, expense_date desc);
create index if not exists expenses_car_idx on public.expenses (car_id);
alter table public.expenses enable row level security;

-- maintenance and insurance costs flow into the expense ledger automatically (one source of truth for reports)
create or replace function private.sync_cost_expense() returns trigger
language plpgsql security definer set search_path = '' as $$
declare src text := tg_argv[0]; amt numeric; dt date; br uuid; cat text; descr text; vend text; cur text; rate numeric; meth text;
begin
  if tg_op = 'DELETE' then
    delete from public.expenses where source_type = src and source_id = old.id;
    return null;
  end if;
  if src = 'maintenance' then
    amt := new.cost; dt := new.service_date; cat := 'maintenance'; vend := new.garage; cur := new.currency; rate := new.exchange_rate;
    meth := new.payment_method; descr := coalesce(new.description, '');
  else
    amt := new.cost; dt := coalesce(new.payment_date, new.start_date); cat := 'insurance'; vend := new.insurer; cur := new.currency;
    rate := new.exchange_rate; meth := new.payment_method; descr := new.kind || coalesce(' ' || new.policy_no, '');
  end if;
  select branch_id into br from public.cars where id = new.car_id;
  if coalesce(amt, 0) <= 0 then
    delete from public.expenses where source_type = src and source_id = new.id;
  else
    insert into public.expenses (company_id, branch_id, car_id, category, amount, currency, exchange_rate, method, expense_date,
                                 vendor, description, source_type, source_id, created_by)
    values (new.company_id, br, new.car_id, cat, amt, cur, rate, meth, dt, vend, descr, src, new.id, (select auth.uid()))
    on conflict (source_type, source_id) do update set amount = excluded.amount, currency = excluded.currency,
      exchange_rate = excluded.exchange_rate, method = excluded.method, expense_date = excluded.expense_date,
      vendor = excluded.vendor, description = excluded.description, car_id = excluded.car_id;
  end if;
  return null;
end $$;
drop trigger if exists maintenance_records_expense on public.maintenance_records;
create trigger maintenance_records_expense after insert or update or delete on public.maintenance_records
  for each row execute function private.sync_cost_expense('maintenance');
drop trigger if exists car_insurances_expense on public.car_insurances;
create trigger car_insurances_expense after insert or update or delete on public.car_insurances
  for each row execute function private.sync_cost_expense('insurance');
-- backfill existing insurance costs
insert into public.expenses (company_id, car_id, category, amount, expense_date, vendor, description, source_type, source_id)
select i.company_id, i.car_id, 'insurance', i.cost, coalesce(i.payment_date, i.start_date), i.insurer, i.kind, 'insurance', i.id
  from public.car_insurances i where coalesce(i.cost, 0) > 0
on conflict (source_type, source_id) do nothing;

drop policy if exists expenses_select on public.expenses;
create policy expenses_select on public.expenses for select to authenticated
  using ((select private.has_perm(company_id, 'finance.view')) and (select private.in_branch(company_id, branch_id)));
drop policy if exists expenses_insert on public.expenses;
create policy expenses_insert on public.expenses for insert to authenticated
  with check ((select private.has_perm(company_id, 'finance.manage')) and (select private.is_active(company_id))
              and source_type is null and created_by = (select auth.uid()));
drop policy if exists expenses_update on public.expenses;
create policy expenses_update on public.expenses for update to authenticated
  using ((select private.has_perm(company_id, 'finance.manage')) and source_type is null)
  with check ((select private.has_perm(company_id, 'finance.manage')) and source_type is null);
drop policy if exists expenses_delete on public.expenses;
create policy expenses_delete on public.expenses for delete to authenticated
  using ((select private.is_owner(company_id)) and source_type is null);

-- ---------------------------------------------------------------- inspections (pick-up / return)
create table if not exists public.inspections (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  rental_id uuid not null,
  car_id uuid not null,
  kind text not null check (kind in ('pickup','return')),
  performed_at timestamptz not null default now(),
  odometer_km integer check (odometer_km between 0 and 5000000),
  fuel_level smallint check (fuel_level between 0 and 8),
  exterior_condition text check (exterior_condition in ('excellent','good','fair','poor')),
  interior_condition text check (interior_condition in ('excellent','good','fair','poor')),
  damages jsonb not null default '[]'::jsonb check (jsonb_typeof(damages) = 'array' and jsonb_array_length(damages) <= 80),
  accessories jsonb not null default '{}'::jsonb check (jsonb_typeof(accessories) = 'object'),
  photos jsonb not null default '[]'::jsonb check (jsonb_typeof(photos) = 'array' and jsonb_array_length(photos) <= 40),
  customer_signature text check (char_length(customer_signature) <= 300000),
  employee_id uuid default auth.uid() references auth.users(id) on delete set null,
  employee_name text check (char_length(employee_name) <= 120),
  notes text check (char_length(notes) <= 2000),
  extra_charges numeric(12,2) not null default 0 check (extra_charges >= 0),
  late_fee numeric(12,2) not null default 0 check (late_fee >= 0),
  created_at timestamptz not null default now(),
  unique (rental_id, kind),
  foreign key (rental_id, company_id) references public.rentals(id, company_id) on delete cascade,
  foreign key (car_id, company_id) references public.cars(id, company_id) on delete cascade
);
create index if not exists inspections_car_idx on public.inspections (car_id, performed_at desc);
alter table public.inspections enable row level security;
drop policy if exists inspections_select on public.inspections;
create policy inspections_select on public.inspections for select to authenticated
  using ((select private.has_perm(company_id, 'rentals.view')) or (select private.has_perm(company_id, 'inspections.manage')));
drop policy if exists inspections_insert on public.inspections;
create policy inspections_insert on public.inspections for insert to authenticated
  with check ((select private.has_perm(company_id, 'inspections.manage')) and (select private.is_active(company_id)));
drop policy if exists inspections_update on public.inspections;
create policy inspections_update on public.inspections for update to authenticated
  using ((select private.has_perm(company_id, 'inspections.manage')))
  with check ((select private.has_perm(company_id, 'inspections.manage')) and (select private.is_active(company_id)));

-- ---------------------------------------------------------------- contracts
create table if not exists public.contract_templates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  language text not null check (language in ('ar','en')),
  is_default boolean not null default false,
  payment_terms text check (char_length(payment_terms) <= 3000),
  mileage_policy text check (char_length(mileage_policy) <= 3000),
  fuel_policy text check (char_length(fuel_policy) <= 3000),
  damage_policy text check (char_length(damage_policy) <= 3000),
  late_policy text check (char_length(late_policy) <= 3000),
  additional_terms text check (char_length(additional_terms) <= 8000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, company_id)
);
create unique index if not exists contract_templates_default_key on public.contract_templates (company_id, language) where is_default;
alter table public.contract_templates enable row level security;
drop policy if exists contract_templates_select on public.contract_templates;
create policy contract_templates_select on public.contract_templates for select to authenticated using ((select private.is_member(company_id)));
drop policy if exists contract_templates_write on public.contract_templates;
create policy contract_templates_write on public.contract_templates for all to authenticated
  using ((select private.has_perm(company_id, 'settings.manage')))
  with check ((select private.has_perm(company_id, 'settings.manage')) and (select private.is_active(company_id)));

create table if not exists public.rental_contracts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  rental_id uuid not null,
  version integer not null,
  language text not null check (language in ('ar','en')),
  template_id uuid,
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object' and pg_column_size(snapshot) < 200000),
  customer_signature text check (char_length(customer_signature) <= 300000),
  company_signature text check (char_length(company_signature) <= 300000),
  signed_at timestamptz,
  generated_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (rental_id, version),
  foreign key (rental_id, company_id) references public.rentals(id, company_id) on delete cascade,
  foreign key (template_id, company_id) references public.contract_templates(id, company_id) on delete set null (template_id)
);
alter table public.rental_contracts enable row level security;
create or replace function private.rental_contracts_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    select coalesce(max(version), 0) + 1 into new.version from public.rental_contracts where rental_id = new.rental_id;
    return new;
  end if;
  if new.snapshot is distinct from old.snapshot or new.rental_id is distinct from old.rental_id or new.version is distinct from old.version then
    raise exception 'a generated contract cannot be altered; generate a new version' using errcode = '42501';
  end if;
  if old.signed_at is not null and (new.customer_signature is distinct from old.customer_signature) then
    raise exception 'contract already signed' using errcode = '42501';
  end if;
  if new.customer_signature is not null and new.signed_at is null then new.signed_at := now(); end if;
  return new;
end $$;
drop trigger if exists rental_contracts_guard on public.rental_contracts;
create trigger rental_contracts_guard before insert or update on public.rental_contracts for each row execute function private.rental_contracts_guard();
drop policy if exists rental_contracts_select on public.rental_contracts;
create policy rental_contracts_select on public.rental_contracts for select to authenticated using ((select private.has_perm(company_id, 'rentals.view')));
drop policy if exists rental_contracts_insert on public.rental_contracts;
create policy rental_contracts_insert on public.rental_contracts for insert to authenticated
  with check (((select private.has_perm(company_id, 'rentals.create')) or (select private.has_perm(company_id, 'rentals.manage')))
              and (select private.is_active(company_id)));
drop policy if exists rental_contracts_update on public.rental_contracts;
create policy rental_contracts_update on public.rental_contracts for update to authenticated
  using ((select private.has_perm(company_id, 'rentals.manage')) or (select private.has_perm(company_id, 'rentals.create')))
  with check ((select private.is_active(company_id)));
