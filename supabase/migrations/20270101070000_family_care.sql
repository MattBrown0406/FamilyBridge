-- Durable private handoff after a provider matches a pending group to an approved link.
begin;
alter table fb_starter.pending_groups add column shared_at timestamptz;
create table fb_starter.plans (
 id uuid primary key, link_id uuid not null references public.family_links on delete cascade,
 staff_id uuid not null references public.org_staff on delete cascade,
 provider uuid not null references fb_starter.accounts(user_id) on delete cascade,
 case_tag text not null, topics text[] not null, attached timestamptz not null default now(),
 shared_at timestamptz, invitations boolean not null default false,
 unique(provider,case_tag), unique(link_id,staff_id)
);
create table fb_starter.invitations (
 plan uuid references fb_starter.plans on delete cascade, slot text not null, job text not null,
 revision uuid not null default gen_random_uuid(), code_hash bytea unique, issued timestamptz not null default now(), sent timestamptz, expires timestamptz not null,
 member uuid references public.family_members on delete cascade, primary key(plan,slot), unique(plan,member)
);
create table fb_starter.reflections (
 id uuid primary key default gen_random_uuid(), plan uuid not null references fb_starter.plans on delete cascade,
 member uuid not null references public.family_members on delete cascade, alias text not null,
 need text not null, obstacle text not null, strength text not null, help text not null,
 confidence int not null check(confidence between 1 and 5), ai boolean not null default false,
 at timestamptz not null default clock_timestamp(), grant_hash bytea not null
);
create index reflections_recent on fb_starter.reflections(plan,member,at desc);
create table fb_starter.steps (
 id uuid primary key, plan uuid not null references fb_starter.plans on delete cascade,
 stage text not null, title text not null, detail text not null, days int not null,
 person uuid references public.family_members on delete cascade,
 proposed timestamptz not null default clock_timestamp(), approved timestamptz,
 task uuid unique references public.care_tasks on delete cascade
);
create index steps_plan on fb_starter.steps(plan,proposed);
do $$ declare tab regclass;
begin
 foreach tab in array array['fb_starter.plans'::regclass,'fb_starter.invitations'::regclass,
 'fb_starter.reflections'::regclass,'fb_starter.steps'::regclass] loop
   execute format('alter table %s enable row level security',tab);
   execute format('revoke all on %s from public,anon,authenticated,service_role',tab);
 end loop;
end $$;

create or replace function fb_starter.retire() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='family_links' then
   delete from fb_starter.plans where link_id=old.id;
   delete from fb_starter.drafts where link_id=old.id;
   delete from fb_starter.progress where link_id=old.id;
 else
   delete from fb_starter.plans where staff_id=old.id;
   delete from fb_starter.drafts where staff_id=old.id;
   delete from fb_starter.progress where staff_id=old.id;
 end if;
 return new;
end $$;

-- Do not resurrect an individual's history after a role, account or grant change.
create function fb_starter.forget_details() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='progress' then
   delete from fb_starter.reflections where grant_hash=old.key_hash;
   delete from fb_starter.steps where person is not null and approved is null
    and plan in (select id from fb_starter.plans where link_id=old.link_id and staff_id=old.staff_id);
 else
   delete from fb_starter.reflections where member=old.id;
   delete from fb_starter.invitations where member=old.id;
   delete from fb_starter.steps where person=old.id and approved is null;
 end if;
 return null;
end $$;
create trigger rf_forget_grant after delete or update of key_hash on fb_starter.progress
 for each row execute function fb_starter.forget_details();
create trigger rf_forget_member after update on public.family_members for each row
 when ((old.status,old.family_id,old.user_id,old.role) is distinct from (new.status,new.family_id,new.user_id,new.role)
       and old.status='active') execute function fb_starter.forget_details();

create function fb_starter.stop_plan_ai() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update fb_starter.reflections set ai=false where plan in(select id from fb_starter.plans where link_id=new.id);
 return null;
end $$;
create trigger rf_stop_plan_ai after update of ai_allowed on public.family_links for each row
 when (old.ai_allowed is true and new.ai_allowed is not true) execute function fb_starter.stop_plan_ai();

