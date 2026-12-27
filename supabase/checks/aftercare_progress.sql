-- Read-only installation check. No personal records or document contents.
select 'Protected table '||n as check_name, coalesce(c.relrowsecurity and not exists
   (select from pg_policy where polrelid=c.oid) and not exists
   (select from unnest(array['authenticated','anon','service_role']) r
    where has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE')),false) as passed
from unnest(array['episodes','people','tasks','shares','entries']) n
left join pg_class c on c.oid=to_regclass('fb_aftercare.'||n)
union all
select 'Authenticated API',exists(select from pg_proc p
 where p.oid=to_regprocedure('public.aftercare_progress(uuid,jsonb)') and p.prosecdef
   and has_function_privilege('authenticated',p.oid,'EXECUTE')
   and not has_function_privilege('anon',p.oid,'EXECUTE')
   and not has_function_privilege('service_role',p.oid,'EXECUTE'))
union all
select 'Retirement trigger '||n,exists(select from pg_trigger where tgname=n
  and tgrelid=to_regclass('public.'||rel) and tgenabled in ('O','A')
  and tgfoid=to_regprocedure('fb_aftercare.retire()'))
from (values ('aftercare_link','family_links'),('aftercare_program','program_enrollments'),
             ('aftercare_member','family_members'),('aftercare_staff','org_staff')) v(n,rel)
union all
select 'Global switch installed',exists(select from public.feature_switches
  where key='aftercare_progress' and scope='global')
order by 1;
