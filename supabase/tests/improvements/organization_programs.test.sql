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
set local session_replication_role = origin;
create function pg_temp.program(n int, link int, cmd jsonb) returns jsonb language plpgsql as $$
declare u uuid := pg_temp.ident(n);
begin
  perform set_config('request.jwt.claim.sub',u::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);
  return organization_programs(pg_temp.ident(case when link=11 then 21 else 20 end),
    case when link>0 then pg_temp.ident(300+link) end,
    case when n<>11 then pg_temp.ident(200+n) end,cmd);
end $$;
create function pg_temp.refused(n int, link int, cmd jsonb) returns void language plpgsql as $$
begin
  begin
    perform pg_temp.program(n,link,cmd);
  exception when raise_exception then return;
  end;
  raise exception 'unexpectedly allowed %',cmd;
end $$;
set local role authenticated;
do $$
declare
  x jsonb;
  period date := date_trunc('month',now() at time zone 'UTC')::date;
  lesson jsonb := jsonb_build_object('id',pg_temp.ident(500),'op','publish','kind','lesson',
    'audience','both','title','Practice','body','Instructions','exercise','Try this','poll','Helpful?');
begin
  perform pg_temp.refused(1,11,'{"op":"primary","on":true}');
  perform pg_temp.refused(11,11,'{"op":"offer"}');
  perform pg_temp.refused(11,11,lesson);
  perform pg_temp.refused(2,1,'{"op":"read"}');
  perform pg_temp.refused(11,1,jsonb_build_object('op','discharge','day',current_date,'guidance','Plan'));
  perform pg_temp.program(1,1,'{"op":"primary","on":true}');
  perform pg_temp.program(11,1,jsonb_build_object('op','discharge','day',current_date,'guidance','Plan'));
  perform pg_temp.program(1,1,'{"op":"step","step":"home","on":true}');
  perform pg_temp.refused(1,1,'{"op":"step","step":"three","on":true}');
  x := pg_temp.program(11,1,'{"op":"read"}');
  if x#>>'{enrollment,milestones}' is not null then raise exception 'progress private'; end if;
  perform pg_temp.program(1,1,'{"op":"share","on":true}');
  x := pg_temp.program(11,1,'{"op":"read"}');
  if x#>>'{enrollment,milestones,home}' is null then raise exception 'missing progress'; end if;
  perform pg_temp.program(1,1,'{"op":"share","on":false}');
  perform pg_temp.program(11,0,lesson);
  for n in 1..10 loop
    perform pg_temp.program(n,n,'{"op":"reporting","on":true}');
    perform pg_temp.program(n,n,'{"op":"pulse","agreement":4,"consistency":3}');
    perform pg_temp.program(n,n,jsonb_build_object('op','vote','id',pg_temp.ident(500),'vote',2));
    x := pg_temp.program(11,0,'{"op":"read"}');
    if n=4 and x#>>'{items,0,votes}' is not null then raise exception 'small poll'; end if;
    if n=5 and x#>>'{items,0,votes,1}' is distinct from '5' then raise exception 'missing votes'; end if;
    if n=9 and program_benchmarks(pg_temp.ident(20),period,null)<>'{}'::jsonb then raise exception 'small report'; end if;
  end loop;
  x := program_benchmarks(pg_temp.ident(20),period,null);
  if (x#>>'{practice_agreement,value}')::numeric is distinct from 4 or x?'practice_wellbeing' then raise exception 'bad ratings %',x; end if;
  perform pg_temp.program(10,10,'{"op":"reporting","on":false}');
  perform pg_temp.program(11,0,'{"op":"read"}');
  if program_benchmarks(pg_temp.ident(20),period,null)<>'{}'::jsonb then raise exception 'withdrawal'; end if;
  for n in 1..2 loop
    perform pg_temp.program(11,n,'{"op":"offer"}');
    x := pg_temp.program(n,n,'{"op":"accept"}');
    if x#>>'{enrollment,alumni}' is distinct from 'false' then raise exception 'early alumni'; end if;
  end loop;
end $$;
reset role;
update family_links set status='revoked',ended_by='practice',revoked_at=now()-interval '30 days'
  where id in (pg_temp.ident(301),pg_temp.ident(302));
do $$ begin
  if not exists(select 1 from family_sponsor(pg_temp.ident(102))) then raise exception 'lost alumni sponsorship'; end if;
end $$;
set local role authenticated;
do $$
declare
  x jsonb;
  slot jsonb := jsonb_build_object('op','slot','host',pg_temp.ident(30),'id',pg_temp.ident(401),
    'at',now()+interval '1 day','url','https://meet.google.com/abc-defg-xyz');
  book jsonb := jsonb_build_object('op','book','id',pg_temp.ident(401));
begin
  perform pg_temp.refused(11,0,slot);
  perform pg_temp.program(11,0,jsonb_build_object('op','host','host',pg_temp.ident(30),'on',true));
  perform pg_temp.program(11,0,slot);
  perform pg_temp.refused(11,0,slot||jsonb_build_object('id',pg_temp.ident(402),'at',now()+interval '25 minutes 1 day'));
  x := pg_temp.program(1,1,'{"op":"read"}');
  if x#>>'{slots,0,id}' is null or x#>>'{slots,0,url}' is not null then raise exception 'invalid open time'; end if;
  x := pg_temp.program(1,1,book);
  if x#>>'{slots,0,url}' is distinct from slot->>'url' then raise exception 'missing link'; end if;
  perform pg_temp.refused(2,2,book);
  x := pg_temp.program(2,2,'{"op":"read"}');
  if x->'slots'<>'[]'::jsonb then raise exception 'another family booking'; end if;
  perform pg_temp.program(1,1,book||'{"op":"cancelSlot"}');
  x := pg_temp.program(1,1,'{"op":"leave"}');
  if x#>>'{enrollment,alumni}' is distinct from 'false' then raise exception 'still sponsored'; end if;
end $$;
reset role;
update organizations set plan='practice' where id=pg_temp.ident(20);
do $$ begin
  if exists(select 1 from family_sponsor(pg_temp.ident(102))) then raise exception 'sponsored after downgrade'; end if;
end $$;
rollback;