alter function public.rf_groups(uuid,text,uuid,uuid) set schema fb_starter;
revoke all on function fb_starter.rf_groups(uuid,text,uuid,uuid) from public,anon,authenticated,service_role;
create function public.rf_groups(p_org uuid,p_action text,p_group uuid default null,p_link uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare g fb_starter.pending_groups; response jsonb;
begin
 if p_action='attach' then
  select * into g from fb_starter.pending_groups where id=p_group and provider=auth.uid() for update;
  if not found then return null; end if;
  perform pg_advisory_xact_lock(hashtext(g.case_tag));
  if exists(select from fb_starter.plans where link_id=p_link and staff_id=g.staff_id) then return null; end if;
 end if;
 response:=fb_starter.rf_groups(p_org,p_action,p_group,p_link);
 if p_action='attach' and response->>'ok'='true' then
  insert into fb_starter.plans(id,link_id,staff_id,provider,case_tag,topics,shared_at)
   values(g.id,p_link,g.staff_id,g.provider,g.case_tag,g.topics,g.shared_at);
 end if;
 return response;
end $$;
-- Reopening an attached case cannot silently create a second pending group.
create function fb_starter.prevent_duplicate() returns trigger language plpgsql set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtext(new.case_tag));
 if exists(select from fb_starter.plans where provider=new.provider and case_tag=new.case_tag) then return null; end if;
 return new;
end $$;
create trigger rf_one_plan before insert on fb_starter.pending_groups for each row execute function fb_starter.prevent_duplicate();

