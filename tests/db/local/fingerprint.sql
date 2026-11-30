-- Catalog fingerprint of the app schemas (public, private): one row per object with a hash of its definition.
-- Run on production (read-only) and on the local replay; identical rows = identical schema.
-- Function bodies are compared without comments and whitespace (production stores them without comments).
with objs as (
  select 'column' k, c.relname || '.' || a.attname n,
         format_type(a.atttypid, a.atttypmod) || ' ' || a.attnotnull || ' ' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') v
    from pg_class c join pg_namespace s on s.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
   where s.nspname in ('public', 'private') and c.relkind = 'r'
  union all
  select 'rls', s.nspname || '.' || c.relname, c.relrowsecurity::text || c.relforcerowsecurity::text
    from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname in ('public', 'private') and c.relkind = 'r'
  union all
  select 'constraint', c.relname || '.' || k.conname, pg_get_constraintdef(k.oid)
    from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace s on s.oid = c.relnamespace where s.nspname in ('public', 'private')
  union all
  select 'index', i.tablename || '.' || i.indexname, i.indexdef from pg_indexes i where i.schemaname in ('public', 'private')
  union all
  select 'policy', p.schemaname || '.' || p.tablename || '.' || p.policyname,
         p.cmd || ' ' || p.permissive || ' ' || p.roles::text || ' ' || coalesce(p.qual, '') || ' / ' || coalesce(p.with_check, '')
    from pg_policies p where p.schemaname in ('public', 'private', 'storage')
  union all
  select 'function', s.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         md5(regexp_replace(regexp_replace(p.prosrc, '--[^\n]*', '', 'g'), '\s+', '', 'g')) || ' ' || p.prosecdef::text || ' ' || p.provolatile::text
           || ' ' || coalesce(array_to_string(p.proconfig, ','), '') || ' ' || pg_get_function_result(p.oid)
    from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname in ('public', 'private')
  union all
  select 'function_acl', s.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         array_to_string(array(select x from unnest(coalesce(p.proacl, '{}'::aclitem[])) x
                                where x::text ~ '^(anon|authenticated|service_role|)=' order by x::text), ',')
    from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname in ('public', 'private')
  union all
  select 'trigger', c.relname || '.' || t.tgname, pg_get_triggerdef(t.oid)
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace s on s.oid = c.relnamespace
   where not t.tgisinternal and s.nspname in ('public', 'private', 'storage')
  union all
  select 'table_grant', table_schema || '.' || table_name || '.' || grantee, string_agg(privilege_type, ',' order by privilege_type)
    from information_schema.role_table_grants where table_schema in ('public', 'private') and grantee in ('anon', 'authenticated', 'service_role')
   group by 1, 2
  union all
  select 'column_grant', table_name || '.' || column_name || '.' || grantee, string_agg(privilege_type, ',' order by privilege_type)
    from information_schema.column_privileges where table_schema in ('public', 'private') and grantee in ('anon', 'authenticated')
     and (table_schema, table_name, grantee, privilege_type) not in (select table_schema, table_name, grantee, privilege_type from information_schema.role_table_grants)
   group by 1, 2
)
select k, n, md5(v) h from objs
