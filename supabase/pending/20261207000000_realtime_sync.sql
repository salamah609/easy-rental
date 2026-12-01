-- PENDING (not applied; needs approval): instant sync between devices (desktop <-> phone) with Supabase Realtime.
-- Adds the main business tables to the supabase_realtime publication. The app (js/core.js, ER.subscribeLive) already
-- listens for changes of its own company and refreshes within ~2 seconds; without this file it refreshes when the app
-- returns to the foreground, on pull-to-refresh, after every save and when the connection comes back.
-- Security: Realtime applies each table's row-level security policies to every event, so a user only receives changes
-- to rows they can already read. No data is changed. Deletions are not broadcast with a company filter (only inserts
-- and updates), which is fine: deleting is rare and the next refresh picks it up.
-- Rollback: supabase/rollback/20261207_realtime_sync_rollback.sql
do $$
declare t text;
begin
  foreach t in array array['rentals', 'payments', 'cars', 'customers', 'expenses', 'maintenance_records', 'car_insurances', 'notifications', 'booking_requests'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
