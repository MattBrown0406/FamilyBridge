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
do $$ begin
 if has_schema_privilege('authenticated','fb_support','usage') or has_function_privilege('anon','public.support_center(uuid,uuid,jsonb)','execute') then raise exception 'unexpected access'; end if;
 perform fb_support.deliver();
end $$;
rollback;
