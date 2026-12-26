begin;
-- Disposable users, ten separate families in one practice, and one referring professional.
create function pg_temp.ident(n int) returns uuid language sql immutable as $$
  select ('ba000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id) select pg_temp.ident(n) from generate_series(1,11) n;
set local session_replication_role = replica;
insert into families(id,name) select pg_temp.ident(100+n),'Test '||n from generate_series(1,10) n;
insert into family_members(id,user_id,family_id,name,role,status)
  select pg_temp.ident(200+n),pg_temp.ident(n),pg_temp.ident(100+n),'Helper','parent','active'
  from generate_series(1,10) n;
insert into organizations(id,name,kind,plan,plan_until) values
  (pg_temp.ident(20),'Center','treatment_center','organization',now()+interval '60 days'),
  (pg_temp.ident(21),'Referrer','interventionist','practice',now()+interval '60 days');
insert into org_staff(id,org_id,user_id,name,role,status)
  select pg_temp.ident(10+n),pg_temp.ident(n),pg_temp.ident(11),'Host','owner','active' from generate_series(20,21) n;
insert into family_links(id,family_id,org_id,status,kind)
  select pg_temp.ident(300+n),pg_temp.ident(100+n),pg_temp.ident(20),'active','ongoing' from generate_series(1,10) n;
insert into family_links(id,family_id,org_id,status,kind) values
  (pg_temp.ident(311),pg_temp.ident(101),pg_temp.ident(21),'active','ongoing');
insert into family_members(id,user_id,family_id,name,role,status)
 values(pg_temp.ident(222),pg_temp.ident(2),pg_temp.ident(101),'Member','sibling','active');
insert into boundaries(family_id,owner_id,category,if_text,then_text,agreements) values
 (pg_temp.ident(101),pg_temp.ident(201),'money','Rent','No financial help',jsonb_build_object(pg_temp.ident(201)::text,'agree',pg_temp.ident(222)::text,'agree')),
 (pg_temp.ident(101),pg_temp.ident(201),'money','Rent','Proposed',jsonb_build_object(pg_temp.ident(201)::text,'agree')),
 (pg_temp.ident(101),pg_temp.ident(201),'money','Rent','Disputed',jsonb_build_object(pg_temp.ident(201)::text,'agree',pg_temp.ident(222)::text,'discuss')),
 (pg_temp.ident(103),pg_temp.ident(203),'money','Utilities','No direct cash',jsonb_build_object(pg_temp.ident(203)::text,'agree'));
set local session_replication_role = origin;
create function pg_temp.center(n int, family int, practice int, cmd jsonb default '{"op":"read"}') returns jsonb language plpgsql as $$
begin
 perform set_config('request.jwt.claim.sub',pg_temp.ident(n)::text,true);
 return public.support_center(case when family>0 then pg_temp.ident(100+family) end,case when practice>0 then pg_temp.ident(practice) end,cmd);
end $$;
set local role authenticated;
do $$
declare x jsonb; q uuid; blocked boolean:=false;
begin
 begin perform pg_temp.center(3,1,0); exception when raise_exception then blocked:=true; end;
 if not blocked then raise exception 'cross family'; end if;
 x:=pg_temp.center(1,1,0,'{"op":"prefs","enabled":[1,4],"cadence":15,"weekends":true,"mentions":false,"tz":"UTC"}');
 if public.live_agreements(pg_temp.ident(101)) is distinct from '[{"when":"Rent","response":"No financial help"}]'::jsonb
 or public.live_agreements(pg_temp.ident(103)) is not null then raise exception 'wrong agreements'; end if;
 if x#>>'{prefs,cadence}' is distinct from '15' then raise exception 'settings'; end if;
 perform pg_temp.center(11,0,20,'{"op":"create","kind":"lesson","step":0,"title":"Start","body":"What to expect"}');
 perform pg_temp.center(11,0,20,'{"op":"create","kind":"lesson","step":5,"title":"Later","body":"Boundaries"}');
 perform pg_temp.center(11,1,20,'{"op":"create","kind":"note","title":"Staff only"}');
 perform pg_temp.center(1,1,0,'{"op":"create","kind":"support","title":"Private"}');
 x:=pg_temp.center(1,1,0,jsonb_build_object('op','create','kind','join','title','Enroll','org',pg_temp.ident(20)));
 if x::text like '%Staff only%' or x::text like '%Later%' or x::text not like '%What to expect%' then raise exception 'lesson schedule or internal note'; end if;
 x:=pg_temp.center(1,1,0,jsonb_build_object('op','create','kind','question','org',pg_temp.ident(20),'title','Where to meet?','body','Orientation'));
 select (v->>'id')::uuid into strict q from jsonb_array_elements(x->'cards') v where v->>'kind'='question';
 x:=pg_temp.center(11,1,20);
 if x::text like '%Private%' or x::text not like '%Where to meet?%' or x#>>'{alerts,0,source}' is distinct from 'question' then raise exception 'scope or alert'; end if;
 if not exists(select from jsonb_array_elements(pg_temp.center(11,0,20)->'links') link
    where link->>'family'=pg_temp.ident(101)::text and (link->>'pending')::int=1) then raise exception 'no practice alert'; end if;
 perform pg_temp.center(11,1,20,jsonb_build_object('op','assign','id',q,'subject',pg_temp.ident(30)));
 perform pg_temp.center(11,1,20,jsonb_build_object('op','reply','id',q,'body','See welcome guide'));
 if pg_temp.center(1,1,0)::text not like '%See welcome guide%' then raise exception 'no reply'; end if;
 if pg_temp.center(11,1,21)::text like '%Where to meet?%' then raise exception 'other organization'; end if;
 perform pg_temp.center(1,1,0,jsonb_build_object('op','remove','id',q));
 if pg_temp.center(11,1,20)::text like '%Where to meet?%' then raise exception 'stale'; end if;
end $$;
reset role;
-- Exercise release changes, opt-in, elapsed time, and withdrawal without sending a push.
set local session_replication_role=replica;
insert into chat_messages(id,family_id,member_id,posted_by,kind,text,at)
 values(pg_temp.ident(501),pg_temp.ident(101),pg_temp.ident(201),pg_temp.ident(201),'message','@Provider test',now());
insert into helper_breaks(id,family_id,member_id,day,slot,task)
 select pg_temp.ident(510+n),pg_temp.ident(101),pg_temp.ident(201),current_date+n,'morning','calls' from generate_series(1,3) n;
update family_links set created_at=now()-interval '10 days',connected_at=now()-interval '10 days' where id=pg_temp.ident(301);
set local session_replication_role=origin;
do $$
declare a fb_support.events; c fb_support.cards;
begin
 perform fb_support.emit(pg_temp.ident(101),null,1,'chat',pg_temp.ident(501),now(),pg_temp.ident(1),pg_temp.ident(201),null,true);
 select * into strict a from fb_support.events where ref=pg_temp.ident(501);
 if fb_support.allowed(a,pg_temp.ident(11),pg_temp.ident(101),pg_temp.ident(20)) then raise exception 'missing release'; end if;
 insert into chat_releases(member_id,org_id,family_id,answer,signed_name,answered_at)
 values(pg_temp.ident(201),pg_temp.ident(20),pg_temp.ident(101),'signed','Testing',now()-interval '1 hour');
 if not fb_support.allowed(a,pg_temp.ident(11),pg_temp.ident(101),pg_temp.ident(20)) then raise exception 'signed release'; end if;
 update chat_releases set ended_at=now() where member_id=pg_temp.ident(201);
 if fb_support.allowed(a,pg_temp.ident(11),pg_temp.ident(101),pg_temp.ident(20)) then raise exception 'ended release'; end if;
 perform pg_temp.center(1,1,0,jsonb_build_object('op','create','kind','consent','org',pg_temp.ident(20),'title','Follow-up'));
 update fb_support.cards set created=now()-interval '6 days' where kind='consent' and member_id=pg_temp.ident(201) returning * into strict c;
 insert into fb_support.events(family_id,category,source,ref,at_time)
 select pg_temp.ident(101),4,'break',pg_temp.ident(510+n),now()-n*interval '1 day' from generate_series(1,2) n;
 if fb_support.signal(c) is not null then raise exception 'premature signal'; end if;
 insert into fb_support.events(family_id,category,source,ref,at_time)
 values(pg_temp.ident(101),4,'break',pg_temp.ident(513),now()-interval '3 days');
 if fb_support.signal(c)->>'open' is distinct from '3' then raise exception 'missing opt-in signal'; end if;
 perform fb_support.deliver();
 select * into strict a from fb_support.events where ref=c.id and source='signal';
 if not fb_support.allowed(a,pg_temp.ident(11),pg_temp.ident(101),pg_temp.ident(20)) then raise exception 'authorized signal'; end if;
 perform pg_temp.center(1,1,0,jsonb_build_object('op','remove','id',c.id));
 if fb_support.allowed(a,pg_temp.ident(11),pg_temp.ident(101),pg_temp.ident(20)) then raise exception 'withdrawal'; end if;
end $$;
do $$ begin
 if has_schema_privilege('authenticated','fb_support','usage') or has_function_privilege('anon','public.support_center(uuid,uuid,jsonb)','execute') then raise exception 'unexpected access'; end if;
 perform fb_support.deliver();
end $$;
rollback;