-- One-time participant codes still use FamilyBridge's existing join checks and family approval.
alter function public.join_family(text,text,text,text) set schema fb_starter;
revoke all on function fb_starter.join_family(text,text,text,text) from public,anon,authenticated,service_role;
create function public.join_family(p_code text,p_member_name text,p_role text,p_relation text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v text:=regexp_replace(upper(p_code),'[^A-Z0-9]','','g'); ticket record; fid uuid; mid uuid;
begin
 if length(v)=12 then
  select i.plan,i.slot,f.id,f.invite_code into ticket from fb_starter.invitations i
   join fb_starter.plans p on p.id=i.plan join public.org_staff s on s.id=p.staff_id and s.status='active'
   join public.family_links l on l.id=p.link_id and l.org_id=s.org_id join public.families f on f.id=l.family_id
   where i.code_hash=sha256(convert_to(v,'UTF8')) and i.expires>clock_timestamp() and i.member is null
    and p.invitations and l.kind='ongoing' and l.status='active' and l.scopes @> '{"plan":true}'
    and (l.expires_at is null or l.expires_at>now()) and public.org_plan_active(l.org_id)
    and fb_starter.verified_address(p.provider) is not null
   for update of i;
  if found then
   if auth.uid() is null or exists(select from public.family_members where user_id=auth.uid())
      then raise exception 'Already joined or signed out'; end if;
   fid:=fb_starter.join_family(ticket.invite_code,p_member_name,p_role,p_relation);
   select id into strict mid from public.family_members where family_id=ticket.id and user_id=auth.uid() and status='pending';
   update fb_starter.invitations set member=mid,code_hash=null where plan=ticket.plan and slot=ticket.slot;
   return fid;
  end if;
 end if;
 return fb_starter.join_family(p_code,p_member_name,p_role,p_relation);
end $$;

-- Private observations are collected directly from each consenting family member.
-- No chat, notes, contact information or assessment answers are scanned.
create function public.rf_member_plan(p_link uuid,p_action text,p_plan uuid default null,p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare l public.family_links; mid uuid; p fb_starter.plans; grantrow fb_starter.progress;
begin
 select * into l from public.family_links where id=p_link for share;
 select id into mid from public.family_members where family_id=l.family_id and user_id=auth.uid() and status='active';
 if mid is null then return null; end if;
 if p_action='withdraw' then
   perform 1 from fb_starter.plans where id=p_plan and link_id=p_link for update;
   if not found then return null; end if;
   delete from fb_starter.reflections where plan=p_plan and member=mid;
   delete from fb_starter.steps where plan=p_plan and person=mid and approved is null;
   return '{"ok":true}';
 end if;
 if l.status<>'active' or l.kind<>'ongoing' or not(l.scopes @> '{"plan":true}')
   or l.expires_at<=now() or public.org_plan_active(l.org_id) is not true then return null; end if;
 if p_action='list' then
  return coalesce((select jsonb_agg(jsonb_build_object('plan',q.id,'provider',s.name,'reference',upper(left(q.id::text,8)),
    'job',(select job from fb_starter.invitations i where i.plan=q.id and i.member=mid),
    'allowInvites',q.invitations,'aiAllowed',coalesce(l.ai_allowed,false),'expires',g.expires,
    'last', (select max(r.at) from fb_starter.reflections r where r.plan=q.id and r.member=mid and r.grant_hash=g.key_hash)))
   from fb_starter.plans q join public.org_staff s on s.id=q.staff_id and s.status='active' and s.org_id=l.org_id
   left join fb_starter.progress g on g.link_id=p_link and g.staff_id=q.staff_id and g.paired_at is not null and g.expires>now()
   where q.link_id=p_link and fb_starter.verified_address(q.provider) is not null),'[]');
 end if;
 select * into p from fb_starter.plans where id=p_plan and link_id=p_link for update;
 if not found then return null; end if;
 if p_action in ('allow','block') and public.is_family_approver(l.family_id) is true then
   update fb_starter.plans set invitations=p_action='allow' where id=p_plan;
   if p_action='block' then delete from fb_starter.invitations where plan=p_plan and member is null; end if;
   return '{"ok":true}';
 end if;
 select * into grantrow from fb_starter.progress where link_id=p_link and staff_id=p.staff_id
  and key_hash is not null and expires>now() for share;
 if not found or fb_starter.verified_address(p.provider) is null then return null; end if;
 if p_action='checkin' and p_input->'consent'='true'::jsonb
  and length(trim(p_input->>'alias')) between 1 and 30
  and p_input->>'need' in ('boundaries','communication','support','money','personal','preparation','home','accountability')
  and p_input->>'obstacle' in ('time','uncertainty','conflict','pressure','exhaustion','none')
  and p_input->>'strength' in ('listening','organizing','consistency','asking','reflection','unsure')
  and p_input->>'help' in ('rehearse','written','partner','pause','private')
  and p_input->>'confidence' in ('1','2','3','4','5') then
   perform 1 from public.family_members where id=mid and user_id=auth.uid() and status='active' for share;
   if not found then return null; end if;
   -- New preferences supersede any unpublished personal recommendation.
   delete from fb_starter.steps where person=mid and plan=p_plan and approved is null;
   if not coalesce(l.ai_allowed and p_input->'ai'='true'::jsonb,false) then
     update fb_starter.reflections set ai=false where plan=p_plan and member=mid;
   end if;
   insert into fb_starter.reflections(plan,member,alias,need,obstacle,strength,help,confidence,ai,grant_hash)
    values(p_plan,mid,trim(p_input->>'alias'),p_input->>'need',p_input->>'obstacle',p_input->>'strength',p_input->>'help',
     (p_input->>'confidence')::int,coalesce(l.ai_allowed and p_input->'ai'='true'::jsonb,false),grantrow.key_hash);
   delete from fb_starter.reflections where id in (select id from fb_starter.reflections where plan=p_plan and member=mid order by at desc offset 12);
   return '{"ok":true}';
 end if;
 return null;
end $$;

-- A member reference is local to this permission period. No raw user/member IDs leave this project.
create function fb_starter.person_key(p_plan uuid,p_member uuid,p_hash bytea)
returns text language sql immutable strict set search_path='' as $$
 select encode(sha256(convert_to(p_plan::text||'/'||p_member::text,'UTF8')||p_hash),'hex')
$$;
create function fb_starter.care_report(p fb_starter.plans,g fb_starter.progress)
returns jsonb language sql stable set search_path='' as $$
 with link as (select * from public.family_links where id=p.link_id),
 work as (
  select w.stage,t.due_day,t.done_at,t.assigned_member_id,w.approved
  from fb_starter.steps w join public.care_tasks t on t.id=w.task cross join link l
  where w.plan=p.id and w.approved>=g.requested_at and t.family_id=l.family_id and t.org_id=l.org_id
    and t.created_by_staff_id=p.staff_id and t.assigned_member_id is not distinct from w.person
 ), signals as (
  select r.*,row_number() over(partition by r.member order by r.at desc) as rn
   from fb_starter.reflections r join public.family_members m on r.member=m.id cross join link l
   where r.plan=p.id and r.grant_hash=g.key_hash and m.status='active' and m.user_id is not null and m.family_id=l.family_id
 ), stages as (
  select stage, count(*) as total,count(done_at) as done,count(*) filter(where done_at is null and due_day<current_date) as late,
   min(due_day) filter(where done_at is null) as due,max(done_at) as last_done,max(approved) as latest
  from work group by stage
 )
 select jsonb_build_object('asOf',now(),'expires',g.expires,'since',g.requested_at,
   'stages',coalesce((select jsonb_agg(to_jsonb(stages) order by latest desc) from stages),'[]'),
   'people',coalesce((select jsonb_agg(jsonb_build_object(
     'key',fb_starter.person_key(p.id,r.member,g.key_hash),'alias',r.alias,'at',r.at,'need',r.need,
     'strength',r.strength,'obstacle',r.obstacle,'help',r.help,'confidence',r.confidence,
     'ai',r.ai and (select ai_allowed from link) is true,
     'history',(select jsonb_agg(jsonb_build_object('at',h.at,'confidence',h.confidence,'need',h.need,'ai',h.ai and (select ai_allowed from link) is true,'obstacle',h.obstacle,'help',h.help,'strength',h.strength) order by h.at desc)
       from signals h where h.member=r.member and h.rn<=5),
     'work',coalesce((select jsonb_agg(jsonb_build_object('stage',w.stage,'due',w.due_day,'done',w.done_at,'late',w.done_at is null and w.due_day<current_date) order by w.approved desc)
       from work w where w.assigned_member_id=r.member),'[]')) order by r.at desc) from signals r where r.rn=1),'[]'))
$$;

-- Personal drafts cannot outlast the permission that made them possible.
-- Use the same cutoff for review, the case status and the provider inbox.
create function fb_starter.pending_steps(plan_id uuid)
returns table(step_id uuid,until_at timestamptz) language sql stable set search_path='' as $$
 select x.id,least(x.proposed+interval '7 days',case when x.person is not null then g.expires end)
 from fb_starter.steps x join fb_starter.plans p on p.id=x.plan
 left join fb_starter.progress g on g.link_id=p.link_id and g.staff_id=p.staff_id and g.paired_at is not null
 where x.plan=plan_id and x.approved is null and x.proposed>now()-interval '7 days'
  and (x.person is null or (g.expires>now() and exists(
   select from fb_starter.reflections r where r.plan=x.plan and r.member=x.person and r.grant_hash=g.key_hash)))
$$;

-- Server-only bridge. The progress token must belong to this exact attached case.
create function public.rf_care(p_nonce text,p_subject text,p_proof text,p_tag text,p_action text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid; p fb_starter.plans; pending fb_starter.pending_groups; l public.family_links;
 g fb_starter.progress; slot_id text:=p_input->>'slot'; code text; target uuid; proposal uuid; v_stage text:=p_input->>'stage';
begin
 if p_nonce is null or p_nonce !~ '^[a-f0-9]{32}$' or p_tag is null or p_tag !~ '^[a-f0-9]{64}$' then return null; end if;
 select user_id into uid from fb_starter.accounts where rf_subject=p_subject;
 if uid is null then return case when p_action='status' then '{"state":"none"}'::jsonb end; end if;
 select * into p from fb_starter.plans where provider=uid and case_tag=p_tag for update;
 if not found then
   select * into pending from fb_starter.pending_groups where provider=uid and case_tag=p_tag for update;
   if not found then return case when p_action='status' then '{"state":"none"}'::jsonb end; end if;
   if not exists(select from public.org_staff s where s.id=pending.staff_id and s.user_id=uid and s.status='active'
     and fb_starter.matches_provider(uid,s.org_id,p_subject,p_proof,p_nonce,'read')) then return null; end if;
   if pending.expires<=now() then return '{"state":"expired"}'; end if;
   if p_action='shared' then
     update fb_starter.pending_groups set shared_at=now() where id=pending.id returning * into pending;
   elsif p_action<>'status' then return null; end if;
   return jsonb_build_object('state','pending','reference',upper(left(pending.id::text,8)),
    'expires',pending.expires,'shared',pending.shared_at);
 end if;
 select * into l from public.family_links where id=p.link_id and status='active' and kind='ongoing'
  and scopes @> '{"plan":true}' and (expires_at is null or expires_at>clock_timestamp()) for share;
 if not found or not fb_starter.matches_provider(uid,l.org_id,p_subject,p_proof,p_nonce,'read')
  or not exists(select from public.org_staff where id=p.staff_id and org_id=l.org_id and user_id=uid and status='active')
  then return null; end if;
 if p_action='status' then
   return jsonb_build_object('state','attached','reference',upper(left(p.id::text,8)),'attached',p.attached,'shared',p.shared_at,
    'topics',p.topics,'aiAllowed',coalesce(l.ai_allowed,false),'allowInvites',p.invitations,
    'active',exists(select from fb_starter.steps where plan=p.id and approved is not null),
    'milestones',coalesce((select jsonb_agg(jsonb_build_object('stage',s.stage,'at',s.approved) order by s.approved desc)
      from fb_starter.steps s where s.plan=p.id and s.approved is not null
       and s.stage in ('scheduled','refusal','acceptance','admission','transition','aftercare')),'[]'),
    'waiting',(select count(*) from fb_starter.pending_steps(p.id)),
    'invitations',coalesce((select jsonb_agg(jsonb_build_object('slot',i.slot,'revision',i.revision,'job',i.job,'sent',i.sent,'expires',i.expires,
       'state',case when m.status='active' then 'joined' when m.id is not null then 'approval'
        when i.expires<=now() then 'expired' when i.sent is not null then 'sent' else 'prepared' end))
      from fb_starter.invitations i left join public.family_members m on m.id=i.member where i.plan=p.id),'[]'));
 end if;
 if p_action in ('invite','sent','cancel') and slot_id ~ '^[0-9a-f]{64}$' then
   -- Compare the version the professional saw. A stale device must never cancel,
   -- confirm or replace a newer link, and a link is never returned a second time.
   if (select revision::text from fb_starter.invitations where plan=p.id and slot=slot_id for update)
      is distinct from (p_input->>'revision') then return null; end if;
   if p_action='cancel' then
     delete from fb_starter.invitations where plan=p.id and slot=slot_id and member is null;
     return jsonb_build_object('ok',found);
   end if;
   if not p.invitations then return null; end if;
   if p_action='sent' then
     update fb_starter.invitations set sent=coalesce(sent,now()) where plan=p.id and slot=slot_id and member is null
       and expires>now();
     return jsonb_build_object('ok',found);
   end if;
   if p_input->>'job' in ('coordinator','support','transport','boundaries','participant') then
     code:=upper(left(replace(gen_random_uuid()::text,'-',''),12));
     insert into fb_starter.invitations(plan,slot,job,code_hash,expires)
      values(p.id,slot_id,p_input->>'job',sha256(convert_to(code,'UTF8')),now()+interval '7 days')
      on conflict(plan,slot) do update set revision=excluded.revision,job=excluded.job,issued=now(),code_hash=excluded.code_hash,
       sent=null,expires=excluded.expires where fb_starter.invitations.member is null;
     if found then return jsonb_build_object('code',code,'revision',(select revision from fb_starter.invitations where plan=p.id and slot=slot_id)); end if;
   end if;
   return null;
 end if;
 if p_action='report' or (p_action='propose' and p_input->>'person' is not null) then
   select * into g from fb_starter.progress where link_id=p.link_id and staff_id=p.staff_id and expires>clock_timestamp()
     and paired_at is not null and key_hash=sha256(convert_to(p_input->>'token','UTF8')) for share;
   if not found then return null; end if;
   if p_action='report' then return fb_starter.care_report(p,g); end if;
   select m.id into target from public.family_members m where m.family_id=l.family_id and m.status='active'
    and fb_starter.person_key(p.id,m.id,g.key_hash)=p_input->>'person'
    and (select to_jsonb(max(r.at)) from fb_starter.reflections r where r.member=m.id and r.grant_hash=g.key_hash and r.plan=p.id)=p_input->'at';
   if not found then return null; end if;
 end if;
 if p_action='propose' and v_stage in ('alignment','boundaries','money','support','home','conversation','continuity','enabling','communication','preparation','expectations','discharge','personal','accountability','scheduled','refusal','acceptance','admission','transition','aftercare')
  and length(trim(p_input->>'title')) between 1 and 100 and length(trim(p_input->>'detail')) between 1 and 800
  and p_input->>'days' in ('1','3','7','14') and p_input->>'request' is not null then
   proposal:=(p_input->>'request')::uuid;
   insert into fb_starter.steps(id,plan,stage,title,detail,days,person)
    values(proposal,p.id,v_stage,trim(p_input->>'title'),trim(p_input->>'detail'),(p_input->>'days')::int,target)
    on conflict(id) do nothing;
   return jsonb_build_object('ok',exists(select from fb_starter.steps where id=proposal and plan=p.id and stage=p_input->>'stage'
    and title=trim(p_input->>'title') and detail=trim(p_input->>'detail') and person is not distinct from target and days=(p_input->>'days')::int));
 end if;
 return null;
end $$;
-- All actions below require the professional who attached this specific plan.
create function public.rf_plan_review(p_link uuid,p_action text,p_step uuid default null,p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare l public.family_links; p fb_starter.plans; w fb_starter.steps; tid uuid;
begin
 perform fb_starter.require_provider(p_link);
 select * into l from public.family_links where id=p_link and status='active' and kind='ongoing'
   and scopes @> '{"plan":true}' and (expires_at is null or expires_at>now()) for share;
 if not found then return null; end if;
 select * into p from fb_starter.plans where link_id=p_link and provider=auth.uid() for update;
 if not found then return '{"attached":false}'; end if;
 if p_action='detach' then
   delete from fb_starter.plans where id=p.id;
   delete from fb_starter.progress where link_id=p_link and staff_id=p.staff_id;
   delete from fb_starter.drafts where link_id=p_link and staff_id=p.staff_id;
   return '{"ok":true}';
 end if;
 delete from fb_starter.steps where plan=p.id and approved is null and proposed<=now()-interval '7 days';
 if p_action='read' then
   return jsonb_build_object('attached',true,'reference',upper(left(p.id::text,8)),
   'steps',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'title',x.title,'detail',x.detail,
      'days',x.days,'stage',x.stage,'recipient',m.name,'expires',pending.until_at) order by x.proposed)
      from fb_starter.pending_steps(p.id) pending join fb_starter.steps x on x.id=pending.step_id
      left join public.family_members m on m.id=x.person
      where x.plan=p.id and x.approved is null),'[]'));
 end if;
 select * into w from fb_starter.steps where id=p_step and plan=p.id and approved is null for update;
 if not found then return null; end if;
 if p_action='discard' then delete from fb_starter.steps where id=p_step; return '{"ok":true}'; end if;
 if p_action='approve' and p_input->'confirmed'='true'::jsonb and length(trim(p_input->>'title')) between 1 and 100
   and length(trim(p_input->>'detail')) between 1 and 800 and p_input->>'days' in ('1','3','7','14') then
   if w.person is not null and not exists(select from public.family_members m
      join fb_starter.reflections r on r.member=m.id and r.plan=p.id
      join fb_starter.progress g on g.link_id=p.link_id and g.staff_id=p.staff_id and g.key_hash=r.grant_hash
      where m.id=w.person and m.status='active' and m.family_id=l.family_id and m.user_id is not null and g.expires>now())
     then return null; end if;
   insert into public.care_tasks(family_id,org_id,created_by_staff_id,assigned_member_id,title,detail,due_day)
    values(l.family_id,l.org_id,p.staff_id,w.person,trim(p_input->>'title'),trim(p_input->>'detail'),current_date+(p_input->>'days')::int)
    returning id into tid;
   update fb_starter.steps set task=tid,approved=clock_timestamp(),title=trim(p_input->>'title'),
    detail=trim(p_input->>'detail'),days=(p_input->>'days')::int where id=p_step;
   return '{"ok":true}';
 end if;
 return null;
