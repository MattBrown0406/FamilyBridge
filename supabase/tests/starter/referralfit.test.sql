-- Synthetic data only.
begin;
do $$
declare
  org uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid(); u uuid:=gen_random_uuid();
  link uuid:=gen_random_uuid(); code text; draft jsonb; subject text:=repeat('b',64); email text:='verified-'||u||'@example.invalid';
begin
  insert into auth.users(id,email,email_confirmed_at) values(u,email,now());
  insert into public.organizations(id,name,kind,plan,plan_until) values(org,'Demo','interventionist','solo',now()+interval '7 days');
  insert into public.families(id,name) values(link,'Example');
  insert into public.org_staff(id,org_id,user_id,name,status,role) values(staff,org,u,'Example','active','owner');
  insert into public.family_links(id,org_id,family_id,scopes) values(link,org,link,'{"plan":true}');
  assert to_regprocedure('public.receive_family_starter(text,text[])') is null;
  assert to_regprocedure('public.exchange_rf_progress(text,text)') is null;
  assert has_function_privilege('service_role','public.receive_family_starter(text,text[],text,text)','execute');
  assert has_function_privilege('service_role','public.exchange_rf_progress(text,text,text,text)','execute');
  assert not has_function_privilege('authenticated','public.receive_family_starter(text,text[],text,text)','execute');
  assert not has_function_privilege('service_role','fb_starter.receive_family_starter(text,text[])','execute');
  assert not has_function_privilege('authenticated','public.exchange_rf_progress(text,text,text,text)','execute');
  assert not has_table_privilege('authenticated','fb_starter.accounts','select');
  assert not has_function_privilege('anon','public.family_starter(uuid,text)','execute');
  perform set_config('request.jwt.claim.sub',u::text,true);
  code:=public.family_starter(link,'issue')->>'code';
  assert length(code)=32;
  assert not has_function_privilege('authenticated','public.rf_invitation(text,text,text,text)','execute');
  assert public.rf_invitation(code,subject,fb_starter.email_tag(email,code))->>'code'=(select connect_code from public.organizations where id=org);
  assert public.rf_invitation(code,subject,fb_starter.email_tag('wrong@example.invalid',code)) is null;
  assert not public.receive_family_starter(code,array['aftercare','admission'],subject,fb_starter.email_tag(email,code));
  assert not public.receive_family_starter(code,array['home'],subject,null);
  assert not public.receive_family_starter(code,array['home'],subject,fb_starter.email_tag('other@example.invalid',code));
  assert not exists(select from fb_starter.accounts where user_id=u);
  assert not public.receive_family_starter(code,array['diagnosis'],subject,fb_starter.email_tag(email,code));
  assert not public.receive_family_starter(code,array['alignment','alignment'],subject,fb_starter.email_tag(email,code));
  assert not public.receive_family_starter(code,array[null]::text[],subject,fb_starter.email_tag(email,code));
  assert public.receive_family_starter(code,array['money','support'],subject,fb_starter.email_tag(email,code));
  assert not public.receive_family_starter(code,array['alignment'],subject,fb_starter.email_tag(email,code));
  draft:=public.family_starter(link,'read');
  assert draft->'topics'='["money","support"]'::jsonb;
  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  begin
    perform public.family_starter(link,'read');
    raise exception 'Another user read the draft';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',u::text,true);
  update public.family_links set scopes='{}' where id=link;
  assert not exists(select from fb_starter.drafts where link_id=link);
  update public.family_links set scopes='{"plan":true}' where id=link;
  code:=public.family_starter(link,'issue')->>'code';
  perform public.family_starter(link,'clear');
  assert not public.receive_family_starter(code,array['support'],subject,fb_starter.email_tag(email,code));
  code:=public.family_starter(link,'issue')->>'code';
  update fb_starter.drafts set expires=now()-interval '1 minute' where link_id=link;
  assert not public.receive_family_starter(code,array['support'],subject,fb_starter.email_tag(email,code));
  code:=public.family_starter(link,'issue')->>'code';
  delete from public.org_staff where id=staff;
  assert not public.receive_family_starter(code,array['support'],subject,fb_starter.email_tag(email,code));
  assert not exists(select from fb_starter.drafts where link_id=link);
end $$;
rollback;
