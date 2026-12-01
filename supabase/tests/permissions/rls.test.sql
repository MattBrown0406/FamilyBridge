-- Permissions (a): every public table has RLS on and a row in matrix.sql; tables marked 'server' have no policy, the
-- others have at least one; no policy lets anon (or PUBLIC) see rows unconditionally; storage buckets match the matrix.
-- Local throwaway database only (scripts/sql-tests.sh). One transaction, rolled back.
begin;
\ir matrix.sql

do $$
declare bad text;
begin
  -- RLS on everywhere.
  select string_agg(c.relname, ', ' order by c.relname) into bad
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity;
  if bad is not null then raise exception 'FAIL: RLS is off on public tables: %', bad; end if;

  -- Every table is in the matrix, and the matrix lists no table that's gone.
  select string_agg(c.relname, ', ' order by c.relname) into bad
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
     and not exists (select 1 from perm_tables t where t.name = c.relname);
  if bad is not null then raise exception 'FAIL: tables missing from supabase/tests/permissions/matrix.sql (perm_tables): %', bad; end if;
  select string_agg(t.name, ', ' order by t.name) into bad
    from perm_tables t where to_regclass('public.' || quote_ident(t.name)) is null;
  if bad is not null then raise exception 'FAIL: perm_tables lists tables that don''t exist: %', bad; end if;

  -- Views in public would bypass RLS unless security_invoker; there are none today, so any new one needs a look.
  select string_agg(c.relname, ', ') into bad
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('v', 'm')
     and not coalesce(c.reloptions @> array['security_invoker=true'], false);
  if bad is not null then raise exception 'FAIL: public views without security_invoker (they skip RLS): %', bad; end if;

  -- Server-only tables have no policy; app tables have at least one.
  select string_agg(distinct p.tablename, ', ') into bad
    from pg_policies p join perm_tables t on t.name = p.tablename where p.schemaname = 'public' and t.area = 'server';
  if bad is not null then raise exception 'FAIL: tables marked server in matrix.sql have policies (update the matrix and PERMISSIONS.md): %', bad; end if;
  select string_agg(t.name, ', ' order by t.name) into bad
    from perm_tables t where t.area <> 'server'
     and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t.name);
  if bad is not null then raise exception 'FAIL: tables with no policy that matrix.sql says the app reads: %', bad; end if;

  -- No policy open to anon/PUBLIC with an always-true condition.
  select string_agg(format('%s.%s', p.tablename, p.policyname), ', ') into bad
    from pg_policies p
   where p.schemaname in ('public', 'storage')
     and (p.roles && array['public', 'anon']::name[])
     and (btrim(coalesce(p.qual, ''), '() ') = 'true' or btrim(coalesce(p.with_check, ''), '() ') = 'true');
  if bad is not null then raise exception 'FAIL: policies open to anon with an always-true condition: %', bad; end if;

  -- Storage buckets.
  select string_agg(coalesce(b.id, m.id), ', ') into bad
    from storage.buckets b full join perm_buckets m on m.id = b.id
   where b.id is null or m.id is null or b.public is distinct from m.public;
  if bad is not null then raise exception 'FAIL: storage buckets differ from perm_buckets (missing, extra or public flag): %', bad; end if;
  if exists (select 1 from pg_class where oid = 'storage.objects'::regclass and not relrowsecurity) then
    raise exception 'FAIL: RLS is off on storage.objects';
  end if;
end $$;

rollback;
