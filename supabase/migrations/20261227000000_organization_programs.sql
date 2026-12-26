-- Organization programs are separate from the clinical caseload. An alumni seat never
-- makes a revoked link active or grants the practice access to the family's records.
create table public.program_enrollments (
  link_id uuid primary key references public.family_links on delete cascade,
  family_id uuid not null references public.families on delete cascade,
  org_id uuid not null references public.organizations on delete cascade,
  site text not null default '' check (length(site) <= 60),
  primary_care boolean not null default false,
  discharge date,
  guidance text not null default '' check (length(guidance) <= 1000),
  milestones jsonb not null default '{}',
  share_progress boolean not null default false,
  follow_up boolean not null default false,
  offered boolean not null default false,
  accepted boolean not null default false,
  reporting_since timestamptz
);
create unique index program_one_primary on public.program_enrollments(family_id) where primary_care;
create index program_families on public.program_enrollments(family_id);
create index program_organizations on public.program_enrollments(org_id);

create table public.program_items (
  id uuid primary key,
  org_id uuid not null references public.organizations on delete cascade,
  target uuid references public.family_links on delete cascade,
  audience text not null check (audience in ('current','alumni','both','family')),
  kind text not null check (kind in ('lesson','meeting','workshop')),
  title text not null check (length(title) between 1 and 120),
  body text not null default '' check (length(body) <= 5000),
  exercise text not null default '' check (length(exercise) <= 600),
  poll text not null default '' check (length(poll) <= 240),
  video text,
  starts_at timestamptz,
  join_url text,
  created_at timestamptz not null default now(),
  archived boolean not null default false,
  check ((audience = 'family') = (target is not null)),
  check (kind <> 'meeting' or target is not null),
  check (kind <> 'lesson' or (body <> '' and exercise <> '')),
  check (kind = 'lesson' or (starts_at is not null and join_url is not null and length(join_url) <= 2048
    and join_url ~* '^https://(([a-z0-9-]+\.)*(zoom\.us|zoom\.com|zoomgov\.com)|meet\.google\.com|teams\.(microsoft\.com|live\.com|cloud\.microsoft))/[^[:space:]\\]+$'))
);
create index program_items_org on public.program_items(org_id);
create index program_items_target on public.program_items(target);

create table public.program_replies (
  item_id uuid not null references public.program_items on delete cascade,
  link_id uuid not null references public.family_links on delete cascade,
  member_id uuid not null references public.family_members on delete cascade,
  attending boolean,
  completed boolean not null default false,
  vote int check (vote between 1 and 3),
  changed_at timestamptz not null default now(),
  primary key(item_id,member_id)
);
create index program_replies_member on public.program_replies(member_id);
create index program_replies_link on public.program_replies(link_id);

-- Voluntary monthly family self-report, not a copy of anyone's private reflections.
create table public.program_pulses (
  link_id uuid not null references public.program_enrollments on delete cascade,
  period date not null,
  agreement int not null check (agreement between 1 and 5),
  consistency int not null check (consistency between 1 and 5),
  wellbeing int check (wellbeing between 1 and 5),
  primary key(link_id,period)
);
alter table public.program_enrollments enable row level security;
alter table public.program_items enable row level security;
alter table public.program_replies enable row level security;
alter table public.program_pulses enable row level security;
revoke all on public.program_enrollments, public.program_items, public.program_replies, public.program_pulses
  from public, anon, authenticated;

-- A slot belongs to one approved staff member. The join link is withheld until booked.
create table public.program_hosts (
  staff_id uuid primary key references public.org_staff on delete cascade
);
create table public.program_slots (
  id uuid primary key,
  staff_id uuid not null references public.org_staff on delete cascade,
  booked_by uuid references public.family_links on delete cascade,
  starts_at timestamptz not null,
  join_url text not null check(length(join_url)<=2048 and
    join_url ~* '^https://(([a-z0-9-]+\.)*(zoom\.us|zoom\.com|zoomgov\.com)|meet\.google\.com|teams\.(microsoft\.com|live\.com|cloud\.microsoft))/[^[:space:]\\]+$'),
  unique(staff_id,starts_at)
);
create index program_slots_link on public.program_slots(booked_by);
alter table public.program_hosts enable row level security;
alter table public.program_slots enable row level security;
revoke all on public.program_hosts,public.program_slots from public,anon,authenticated;

