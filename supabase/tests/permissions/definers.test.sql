-- Permissions (b) + (c): every SECURITY DEFINER function in public pins its search_path, is listed in matrix.sql, and
-- anon/authenticated can EXECUTE only what the matrix allows: 'server' = neither, 'authenticated' = not anon,
-- 'trigger' = returns trigger (Postgres won't run it outside a trigger), 'anon' = anyone.
-- Local throwaway database only (scripts/sql-tests.sh). One transaction, rolled back.
begin;
\ir matrix.sql

create temp table definers as
select p.oid, p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as signature, p.proconfig,
       p.prorettype = 'trigger'::regtype as is_trigger,
       has_function_privilege('anon', p.oid, 'execute') as anon_exec,
       has_function_privilege('authenticated', p.oid, 'execute') as auth_exec
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef;

do $$
declare bad text;
begin
  -- (b) SET search_path on every SECURITY DEFINER function (an empty or user-writable path lets a caller's objects in).
  select string_agg(d.signature, ', ' order by d.signature) into bad
    from definers d
   where not exists (select 1 from unnest(coalesce(d.proconfig, '{}')) c where c like 'search_path=%' and c <> 'search_path=');
  if bad is not null then raise exception 'FAIL: SECURITY DEFINER functions without SET search_path: %', bad; end if;
  select string_agg(d.signature, ', ' order by d.signature) into bad
    from definers d, unnest(d.proconfig) c
   where c like 'search_path=%' and c ~ '\$user';
  if bad is not null then raise exception 'FAIL: SECURITY DEFINER search_path includes $user: %', bad; end if;

  -- Every definer is in the matrix; the matrix lists none that's gone.
  select string_agg(d.signature, ', ' order by d.signature) into bad
    from definers d where not exists (select 1 from perm_functions f where f.signature = d.signature);
  if bad is not null then raise exception 'FAIL: SECURITY DEFINER functions missing from matrix.sql (perm_functions): %', bad; end if;
  select string_agg(f.signature, ', ' order by f.signature) into bad
    from perm_functions f where not exists (select 1 from definers d where d.signature = f.signature);
  if bad is not null then raise exception 'FAIL: perm_functions lists functions that are not SECURITY DEFINER in public (gone or renamed): %', bad; end if;

  -- (c) EXECUTE as the matrix says.
  select string_agg(d.signature, ', ' order by d.signature) into bad
    from definers d join perm_functions f using (signature)
   where f.access = 'server' and (d.anon_exec or d.auth_exec);
  if bad is not null then raise exception 'FAIL: server-only functions callable by anon/authenticated: %', bad; end if;
  select string_agg(d.signature, ', ' order by d.signature) into bad
    from definers d join perm_functions f using (signature)
   where f.access = 'authenticated' and d.anon_exec;
  if bad is not null then raise exception 'FAIL: signed-in-only functions callable by anon: %', bad; end if;
  select string_agg(d.signature, ', ' order by d.signature) into bad
    from definers d join perm_functions f using (signature)
   where (f.access = 'trigger') <> d.is_trigger;
  if bad is not null then raise exception 'FAIL: matrix access ''trigger'' doesn''t match the return type for: %', bad; end if;
  -- An 'authenticated' function that signed-in users can't run is a stale row too.
  select string_agg(d.signature, ', ' order by d.signature) into bad
    from definers d join perm_functions f using (signature)
   where f.access in ('authenticated', 'anon') and not d.auth_exec;
  if bad is not null then raise exception 'FAIL: matrix says signed-in users may call these, but they can''t (update matrix.sql): %', bad; end if;
end $$;

rollback;
