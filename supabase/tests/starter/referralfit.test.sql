-- Synthetic data only.
begin;
do $$
declare
  org uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid(); u uuid:=gen_random_uuid();
  link uuid:=gen_random_uuid(); code text; draft jsonb;
begin
  insert into auth.users(id) values(u);
  insert into public.organizations(id,name,kind) values(org,'Demo','interventionist');
  insert into public.families(id,name) values(link,'Example');
  insert into public.org_staff(id,org_id,user_id,name,status,role) values(staff,org,u,'Example','active','owner');
  insert into public.family_links(id,org_id,family_id,scopes) values(link,org,link,'{"plan":true}');
  assert not has_function_privilege('authenticated','public.receive_family_starter(text,text[])','execute');
  assert not has_function_privilege('anon','public.family_starter(uuid,text)','execute');
  perform set_config('request.jwt.claim.sub',u::text,true);
  code:=public.family_starter(link,'issue')->>'code';
  assert length(code)=32;
  assert not public.receive_family_starter(code,array['diagnosis']);
  assert not public.receive_family_starter(code,array['alignment','alignment']);
  assert not public.receive_family_starter(code,array[null]::text[]);
  assert public.receive_family_starter(code,array['money','support']);
  assert not public.receive_family_starter(code,array['alignment']);
  draft:=public.family_starter(link,'read');
  assert draft->'topics'='["money","support"]'::jsonb;
  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  begin
    perform public.family_starter(link,'read');
    raise exception 'Another user read the draft';
  exception when no_data_found then null; end;
  perform set_config('request.jwt.claim.sub',u::text,true);
  update public.family_links set scopes='{}' where id=link;
  assert not exists(select from fb_starter.drafts where link_id=link);
  update public.family_links set scopes='{"plan":true}' where id=link;
  code:=public.family_starter(link,'issue')->>'code';
  perform public.family_starter(link,'clear');
  assert not public.receive_family_starter(code,array['support']);
  code:=public.family_starter(link,'issue')->>'code';
  update fb_starter.drafts set expires=now()-interval '1 minute' where link_id=link;
  assert not public.receive_family_starter(code,array['support']);
  code:=public.family_starter(link,'issue')->>'code';
  update public.org_staff set status='pending' where id=staff;
  assert not public.receive_family_starter(code,array['support']);
  assert not exists(select from fb_starter.drafts where link_id=link);
end $$;
rollback;
