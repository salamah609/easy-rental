-- PENDING (not applied; needs approval): production-readiness audit fixes H1, M1, M2, M4 (M3 is an app-only warning).
-- No data is changed. Existing rows are not rewritten; the new rules apply to rows written after installation.
-- Rollback: supabase/rollback/20261206_audit_fixes_h1_m1_m4_rollback.sql

-- =====================================================================================================
-- H1. Exchange rates: the base currency is always 1; another currency's rate must be within 10x of the
-- company's configured rate (catches "rate left at 1" for LBP: LBP 895,000 recorded as USD 895,000).
-- Applies to every table that converts an amount to the base currency. Rows without an amount are not checked.
-- =====================================================================================================
create or replace function private.check_exchange_rate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s jsonb; base text; conf numeric; amt numeric; raw text;
begin
  if new.currency is null or new.exchange_rate is null then return new; end if;
  raw := coalesce(to_jsonb(new)->>'amount', to_jsonb(new)->>'cost');
  amt := case when raw ~ '^-?[0-9]+(\.[0-9]+)?$' then raw::numeric else null end;
  if coalesce(amt, 0) = 0 then return new; end if;
  select coalesce(c.settings, '{}'::jsonb) into s from public.companies c where c.id = new.company_id;
  base := coalesce(nullif(s->>'base_currency', ''), 'USD');
  if new.currency = base then
    if new.exchange_rate <> 1 then
      raise exception 'exchange rate of the base currency must be 1' using errcode = '23514', hint = 'base_rate';
    end if;
    return new;
  end if;
  raw := s->'exchange_rates'->>new.currency;
  conf := case when raw ~ '^[0-9]+(\.[0-9]+)?$' then raw::numeric else null end;
  if conf > 0 and (new.exchange_rate > conf * 10 or new.exchange_rate < conf / 10) then
    raise exception 'exchange rate is far from the company rate (% %, configured %)', new.exchange_rate, new.currency, conf
      using errcode = '23514', hint = 'rate_range';
  end if;
  return new;
end $$;
revoke execute on function private.check_exchange_rate() from public, anon, authenticated;

drop trigger if exists payments_rate_check on public.payments;
create trigger payments_rate_check before insert or update of currency, exchange_rate, amount on public.payments
  for each row execute function private.check_exchange_rate();
drop trigger if exists expenses_rate_check on public.expenses;
create trigger expenses_rate_check before insert or update of currency, exchange_rate, amount on public.expenses
  for each row execute function private.check_exchange_rate();
drop trigger if exists maintenance_records_rate_check on public.maintenance_records;
create trigger maintenance_records_rate_check before insert or update of currency, exchange_rate, cost on public.maintenance_records
  for each row execute function private.check_exchange_rate();
drop trigger if exists car_insurances_rate_check on public.car_insurances;
create trigger car_insurances_rate_check before insert or update of currency, exchange_rate, cost on public.car_insurances
  for each row execute function private.check_exchange_rate();

-- =====================================================================================================
-- M1 (+ M2 reopening). A returned (settled) booking: its amounts, dates, mileage, vehicle and status can only be changed
-- by the owner, a manager, or a role with finance.manage (accountant by default). Notes, customer details, the signed
-- contract and the ledger totals (recalculated from payments) stay editable. System jobs (no signed-in user) are not affected.
-- =====================================================================================================
create or replace function private.can_edit_settled(cid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.memberships m where m.company_id = cid and m.user_id = (select auth.uid()) and m.role in ('owner', 'manager'))
      or private.has_perm(cid, 'finance.manage')
$$;
revoke execute on function private.can_edit_settled(uuid) from public, anon;
grant execute on function private.can_edit_settled(uuid) to authenticated;

create or replace function private.rentals_settled_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.status <> 'returned' or (select auth.uid()) is null then return new; end if;
  if (new.status, new.car_id, new.pickup_at, new.return_due_at, new.actual_return_at, new.daily_rate, new.deposit, new.extra_charges,
      new.total, new.km_per_day, new.extra_km_rate, new.out_km, new.in_km, new.extra_km_charge, new.deposit_deduction, new.pricing_mode,
      new.unit_rate, new.units, new.rental_amount, new.discount, new.late_fee, new.charges)
     is distinct from
     (old.status, old.car_id, old.pickup_at, old.return_due_at, old.actual_return_at, old.daily_rate, old.deposit, old.extra_charges,
      old.total, old.km_per_day, old.extra_km_rate, old.out_km, old.in_km, old.extra_km_charge, old.deposit_deduction, old.pricing_mode,
      old.unit_rate, old.units, old.rental_amount, old.discount, old.late_fee, old.charges)
     and not private.can_edit_settled(old.company_id) then
    raise exception 'booking is returned and settled: only the owner, a manager or finance can change it'
      using errcode = '42501', hint = 'settled_locked';
  end if;
  return new;
end $$;
revoke execute on function private.rentals_settled_guard() from public, anon, authenticated;
-- named to run after rentals_normalize (BEFORE triggers fire in name order), so it compares the final values
drop trigger if exists rentals_settled_guard on public.rentals;
create trigger rentals_settled_guard before update on public.rentals
  for each row execute function private.rentals_settled_guard();

-- =====================================================================================================
-- M2. The actual return time cannot be before the pick-up time. Existing rows are checked only if all of them comply
-- (otherwise the rule still applies to every new or changed row).
-- =====================================================================================================
alter table public.rentals drop constraint if exists rentals_return_after_pickup;
alter table public.rentals add constraint rentals_return_after_pickup
  check (actual_return_at is null or actual_return_at >= pickup_at) not valid;
do $$ begin
  if not exists (select 1 from public.rentals where actual_return_at < pickup_at) then
    alter table public.rentals validate constraint rentals_return_after_pickup;
  end if;
end $$;

-- =====================================================================================================
-- M4. A vehicle with bookings (any status) cannot be deleted: deleting it used to remove its unpaid bookings, contracts
-- and inspections. Mark it Sold / Out of service instead. Deleting a whole company (platform, cascade) is not blocked.
-- =====================================================================================================
create or replace function private.cars_delete_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.companies where id = old.company_id)
     and exists (select 1 from public.rentals where car_id = old.id and company_id = old.company_id) then
    raise exception 'vehicle has bookings: mark it Sold or Out of service instead' using errcode = '23503', hint = 'car_has_bookings';
  end if;
  return old;
end $$;
revoke execute on function private.cars_delete_guard() from public, anon, authenticated;
drop trigger if exists cars_delete_guard on public.cars;
create trigger cars_delete_guard before delete on public.cars
  for each row execute function private.cars_delete_guard();