-- A booked hour cannot subsequently be taken by a care session. An unbooked
-- time simply stops appearing while a care session overlaps it.
create function public.program_session_time() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status='upcoming' and new.staff_id is not null and new.at>now()-interval '1 hour' then
    perform 1 from org_staff where id=new.staff_id for update;
    if exists(select 1 from program_slots where staff_id=new.staff_id and booked_by is not null
       and starts_at>new.at-interval '1 hour' and starts_at<new.at+interval '1 hour') then
       raise exception 'time unavailable';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.program_session_time() from public,anon,authenticated;
create trigger program_session_time before insert or update of at,staff_id,status on public.care_sessions
for each row execute function public.program_session_time();

-- Handle handoffs, graduation and reconnection at the source, including older clients.
create function public.program_link_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'ongoing' and old.kind = 'ongoing' and old.status = 'active'
      and new.status = 'revoked' and new.ended_by = 'practice' then
    update program_enrollments set primary_care = false, follow_up = false
    where link_id = new.id;
  elsif new.kind is distinct from old.kind or new.status is distinct from old.status
        or new.connected_at is distinct from old.connected_at then
    delete from program_slots where booked_by=new.id;
    delete from program_replies where link_id = new.id;
    delete from program_enrollments where link_id = new.id;
    update program_items set archived = true where target = new.id;
  end if;
  return new;
end $$;
revoke all on function public.program_link_changed() from public, anon, authenticated;
create trigger program_link_changed after update of status,kind,connected_at on public.family_links
for each row execute function public.program_link_changed();

-- Alumni stay sponsored for as long as the Organization tier and their enrollment continue.
-- A downgrade, withdrawal or lapse falls back to the original 14 days from care ending.
create or replace function public.family_sponsor(fid uuid)
returns table (org_id uuid, org_name text, until timestamptz) language sql stable security definer set search_path = public as $$
  select o.id, coalesce(o.brand_name, o.name),
         case when l.kind = 'ongoing' and (l.status = 'active' or e.accepted) then o.plan_until + interval '3 days'
              else least(o.plan_until + interval '3 days', case when l.kind = 'ongoing' then l.revoked_at else l.care_ended_at end + interval '14 days') end
  from family_links l join organizations o on o.id = l.org_id
  left join program_enrollments e on e.link_id = l.id and e.accepted and l.kind = 'ongoing'
     and l.status = 'revoked' and l.ended_by = 'practice' and o.plan = 'organization'
  where l.family_id = fid and o.plan <> 'none' and o.plan_until + interval '3 days' > now()
    and ((l.kind = 'ongoing' and (l.status = 'active' or (l.status = 'revoked' and l.revoked_at > now() - interval '14 days')))
         or (l.kind = 'crisis' and l.care_ended_at > now() - interval '14 days') or e.accepted)
  order by (l.kind = 'ongoing' and l.status = 'active') desc, 3 desc limit 1;
$$;

create function public.program_item_visible(p_item public.program_items, p_link uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_links l join organizations o on o.id=l.org_id
    left join program_enrollments e on e.link_id=l.id
    where l.id=p_link and l.org_id=p_item.org_id and l.kind='ongoing'
      and not p_item.archived and (p_item.target is null or p_item.target=l.id)
      and (p_item.kind <> 'lesson' or (o.plan='organization' and org_plan_active(o.id)))
      and ((l.status='active' and (l.expires_at is null or l.expires_at>now()) and p_item.audience <> 'alumni')
        or (l.status='revoked' and l.ended_by='practice' and e.accepted and o.plan='organization'
          and org_plan_active(o.id) and p_item.audience <> 'current'))
  );
$$;
revoke all on function public.program_item_visible(public.program_items,uuid) from public, anon, authenticated;

-- Videos are private. A fresh, short-lived playback URL is requested for each play.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('academy-video','academy-video',false,52428800,array['video/mp4']);
create function public.academy_video_access(p_path text,p_write boolean)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from organizations o where o.id::text=split_part(p_path,'/',1)
    and p_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.mp4$'
    and o.plan='organization' and org_plan_active(o.id) and feature_on('organization_programs',null,false)
    and (is_org_staff(o.id) or (not p_write and exists (
      select 1 from program_items i join family_links l on l.org_id=i.org_id
      where i.org_id=o.id and i.video=p_path and is_family_member(l.family_id) and feature_on('organization_programs',l.family_id,false) and program_item_visible(i,l.id)))));
