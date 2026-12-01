-- Rollback of supabase/pending/20261206000000_audit_fixes_h1_m1_m4.sql (removes the new rules; no data is touched).
begin;
drop trigger if exists payments_rate_check on public.payments;
drop trigger if exists expenses_rate_check on public.expenses;
drop trigger if exists maintenance_records_rate_check on public.maintenance_records;
drop trigger if exists car_insurances_rate_check on public.car_insurances;
drop function if exists private.check_exchange_rate();
drop trigger if exists rentals_settled_guard on public.rentals;
drop function if exists private.rentals_settled_guard();
drop function if exists private.can_edit_settled(uuid);
alter table public.rentals drop constraint if exists rentals_return_after_pickup;
drop trigger if exists cars_delete_guard on public.cars;
drop function if exists private.cars_delete_guard();
commit;
