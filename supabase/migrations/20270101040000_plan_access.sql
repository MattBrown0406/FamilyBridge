-- Explicit client grants for hosted databases with restricted defaults.
begin;
do $$
declare t regclass;
begin
 foreach t in array array['public.care_tasks'::regclass,'public.goals'::regclass,'public.boundaries'::regclass] loop
   if not exists(select from pg_class where oid=t and relrowsecurity)
      or not exists(select from pg_policy where polrelid=t) then
     raise exception 'Restore plan access policies on % before enabling access',t;
   end if;
 end loop;
end $$;
grant select,insert,update,delete on public.care_tasks, public.goals, public.boundaries to authenticated;
commit;
