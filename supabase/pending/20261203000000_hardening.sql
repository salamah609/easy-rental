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
