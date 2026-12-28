begin;
-- Separate from the shared family feed, exports, provider chat, push and AI context.
create table fb_starter.invited_families(family uuid primary key references public.families(id) on delete cascade);
insert into fb_starter.invited_families select distinct family_id from public.family_links where kind='ongoing';
create function fb_starter.remember_org() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.kind='ongoing' then insert into fb_starter.invited_families values(new.family_id) on conflict do nothing; end if;
 return new;
end $$;
create trigger remember_org after insert or update of kind,family_id on public.family_links for each row execute function fb_starter.remember_org();
create function public.create_invited_family(p_name text,p_member_name text,p_role text,p_relation text)
returns uuid language plpgsql security definer set search_path='' as $$
declare fid uuid;
begin
 if auth.uid() is null then return null; end if;
 fid:=public.create_family(p_name,p_member_name,p_role,p_relation);
 insert into fb_starter.invited_families values(fid) on conflict do nothing;
 return fid;
end $$;
create table fb_starter.baselines(family uuid primary key references public.families(id) on delete cascade,
 respondent uuid references auth.users(id) on delete set null, answers jsonb not null, recorded timestamptz default now());
create table fb_starter.prep(
 id uuid primary key default gen_random_uuid(), family uuid references public.families(id) on delete cascade,
 leader uuid not null references auth.users(id) on delete cascade,
 link uuid references public.family_links(id) on delete cascade,
 staff uuid references public.org_staff(id) on delete cascade,
 started timestamptz default now(), ended timestamptz, rev integer default 0,
 checks jsonb default '{}',program jsonb default '{}', program_name text, safety text default 'unknown',credibility text default 'unknown',
 unique(family,leader));
create table fb_starter.helpers(room uuid references fb_starter.prep on delete cascade,
 member uuid references public.family_members(id) on delete cascade, account uuid references auth.users(id) on delete cascade,
 draft text, shared boolean default false, feedback text,primary key(room,member));
create table fb_starter.notes(room uuid, member uuid, created timestamptz default clock_timestamp(),
 goal text, obstacle text, support text, worked text, confidence integer, consent boolean default false,
 foreign key(room,member) references fb_starter.helpers on delete cascade);
create index prep_history on fb_starter.notes(room,member,created desc);
create table fb_starter.prep_steps(id uuid primary key default gen_random_uuid(),room uuid references fb_starter.prep on delete cascade,
 kind text, value text, created timestamptz default clock_timestamp(), tasks jsonb default '{}',checks jsonb,program jsonb);
create index prep_steps_by_room on fb_starter.prep_steps(room,created desc);
create table fb_starter.prep_transfer(plan uuid primary key references fb_starter.plans on delete cascade,
 summary jsonb, received timestamptz default now());
alter table fb_starter.invited_families enable row level security;
alter table fb_starter.baselines enable row level security;
alter table fb_starter.prep enable row level security;
alter table fb_starter.helpers enable row level security;
alter table fb_starter.notes enable row level security;
alter table fb_starter.prep_steps enable row level security;
alter table fb_starter.prep_transfer enable row level security;
revoke all on fb_starter.invited_families,fb_starter.baselines,fb_starter.prep,fb_starter.helpers,fb_starter.notes,fb_starter.prep_steps,fb_starter.prep_transfer from public,anon,authenticated;
revoke all on function fb_starter.remember_org() from public,anon,authenticated;
-- Remove access and private drafts when the participant's identity or eligibility changes.
create function fb_starter.prep_membership() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and row(old.role,old.status,old.family_id,old.user_id) is not distinct from row(new.role,new.status,new.family_id,new.user_id) then return null; end if;
 delete from fb_starter.helpers where member=old.id;
 delete from fb_starter.prep where family=old.family_id and leader=old.user_id and link is null;
 return null;
end $$;
create trigger clear_preparation after update of status,role,user_id,family_id or delete on public.family_members for each row
 execute function fb_starter.prep_membership();
revoke all on function fb_starter.prep_membership() from public,anon,authenticated;


