-- No changes to current programs until enabled and cleared by a trusted operator.
begin;
insert into public.feature_switches(key,scope,enabled) values ('program_guide','global',false);
create schema fb_guides;
revoke all on schema fb_guides from public,anon,authenticated,service_role;
set local search_path=fb_guides,public;

create table approvals (
 clearance uuid primary key references clinical_clearances on delete cascade,
 evidence uuid not null,
 ai_evidence uuid,
 expires timestamptz not null check(isfinite(expires))
);
create table responses (
 id uuid primary key default gen_random_uuid(),
 clearance uuid not null references approvals on delete cascade,
 link_id uuid not null references family_links on delete cascade,
 author uuid not null references family_members on delete cascade,
 account uuid not null,
 kind text not null check(kind in ('rehearsal','liaison','assessment','barrier','session','boundary','workshop')),
 ref text not null,
 payload jsonb not null,
 recipient uuid references org_staff on delete cascade,
 staff_account uuid,
 ai boolean not null default false,
 aggregate_ok boolean not null default false,
 reply text,
 saved timestamptz not null default clock_timestamp(),
 unique(link_id,author,kind,ref,clearance),
 check((recipient is null)=(staff_account is null))
);
create index guide_author on responses(author);
create index guide_recipient on responses(recipient);
create index guide_scope on responses(kind,ref) where kind in ('session','barrier');
create index guide_quarter on responses(clearance,saved);
create table library (
 id uuid primary key default gen_random_uuid(),
 clearance uuid not null references approvals on delete cascade,
 title text not null check(length(title) between 2 and 100),
 body text not null check(length(body) between 5 and 12000),
 approved_by uuid not null,
 published timestamptz not null default clock_timestamp(),
 unique(clearance,title)
);
alter table approvals enable row level security;
alter table responses enable row level security;
alter table library enable row level security;
revoke all on all tables in schema fb_guides from public,anon,authenticated,service_role;

-- Retire permissions permanently on disconnect, change of identity or primary program.
create function retire() returns trigger language plpgsql security definer set search_path=pg_catalog,fb_guides as $$
begin
 case tg_table_name
 when 'family_links' then delete from responses where link_id=old.id;
 when 'family_members' then delete from responses where author=old.id;
 when 'org_staff' then delete from responses where recipient=old.id;
 when 'care_sessions' then delete from responses where kind='session' and ref=old.id::text;
 when 'program_enrollments' then
   delete from responses where link_id=old.link_id and
    (kind in ('rehearsal','barrier') or tg_op='DELETE' or old.accepted and not new.accepted);
 end case;
 return new;
end $$;
create trigger guide_link after update on family_links for each row
 when ((old.status,old.kind,old.connected_at,old.org_id,old.family_id,old.expires_at,old.scopes->'plan') is distinct from
       (new.status,new.kind,new.connected_at,new.org_id,new.family_id,new.expires_at,new.scopes->'plan')) execute function retire();
create trigger guide_member after update on family_members for each row
 when ((old.status,old.user_id,old.role,old.family_id,old.left_at) is distinct from
       (new.status,new.user_id,new.role,new.family_id,new.left_at)) execute function retire();
create trigger guide_staff after update on org_staff for each row
 when ((old.status,old.user_id,old.org_id) is distinct from (new.status,new.user_id,new.org_id)) execute function retire();
create trigger guide_session after update on care_sessions for each row
 when ((old.status,old.staff_id,old.org_id,old.family_id,old.at,old.kind) is distinct from
       (new.status,new.staff_id,new.org_id,new.family_id,new.at,new.kind)) execute function retire();
create trigger guide_session_removed after delete on care_sessions for each row execute function retire();
create trigger guide_primary after update on program_enrollments for each row
 when ((old.primary_care,old.discharge) is distinct from (new.primary_care,new.discharge)
       or (old.accepted and not new.accepted))
 execute function retire();
create trigger guide_removed after delete on program_enrollments for each row execute function retire();

