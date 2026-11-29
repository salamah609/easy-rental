-- Defense in depth: table/column privileges on top of RLS.
-- New tables inherit broad default grants (anon + TRUNCATE); restrict them to what the app needs.
-- Also fixes an existing bug: rentals.signed_contract_path had no UPDATE grant (signed-contract upload failed).

do $$ declare t text; begin
  foreach t in array array['plans','platform_admins','branches','role_permissions','vehicle_transfers','maintenance_categories',
                           'maintenance_records','maintenance_schedules','documents','payments','expenses','inspections',
                           'contract_templates','rental_contracts','audit_log','notifications','notification_reads','notification_prefs',
                           'message_templates','message_log','vehicle_locations','geofences','booking_requests'] loop
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke all on public.%I from authenticated', t);
  end loop;
end $$;

grant select on public.plans, public.platform_admins, public.audit_log, public.notifications, public.vehicle_locations to authenticated;
grant select, insert, update, delete on public.branches, public.maintenance_categories, public.maintenance_schedules,
  public.contract_templates, public.message_templates, public.geofences to authenticated;
grant select, insert, delete on public.role_permissions, public.documents, public.notification_reads to authenticated;
grant select, insert, update on public.notification_prefs, public.inspections to authenticated;
grant select, insert on public.vehicle_transfers, public.message_log to authenticated;
grant select, insert, update, delete on public.maintenance_records to authenticated;

grant select, insert on public.payments to authenticated;
grant update (voided_at, void_reason, note) on public.payments to authenticated;

grant select, insert, delete on public.expenses to authenticated;
grant update (branch_id, car_id, category, amount, currency, exchange_rate, method, expense_date, vendor, description,
              document_path, employee_user_id, employee_name, voided_at, void_reason) on public.expenses to authenticated;

grant select, insert on public.rental_contracts to authenticated;
grant update (customer_signature, company_signature) on public.rental_contracts to authenticated;

grant select on public.booking_requests to authenticated;
grant update (status, rental_id, handled_by, handled_at) on public.booking_requests to authenticated;

-- existing tables: extend the column-level UPDATE grants with the new columns (server-maintained columns stay read-only)
grant update (brand, model, trim_level, vin, engine, transmission, fuel_type, seats, purchase_date, purchase_price, hourly_rate,
              weekly_rate, monthly_rate, status, sold_date, sold_price, depreciation_method, depreciation_rate, useful_life_years,
              salvage_value, branch_id, photo_path, public_listing, gps_provider, gps_device_id) on public.cars to authenticated;
grant update (email, nationality, address, date_of_birth, id_expiry, license_expiry, license_country, blacklisted, blacklist_reason)
  on public.customers to authenticated;
grant update (status, pickup_at, return_due_at, actual_return_at, pickup_location, return_location, branch_id, return_branch_id,
              pricing_mode, unit_rate, units, rental_amount, discount, late_fee, charges, cancelled_at, cancel_reason, extensions,
              contract_language, signed_contract_path, signed_uploaded_at) on public.rentals to authenticated;
grant update (slug, logo_path, email, website, tax_id, timezone, settings, booking_enabled) on public.companies to authenticated;
grant update (branch_id) on public.memberships to authenticated;
grant update (car_id, payment_date, currency, exchange_rate, payment_method, document_path) on public.car_insurances to authenticated;

-- server-maintained values can never be supplied by a client on insert
create or replace function private.rentals_insert_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.paid_total := 0; new.deposit_held := 0;
  return new;
end $$;
drop trigger if exists rentals_insert_guard on public.rentals;
create trigger rentals_insert_guard before insert on public.rentals for each row execute function private.rentals_insert_guard();

create or replace function private.payments_before() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.companies set next_receipt_no = next_receipt_no + 1 where id = new.company_id
    returning next_receipt_no - 1 into new.receipt_no;
    new.voided_at := null; new.voided_by := null; new.void_reason := null;
    if new.rental_id is not null then
      select coalesce(new.customer_id, r.customer_id), coalesce(new.branch_id, r.branch_id)
        into new.customer_id, new.branch_id from public.rentals r where r.id = new.rental_id;
    end if;
    if new.kind in ('deposit_out', 'deposit_applied') and new.rental_id is null then
      raise exception 'deposit movements must be linked to a rental' using errcode = '23514';
    end if;
    return new;
  end if;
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