$$;
revoke all on function public.academy_video_access(text,boolean) from public,anon;
grant execute on function public.academy_video_access(text,boolean) to authenticated;
create policy academy_video_add on storage.objects for insert to authenticated
  with check(bucket_id='academy-video' and public.academy_video_access(name,true));
create policy academy_video_read on storage.objects for select to authenticated
  using(bucket_id='academy-video' and public.academy_video_access(name,false));
create policy academy_video_remove on storage.objects for delete to authenticated
  using(bucket_id='academy-video' and public.academy_video_access(name,true));
-- Both apps use the same transactional write and snapshot. Staff can only target
-- their own ongoing families or families that explicitly kept a program after discharge.
create function public.organization_programs(p_org uuid,p_link uuid,p_member uuid,p_action jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  op text := p_action->>'op';
  staff boolean := p_member is null;
  manager boolean := false;
  o organizations;
  l family_links;
  e program_enrollments;
  i program_items;
  live boolean := false;
  alumni boolean := false;
  eligible boolean;
  paid boolean;
  academy boolean;
  host_id uuid := (p_action->>'host')::uuid;
  slot_time timestamptz := (p_action->>'at')::timestamptz;
  step text := p_action->>'step';
  item uuid := (p_action->>'id')::uuid;
  video_path text := nullif(p_action->>'video','');
  period_start date := date_trunc('month',now() at time zone 'UTC')::date;
  on_off boolean := (p_action->>'on')::boolean;
begin
  if not feature_on('organization_programs',null,false) then raise exception 'unavailable'; end if;
  if staff and not is_org_staff(p_org) then raise exception 'practice required'; end if;
  if not staff and p_link is null then raise exception 'link required'; end if;
  if op in ('accept','offer') then perform 1 from organizations where id=p_org for update; end if;
  select * into strict o from organizations where id=p_org and not is_crisis_line;
  paid := org_plan_active(o.id);
  academy := paid and o.plan='organization';
  eligible := o.kind in ('treatment_center','outpatient');
  if p_link is not null then
    select * into strict l from family_links where id=p_link and org_id=p_org and kind='ongoing' for no key update;
    live := l.status='active' and (l.expires_at is null or l.expires_at>now());
    if not staff then
      if p_member is distinct from my_member_id(l.family_id) or not feature_on('organization_programs',l.family_id,false) then raise exception 'family required'; end if;
      manager := is_family_approver(l.family_id);
    end if;
    select * into e from program_enrollments where link_id=p_link;
    alumni := coalesce(l.status='revoked' and l.ended_by='practice' and e.accepted and academy,false);
    if not live and not alumni and not coalesce(l.ended_by='practice' and
      ((not staff and (e.offered or e.discharge is not null or e.reporting_since is not null))
       or (staff and (e.offered or (e.share_progress and e.discharge + 100 >= current_date)))),false) then
      if not staff and op='read' then return null; end if;
      raise exception 'closed';
    end if;
    if op <> 'read' and e.link_id is null and live then
      insert into program_enrollments(link_id,family_id,org_id) values(p_link,l.family_id,p_org)
        returning * into e;
    end if;
  end if;
  if op='read' then null;
  elsif staff and op='host' and academy and is_org_owner(p_org) then
    perform 1 from org_staff where id=host_id and org_id=p_org and status='active' and user_id is not null for update;
    if not found then raise exception 'invalid staff'; end if;
    if on_off then
      insert into program_hosts values(host_id) on conflict do nothing;
    else
      delete from program_hosts where staff_id=host_id;
      delete from program_slots where staff_id=host_id and booked_by is null;
    end if;
  elsif staff and op='slot' and academy then
    perform 1 from org_staff h join program_hosts ph on ph.staff_id=h.id
      where h.id=host_id and h.org_id=p_org and h.user_id=auth.uid() and h.status='active' for update of h;
    if not found or slot_time<=now() or slot_time>now()+interval '365 days'
       or exists(select 1 from program_slots where staff_id=host_id and starts_at>slot_time-interval '1 hour' and starts_at<slot_time+interval '1 hour')
       or exists(select 1 from care_sessions where staff_id=host_id and status='upcoming' and at>slot_time-interval '1 hour' and at<slot_time+interval '1 hour')
       then raise exception 'time unavailable'; end if;
    insert into program_slots(id,staff_id,starts_at,join_url) values(item,host_id,slot_time,p_action->>'url');
  elsif manager and op='book' and alumni then
    -- Lock the same host row as slot publication, owner changes and care scheduling.
    perform 1 from org_staff h join program_slots s on s.staff_id=h.id
      where s.id=item and h.org_id=p_org for update of h;
    update program_slots s set booked_by=p_link
      where s.id=item and s.booked_by is null and s.starts_at>now()
        and exists(select 1 from org_staff h join program_hosts ph on h.id=ph.staff_id
          where h.id=s.staff_id and h.org_id=p_org and h.status='active' and h.user_id is not null)
        and not exists(select 1 from program_slots b where b.booked_by=p_link
          and b.starts_at>s.starts_at-interval '1 hour' and b.starts_at<s.starts_at+interval '1 hour')
        and not exists(select 1 from care_sessions c where c.staff_id=s.staff_id and c.status='upcoming'
          and c.at>s.starts_at-interval '1 hour' and c.at<s.starts_at+interval '1 hour');
    if not found then raise exception 'time unavailable'; end if;
  elsif op='cancelSlot' then
    delete from program_slots s using org_staff h where h.id=s.staff_id and h.org_id=p_org and s.id=item
      and ((staff and (is_org_owner(p_org) or h.user_id=auth.uid())) or (manager and s.booked_by=p_link));
    if not found then raise exception 'slot missing'; end if;
  elsif staff and op='publish' then
    if p_action->>'kind'='lesson' and (slot_time is not null or p_action->>'url' is not null) then raise exception 'invalid lesson'; end if;
    if p_link is not null and nullif(p_action->>'poll','') is not null then raise exception 'group poll required'; end if;
    if p_action->>'audience' in ('alumni','both') and not academy then raise exception 'organization tier required'; end if;
    if p_action->>'kind'='lesson' and not academy then raise exception 'organization tier required'; end if;
    if nullif(p_action->>'poll','') is not null and not academy then raise exception 'organization tier required'; end if;
    if p_link is not null and not (live or alumni) then raise exception 'inactive'; end if;
    if p_action->>'kind'<>'lesson' and (not isfinite(slot_time) or slot_time <= now()) then raise exception 'past'; end if;
    if video_path is not null and (p_action->>'kind'<>'lesson' or video_path<>p_org::text||'/'||item::text||'.mp4'
      or not exists(select 1 from storage.objects where bucket_id='academy-video' and name=video_path))
      then raise exception 'check video'; end if;
    insert into program_items(id,org_id,target,audience,kind,title,body,exercise,poll,video,starts_at,join_url)
      values(item,p_org,p_link,p_action->>'audience',p_action->>'kind',trim(p_action->>'title'),
        trim(coalesce(p_action->>'body','')),trim(coalesce(p_action->>'exercise','')),
        trim(coalesce(p_action->>'poll','')),video_path,(p_action->>'at')::timestamptz,p_action->>'url');
  elsif staff and op='archive' then
    update program_items set archived=true where id=item and org_id=p_org;
    if not found then raise exception 'item missing'; end if;
  elsif p_link is null then raise exception 'choose family';
  elsif staff and op='site' and live then
    update program_enrollments set site=trim(p_action->>'site') where link_id=p_link;
  elsif staff and op='offer' and live and academy and not e.accepted then
    update program_enrollments set offered=true where link_id=p_link;
  elsif manager and op='accept' and academy and e.offered then
    update program_enrollments set accepted=true where link_id=p_link;
  elsif (manager or staff) and op='leave' and e.offered then
    delete from program_slots where booked_by=p_link;
    update program_enrollments set offered=false, accepted=false, follow_up=false where link_id=p_link;
  elsif manager and op='primary' and live and eligible then
    if on_off then
      update program_enrollments set primary_care=false,share_progress=false,discharge=null,guidance='',milestones='{}'
        where family_id=l.family_id and primary_care and link_id<>p_link;
      update program_enrollments set primary_care=true where link_id=p_link;
    else
      update program_enrollments set primary_care=false,share_progress=false,discharge=null,guidance='',milestones='{}'
        where link_id=p_link;
    end if;
  elsif staff and op='discharge' and eligible and e.primary_care and live then
    if p_action->>'day' is null or (p_action->>'day')::date not between current_date-90 and current_date+365 then raise exception 'invalid date'; end if;
    update program_enrollments set discharge=(p_action->>'day')::date, guidance=trim(p_action->>'guidance')
      where link_id=p_link;
  elsif manager and op='share' and e.discharge is not null and eligible then
    update program_enrollments set share_progress=on_off where link_id=p_link;
  elsif not staff and op='step' and e.discharge is not null and eligible and step in ('prep','home','month','two','three') then
    -- A local calendar day can be ahead of the database by up to 14 hours.
    if on_off and e.discharge+(case step when 'prep' then -7 when 'home' then 0 when 'month' then 30
      when 'two' then 60 else 90 end) > (now() at time zone 'UTC'+interval '14 hours')::date then
      raise exception 'milestone not due';
    end if;
    update program_enrollments set milestones=case when on_off then milestones||jsonb_build_object(step,now())
      else milestones-step end where link_id=p_link;
  elsif op='follow' and (live or alumni or (e.share_progress and e.discharge+100>=current_date))
       and (not staff or not on_off) then
    update program_enrollments set follow_up=on_off where link_id=p_link;
  elsif manager and op='reporting' and (live or alumni or not on_off) then
    update program_enrollments set reporting_since=case when on_off then coalesce(reporting_since,now()) end where link_id=p_link;
    if not on_off then delete from program_pulses where link_id=p_link; end if;
  elsif manager and op='pulse' and e.reporting_since is not null and (live or alumni) then
    insert into program_pulses values(p_link,period_start,(p_action->>'agreement')::int,
      (p_action->>'consistency')::int,(p_action->>'wellbeing')::int)
      on conflict(link_id,period) do update set agreement=excluded.agreement,
        consistency=excluded.consistency,wellbeing=excluded.wellbeing;
  elsif not staff and op in ('complete','rsvp','vote') then
    select * into strict i from program_items where id=item and org_id=p_org for share;
    if not program_item_visible(i,p_link) then raise exception 'unavailable'; end if;
    if op='complete' and i.kind='lesson' then
      insert into program_replies(item_id,link_id,member_id,completed) values(item,p_link,p_member,true)
        on conflict(item_id,member_id) do update set completed=true,changed_at=now() where not program_replies.completed;
    elsif op='rsvp' and i.kind<>'lesson' and i.starts_at>now() then
      insert into program_replies(item_id,link_id,member_id,attending) values(item,p_link,p_member,on_off)
        on conflict(item_id,member_id) do update set attending=excluded.attending,changed_at=now();
    elsif op='vote' and academy and i.poll<>'' then
      insert into program_replies(item_id,link_id,member_id,vote) values(item,p_link,p_member,(p_action->>'vote')::int)
        on conflict(item_id,member_id) do update set vote=excluded.vote,changed_at=now() where program_replies.vote is null;
    else raise exception 'invalid response'; end if;
  else raise exception 'not available'; end if;

  if p_link is not null then
    select * into e from program_enrollments where link_id=p_link;
    alumni := coalesce(l.status='revoked' and l.ended_by='practice' and e.accepted and academy,false);
    if not staff and not live and not e.offered and e.discharge is null and e.reporting_since is null then return null; end if;
  end if;
  return jsonb_build_object('name',coalesce(nullif(o.brand_name,''),o.name),'academy',academy,'paid',paid,
    'eligible',eligible,'manager',manager,'live',live,'used',case when staff then org_family_count(p_org) end,
    'limit',case when staff then org_family_limit(p_org) end,
    'hosts',case when staff and academy then coalesce((select jsonb_agg(jsonb_build_object(
      'id',h.id,'name',h.name,'enabled',ph.staff_id is not null,'mine',h.user_id=auth.uid()))
      from org_staff h left join program_hosts ph on ph.staff_id=h.id
      where h.org_id=p_org and h.status='active' and h.user_id is not null),'[]') else '[]'::jsonb end,
    'owner',staff and is_org_owner(p_org),
    'slots',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'at',s.starts_at,'host',h.name,
         'booked',s.booked_by is not null,'url',case when staff or s.booked_by=p_link then s.join_url end,
         'family',case when staff then f.name end) order by s.starts_at)
      from program_slots s join org_staff h on h.id=s.staff_id left join family_links b on b.id=s.booked_by
      left join families f on f.id=b.family_id
      where h.org_id=p_org and h.status='active' and h.user_id is not null and s.starts_at>now()-interval '1 hour'
        and ((staff and (is_org_owner(p_org) or h.user_id=auth.uid()))
          or (not staff and alumni and (s.booked_by=p_link or (s.booked_by is null and s.starts_at>now()
             and exists(select 1 from program_hosts where staff_id=h.id)
             and not exists(select 1 from care_sessions c where c.staff_id=h.id and c.status='upcoming'
               and c.at>s.starts_at-interval '1 hour' and c.at<s.starts_at+interval '1 hour')))))),'[]'),
    'roster',case when staff then coalesce((select jsonb_agg(jsonb_build_object(
       'id',fl.id,'name',f.name,'site',coalesce(pe.site,''),'follow',coalesce(pe.follow_up,false),
       'live',fl.status='active','offered',pe.offered,'alumni',coalesce(pe.accepted and academy,false),
       'primary',coalesce(pe.primary_care,false)) order by f.name)
       from family_links fl join families f on f.id=fl.family_id left join program_enrollments pe on pe.link_id=fl.id
       where fl.org_id=p_org and fl.kind='ongoing' and
       ((fl.status='active' and (fl.expires_at is null or fl.expires_at>now())) or
         (fl.status='revoked' and fl.ended_by='practice' and ((pe.offered)
           or (pe.share_progress and pe.discharge+100>=current_date))))),'[]') else '[]'::jsonb end,
    'enrollment',jsonb_build_object('primary',e.primary_care,'site',e.site,'discharge',e.discharge,
       'guidance',e.guidance,'share',e.share_progress,'follow',e.follow_up,'offered',e.offered,'accepted',e.accepted,
       'alumni',alumni,'reporting',case when manager then e.reporting_since is not null end,
       'milestones',case when not staff or (e.share_progress and e.discharge+100>=current_date) then e.milestones end,
       'pulse',case when manager then (select to_jsonb(pp)-'link_id' from program_pulses pp
         where pp.link_id=p_link and period=period_start) end),
    'items',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'title',x.title,'kind',x.kind,'body',x.body,
        'at',x.starts_at,'url',x.join_url,'exercise',x.exercise,'video',x.video,'audience',x.audience,
        'poll',case when academy then x.poll end,'vote',mine.vote,'going',mine.attending,'done',mine.completed,
        'responses',case when staff then counts.responses end,
        'votes',case when academy and (staff or mine.vote is not null) and counts.people>=5 then counts.votes end)
        order by x.starts_at nulls last,x.created_at)
       from program_items x left join program_replies mine on mine.item_id=x.id and mine.member_id=p_member
       cross join lateral (select count(distinct r.link_id) filter(where r.vote is not null) people,
         array[count(*) filter(where r.vote=1),count(*) filter(where r.vote=2),count(*) filter(where r.vote=3)] votes,
         count(distinct r.link_id) filter(where r.attending or r.completed) responses
         from program_replies r where r.item_id=x.id) counts
       where x.org_id=p_org and not x.archived and (x.kind<>'lesson' or academy)
         and (x.starts_at is null or x.starts_at>now()-interval '1 day')
         and ((staff and x.target is not distinct from p_link) or (not staff and program_item_visible(x,p_link)))),'[]'));
