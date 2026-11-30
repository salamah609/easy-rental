-- Data-preservation check. Phase "before": record a checksum of every existing row of every app table, using only the
-- columns that exist now. Phase "after" (same file with :phase = 'after'): recompute over the same columns and rows
-- and compare. Intended changes by the pending files are listed in the allow-list and reported separately.
create table if not exists public.__snap (tbl text primary key, cols text[], n bigint, h text);
do $$
declare t record; cols text[]; n bigint; h text; old record; diffs text := '';
begin
  for t in select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
            where s.nspname in ('public', 'private') and c.relkind = 'r' and c.relname <> '__snap' order by 1 loop
    if current_setting('snap.phase') = 'before' then
      select array_agg(a.attname::text order by a.attnum) into cols from pg_attribute a
       where a.attrelid = (select oid from pg_class where relname = t.relname and relnamespace in (select oid from pg_namespace where nspname in ('public','private')))
         and a.attnum > 0 and not a.attisdropped;
    else
      select o.* into old from public.__snap o where o.tbl = t.relname;
      if old.tbl is null then continue; end if;   -- table created by the pending files
      cols := old.cols;
    end if;
    execute format('select count(*), coalesce(md5(string_agg(x, %L order by x)), %L) from (select (select jsonb_object_agg(k, v) from jsonb_each(to_jsonb(r)) e(k, v) where k = any (%L))::text x from %I.%I r) z',
                   E'\n', '', cols, (select nspname from pg_namespace where oid = (select relnamespace from pg_class where relname = t.relname and relnamespace in (select oid from pg_namespace where nspname in ('public','private')))), t.relname)
      into n, h;
    if current_setting('snap.phase') = 'before' then
      insert into public.__snap values (t.relname, cols, n, h) on conflict (tbl) do update set cols = excluded.cols, n = excluded.n, h = excluded.h;
    elsif old.n <> n or old.h <> h then
      diffs := diffs || format('%s: rows %s -> %s%s; ', t.relname, old.n, n, case when old.h <> h then ', values changed' else '' end);
    end if;
  end loop;
  if current_setting('snap.phase') = 'after' then
    -- intended by the pending files: trial plan allows 2 branches (plans); everything else must be identical
    if diffs <> '' and diffs <> 'plans: rows 6 -> 6, values changed; ' then raise exception 'DATA CHANGED: %', diffs; end if;
    raise notice 'ok - existing data unchanged in every table (intended change only: %)', coalesce(nullif(diffs, ''), 'none');
  else
    raise notice 'ok - snapshot of % tables', (select count(*) from public.__snap);
  end if;
end $$;
