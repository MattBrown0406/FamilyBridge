-- Read-only checks for a fully migrated test branch. Do not use a stubbed
-- lookup, billing check, or staff identity to satisfy a failed check.
do $$
declare t regclass;
begin
  if to_regprocedure('public.pro_has_ongoing_link(uuid)') is null
    or not exists(select from information_schema.columns where table_schema='public'
      and table_name='family_links' and column_name='connected_at') then
    raise exception 'Incomplete schema. Rebuild staging from the ordered repository migrations.';
  end if;
  foreach t in array array['public.care_tasks'::regclass,'public.goals'::regclass,'public.boundaries'::regclass] loop
    if not (has_table_privilege('authenticated',t,'insert') and has_table_privilege('authenticated',t,'select')
      and has_table_privilege('authenticated',t,'update') and has_table_privilege('authenticated',t,'delete')
      and exists(select from pg_class where oid=t and relrowsecurity)
      and exists(select from pg_policy where polrelid=t)) then raise exception 'Check API access and row policies on %',t; end if;
  end loop;
  if not (has_function_privilege('service_role','public.rf_invitation(text,text,text,text)','execute')
    and has_function_privilege('authenticated','public.family_starter(uuid,text)','execute')
    and has_function_privilege('service_role','public.exchange_rf_progress(text,text,text,text)','execute'))
    or has_function_privilege('authenticated','public.rf_invitation(text,text,text,text)','execute')
    or has_function_privilege('anon','public.rf_invitation(text,text,text,text)','execute')
    or has_table_privilege('authenticated','fb_starter.drafts','select') then
    raise exception 'Private provider handoff permissions are incomplete or too broad.';
  end if;
end $$;
select 'FamilyBridge prerequisites passed' as result;
