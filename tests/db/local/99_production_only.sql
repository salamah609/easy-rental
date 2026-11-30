-- Objects that exist in production but are created by no repository migration (they come from the original app).
-- Applied locally after the migrations so the local database is a faithful twin of production
-- (checked by tests/db/local/by_table.sql against production). Definitions copied from the production catalog, 2026-11-30.
alter table public.companies enable row level security;
alter table public.memberships enable row level security;
alter table public.cars enable row level security;
alter table public.customers enable row level security;
alter table public.rentals enable row level security;
alter table public.car_insurances enable row level security;
alter table public.invitations enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'car_insurances' and policyname = 'car_insurances_select') then
    create policy car_insurances_select on public.car_insurances for select to authenticated using ((select private.is_member(company_id)));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'car_insurances' and policyname = 'car_insurances_insert') then
    create policy car_insurances_insert on public.car_insurances for insert to authenticated
      with check ((select private.has_perm(company_id, 'insurance.manage')) and (select private.is_active(company_id)));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'car_insurances' and policyname = 'car_insurances_update') then
    create policy car_insurances_update on public.car_insurances for update to authenticated using ((select private.has_perm(company_id, 'insurance.manage')))
      with check ((select private.has_perm(company_id, 'insurance.manage')) and (select private.is_active(company_id)));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'car_insurances' and policyname = 'car_insurances_delete') then
    create policy car_insurances_delete on public.car_insurances for delete to authenticated using ((select private.has_perm(company_id, 'insurance.manage')));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'memberships' and policyname = 'memberships_select') then
    create policy memberships_select on public.memberships for select to authenticated using ((select private.is_member(company_id)));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'memberships' and policyname = 'memberships_update') then
    create policy memberships_update on public.memberships for update to authenticated
      using ((select private.has_perm(company_id, 'team.manage')) and user_id <> (select auth.uid()) and (role <> 'owner' or (select private.is_owner(company_id))))
      with check ((select private.has_perm(company_id, 'team.manage')) and user_id <> (select auth.uid()) and (role <> 'owner' or (select private.is_owner(company_id))));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'memberships' and policyname = 'memberships_delete') then
    create policy memberships_delete on public.memberships for delete to authenticated
      using ((select private.has_perm(company_id, 'team.manage')) and user_id <> (select auth.uid()) and (role <> 'owner' or (select private.is_owner(company_id))));
  end if;
  -- storage
  if not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'contracts_insert') then
    create policy contracts_insert on storage.objects for insert to authenticated with check (bucket_id = 'contracts'
      and (select private.is_member(((storage.foldername(name))[1])::uuid)) and (select private.is_active(((storage.foldername(name))[1])::uuid)));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'contracts_delete') then
    create policy contracts_delete on storage.objects for delete to authenticated using (bucket_id = 'contracts' and (select private.is_owner(((storage.foldername(name))[1])::uuid)));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'contracts_select') then
    create policy contracts_select on storage.objects for select to authenticated using (bucket_id = 'contracts' and (select private.is_member(((storage.foldername(name))[1])::uuid)));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'documents_obj_insert') then
    create policy documents_obj_insert on storage.objects for insert to authenticated with check (bucket_id = 'documents'
      and (select private.is_member(((storage.foldername(name))[1])::uuid)) and (select private.is_active(((storage.foldername(name))[1])::uuid)));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'documents_obj_delete') then
    create policy documents_obj_delete on storage.objects for delete to authenticated using (bucket_id = 'documents'
      and (owner_id = ((select auth.uid()))::text or (select private.is_owner(((storage.foldername(name))[1])::uuid))));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'public_assets_insert') then
    create policy public_assets_insert on storage.objects for insert to authenticated with check (bucket_id = 'public-assets'
      and ((select private.has_perm(((storage.foldername(name))[1])::uuid, 'vehicles.manage')) or (select private.has_perm(((storage.foldername(name))[1])::uuid, 'settings.manage')))
      and (select private.is_active(((storage.foldername(name))[1])::uuid)));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'public_assets_delete') then
    create policy public_assets_delete on storage.objects for delete to authenticated using (bucket_id = 'public-assets'
      and ((select private.has_perm(((storage.foldername(name))[1])::uuid, 'vehicles.manage')) or (select private.has_perm(((storage.foldername(name))[1])::uuid, 'settings.manage'))));
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'rentals_assign_contract_no') then
    create trigger rentals_assign_contract_no before insert on public.rentals for each row execute function private.assign_contract_no();
  end if;
