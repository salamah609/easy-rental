-- Hardening (round 5). Safe to apply on production: privileges only, no data or table structure changes.
-- 1. The API roles never need TRUNCATE / TRIGGER / REFERENCES on app tables (PostgREST cannot issue them, but
--    TRUNCATE would bypass row-level security if a client ever obtained a raw SQL connection with these roles).
-- 2. create_company / accept_invitation are for signed-in users only (already so in production; a fresh install
--    from the repository migrations would otherwise leave them callable by anon — they reject it, but still).
do $$ declare t text; begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' loop
    execute format('revoke truncate, trigger, references on public.%I from anon, authenticated', t);
  end loop;
end $$;
revoke execute on function public.create_company(text, text, text, text), public.accept_invitation(text, text) from public, anon;
grant execute on function public.create_company(text, text, text, text), public.accept_invitation(text, text) to authenticated;
revoke execute on function private.is_active(uuid) from public;
grant execute on function private.is_active(uuid) to authenticated;

-- 3. Indexes for foreign keys to user accounts (Supabase performance advisor): only used when a user account is
--    deleted (ON DELETE SET NULL scans), cheap to keep.
create index if not exists booking_requests_handled_by_idx on public.booking_requests (handled_by);
create index if not exists documents_uploaded_by_idx on public.documents (uploaded_by);
create index if not exists expenses_created_by_idx on public.expenses (created_by);
create index if not exists expenses_employee_user_idx on public.expenses (employee_user_id);
create index if not exists inspections_employee_idx on public.inspections (employee_id);
create index if not exists maintenance_records_created_by_idx on public.maintenance_records (created_by);
create index if not exists message_log_created_by_idx on public.message_log (created_by);
create index if not exists payments_created_by_idx on public.payments (created_by);
create index if not exists payments_voided_by_idx on public.payments (voided_by);
create index if not exists rental_contracts_generated_by_idx on public.rental_contracts (generated_by);
create index if not exists vehicle_transfers_created_by_idx on public.vehicle_transfers (created_by);