end $$;

-- Activity notices are private to the professional. No family identifiers in notifications.
create function public.rf_plan_notices(p_org uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('reference',upper(left(p.id::text,8)),
 'waiting',(select count(*) from fb_starter.pending_steps(p.id)),
 'expires',g.expires,
 'completed',(select max(t.done_at) from fb_starter.steps x join public.care_tasks t on t.id=x.task
     where x.plan=p.id and t.family_id=l.family_id and t.org_id=l.org_id and x.approved>=g.requested_at),
 'overdue',(select count(*) from fb_starter.steps x join public.care_tasks t on t.id=x.task
     where x.plan=p.id and t.family_id=l.family_id and t.org_id=l.org_id and x.approved>=g.requested_at and t.done_at is null and t.due_day<current_date)
 )), '[]') from fb_starter.plans p join public.family_links l on l.id=p.link_id
 join public.org_staff s on s.id=p.staff_id and s.org_id=l.org_id and s.user_id=auth.uid() and s.status='active'
 left join fb_starter.progress g on g.link_id=l.id and g.staff_id=s.id and g.expires>now() and g.paired_at is not null
 where p.provider=auth.uid() and l.org_id=p_org and public.org_plan_active(p_org) and l.kind='ongoing'
 and l.status='active' and l.scopes @> '{"plan":true}' and (l.expires_at is null or l.expires_at>now())
 and fb_starter.verified_address(auth.uid()) is not null