end $$;

create index if not exists car_insurances_car_company_idx on public.car_insurances (car_id, company_id);
create index if not exists car_insurances_company_end_idx on public.car_insurances (company_id, end_date);
create index if not exists customers_company_id_idx on public.customers (company_id);
create index if not exists customers_company_phone_idx on public.customers (company_id, phone);
create index if not exists invitations_accepted_by_idx on public.invitations (accepted_by);
create index if not exists invitations_company_id_idx on public.invitations (company_id);
create index if not exists invitations_created_by_idx on public.invitations (created_by);
create index if not exists memberships_user_id_idx on public.memberships (user_id);
create index if not exists rentals_company_return_due_idx on public.rentals (company_id, return_due_at) where status = 'active';
create index if not exists rentals_company_returned_idx on public.rentals (company_id, returned_at);
create index if not exists rentals_company_status_idx on public.rentals (company_id, status, pickup_at);
create index if not exists rentals_created_by_idx on public.rentals (created_by);
create index if not exists rentals_car_company_idx on public.rentals (car_id, company_id);
create index if not exists rentals_customer_company_idx on public.rentals (customer_id, company_id);
create unique index if not exists rentals_company_contract_no on public.rentals (company_id, contract_no);
create unique index if not exists rentals_one_active_per_car on public.rentals (car_id) where status = 'active';
alter table public.invitations alter column token set default encode(gen_random_bytes(18), 'hex');

-- privileges on the original tables (as in production)
do $$ declare t text; begin
  foreach t in array array['companies','memberships','cars','customers','rentals','car_insurances','invitations'] loop
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('grant select, references, trigger, truncate on public.%I to authenticated', t);
  end loop;
end $$;
grant insert, delete on public.car_insurances, public.cars, public.customers, public.invitations, public.rentals to authenticated;
grant delete on public.memberships to authenticated;
grant update (car_id, cost, currency, document_path, end_date, exchange_rate, insurer, kind, notes, payment_date, payment_method, policy_no, start_date) on public.car_insurances to authenticated;
grant update (branch_id, brand, color, daily_rate, damages, deposit, depreciation_method, depreciation_rate, engine, extra_km_rate, fuel_level, fuel_type, gps_device_id, gps_provider,
  hourly_rate, km_per_day, maintenance, model, monthly_rate, name, next_service_km, notes, odometer_km, photo_path, plate, public_listing, purchase_date, purchase_price, salvage_value,
  seats, sold_date, sold_price, status, transmission, trim_level, useful_life_years, vin, weekly_rate, year) on public.cars to authenticated;
grant update (address, booking_enabled, contract_terms, currency, email, locale, logo_path, name, phone, settings, slug, tax_id, timezone, website) on public.companies to authenticated;
grant update (address, blacklist_reason, blacklisted, date_of_birth, email, id_expiry, id_number, license_country, license_expiry, license_no, name, nationality, notes, phone) on public.customers to authenticated;
grant update (branch_id, display_name, role) on public.memberships to authenticated;
grant update (actual_return_at, advance_paid, branch_id, cancel_reason, cancelled_at, car_id, charges, contract_language, customer_id, customer_id_number, customer_license, customer_name,
  customer_phone, daily_rate, deposit, deposit_deduction, discount, due_date, extensions, extra_charges, extra_km_charge, extra_km_rate, in_damages, in_fuel, in_km, km_per_day, late_fee,
  notes, out_damages, out_fuel, out_km, pickup_at, pickup_location, pricing_mode, rental_amount, return_branch_id, return_due_at, return_location, returned_at, signed_contract_path,
  signed_uploaded_at, start_date, status, total, unit_rate, units) on public.rentals to authenticated;

-- function privileges as in production
revoke execute on function private.is_active(uuid) from public;
grant execute on function private.is_active(uuid) to authenticated;
revoke execute on function public.create_company(text, text, text, text), public.accept_invitation(text, text) from public, anon;