end $$;
revoke all on function public.organization_programs(uuid,uuid,uuid,jsonb) from public,anon;
grant execute on function public.organization_programs(uuid,uuid,uuid,jsonb) to authenticated;
-- Fixed UTC reporting months. Count a family once per comparison group. No raw family or
-- organization identifiers leave this function. Each metric has its own suppression threshold.
create function public.program_benchmarks(p_org uuid,p_period date,p_site text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  result jsonb;
  stop_day date := (p_period + interval '1 month')::date;
  today date := (now() at time zone 'UTC')::date;
begin
  if not is_org_staff(p_org) or not feature_on('organization_programs',null,false)
     or not feature_on('practice_outcomes',null,true) then raise exception 'not available'; end if;
  if p_period is null or extract(day from p_period)<>1 or p_period>today or p_period<today-400 then
    raise exception 'invalid month'; end if;
  with samples as (
    select case when e.org_id=p_org then 'practice' else 'peers' end as cohort,
      e.family_id,e.org_id,e.discharge,(e.reporting_since at time zone 'UTC')::date as consent_day,
      coalesce((select jsonb_object_agg(m.key,m.value) from jsonb_each_text(e.milestones) m
        where m.value::timestamptz>=e.reporting_since),'{}') as milestones,
      pp.agreement,pp.consistency,pp.wellbeing,
      exists(select 1 from program_replies r where r.link_id=e.link_id and r.changed_at>=e.reporting_since
        and (r.changed_at at time zone 'UTC')::date>=p_period and (r.changed_at at time zone 'UTC')::date<stop_day
        and (r.completed or r.attending)) as participated
    from program_enrollments e join organizations o on o.id=e.org_id
      left join program_pulses pp on pp.link_id=e.link_id and pp.period=p_period
    where (e.reporting_since at time zone 'UTC')::date<stop_day
      and ((e.org_id=p_org and (p_site is null or e.site=p_site))
         or (e.org_id<>p_org and o.kind=(select kind from organizations where id=p_org)
            and not exists(select 1 from program_enrollments own where own.org_id=p_org and own.family_id=e.family_id)))
  ), measures as (
    select s.cohort,s.family_id,s.org_id,v.metric,v.val
    from samples s cross join lateral (values
      ('engaged',case when s.participated or s.agreement is not null or exists (
        select 1 from jsonb_each_text(s.milestones) m where (m.value::timestamptz at time zone 'UTC')::date
           between p_period and stop_day-1) then 100 else 0 end),
      ('agreement',s.agreement),('consistency',s.consistency),('wellbeing',s.wellbeing),
      ('day30',case when s.discharge+30 between greatest(s.consent_day,p_period) and least(stop_day-1,today)
        then case when (s.milestones->>'month')::timestamptz < (stop_day::timestamp at time zone 'UTC') then 100 else 0 end end),
      ('day60',case when s.discharge+60 between greatest(s.consent_day,p_period) and least(stop_day-1,today)
        then case when (s.milestones->>'two')::timestamptz < (stop_day::timestamp at time zone 'UTC') then 100 else 0 end end),
      ('day90',case when s.discharge+90 between greatest(s.consent_day,p_period) and least(stop_day-1,today)
        then case when (s.milestones->>'three')::timestamptz < (stop_day::timestamp at time zone 'UTC') then 100 else 0 end end),
      ('finished',case when s.discharge+90 between greatest(s.consent_day,p_period) and least(stop_day-1,today)
        then case when (select count(*) from jsonb_each_text(s.milestones) m
          where m.value::timestamptz < (stop_day::timestamp at time zone 'UTC'))=5 then 100 else 0 end end)
    ) v(metric,val) where v.val is not null
  ), per_family as (
    select cohort,metric,family_id,avg(val) val from measures group by cohort,metric,family_id
  ), cells as (
    select cohort,metric,count(*) n,round(avg(val),1) score
    from per_family pf group by cohort,metric
    having (cohort='practice' and count(*)>=10)
        or (cohort='peers' and count(*)>=30 and (select count(distinct org_id) from measures m
          where m.cohort='peers' and m.metric=pf.metric)>=3)
  ) select coalesce(jsonb_object_agg(cohort||'_'||metric,jsonb_build_object('n',n,'value',score)),'{}') into result from cells;
  return result;
end $$;
revoke all on function public.program_benchmarks(uuid,date,text) from public,anon;
grant execute on function public.program_benchmarks(uuid,date,text) to authenticated;
insert into public.feature_switches(key,scope,enabled) values('organization_programs','global',true) on conflict do nothing;
