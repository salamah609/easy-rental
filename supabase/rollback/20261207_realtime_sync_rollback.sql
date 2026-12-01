-- Rollback of supabase/pending/20261207000000_realtime_sync.sql: stops broadcasting changes (no data is touched).
do $$
declare t text;
begin
  foreach t in array array['rentals', 'payments', 'cars', 'customers', 'expenses', 'maintenance_records', 'car_insurances', 'notifications', 'booking_requests'] loop
    if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime drop table public.%I', t);
    end if;
  end loop;
end $$;