-- Canonical fields only. Free-form reflections never enter the aggregate projection.
create function validate_form(k text, v jsonb) returns void language plpgsql immutable as $$
declare fields text[]; f text;
begin
 fields:=case k
  when 'rehearsal' then array['refusesIOP','rent','intoxicated','transport']
  when 'liaison' then array['question']
  when 'assessment' then array['avoidEnabling','boundaries','sleep','emotionalHealth','communication','financialStability','independence']
  when 'barrier' then array['commitment','reason','detail']
  when 'session' then array['improved','hurts','hardToDiscuss','goal']
  when 'boundary' then array['agreement','effect','enabled','harmed','change']
  when 'workshop' then array['helpful'] end;
 if fields is null or jsonb_typeof(v) is distinct from 'object' or not (v ?& fields) or v-fields<>'{}'::jsonb
 then raise exception 'incomplete'; end if;
 foreach f in array fields loop
   if jsonb_typeof(v->f)<>'string' or length(v->>f)>(case when f='agreement' then 4000 else 600 end)
     or (btrim(v->>f)='' and f not in ('change','detail'))
     or (k in ('assessment','workshop') and v->>f !~ '^[1-5]$')
     or (f='effect' and v->>f not in ('helped','mixed','worse','unsure'))
     or (f in ('enabled','harmed') and v->>f not in ('yes','no','unsure'))
     or (f='reason' and v->>f not in ('transport','cost','childcare','schedule','anxiety','other'))
     or (f='commitment' and v->>f not in ('meeting','appointment','support','routine','other'))
   then raise exception 'invalid response'; end if;
 end loop;
 if k='boundary' and 'yes' in (v->>'enabled',v->>'harmed') and btrim(v->>'change')=''
 then raise exception 'change required'; end if;
end $$;

-- Re-use the exact task authorization and current check-in revision. Neither a blank
-- check-in nor a correction can generate or keep a barrier visible.
create function misses(lid uuid,staff boolean) returns jsonb language plpgsql as $$
declare v jsonb:=public.aftercare_progress(lid,'{"op":"read"}');
begin
 if v->>'role' is distinct from (case when staff then 'provider' else 'self' end) then return '[]'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
  'id',concat_ws(':',t->>'id',x.key,x.value->>'revision'),'name',(t->>'label')||' · '||x.key) order by x.key desc,t->>'id')
  from jsonb_array_elements(v->'tasks') t cross join lateral jsonb_each(t->'entries') x
  where (x.value->>'missed')::int>0),'[]');
end $$;

