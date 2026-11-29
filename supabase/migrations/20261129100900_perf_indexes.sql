-- Performance: covering indexes for foreign keys used in lookups and cascades; single SELECT policy per table.
create index if not exists booking_requests_car_idx on public.booking_requests (car_id, company_id);
create index if not exists cars_branch_company_idx on public.cars (branch_id, company_id);
create index if not exists companies_plan_idx on public.companies (plan);
create index if not exists expenses_branch_idx on public.expenses (branch_id, company_id);
create index if not exists expenses_car_company_idx on public.expenses (car_id, company_id);
create index if not exists geofences_company_idx on public.geofences (company_id);
create index if not exists inspections_rental_company_idx on public.inspections (rental_id, company_id);
create index if not exists inspections_car_company_idx on public.inspections (car_id, company_id);
create index if not exists inspections_company_idx on public.inspections (company_id);
create index if not exists invitations_branch_idx on public.invitations (branch_id, company_id);
create index if not exists maintenance_records_car_company_idx on public.maintenance_records (car_id, company_id);
create index if not exists maintenance_records_cat_company_idx on public.maintenance_records (category_id, company_id);
create index if not exists maintenance_schedules_car_company_idx on public.maintenance_schedules (car_id, company_id);
create index if not exists maintenance_schedules_cat_company_idx on public.maintenance_schedules (category_id, company_id);
create index if not exists memberships_branch_idx on public.memberships (branch_id, company_id);
create index if not exists payments_branch_idx on public.payments (branch_id, company_id);
create index if not exists payments_customer_company_idx on public.payments (customer_id, company_id);
create index if not exists payments_rental_company_idx on public.payments (rental_id, company_id);
create index if not exists rental_contracts_rental_company_idx on public.rental_contracts (rental_id, company_id);
create index if not exists rental_contracts_company_idx on public.rental_contracts (company_id);
create index if not exists rental_contracts_template_idx on public.rental_contracts (template_id, company_id);
create index if not exists rentals_branch_company_idx on public.rentals (branch_id, company_id);
create index if not exists rentals_return_branch_idx on public.rentals (return_branch_id, company_id);
create index if not exists vehicle_locations_car_company_idx on public.vehicle_locations (car_id, company_id);
create index if not exists vehicle_locations_company_idx on public.vehicle_locations (company_id);
create index if not exists vehicle_transfers_from_idx on public.vehicle_transfers (from_branch_id, company_id);
create index if not exists vehicle_transfers_to_idx on public.vehicle_transfers (to_branch_id, company_id);
create index if not exists notification_prefs_user_idx on public.notification_prefs (user_id);

-- replace FOR ALL write policies (which also apply to SELECT) by explicit insert/update/delete policies
do $$ declare t text; perm text; begin
  for t, perm in select * from (values ('contract_templates','settings.manage'), ('geofences','settings.manage'), ('maintenance_categories','maintenance.manage'),
                                       ('maintenance_schedules','maintenance.manage'), ('message_templates','settings.manage')) v(t, p) loop
    execute format('drop policy if exists %1$s_write on public.%1$I', t);
    execute format('drop policy if exists %1$s_insert on public.%1$I', t);
    execute format('drop policy if exists %1$s_update on public.%1$I', t);
    execute format('drop policy if exists %1$s_delete on public.%1$I', t);
    execute format('create policy %1$s_insert on public.%1$I for insert to authenticated with check ((select private.has_perm(company_id, %2$L)) and (select private.is_active(company_id)))', t, perm);
    execute format('create policy %1$s_update on public.%1$I for update to authenticated using ((select private.has_perm(company_id, %2$L))) with check ((select private.has_perm(company_id, %2$L)) and (select private.is_active(company_id)))', t, perm);
    execute format('create policy %1$s_delete on public.%1$I for delete to authenticated using ((select private.has_perm(company_id, %2$L)))', t, perm);
  end loop;
end $$;
