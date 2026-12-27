-- Private, locally authored plans. No EHR feed, document archive or family-wide sync.
begin;
insert into public.feature_switches(key,scope,enabled) values ('aftercare_progress','global',false);
create schema fb_aftercare;
revoke all on schema fb_aftercare from public, anon, authenticated, service_role;
set local search_path=pg_catalog,fb_aftercare,public;

-- Trusted operator provisions a verified episode and named recipients. The AI
-- approval is separate from the authority to provide a manually reviewed plan.
create table fb_aftercare.episodes (
 id uuid primary key default gen_random_uuid(),
 link_id uuid not null references public.program_enrollments on delete cascade,
 clearance_id uuid not null references public.clinical_clearances on delete cascade,
 member_id uuid not null references public.family_members on delete cascade,
 account uuid not null,
 evidence uuid not null,
 ai_evidence uuid,
 discharge date not null,
 zone text not null,
 verified timestamptz not null default clock_timestamp(),
 expires timestamptz not null check(isfinite(expires) and expires>verified),
 retired timestamptz,
 sharing_version integer not null default 0,
 published timestamptz,
 reviewer uuid
);
create unique index aftercare_episode on fb_aftercare.episodes(link_id) where retired is null;
create table fb_aftercare.people (
 id uuid primary key default gen_random_uuid(),
 episode uuid not null references fb_aftercare.episodes on delete cascade,
 account uuid not null,
 staff uuid references public.org_staff on delete cascade,
 binding uuid references public.clinical_bindings on delete cascade,
 can_review boolean not null default false check(not can_review or staff is not null),
 evidence uuid not null,
 verified timestamptz not null default clock_timestamp(),
 expires timestamptz not null check(isfinite(expires) and expires>verified),
 retired timestamptz,
 check(num_nonnulls(staff,binding)=1)
);
create unique index aftercare_person on fb_aftercare.people(episode,account) where retired is null;
create table fb_aftercare.tasks (
 id uuid primary key default gen_random_uuid(),
 episode uuid not null references fb_aftercare.episodes on delete cascade,
 label text not null check(length(btrim(label)) between 2 and 120),
 first_due date not null,
 last_due date not null check(last_due>=first_due),
 every_days int not null check(every_days in (0,1,7,14,28)),
 target int not null check(target between 1 and 7),
 check(every_days<>0 or first_due=last_due),
 unique(episode,label,first_due)
);
create table fb_aftercare.shares (
 task uuid references fb_aftercare.tasks on delete cascade,
 person uuid references fb_aftercare.people on delete cascade,
 primary key(task,person)
);
create table fb_aftercare.entries (
 task uuid references fb_aftercare.tasks on delete cascade,
 due date not null,
 done int not null check(done>=0),
 missed int not null check(missed>=0),
 missed_on date,
 check((missed>0)=(missed_on is not null)),
 revision int not null default 1,
 primary key(task,due)
);
-- Revocation and deletion must be fast even with many historical episodes.
-- The unique indexes above cover only current authorizations.
create index aftercare_by_link on fb_aftercare.episodes(link_id);
create index aftercare_by_clearance on fb_aftercare.episodes(clearance_id);
create index aftercare_by_member on fb_aftercare.episodes(member_id);
create index aftercare_by_episode on fb_aftercare.people(episode);
create index aftercare_by_staff on fb_aftercare.people(staff);
create index aftercare_by_binding on fb_aftercare.people(binding);
create index aftercare_by_person on fb_aftercare.shares(person);
alter table fb_aftercare.episodes enable row level security;
alter table fb_aftercare.people enable row level security;
alter table fb_aftercare.tasks enable row level security;
alter table fb_aftercare.shares enable row level security;
alter table fb_aftercare.entries enable row level security;
revoke all on all tables in schema fb_aftercare from public,anon,authenticated,service_role;