-- Fixed completed UTC quarters. Equal weight per family per measure, no text,
-- dates of service, identifiers, arbitrary slices or rows for small cohorts.
create function report(org uuid, cid uuid, q date) returns jsonb language sql stable as $$
 with eligible as (
  select l.family_id,l.id,e.discharge,e.reporting_since,
    l.status='revoked' and e.accepted as alumni
  from public.family_links l join public.program_enrollments e on e.link_id=l.id and e.family_id=l.family_id
  join public.organizations o on o.id=e.org_id and o.id=l.org_id
  where l.org_id=org and l.kind='ongoing' and e.reporting_since is not null
   and public.feature_on('program_guide',l.family_id,false) and public.feature_on('organization_programs',l.family_id,false)
   and ((l.status='active' and (l.expires_at is null or l.expires_at>now()) and l.scopes @> '{"plan":true}')
     or (l.status='revoked' and l.ended_by='practice' and e.accepted and o.plan='organization'))
 ), facts as (
  select a.family_id,r.kind,r.payload,r.ref,(r.saved at time zone 'UTC')::date-a.discharge as day
  from eligible a join fb_guides.responses r on r.link_id=a.id
  join public.family_members m on m.id=r.author and m.family_id=a.family_id and m.user_id=r.account
  where r.clearance=cid and r.aggregate_ok and m.status='active' and m.left_at is null
   and r.saved>=greatest(a.reporting_since,q::timestamp at time zone 'UTC')
   and r.saved<(q+interval '3 months') at time zone 'UTC'
   and (r.kind<>'barrier' or (public.feature_on('aftercare_progress',a.family_id,false)
      and public.feature_on('aftercare_progress',null,false) and exists(
       select from fb_aftercare.episodes e join fb_aftercare.tasks t on t.episode=e.id
       join fb_aftercare.entries x on x.task=t.id
       where e.link_id=r.link_id and e.member_id=r.author and e.account=r.account and e.clearance_id=cid
       and e.retired is null and e.expires>now() and x.missed>0
       and concat_ws(':',t.id,x.due,x.revision)=r.ref)))
 ), measures as (
  select family_id,'postDischarge' as metric,case when day<30 then '1-30' when day<60 then '31-60' else '61-90' end as category,
   p.key as dimension,avg(p.value::numeric) as score,null::uuid as workshop_id
  from (select * from facts where kind='assessment' and day between 0 and 89) f
  cross join lateral jsonb_each_text(f.payload) p group by 1,2,3,4
  union all
  select distinct family_id,d,payload->>d,'families',null::numeric,null::uuid from facts cross join (values('reason'),('commitment')) v(d)
   where kind='barrier'
  union all
  -- A recurring title can have several separate events. Apply the minimum
  -- family count to each event before discarding its internal identifier.
  select f.family_id,'workshop',i.title||' · '||to_char(i.starts_at at time zone 'UTC','YYYY-MM-DD HH24:MI "UTC"'),
    'helpful',avg((payload->>'helpful')::numeric),i.id
   from facts f join public.program_items i on i.org_id=org and i.id::text=f.ref
   where f.kind='workshop' and i.target is null and not i.archived group by 1,2,3,4,6
  union all
  select distinct a.family_id,'alumni',to_char(r.changed_at at time zone 'UTC','YYYY-MM'),'lessonOrRSVP',null::numeric,null::uuid
   from eligible a join public.program_replies r on r.link_id=a.id
   join public.program_items i on i.id=r.item_id and i.org_id=org and i.target is null
   join public.family_links l on l.id=a.id
   where a.alumni and exists(
       select from fb_guides.responses consent join public.family_members m on m.id=consent.author
       where consent.link_id=a.id and consent.author=r.member_id and consent.clearance=cid
        and m.user_id=consent.account and m.family_id=a.family_id and m.status='active' and m.left_at is null
        and consent.kind='assessment' and consent.aggregate_ok and consent.saved>=a.reporting_since
        and r.changed_at>=consent.saved and r.changed_at<consent.saved+interval '7 days'
     ) and (r.completed or r.attending) and r.changed_at>=greatest(a.reporting_since,l.revoked_at,q::timestamp at time zone 'UTC')
     and r.changed_at<(q+interval '3 months') at time zone 'UTC'
 ), summary as (
  select metric,category,dimension,count(distinct family_id) as families,round(avg(score),1) as rating
   from measures group by 1,2,3,workshop_id having count(distinct family_id)>=10
 )
 select coalesce(jsonb_agg(to_jsonb(s) order by metric,category,dimension),'[]') from summary s
$$;
revoke all on all functions in schema fb_guides from public,anon,authenticated,service_role;