-- An authorised, manual handoff can carry planning flags, never assessment answers or letters.
alter function public.rf_care(text,text,text,text,text,jsonb) set schema fb_starter;
create function public.rf_care(p_nonce text,p_subject text,p_proof text,p_tag text,p_action text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; pid uuid;
begin
 if p_action<>'prepare' then return fb_starter.rf_care(p_nonce,p_subject,p_proof,p_tag,p_action,p_input); end if;
 result:=fb_starter.rf_care(p_nonce,p_subject,p_proof,p_tag,'status','{}');
 if result->>'state' is distinct from 'attached' or jsonb_typeof(p_input) is distinct from 'object'
 or (p_input-array['safety','alignment','credibility','unknown','checks','event'] <> '{}')
 or jsonb_typeof(p_input->'checks') is distinct from 'object'
 or exists(select from jsonb_each(p_input->'checks') where key not in ('alignment','letters','limits','money','placement','benefits','transport','refusal','coaching')
 or jsonb_typeof(value)<>'string' or value#>>'{}' not in ('confirmed','review','na'))
 or exists(select from jsonb_each(p_input) where key not in ('checks','event') and jsonb_typeof(value)<>'boolean')
 or coalesce(p_input->>'event','') not in ('','accepted','refused','delayed','early','completed','returned') then return null;end if;
 select p.id into pid from fb_starter.plans p join fb_starter.accounts a on a.user_id=p.provider where a.rf_subject=p_subject and p.case_tag=p_tag;
 if pid is null then return null; end if;
 insert into fb_starter.prep_transfer(plan,summary) values(pid,p_input) on conflict(plan) do update set summary=excluded.summary,received=now();
 return '{"state":"saved"}';
end $$;
revoke all on function public.rf_care(text,text,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.rf_care(text,text,text,text,text,jsonb) to service_role;
create view fb_starter.live_prep as
 select r.* from fb_starter.prep r
 where (r.link is null and not exists(select from fb_starter.invited_families i where i.family=r.family)
 and exists(select from public.family_subscriptions s join public.family_members m on m.family_id=s.family_id
  and m.user_id=s.subscriber_user_id and m.status='active' and m.role in ('parent','spouse','sibling','grandparent')
  where s.family_id=r.family and s.subscriber_user_id=r.leader and s.active_until>now() and s.product_id is not null))
 or exists(select from public.family_links l join public.org_staff s on s.org_id=l.org_id and s.status='active'
 where s.id=r.staff and s.user_id=r.leader and l.id=r.link and l.family_id=r.family and l.status='active'
 and l.kind='ongoing' and l.scopes @> '{"plan":true}' and (l.expires_at is null or l.expires_at>now()) and public.org_plan_active(l.org_id));
revoke all on fb_starter.live_prep from public,anon,authenticated;
create function public.preparation_room(p_action text,p_link uuid default null,p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); fid uuid; mid uuid; sid uuid; r fb_starter.prep; rid uuid; member_id uuid;
 act text:=p_action; who text; k text:=p_input->>'key'; v text:=p_input->>'value'; ans jsonb:=p_input->'answers';
 res jsonb; intake jsonb; transferred jsonb; ev fb_starter.prep_steps; allowed boolean:=false;
begin
 if uid is null or jsonb_typeof(p_input) is distinct from 'object' then return null;end if;
 if act='brief' then
  select coalesce(jsonb_agg(jsonb_build_object('id',q.family,'family',(select name from public.families where id=q.family),'start',q.started,'ended',q.ended,
    'safety',q.safety,'credibility',q.credibility,'checks',q.checks,'program',q.program,
    'event',e.value,'tasks',e.tasks,'at',e.created,'summary',t.summary,'review',review.value,
    'waiting',exists(select from fb_starter.helpers h where h.room=q.id and h.shared and h.feedback is null))), '[]') into res
   from fb_starter.live_prep q join public.org_staff s on s.id=q.staff and s.org_id=(p_input->>'org')::uuid
   left join fb_starter.plans p on p.link_id=q.link and p.staff_id=q.staff and p.provider=uid
   left join fb_starter.prep_transfer t on t.plan=p.id
   left join lateral(select * from fb_starter.prep_steps where room=q.id and kind='outcome' order by created desc limit 1) e on true
   left join lateral(select value from fb_starter.prep_steps where room=q.id and kind='review' order by created desc limit 1) review on true
   where q.leader=uid;
  return jsonb_build_object('rows',res);
 end if;
 if p_link is not null then
  select l.family_id,s.id into fid,sid from public.family_links l join public.org_staff s on s.org_id=l.org_id
   where l.id=p_link and s.user_id=uid and s.status='active' and l.status='active' and l.kind='ongoing'
    and l.scopes @> '{"plan":true}' and (l.expires_at is null or l.expires_at>now()) and public.org_plan_active(l.org_id) for share;
  if not found then return null;end if;
  who:='guided';
  select jsonb_build_object('at',t.received,'summary',t.summary) into transferred from fb_starter.prep_transfer t
   join fb_starter.plans p on p.id=t.plan where p.link_id=p_link and p.staff_id=sid and p.provider=uid;
 else
  select m.family_id,m.id into fid,mid from public.family_members m where m.user_id=uid and m.status='active'
   and m.role in ('parent','spouse','sibling','grandparent') for share;
  if not found then return null; end if;
  if not exists(select from fb_starter.invited_families where family=fid) and exists(select from public.family_subscriptions s
     where family_id=fid and subscriber_user_id=uid and active_until>now() and product_id is not null) then
    who:='self';
    select case when respondent=uid then answers else '{}'::jsonb end into intake from fb_starter.baselines where family=fid;
    if intake is null then
     if act='read' then return '{"mode":"self","needIntake":true}';end if;
     if act is distinct from 'baseline' or jsonb_typeof(ans) is distinct from 'object' or not(ans ?& array['limitTrust','limitKept','limitSplit','rescueMoney','rescueFeelings','rescueCover','rescueSecrets','rescueConflict','rescueControl','rescueSelf','limitFear'])
      or exists(select from jsonb_each(ans) where key not in ('limitTrust','limitKept','limitSplit','rescueMoney','rescueFeelings','rescueCover','rescueSecrets','rescueConflict','rescueControl','rescueSelf','limitFear') or jsonb_typeof(value)<>'string'
       or value#>>'{}' not in ('never','once','repeated','na','unsure','skip')) then return null;end if;
     insert into fb_starter.baselines values(fid,uid,ans,now()) on conflict do nothing;
     if not found then return null; end if;
     intake:=ans;act:='create';
    end if;
  else
   select h.room into rid from fb_starter.helpers h join fb_starter.live_prep q on q.id=h.room
    where h.member=mid and h.account=uid and q.family=fid and q.ended is null order by q.started desc limit 1;
   if not found then return null; end if;
   who:='member';
  end if;
 end if;
 if who<>'member' then
  if act='create' then
   insert into fb_starter.prep(family,leader,link,staff) values(fid,uid,p_link,sid) on conflict do nothing;
   if who='self' then
    insert into fb_starter.helpers(room,member,account) select id,mid,uid from fb_starter.prep where family=fid and leader=uid and link is null and ended is null on conflict do nothing;
   end if;
   act:='read';
  end if;
  select id into rid from fb_starter.live_prep where family=fid and leader=uid and link is not distinct from p_link;
  if not found then
   if act='read' then return jsonb_build_object('mode',who,'transfer',transferred); end if;
   return null;
  end if;
 end if;
 select * into r from fb_starter.prep where id=rid for update;
 if not found or not exists(select from fb_starter.live_prep where id=rid) then return null; end if;
 if who='member' and (r.ended is not null or not exists(select from fb_starter.helpers where room=rid and member=mid and account=uid)) then return null;end if;
 if act<>'read' then
  member_id:=(p_input->>'member')::uuid;
  if act in ('draft','note','withdraw') and who in ('member','self') and r.ended is null then
   if act='draft' and length(v)<=4000 then
    update fb_starter.helpers set draft=v,shared=coalesce(p_input->'share'='true',false),feedback=null where member=mid and room=rid and account=uid;
   elsif act='note' and length(p_input->>'goal') between 1 and 250 and length(p_input->>'obstacle')<=250
    and length(p_input->>'support')<=250 and length(p_input->>'worked')<=250 and v in ('1','2','3','4','5') then
    insert into fb_starter.notes values(rid,mid,clock_timestamp(),p_input->>'goal',p_input->>'obstacle',p_input->>'support',p_input->>'worked',v::int,coalesce(p_input->'share'='true',false));
   elsif act='withdraw' then
    delete from fb_starter.notes where room=rid and member=mid;
    update fb_starter.helpers set draft=null,shared=false,feedback=null where room=rid and member=mid;
   else return null; end if;
  elsif who<>'member' and p_input->>'rev'=r.rev::text then
   if act='invite' and r.ended is null and member_id is distinct from mid then
    insert into fb_starter.helpers(room,member,account) select rid,id,user_id from public.family_members where family_id=fid and id=member_id
     and status='active' and user_id is not null and role in ('parent','spouse','sibling','grandparent') on conflict do nothing;
    if not found then return null; end if;
   elsif act='remove' and member_id<>coalesce(mid,uid) then
    delete from fb_starter.helpers where room=rid and member=member_id;
   elsif act='reply' and length(v)<=1200 and r.ended is null then
    update fb_starter.helpers set feedback=v where room=rid and member=member_id and shared;
   elsif act='close' and r.ended is null then
    update fb_starter.prep set ended=now() where id=rid;
    delete from fb_starter.helpers where room=rid;
   elsif act='check' and r.ended is null and k in ('alignment','letters','limits','money','placement','benefits','transport','refusal','coaching') and v in ('review','confirmed','na') then
    update fb_starter.prep set checks=checks||jsonb_build_object(k,v) where id=rid;
   elsif act='signal' and r.ended is null and k in ('safety','credibility') and v in ('unknown','concern','reviewed') then
    update fb_starter.prep set safety=case when k='safety' then v else safety end,credibility=case when k='credibility' then v else credibility end where id=rid;
   elsif act='program' and k in ('0','1','2','3','4','5','6') and v in ('yes','no','na','unknown') then
    update fb_starter.prep set program=program||jsonb_build_object(k,v) where id=rid;
   elsif act='name' and length(trim(v)) between 1 and 100 then
    update fb_starter.prep set program_name=trim(v),program='{}' where id=rid;
   elsif act='outcome' and v in ('accepted','refused','delayed','early','completed','returned') then
    insert into fb_starter.prep_steps(room,kind,value,checks,program) values(rid,act,v,r.checks,r.program);
   elsif act='task' and k in ('0','1','2') and v in ('done','open') then
    select * into ev from fb_starter.prep_steps where room=rid and kind='outcome' order by created desc limit 1;
    if ev.id::text is distinct from p_input->>'eventId' or ev.id is null then return null; end if;
    update fb_starter.prep_steps set tasks=tasks||jsonb_build_object(k,v) where id=ev.id;
   elsif act='review' and v in ('7','30','60','90','180','365') and now()>=r.started+v::int*interval '1 day'
    and not exists(select from fb_starter.prep_steps where room=rid and kind=act and case when kind='review' then value::int end>=v::int) then
    insert into fb_starter.prep_steps(room,kind,value,checks,program) values(rid,act,v,r.checks,r.program);
   else return null;end if;
   update fb_starter.prep set rev=rev+1 where id=rid returning * into r;
  else return null; end if;
 end if;
 return jsonb_build_object('mode',who,'started',r.started,'ended',r.ended,'me',mid,
   'leader',coalesce((select name from public.org_staff where id=r.staff),(select name from public.family_members where family_id=fid and user_id=r.leader)),
   'team',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'joined',h.member is not null,
    'draft',case when h.shared or m.id=mid then h.draft end,'shared',h.shared,'reply',h.feedback,
    'notes',coalesce((select jsonb_agg(jsonb_build_object('at',n.created,'goal',n.goal,'obstacle',n.obstacle,'worked',n.worked,
     'confidence',n.confidence,'support',n.support) order by n.created desc) from fb_starter.notes n where n.room=rid and n.member=m.id and (n.consent or n.member=mid)),'[]')))
    from public.family_members m left join fb_starter.helpers h on h.member=m.id and h.room=rid and h.account=m.user_id
    where m.family_id=fid and m.status='active' and m.role in ('parent','spouse','sibling','grandparent') and m.user_id is not null
    and (who<>'member' or m.id=mid) and r.ended is null),'[]'))
 ||case when who='member' then '{}'::jsonb else jsonb_build_object('rev',r.rev,'answers',intake,'transfer',transferred,'checks',r.checks,
   'safety',r.safety,'credibility',r.credibility,'program',r.program,'name',r.program_name,
   'history',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'kind',e.kind,'value',e.value,'at',e.created,'tasks',e.tasks,'checks',e.checks,'program',e.program)
    order by e.created desc) from fb_starter.prep_steps e where e.room=rid),'[]')) end;
end $$;
revoke all on function public.preparation_room(text,uuid,jsonb),public.create_invited_family(text,text,text,text) from public,anon;
grant execute on function public.preparation_room(text,uuid,jsonb),public.create_invited_family(text,text,text,text) to authenticated;
commit;
