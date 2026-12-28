begin;
do $$
declare
  org uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid(); u uuid:=gen_random_uuid();
  l uuid:=gen_random_uuid(); n text:=repeat('a',32); sub text:=repeat('e',64);
  addr text:='early-'||u||'@example.invalid'; proof text:=fb_starter.email_tag(addr,n);
  grp uuid; tag text:=repeat('c',64); draft jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at) values(u,addr,now());
  insert into public.organizations(id,name,kind,plan,plan_until) values(org,'Test','interventionist','solo',now()+interval '7 days');
  insert into public.org_staff(id,org_id,user_id,name,status,role) values(staff,org,u,'Example','active','owner');
  perform set_config('request.jwt.claim.sub',u::text,true);
  assert not has_function_privilege('authenticated','public.start_rf_group(text,text,text,text,text,text[])','execute');
  assert not has_function_privilege('anon','public.rf_groups(uuid,text,uuid,uuid)','execute');
  assert public.start_rf_group(n,sub,proof,null,tag,array['diagnosis']) is null;
  assert public.start_rf_group(n,sub,repeat('0',64),null,tag,array['support']) is null;
  assert not exists(select from fb_starter.accounts where user_id=u);
  draft:=public.start_rf_group(n,sub,proof,null,tag,array['preparation','support']);
  assert length(draft->>'reference')=8 and draft->>'code' is not null;
  assert (public.start_rf_group(n,sub,proof,null,tag,array['home'])->>'unchanged')::boolean;
  assert jsonb_array_length(public.rf_groups(org,'list'))=1;
  grp:=(public.rf_groups(org,'list')->0->>'id')::uuid;
  assert not exists(select from public.family_links where org_id=org);
  insert into public.families(id,name) values(l,'Synthetic');
  insert into public.family_links(id,org_id,family_id,scopes) values(l,org,l,'{"plan":false}');
  assert public.rf_groups(org,'attach',grp,l) is null;
  update public.family_links set scopes='{"plan":true}' where id=l;
  perform public.family_starter(l,'issue');
  assert public.rf_groups(org,'attach',grp,l) is null;
  perform public.family_starter(l,'clear');
  assert public.rf_groups(org,'attach',grp,l)->>'ok'='true';
  assert public.rf_groups(org,'attach',grp,l) is null;
  assert public.family_starter(l,'read')->'topics'='["preparation","support"]'::jsonb;
  assert public.rf_groups(org,'list')='[]'::jsonb;
  perform public.start_rf_group(n,sub,proof,null,tag,array['home']);
  perform public.unlink_referralfit();
  assert public.rf_groups(org,'list')='[]'::jsonb;
end $$;
rollback;