create function public.program_guide(p_org uuid,p_link uuid,p_action jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,fb_guides,public as $$
declare
 u uuid:=auth.uid(); o organizations; s org_staff; l family_links; e program_enrollments; m family_members;
 cid uuid; ai_ok boolean; staff boolean:=coalesce((p_action->>'staff')::boolean,false);
 op text:=p_action->>'op'; k text:=p_action->>'kind'; r text:=coalesce(p_action->>'ref','');
 prior uuid:=(p_action->>'prior')::uuid; dest uuid:=(p_action->>'recipient')::uuid; dest_user uuid;
 agg boolean:=coalesce(p_action->'aggregate'='true'::jsonb,false);
 allow_ai boolean:=coalesce(p_action->'ai'='true'::jsonb,false);
 v jsonb:=p_action->'payload'; options jsonb:='[]'; team jsonb:='[]'; items jsonb:='[]'; sources jsonb:='[]';
 today date:=(clock_timestamp() at time zone 'UTC')::date; q date; period text:=''; live boolean;
 current_id uuid; reply_text text; owner_mode boolean:=p_link is null; ai_call boolean:=op in ('ai','recheck');
begin
 if u is null or not feature_on('program_guide',null,false) or not feature_on('organization_programs',null,false)
  or not org_plan_active(p_org) then return null; end if;
 select * into o from organizations where id=p_org and not is_crisis_line;
 if not found then return null; end if;
 select c.id,a.ai_evidence is not null into cid,ai_ok from clinical_clearances c join approvals a on a.clearance=c.id
 where c.org_id=p_org and c.revoked_at is null and c.approved_at<=clock_timestamp()
  and least(c.expires_at,a.expires)>clock_timestamp() for share;
 if not found or (ai_call and not ai_ok) then return null; end if;
 if staff then
   select * into s from org_staff where org_id=p_org and user_id=u and status='active' for share;
   if not found then return null; end if;
 end if;
 if k is null or op is null then return null; end if;
 if owner_mode then
  if not staff or s.role<>'owner' or k not in ('library','report') then return null; end if;
  if k='report' then
    if coalesce(p_action->>'quarter','1') !~ '^[1-4]$' then return null; end if;
    q:=(date_trunc('quarter',today::timestamp)-make_interval(months=>3*coalesce((p_action->>'quarter')::int,1)))::date;
    period:=to_char(q,'YYYY-"Q"Q');
    items:=report(o.id,cid,q);
  end if;
 else
  if k not in ('rehearsal','liaison','assessment','barrier','session','boundary','workshop')
    or (staff and k in ('boundary','workshop')) or (ai_call and k='workshop') then return null; end if;
  select * into l from family_links where id=p_link and org_id=p_org and kind='ongoing' for no key update;
  if not found or not feature_on('program_guide',l.family_id,false)
    or not feature_on('organization_programs',l.family_id,false) then return null; end if;
  select * into e from program_enrollments where link_id=l.id and family_id=l.family_id and org_id=o.id;
  live:=l.status='active' and (l.expires_at is null or l.expires_at>clock_timestamp()) and l.scopes @> '{"plan":true}';
  if not coalesce(live or (k in ('liaison','workshop','assessment') and l.status='revoked'
     and l.ended_by='practice' and e.accepted and o.plan='organization'),false) then return null; end if;
  if not staff then
    select * into m from family_members where id=my_member_id(l.family_id) and user_id=u and family_id=l.family_id and role<>'professional'
      and status='active' and left_at is null for share;
    if not found then return null; end if;
  end if;
  if k='rehearsal' then
    if not coalesce(e.primary_care and o.kind in ('treatment_center','outpatient') and e.discharge>=today,false)
     then return null; end if;
    period:=e.discharge::text;
  elsif k='assessment' then period:=date_trunc('week',today::timestamp)::date::text;
  elsif k='barrier' then
    options:=misses(l.id,staff);
    ai_ok:=ai_ok and exists(select from fb_aftercare.episodes a where a.link_id=l.id and a.clearance_id=cid
      and a.retired is null and a.ai_evidence is not null);
    if ai_call and not ai_ok then return null; end if;
  elsif k='boundary' then
    select coalesce(jsonb_agg(jsonb_build_object('id',x->>'when'||' → '||(x->>'response'),
      'name',x->>'when'||' → '||(x->>'response'))),'[]') into options from jsonb_array_elements(live_agreements(l.family_id)) x;
  elsif k='session' then
    select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',a.at,'staff',a.staff_id) order by a.at,a.id),'[]') into options
      from care_sessions a join org_staff b on b.id=a.staff_id and b.org_id=o.id and b.status='active'
      where a.org_id=o.id and a.family_id=l.family_id and a.status='upcoming' and a.kind='family_session'
        and a.at>clock_timestamp() and (not staff or a.staff_id=s.id);
  elsif k='workshop' then
    select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.title,'at',i.starts_at) order by i.starts_at desc,i.id),'[]') into options
      from program_items i where i.org_id=o.id and i.kind='workshop' and i.target is null
      and i.starts_at<=clock_timestamp() and program_item_visible(i,l.id);
  end if;
  if not staff and k not in ('boundary','workshop') then
    select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) order by b.name,b.id),'[]') into team
     from org_staff b where b.org_id=o.id and b.status='active' and b.user_id is not null and b.user_id<>u
      and (k<>'session' or exists(select from jsonb_array_elements(options) x where x->>'staff'=b.id::text));
  end if;
 end if;
 if k='barrier' and not staff then
   select coalesce(jsonb_agg(jsonb_build_object('id',p.staff,'name',p.name,'task',h.task) order by p.name,h.task),'[]')
    into team from fb_aftercare.episodes a cross join lateral fb_aftercare.recipients(a,l) p
    join fb_aftercare.shares h on h.person=p.id
    where a.link_id=l.id and a.account=u and a.clearance_id=cid and a.retired is null and p.staff is not null;
 end if;
 if op='publish' and k='library' and p_action->'reviewed'='true'::jsonb then
    perform pg_advisory_xact_lock(hashtextextended(cid::text,44));
    if (select count(*) from library where clearance=cid)>=10 then raise exception 'library full'; end if;
    insert into library(clearance,title,body,approved_by) values(cid,btrim(v->>'title'),btrim(v->>'body'),u);
 elsif op='withdraw' and k='library' then
    delete from library where clearance=cid and id=prior;
    if not found then raise exception 'refresh required'; end if;
 elsif op='save' and not staff then
    perform validate_form(k,v);
    if (k in ('liaison','workshop') and allow_ai) or (k in ('assessment','rehearsal') and r<>period) or (k in ('boundary','liaison') and r<>'')
      or (k in ('barrier','session','workshop') and not exists(select from jsonb_array_elements(options) x
        where x->>'id'=r and (k<>'session' or dest is null or x->>'staff'=dest::text)))
      or (k='boundary' and not exists(select from jsonb_array_elements(options) x where x->>'id'=v->>'agreement'))
      or (agg and (k not in ('assessment','barrier','workshop') or e.reporting_since is null))
      or (allow_ai and not ai_ok) then raise exception 'invalid scope'; end if;
    if dest is not null then
      if not exists(select from jsonb_array_elements(team) x where x->>'id'=dest::text
        and (k<>'barrier' or x->>'task'=split_part(r,':',1))) then raise exception 'invalid recipient'; end if;
      select user_id into strict dest_user from org_staff where id=dest and status='active' and org_id=p_org for share;
    end if;
    -- A previous boundary may have lost unanimous agreement. It is no
    -- longer visible and must not block a review of a new agreement.
    if k='boundary' and prior is null then
      delete from responses a where a.kind=k and a.account=u and a.author=m.id and a.link_id=l.id
       and a.clearance=cid and not exists(select from jsonb_array_elements(options) x where x->>'id'=a.payload->>'agreement');
    end if;
    delete from responses where id=prior and author=m.id and account=u and link_id=l.id and kind=k and ref=r and clearance=cid;
    if prior is not null and not found then raise exception 'refresh required'; end if;
    insert into responses(clearance,link_id,author,account,kind,ref,payload,recipient,staff_account,ai,aggregate_ok)
    values(cid,l.id,m.id,u,k,r,v,dest,dest_user,allow_ai,agg) returning id into current_id;
 elsif op='delete' and not staff then
    delete from responses where author=m.id and account=u and link_id=l.id and id=prior and kind=k and clearance=cid;
    if not found then raise exception 'refresh required'; end if;
 elsif op='reply' and staff and k='liaison' then
    reply_text:=btrim(p_action->>'reply');
    if coalesce(length(reply_text),0) not between 1 and 600 then raise exception 'invalid reply'; end if;
    -- A reply is a new version. An older device must refresh before replacing it.
    update responses set id=gen_random_uuid(),reply=reply_text where id=prior and link_id=l.id and recipient=s.id and staff_account=u
     and kind=k and clearance=cid and reply is null returning id into current_id;
    if not found then raise exception 'refresh required'; end if;
 elsif op not in ('read','ai','recheck') then return null;
 end if;
 if k='library' or (k='liaison' and not staff) then
   select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'body',case when owner_mode or ai_call then body end) order by published,id),'[]')
    into sources from library where clearance=cid;
 end if;
 if not owner_mode then
   select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'ref',a.ref,'data',a.payload,'name',b.name,
     'author',b.id,'recipient',a.recipient,'reply',a.reply,'ai',a.ai,
     'aggregate',case when not staff then a.aggregate_ok end) order by a.saved desc,a.id),'[]')
   into items from responses a join family_members b on b.id=a.author and b.user_id=a.account and b.family_id=l.family_id
   where a.clearance=cid and a.link_id=l.id and a.kind=k and b.status='active' and b.left_at is null
    and ((not staff and a.author=m.id and a.account=u) or (staff and a.recipient=s.id and a.staff_account=u))
    and (not ai_call or a.ai)
    and (k not in ('session','barrier','workshop') or exists(select from jsonb_array_elements(options) x where x->>'id'=a.ref))
    and (k<>'boundary' or exists(select from jsonb_array_elements(options) x where x->>'id'=a.payload->>'agreement'))
    and (k<>'rehearsal' or a.ref=period);
 end if;
 if ai_call then
    if op='ai' then
      perform pg_advisory_xact_lock(hashtextextended(u::text,43));
      if (select count(*) from clinical_audit where actor_user=u and action='guide_ai'
          and at>clock_timestamp()-interval '1 day')>=36 then return null; end if;
    end if;
    if k='liaison' and staff then return null; end if;
 end if;
 insert into clinical_audit(action,org_id,actor_user,source_event,reviewer_id,recipient_user,code,clearance_id)
 values('guide_'||op,p_org,u,coalesce(current_id,prior,p_link),s.id,dest_user,k,cid);
 return jsonb_build_object('items',items,'options',options,'team',team,'sources',sources,
  'period',period,'reporting',e.reporting_since is not null,'ai',ai_ok,'actor',coalesce(s.id,m.id),'clearance',cid);