$$;

-- On attached plans even older clients receive only the approved plan's counts.
alter function public.exchange_rf_progress(text,text,text,text) set schema fb_starter;
revoke all on function fb_starter.exchange_rf_progress(text,text,text,text) from public,anon,authenticated,service_role;
create function public.exchange_rf_progress(p_action text,p_token text,p_subject text,p_proof text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; g fb_starter.progress; p fb_starter.plans;
begin
 result:=fb_starter.exchange_rf_progress(p_action,p_token,p_subject,p_proof);
 if result is null or p_action<>'read' then return result; end if;
 select * into g from fb_starter.progress where key_hash=sha256(convert_to(p_token,'UTF8'));
 select * into p from fb_starter.plans where link_id=g.link_id and staff_id=g.staff_id;
 if not found then return result; end if;
 select jsonb_build_object('total',count(*),'completed',count(t.done_at),
  'overdue',count(*) filter(where t.done_at is null and t.due_day<current_date),'expires',g.expires,'asOf',now())
 into result from fb_starter.steps w join public.care_tasks t on t.id=w.task
 join public.family_links l on l.id=p.link_id and t.family_id=l.family_id and t.org_id=l.org_id
 where w.plan=p.id and w.approved>=g.requested_at and t.created_by_staff_id=p.staff_id
 and t.assigned_member_id is not distinct from w.person;
 return result;
end $$;
-- Compare the case before consuming a code, including a code for an unrelated legacy link.
create function public.rf_bound_progress(p_action text,p_token text,p_subject text,p_proof text,p_tag text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare g fb_starter.progress; expected text; digest_key bytea:=sha256(convert_to(p_token,'UTF8'));
begin
 if p_action in ('read','pair') then
  select * into g from fb_starter.progress where expires>now() and
    ((p_action='pair' and code_hash=digest_key) or (p_action='read' and key_hash=digest_key)) for update;
  if not found then return null; end if;
  select case_tag into expected from fb_starter.plans where staff_id=g.staff_id and link_id=g.link_id;
  if expected is not null then
   if expected is distinct from p_tag then return null; end if;
  elsif exists(select from fb_starter.plans p join fb_starter.accounts a on a.user_id=p.provider
     where p.case_tag=p_tag and a.rf_subject=p_subject) then return null;
  end if;
 end if;
 return public.exchange_rf_progress(p_action,p_token,p_subject,p_proof);
end $$;
revoke all on function public.rf_bound_progress(text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.rf_bound_progress(text,text,text,text,text) to service_role;
revoke all on all functions in schema fb_starter from public,anon,authenticated,service_role;
revoke all on function public.rf_groups(uuid,text,uuid,uuid),public.rf_plan_review(uuid,text,uuid,jsonb),
 public.join_family(text,text,text,text),public.rf_member_plan(uuid,text,uuid,jsonb),public.rf_plan_notices(uuid)
 from public,anon,service_role;
grant execute on function public.rf_groups(uuid,text,uuid,uuid),public.rf_plan_review(uuid,text,uuid,jsonb),
 public.join_family(text,text,text,text),public.rf_member_plan(uuid,text,uuid,jsonb),public.rf_plan_notices(uuid) to authenticated;
revoke all on function public.rf_care(text,text,text,text,text,jsonb), public.exchange_rf_progress(text,text,text,text) from public,anon,authenticated;
grant execute on function public.rf_care(text,text,text,text,text,jsonb), public.exchange_rf_progress(text,text,text,text) to service_role;
commit;
