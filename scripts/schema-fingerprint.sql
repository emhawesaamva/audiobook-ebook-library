-- What the public schema looks like, one hash per object, to compare two
-- databases: production against one built from supabase/migrations.
-- Read-only. Run it on both and compare the rows (docs/TESTING.md).
with facts as (
  select 'column' as kind, c.relname || '.' || a.attname as name,
         concat_ws(' ', format_type(a.atttypid, a.atttypmod), case when a.attnotnull then 'not null' end,
                   'default ' || pg_get_expr(d.adbin, d.adrelid)) as def
  from pg_attribute a
  join pg_class c on c.oid = a.attrelid and c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
  left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
  where a.attnum > 0 and not a.attisdropped
  union all
  select 'constraint', conrelid::regclass::text || '.' || conname, pg_get_constraintdef(oid)
  from pg_constraint where connamespace = 'public'::regnamespace and contype <> 'n'
  union all
  select 'index', indexname, indexdef from pg_indexes where schemaname = 'public'
  union all
  select 'policy', tablename || '.' || policyname, concat_ws(' ', permissive, roles::text, cmd, qual, 'check ' || with_check)
  from pg_policies where schemaname = 'public'
  union all
  select 'function', p.oid::regprocedure::text,
         concat_ws(' ', prosecdef::text, proconfig::text, provolatile::text, pg_get_function_result(p.oid), regexp_replace(prosrc, '\s+', ' ', 'g'))
  from pg_proc p where pronamespace = 'public'::regnamespace
  union all
  select 'trigger', tgrelid::regclass::text || '.' || tgname, pg_get_triggerdef(t.oid)
  from pg_trigger t join pg_class c on c.oid = t.tgrelid
  where not tgisinternal and (c.relnamespace = 'public'::regnamespace or tgfoid in (select oid from pg_proc where pronamespace = 'public'::regnamespace))
  union all
  select 'rls', relname, relrowsecurity::text || relforcerowsecurity::text
  from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
  union all
  select 'table grant', table_name || ' ' || grantee, string_agg(privilege_type, ',' order by privilege_type)
  from information_schema.role_table_grants
  where table_schema = 'public' and grantee in ('anon', 'authenticated', 'service_role') group by 2
  union all
  select 'column grant', table_name || '.' || column_name || ' ' || grantee, string_agg(privilege_type, ',' order by privilege_type)
  from information_schema.column_privileges
  where table_schema = 'public' and grantee in ('anon', 'authenticated') group by 2
  union all
  select 'function grant', p.oid::regprocedure::text || ' ' || r.rolname, has_function_privilege(r.oid, p.oid, 'execute')::text
  from pg_proc p cross join pg_roles r
  where p.pronamespace = 'public'::regnamespace and r.rolname in ('anon', 'authenticated', 'service_role')
)
select kind, count(*) as n, md5(string_agg(name || '=' || coalesce(def, ''), E'\n' order by name collate "C")) as hash
from facts group by kind order by kind;