end $$;
revoke all on function public.program_guide(uuid,uuid,jsonb) from public,anon,service_role;
grant execute on function public.program_guide(uuid,uuid,jsonb) to authenticated;

-- Regranting a task never restores a previous request for help.
create function fb_guides.clear_barrier() returns trigger language plpgsql security definer
 set search_path=pg_catalog,fb_guides as $$
begin
 if tg_table_name='people' then
   update responses set recipient=null,staff_account=null,id=gen_random_uuid()
    where kind='barrier' and recipient=old.staff and split_part(ref,':',1) in
      (select id::text from fb_aftercare.tasks where episode=old.episode);
 elsif tg_table_name='shares' then
   update responses set recipient=null,staff_account=null,id=gen_random_uuid()
    where kind='barrier' and split_part(ref,':',1)=old.task::text and recipient in
     (select staff from fb_aftercare.people where id=old.person);
 else
   delete from responses where kind='barrier' and ref=concat_ws(':',old.task,old.due,old.revision);
 end if;
 return new;
end $$;
revoke all on function fb_guides.clear_barrier() from public,anon,authenticated,service_role;
create trigger guide_retired after update on fb_aftercare.people for each row
 when (old.staff is not null and (old.retired,old.account,old.staff,old.expires) is distinct from
 (new.retired,new.account,new.staff,new.expires)) execute function fb_guides.clear_barrier();
create trigger guide_person_removed after delete on fb_aftercare.people for each row
 when (old.staff is not null) execute function fb_guides.clear_barrier();
create trigger guide_unshare after delete on fb_aftercare.shares for each row execute function fb_guides.clear_barrier();
create trigger guide_correction after update or delete on fb_aftercare.entries for each row execute function fb_guides.clear_barrier();
commit;