-- Old permissions never come back on reassignment, a new discharge or a reconnect.
create function fb_aftercare.retire() returns trigger language plpgsql security definer
set search_path=pg_catalog,fb_aftercare as $$
begin
 if tg_table_name='program_enrollments' then
   update episodes set retired=clock_timestamp() where link_id=old.link_id and retired is null;
 elsif tg_table_name='family_links' then
   update episodes set retired=clock_timestamp() where link_id=old.id and retired is null;
 elsif tg_table_name='family_members' then
   update episodes set retired=clock_timestamp() where member_id=old.id and retired is null;
   update people set retired=clock_timestamp() where retired is null and binding in
    (select id from public.clinical_bindings where recipient_id=old.id);
 else
   update people set retired=clock_timestamp() where staff=old.id and retired is null;
 end if;
 return new;
end $$;
create trigger aftercare_program after update on public.program_enrollments for each row
 when ((old.primary_care,old.discharge,old.family_id,old.org_id) is distinct from
       (new.primary_care,new.discharge,new.family_id,new.org_id)) execute function fb_aftercare.retire();
create trigger aftercare_link after update on public.family_links for each row
 when ((old.status,old.kind,old.connected_at,old.org_id,old.family_id,old.expires_at,old.scopes->'plan') is distinct from
       (new.status,new.kind,new.connected_at,new.org_id,new.family_id,new.expires_at,new.scopes->'plan'))
 execute function fb_aftercare.retire();
create trigger aftercare_member after update on public.family_members for each row
 when ((old.status,old.user_id,old.role,old.family_id,old.left_at) is distinct from
       (new.status,new.user_id,new.role,new.family_id,new.left_at)) execute function fb_aftercare.retire();
create trigger aftercare_staff after update on public.org_staff for each row
 when ((old.status,old.user_id,old.org_id) is distinct from (new.status,new.user_id,new.org_id))
 execute function fb_aftercare.retire();

-- This is only for participant-entered progress. A verified progress binding is
-- necessary but insufficient. No clinical_updates ticket or chart is returned.
create function fb_aftercare.recipients(e episodes, l public.family_links)
returns table(id uuid,account uuid,staff uuid,can_review boolean,name text,until_at timestamptz)
language sql set search_path=pg_catalog,fb_aftercare,public as $$
 select p.id,p.account,p.staff,p.can_review,s.name,p.expires
 from people p join org_staff s on s.id=p.staff and s.user_id=p.account and s.org_id=l.org_id
 where p.episode=e.id and p.account<>e.account and p.retired is null and s.status='active'
   and p.verified between e.verified and clock_timestamp() and p.expires>clock_timestamp()
 union all
 select p.id,p.account,null::uuid,false,m.name,least(p.expires,b.expires_at,(r.expires_on+1)::timestamp at time zone 'UTC')
 from people p join clinical_bindings b on b.id=p.binding and b.recipient_user=p.account
 join info_releases r on r.id=b.release_id and r.family_id=l.family_id and r.org_id=l.org_id
 join family_members m on m.id=b.recipient_id and m.user_id=p.account and m.family_id=l.family_id
 where p.episode=e.id and p.account<>e.account and p.retired is null
   and p.verified between greatest(e.verified,b.verified_at) and clock_timestamp() and p.expires>clock_timestamp()
   and b.clearance_id=e.clearance_id and b.link_id=l.id and b.signer_user=e.account
   and b.topic='progress' and b.revoked_at is null and b.expires_at>clock_timestamp()
   and r.signer_id=e.member_id and r.signed_at between l.connected_at and b.verified_at
   and r.revoked_at is null and r.expires_on>=(clock_timestamp() at time zone 'UTC')::date
   and 'progress'=any(r.info) and m.id=any(r.recipients) and btrim(r.purpose)<>''
   and m.status='active' and m.left_at is null and m.role<>'professional'
$$;
revoke all on all functions in schema fb_aftercare from public,anon,authenticated,service_role;

