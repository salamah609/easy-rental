-- per (category, table) fingerprint; same query is run read-only on production (see compare notes in run.sh)
with objs as (
  select 'column' k, c.relname t, c.relname || '.' || a.attname n,
         format_type(a.atttypid, a.atttypmod) || ' ' || a.attnotnull || ' ' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') v
    from pg_class c join pg_namespace s on s.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
   where s.nspname in ('public', 'private') and c.relkind = 'r'
  union all select 'rls', c.relname, s.nspname || '.' || c.relname, c.relrowsecurity::text || c.relforcerowsecurity::text
    from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname in ('public', 'private') and c.relkind = 'r'
  union all select 'index', i.tablename, i.tablename || '.' || i.indexname, i.indexdef from pg_indexes i where i.schemaname in ('public', 'private')
  union all select 'policy', p.tablename, p.schemaname || '.' || p.tablename || '.' || p.policyname,
         p.cmd || ' ' || p.permissive || ' ' || p.roles::text || ' ' || coalesce(p.qual, '') || ' / ' || coalesce(p.with_check, '')
    from pg_policies p where p.schemaname in ('public', 'private', 'storage')
  union all select 'trigger', c.relname, c.relname || '.' || t.tgname, pg_get_triggerdef(t.oid)
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace s on s.oid = c.relnamespace
   where not t.tgisinternal and s.nspname in ('public', 'private', 'storage')
  union all select 'table_grant', table_name, table_schema || '.' || table_name || '.' || grantee, string_agg(privilege_type, ',' order by privilege_type)
    from information_schema.role_table_grants where table_schema in ('public', 'private') and grantee in ('anon', 'authenticated', 'service_role') group by 2, 3
  union all select 'column_grant', table_name, table_name || '.' || column_name || '.' || grantee, string_agg(privilege_type, ',' order by privilege_type)
    from information_schema.column_privileges where table_schema in ('public', 'private') and grantee in ('anon', 'authenticated')
     and (table_schema, table_name, grantee, privilege_type) not in (select table_schema, table_name, grantee, privilege_type from information_schema.role_table_grants)
   group by 2, 3
)
select k || ':' || t as kt, count(*) c, left(md5(string_agg(n || '=' || md5(v), ';' order by n)), 8) h from objs group by k, t order by 1;
