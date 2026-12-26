-- Read-only. All rows should be true. No family data is read.
with checks as (
 select 'Protected table: '||t.name as check_name, coalesce(c.relrowsecurity
   and not exists(select 1 from pg_policy where polrelid=c.oid)
   and not has_table_privilege('authenticated',c.oid,'SELECT, INSERT, UPDATE, DELETE')
   and not has_table_privilege('anon',c.oid,'SELECT, INSERT, UPDATE, DELETE'),false) as passed
 from unnest(array['program_enrollments','program_items','program_replies','program_pulses','program_hosts','program_slots']) t(name)
 left join pg_class c on c.oid=to_regclass('public.'||t.name)
 union all
 select 'Function: '||f.name, coalesce(p.prosecdef and not has_function_privilege('anon',p.oid,'EXECUTE')
     and has_function_privilege('authenticated',p.oid,'EXECUTE')=f.app_access,false)
 from (values ('organization_programs(uuid,uuid,uuid,jsonb)',true),('program_benchmarks(uuid,date,text)',true),
  ('academy_video_access(text,boolean)',true),('family_sponsor(uuid)',false),
  ('program_item_visible(public.program_items,uuid)',false)) f(name,app_access)
 left join pg_proc p on p.oid=case when to_regtype('public.program_items') is not null then to_regprocedure('public.'||f.name) end
 union all
 select 'Trigger: '||t.name, exists(select 1 from pg_trigger where tgname=t.name and tgrelid=to_regclass(t.rel)
   and tgenabled in ('O','A') and tgfoid=to_regprocedure('public.'||t.name||'()'))
 from (values ('program_link_changed','public.family_links'),('program_session_time','public.care_sessions')) t(name,rel)
 union all select 'Private video storage',exists(select 1 from storage.buckets where id='academy-video'
   and not public and file_size_limit=52428800 and allowed_mime_types=array['video/mp4'])
 union all select 'Video policies',count(*)=3 from pg_policies where schemaname='storage' and tablename='objects'
   and policyname in ('academy_video_add','academy_video_read','academy_video_remove') and 'authenticated'=any(roles)
 union all select 'Programs enabled',exists(select 1 from public.feature_switches
   where key='organization_programs' and scope='global' and enabled)
) select * from checks order by passed, check_name;