create function public.aftercare_progress(p_link uuid,p_action jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,fb_aftercare,public as $$
declare
 u uuid:=auth.uid(); op text:=p_action->>'op'; l family_links; e episodes; c clinical_clearances;
 t tasks; who record; mine boolean; review boolean:=false; view_id uuid; sid uuid; cap timestamptz;
 d date; today date; item jsonb; result jsonb; allowed uuid[]; recipient uuid; n int; m int;
begin
 if u is null or not feature_on('aftercare_progress',null,false)
    or not feature_on('organization_programs',null,false) then return null; end if;
 select * into l from family_links where id=p_link and kind='ongoing' and status='active'
   and (expires_at is null or expires_at>clock_timestamp()) and scopes @> '{"plan":true}' for share;
 if not found or not feature_on('aftercare_progress',l.family_id,false)
    or not feature_on('organization_programs',l.family_id,false) then return null; end if;
 select a.* into e from episodes a join program_enrollments x on x.link_id=a.link_id
 join organizations o on o.id=x.org_id and o.kind in ('outpatient','treatment_center') and not o.is_crisis_line
 join family_members f on f.id=a.member_id and f.family_id=x.family_id and f.user_id=a.account
 where a.link_id=l.id and x.primary_care and x.family_id=l.family_id and x.org_id=l.org_id
   and x.discharge=a.discharge and a.retired is null and a.expires>clock_timestamp()
   and a.verified between l.connected_at and clock_timestamp()
   and f.status='active' and f.left_at is null and f.role='recovery'
 for update of a;
 if not found then return null; end if;
 select * into c from clinical_clearances where id=e.clearance_id and org_id=l.org_id and revoked_at is null
   and approved_at<=e.verified and expires_at>clock_timestamp() for share;
 if not found then return null; end if;
 cap:=least(e.expires,c.expires_at,l.expires_at);
 today:=(clock_timestamp() at time zone e.zone)::date;
 mine:=e.account=u;
 if not mine then
   select * into who from recipients(e,l) where account=u;
   if not found then return null; end if;
   view_id:=who.id; sid:=who.staff; review:=who.can_review; cap:=least(cap,who.until_at);
 end if;
 if op is distinct from 'read' and (p_action->>'episode')::uuid is distinct from e.id then return null; end if;
 if op in ('extract','recheck','publish') then
   if not review or e.published is not null or today>e.discharge then return null; end if;
   if op in ('extract','recheck') then
     if e.ai_evidence is null then return null; end if;
     if op='extract' and (select count(*) from clinical_audit where actor_user=u and action='aftercare_extract'
        and at>clock_timestamp()-interval '24 hours')>=12 then return null; end if;
     insert into clinical_audit(action,org_id,actor_user,source_event,reviewer_id)
       values('aftercare_'||op,l.org_id,u,e.id,sid);
     return jsonb_build_object('discharge',e.discharge);
   end if;
   if (p_action->'reviewed') is distinct from 'true'::jsonb or
      jsonb_typeof(p_action->'items') is distinct from 'array' or jsonb_array_length(p_action->'items') not between 1 and 16
      then raise exception 'review required'; end if;
   for item in select value from jsonb_array_elements(p_action->'items') loop
     if jsonb_typeof(item->'label') is distinct from 'string' or (item->>'first')::date<e.discharge
       or (item->>'last')::date>e.discharge+364 then raise exception 'invalid schedule'; end if;
     insert into tasks(episode,label,first_due,last_due,every_days,target)
      values(e.id,btrim(item->>'label'),(item->>'first')::date,(item->>'last')::date,
          (item->>'interval')::int,(item->>'target')::int);
   end loop;
   update episodes set published=clock_timestamp(),reviewer=sid where id=e.id returning * into e;
 elsif op='share' and mine then
   recipient:=(p_action->>'person')::uuid;
   select * into t from tasks where id=(p_action->>'task')::uuid and episode=e.id;
   if not found then return null; end if;
   if p_action->'on'='true'::jsonb then
     -- Serialize against withdrawal on the locked episode. A stale confirmation
     -- must never recreate a revoked grant, even after a lost network response.
     if (p_action->>'sharingVersion')::integer is distinct from e.sharing_version
        or not exists(select from recipients(e,l) where id=recipient) then return null; end if;
     insert into shares values(t.id,recipient) on conflict do nothing;
   elsif p_action->'on'='false'::jsonb then
     delete from shares where task=t.id and person=recipient;
     update episodes set sharing_version=sharing_version+1 where id=e.id returning * into e;
   else return null; end if;
 elsif op='stop' and mine then
   delete from shares where task in (select id from tasks where episode=e.id);
   update episodes set sharing_version=sharing_version+1 where id=e.id returning * into e;
 elsif op='record' and mine then
   select * into t from tasks where id=(p_action->>'task')::uuid and episode=e.id;
   if not found then return null; end if;
   d:=(p_action->>'due')::date; n:=(p_action->>'done')::int; m:=(p_action->>'missed')::int;
   if d is null or d not between t.first_due and least(t.last_due,today)
     or mod(d-t.first_due,greatest(1,t.every_days))<>0 or n+m>t.target
     or (m>0 and (p_action->'confirmed') is distinct from 'true'::jsonb) then raise exception 'invalid check-in'; end if;
   if (p_action->>'revision')::int is distinct from coalesce((select revision from entries where task=t.id and due=d),0)
     then raise exception 'refresh required'; end if;
   -- Historical reports group by due date. The attention list groups by
   -- confirmation date, without resurfacing a miss on unrelated corrections.
   insert into entries(task,due,done,missed,missed_on) values(t.id,d,n,m,case when m>0 then today end)
     on conflict(task,due) do update set done=excluded.done,missed=excluded.missed,
       missed_on=case when excluded.missed=0 then null
         when excluded.missed>entries.missed then today else entries.missed_on end,
       revision=entries.revision+1;
 elsif op is distinct from 'read' then return null;
 end if;

 -- Filter before calculating or returning ANY history, including totals and signals.
 select array_agg(a.id) into allowed from tasks a where a.episode=e.id and
   (mine or exists(select from shares h where h.task=a.id and h.person=view_id));
 if allowed is null and not mine and not review then return null; end if;
 select jsonb_build_object('episode',e.id,'today',today,'zone',e.zone,'discharge',e.discharge,
   'role',case when mine then 'self' when sid is not null then 'provider' else 'family' end,
   'publish',review and e.published is null and today<=e.discharge,
   'ai',review and e.published is null and e.ai_evidence is not null and today<=e.discharge,
   'published',e.published is not null,'sharingVersion',case when mine then e.sharing_version end,
   'subject',case when mine or review then (select name from family_members where id=e.member_id) end,
   'people',case when mine then coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,
      'provider',p.staff is not null,'until',least(cap,p.until_at)) order by p.name) from recipients(e,l) p),'[]') end,
   'tasks',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'label',a.label,'first',a.first_due,
     'last',a.last_due,'interval',a.every_days,'target',a.target,
     'shared',case when mine then coalesce((select jsonb_agg(h.person) from shares h where h.task=a.id),'[]') end,
     'entries',coalesce((select jsonb_object_agg(v.due,jsonb_build_object('done',v.done,'missed',v.missed,'missedOn',v.missed_on,'revision',v.revision))
       from entries v where v.task=a.id),'{}')) order by a.first_due,a.label)
     from tasks a where a.id=any(allowed)),'[]')) into result;
 if cap<=clock_timestamp() then raise exception 'authorization expired'; end if;
 insert into clinical_audit(action,org_id,actor_user,source_event,reviewer_id,recipient_user,code,clearance_id,binding_id)
 values('aftercare_'||op,l.org_id,u,coalesce(t.id,e.id),sid,
   case when not mine then u when op='share' then
    (select account from people where id=recipient and episode=e.id) end,
   case when op='share' then (p_action->>'on') end,c.id,
   (select binding from people where id=coalesce(view_id,recipient) and episode=e.id));
 return result||jsonb_build_object('ttl',least(30,extract(epoch from cap-clock_timestamp())));
end $$;
revoke all on function public.aftercare_progress(uuid,jsonb) from public,anon,service_role;
grant execute on function public.aftercare_progress(uuid,jsonb) to authenticated;
commit;
