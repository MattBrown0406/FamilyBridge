-- Support center. Private tables, one authenticated API, no client writes to alert queues.
begin;
-- One statement takes a consistent snapshot. Return only the agreed wording, never individual votes or logs.
create function public.live_agreements(p_family uuid)
returns jsonb language sql stable security invoker set search_path=pg_catalog,public as $$
 with participants as (
   select id,user_id from public.family_members
   where family_id=p_family and user_id is not null and status='active' and left_at is null and role<>'professional'
 )
 select case when exists(select from participants where user_id=auth.uid()) then coalesce((
   select jsonb_agg(jsonb_build_object('when',b.if_text,'response',b.then_text) order by b.created_at,b.id)
   from public.boundaries b
   where b.family_id=p_family and exists(select from participants p where p.id=b.owner_id)
     and btrim(b.if_text)<>'' and btrim(b.then_text)<>''
     and not exists(select from participants p where (b.agreements->>p.id::text) is distinct from 'agree')
 ),'[]'::jsonb) end
$$;
revoke all on function public.live_agreements(uuid) from public,anon;
grant execute on function public.live_agreements(uuid) to authenticated;
create schema fb_support;
revoke all on schema fb_support from public,anon,authenticated;
create table fb_support.preferences (
 actor uuid references auth.users on delete cascade,
 family_id uuid references public.families on delete cascade,
 org_id uuid references public.organizations on delete cascade,
 enabled int[] not null default '{}',
 cadence int not null default 15 check(cadence in (0,15,60,1440)),
 quiet_start int check(quiet_start between 0 and 23),
 quiet_end int check(quiet_end between 0 and 23),
 weekends boolean not null default true,
 mentions boolean not null default false,
 weekly boolean not null default false,
 muted_until timestamptz,
 tz text not null default 'UTC',
 changed timestamptz not null default now(),
 check (num_nonnulls(family_id,org_id)>0),
 unique nulls not distinct(actor,family_id,org_id)
);
create table fb_support.cards (
 id uuid primary key default gen_random_uuid(),
 family_id uuid references public.families on delete cascade,
 org_id uuid references public.organizations on delete cascade,
 author uuid not null references auth.users on delete cascade,
 member_id uuid references public.family_members on delete cascade,
 staff_id uuid references public.org_staff on delete cascade,
 kind text not null,
 audience text not null check(audience in ('private','family','practice','staff','shared','selected','program')),
 subject uuid,
 title text not null check(length(title) between 1 and 180),
 body text not null check(length(body)<=2400),
 due date check(isfinite(due)),
 step integer check(step between -365 and 730),
 created timestamptz not null default clock_timestamp(),
 updated timestamptz not null default clock_timestamp(),
 assigned uuid references public.org_staff on delete set null,
 closed boolean not null default false,
 check(num_nonnulls(member_id,staff_id)=1)
);
create index cards_family on fb_support.cards(family_id,kind);
create index cards_org on fb_support.cards(org_id,kind);
create table fb_support.replies (
 card_id uuid references fb_support.cards on delete cascade,
 actor uuid references auth.users on delete cascade,
 member_id uuid references public.family_members on delete cascade,
 staff_id uuid references public.org_staff on delete cascade,
 message text not null check(length(message) between 1 and 1200),
 created timestamptz not null default clock_timestamp(),
 primary key(card_id,actor)
);
-- Event pointers never contain names, messages or results.
create table fb_support.events (
 id bigint generated always as identity primary key,
 family_id uuid references public.families on delete cascade,
 org_id uuid references public.organizations on delete cascade,
 category int not null check(category between 1 and 15),
 source text not null, ref uuid not null, at_time timestamptz not null,
 author uuid, member_id uuid, staff_id uuid, mentioned boolean default false,
 unique(source,ref,at_time)
);
create index events_by_date on fb_support.events(at_time);
create index events_by_family on fb_support.events(family_id,at_time);
create table fb_support.sent (
 event_id bigint references fb_support.events on delete cascade,
 actor uuid references auth.users on delete cascade,
 sent_at timestamptz default now(),
 primary key(event_id,actor)
);
create table fb_support.feedback (
 event_id bigint references fb_support.events on delete cascade,
 actor uuid references auth.users on delete cascade,
 response text check(response in ('seen','dismiss','wrong')),
 primary key(event_id,actor)
);
do $$ declare t text; begin
 foreach t in array array['preferences','cards','replies','events','sent','feedback'] loop
  execute format('alter table fb_support.%I enable row level security',t);
 end loop;
end $$;

create function fb_support.emit(f uuid,o uuid,n int,src text,r uuid,d timestamptz default now(),
 a uuid default null,m uuid default null,s uuid default null,tag boolean default false)
returns void language sql set search_path=pg_catalog,fb_support as $$
 insert into events(family_id,org_id,category,source,ref,at_time,author,member_id,staff_id,mentioned)
 select f,o,n,src,r,d,a,m,s,tag where d is not null and d>=now()-interval '1 day'
 on conflict do nothing
$$;

create function fb_support.capture() returns trigger language plpgsql security definer
set search_path=pg_catalog,fb_support,public as $$
declare j jsonb; f uuid; o uuid; r uuid; m uuid; l family_links; u uuid; i int;
begin
 j:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
 f:=(j->>'family_id')::uuid; o:=(j->>'org_id')::uuid; r:=(j->>'id')::uuid;
 m:=(j->>'member_id')::uuid; u:=auth.uid();
 case tg_table_name
 when 'chat_messages' then
  if new.sender_staff_id is null and new.kind<>'pause' then
   m:=coalesce(new.posted_by,m);
   if m is not null then perform emit(f,null,1,'chat',r,now(),u,m,null,new.text ~* '(^|[[:space:]])@provider([[:space:][:punct:]]|$)'); end if;
  end if;
 when 'drug_tests' then
  if new.lab_id is not null and new.result<>'pending' and (tg_op='INSERT' or
    (new.result,new.substances,new.report_url) is distinct from (old.result,old.substances,old.report_url)) then
   perform emit(f,null,2,'lab',r,now(),null,m);
  end if;
 when 'helper_breaks' then
  if new.volunteer is null and tg_op='INSERT' then perform emit(f,null,4,'break',r,now(),u,m);
  elsif new.volunteer is not null then perform emit(f,null,4,'covered',r,now(),u,m); end if;
 when 'program_enrollments' then
  if new.follow_up and (tg_op='INSERT' or not old.follow_up) then perform emit(f,o,7,'follow',new.link_id,now(),u); end if;
  if new.primary_care and new.discharge is not null and (tg_op='INSERT' or new.discharge is distinct from old.discharge or not old.primary_care) then
    delete from events where source='discharge' and ref=new.link_id;
    foreach i in array array[-7,-1,0,3,7,30,60,90,182,365] loop
     perform emit(f,o,5,'discharge',new.link_id,((new.discharge+i)+time '14:00') at time zone 'UTC');
    end loop;
  end if;
 when 'program_slots' then
  select * into l from family_links where id=(j->>'booked_by')::uuid;
  if found then perform emit(l.family_id,l.org_id,6,case when tg_op='DELETE' then 'cancel' else 'booking' end,r,now(),u,null,(j->>'staff_id')::uuid); end if;
 when 'care_sessions' then
  delete from events where ref=r and source='session';
  perform emit(f,o,6,'session',r,now(),u,null,(j->>'staff_id')::uuid);
 when 'info_releases' then
  if new.revoked_at is not null then perform emit(f,o,8,'revoked',r,now(),null,new.signer_id);
  else
   perform emit(f,o,8,'expiring',r,(new.expires_on-7)+time '14:00',null,new.signer_id);
   perform emit(f,o,8,'expired',r,(new.expires_on+1)::timestamptz,null,new.signer_id);
  end if;
 when 'program_items' then
  delete from events where ref=r and source in ('academy','reminder');
  if new.target is not null then select family_id into f from family_links where id=new.target; end if;
  perform emit(f,o,9,'academy',r,now(),u);
  if new.starts_at is not null then perform emit(f,o,9,'reminder',r,new.starts_at-interval '1 hour',null); end if;
 when 'care_tasks' then
  if new.done_at is not null then perform emit(f,o,12,'complete',r,now(),u,null,new.created_by_staff_id);
  elsif new.due_day is not null then perform emit(f,o,12,'due',r,new.due_day+time '14:00',null,new.assigned_member_id); end if;
 end case;
 return null;
exception when others then
 -- Optional delivery must never roll back an appointment, release or lab correction.
 raise warning 'Support event skipped for % (%)',tg_table_name,sqlstate; return null;
end $$;
create trigger support_chat after insert on public.chat_messages for each row execute function fb_support.capture();
create trigger support_lab after insert or update on public.drug_tests for each row execute function fb_support.capture();
create trigger support_relief after insert or update of volunteer on public.helper_breaks for each row execute function fb_support.capture();
create trigger support_discharge after insert or update on public.program_enrollments for each row execute function fb_support.capture();
create trigger support_book after update of booked_by or delete on public.program_slots for each row execute function fb_support.capture();
create trigger support_visit after insert or update of at,status,staff_id or delete on public.care_sessions for each row execute function fb_support.capture();
create trigger support_release after insert or update of revoked_at on public.info_releases for each row execute function fb_support.capture();
create trigger support_academy after insert or update of starts_at on public.program_items for each row execute function fb_support.capture();
create trigger support_homework after insert or update of due_day,done_at on public.care_tasks for each row execute function fb_support.capture();
-- Verify scope at read time and again when delivering. A former connection is never revived by reconnecting.
create function fb_support.live(f uuid,o uuid,created timestamptz default null)
returns boolean language sql stable set search_path=pg_catalog,public as $$
 select exists(select from family_links l where l.family_id=f and l.org_id=o and l.status='active'
 and l.kind='ongoing' and (l.expires_at is null or l.expires_at>now())
 and (created is null or coalesce(l.connected_at,l.created_at)<=created))
$$;
create function fb_support.alumni(f uuid,o uuid)
returns boolean language sql stable set search_path=pg_catalog,public as $$
 select exists(select from family_links l join program_enrollments e on e.link_id=l.id join organizations a on a.id=l.org_id
 where l.family_id=f and l.org_id=o and l.status='revoked' and l.ended_by='practice'
 and l.kind='ongoing' and e.accepted and a.plan='organization' and org_plan_active(o))
$$;
create function fb_support.visible(c fb_support.cards,u uuid,f uuid,o uuid)
returns boolean language plpgsql stable set search_path=pg_catalog,fb_support,public as $$
declare m uuid;
begin
 if c.family_id is not null and c.family_id is distinct from f then return false; end if;
 if c.member_id is not null and not exists(select from family_members a where a.id=c.member_id and a.family_id=f
   and a.user_id=c.author and a.status='active' and a.left_at is null and a.role<>'professional') then return false; end if;
 if o is not null then
  if c.kind='readiness' and not exists(select from program_enrollments pe where pe.family_id=f and pe.org_id=o and pe.primary_care) then return false; end if;
  if c.org_id is distinct from o or not exists(select from org_staff where org_id=o and user_id=u and status='active') then return false; end if;
  if c.family_id is not null and not live(f,o,c.created) and not (c.kind in ('outreach','invite') and alumni(f,o)) then return false; end if;
  return c.audience in ('staff','practice','shared','program');
 end if;
 select id into m from family_members where family_id=f and user_id=u and left_at is null and status='active' and role<>'professional';
 if m is null then return false; end if;
 if c.audience='private' then return c.author=u and c.member_id=m; end if;
 if c.audience='staff' then return false; end if;
 if c.org_id is not null and not live(f,c.org_id,case when c.family_id is not null then c.created end)
  and not (c.kind in ('outreach','invite') and alumni(f,c.org_id)) then return c.author=u and c.member_id=m; end if;
 if c.kind='invite' then return alumni(f,c.org_id) and exists(select from cards opt where opt.kind='outreach' and opt.family_id=f and opt.org_id=c.org_id and opt.member_id=m); end if;
 if c.audience='practice' then return c.author=u and c.member_id=m; end if;
 if c.audience='selected' then return c.member_id=m or c.subject=m; end if;
 if c.kind='lesson' then
   return exists(select from cards a where a.kind='join' and a.family_id=f and a.member_id=m and a.org_id=c.org_id
    and live(f,c.org_id,a.created) and a.created::date+c.step<=current_date
    and exists(select from organizations where id=c.org_id and plan='organization' and org_plan_active(id)));
 end if;
 return true;
end $$;

-- Only repeated, explicitly opted-in requests contribute to the Bayesian estimate.
-- With a uniform Beta(1,1) prior, estimate the unanswered proportion from the past week.
create function fb_support.signal(c fb_support.cards)
returns jsonb language sql stable set search_path=pg_catalog,fb_support,public as $$
 select jsonb_build_object('open',count(*) filter(where b.volunteer is null),'total',count(*),
 'days',array_agg(distinct b.day order by b.day) filter(where b.volunteer is null))
 from helper_breaks b join family_members m on m.id=b.member_id
 join events e on e.ref=b.id and e.source='break' and e.at_time>=greatest(c.created,now()-interval '7 days')
 where c.kind='consent' and b.family_id=c.family_id and b.member_id=c.member_id and m.user_id=c.author
 and m.status='active' and m.left_at is null and m.role not in ('professional','recovery')
 and live(c.family_id,c.org_id,c.created) and not c.closed
 and e.at_time<=now()-interval '12 hours'
 having count(distinct b.day) filter(where b.volunteer is null)>=3
 and (1.0+count(*) filter(where b.volunteer is null))/(2+count(*))>=0.75
$$;

create function fb_support.allowed(e fb_support.events,u uuid,f uuid,o uuid)
returns boolean language plpgsql stable set search_path=pg_catalog,fb_support,public as $$
declare m family_members; s org_staff; staff boolean:=o is not null; c cards; connected boolean;
begin
 if e.at_time>now() or e.family_id is not null and e.family_id<>f or e.author=u then return false; end if;
 if staff then
  select * into s from org_staff where user_id=u and org_id=o and status='active';
  if not found or (e.org_id is not null and e.org_id<>o) or (e.staff_id is not null and e.staff_id<>s.id) then return false; end if;
  connected:=live(f,o,e.at_time);
  if not connected and not (e.source in ('booking','cancel','outreach','invite','invite_reply') and alumni(f,o)) then return false; end if;
 else
  select * into m from family_members where user_id=u and family_id=f and status='active' and left_at is null and role<>'professional';
  if not found then return false; end if;
 end if;
 case e.source
 when 'chat' then
   return exists(select from chat_messages h where h.id=e.ref and h.family_id=f and
    (not staff or (org_plan_active(o) and exists(select from chat_releases r join family_links l
      on l.family_id=r.family_id and l.org_id=r.org_id where r.family_id=f and r.member_id=e.member_id and r.org_id=o
      and r.answer='signed' and r.ended_at is null and r.answered_at>=coalesce(l.connected_at,l.created_at) and r.answered_at<=h.at))));
 when 'lab' then
   return staff and feature_on('provider_lab_alerts',f,false) and org_plan_active(o)
    and exists(select from drug_tests t join lab_kits k on k.test_id=t.id and k.status='resulted'
      join family_members a on a.id=t.member_id and a.family_id=t.family_id and a.left_at is null and a.status='active'
      join cards p on p.author=a.user_id and p.family_id=f and p.org_id=o and p.kind='labs' and p.member_id=a.id
      where t.id=e.ref and t.family_id=f and t.lab_id is not null and p.created<=e.at_time and live(f,o,p.created));
 when 'break','covered' then
   return not staff and m.role<>'recovery' and exists(select from helper_breaks b where b.id=e.ref and b.day>=current_date
    and ((e.source='break' and b.volunteer is null) or (e.source='covered' and m.id=e.member_id and b.volunteer is not null)));
 when 'follow' then
   return staff and exists(select from program_enrollments p join family_links l on l.id=p.link_id
    where p.link_id=e.ref and p.follow_up and (l.lead_staff_id is null or s.id=l.lead_staff_id or s.role='owner'
      or exists(select from cards a where a.kind='coverage' and a.family_id=f and a.org_id=o and a.assigned=s.id and a.due>=current_date)));
 when 'discharge' then
   return exists(select from program_enrollments p where p.link_id=e.ref and p.discharge is not null
    and (not staff or p.primary_care));
 when 'booking','cancel' then
   return (staff or live(f,e.org_id) or alumni(f,e.org_id)) and (e.source='cancel' or exists(select from program_slots where id=e.ref and booked_by is not null and starts_at>now()));
 when 'session' then return staff or live(f,e.org_id,e.at_time);
 when 'expired','revoked','expiring' then
   return (case when staff then e.org_id=o else m.id=e.member_id end) and exists(select from info_releases where id=e.ref
    and ((e.source='revoked')=(revoked_at is not null)) and (e.source<>'expiring' or expires_on>=current_date));
 when 'academy','reminder' then
   return not staff and exists(select from program_items i join family_links l on l.family_id=f and l.org_id=i.org_id
    where i.id=e.ref and program_item_visible(i,l.id) and (i.starts_at is null or i.starts_at>now())
    and not exists(select from program_replies a where a.item_id=i.id and a.member_id=m.id and (a.completed or a.attending=false)));
 when 'due','complete' then
   return exists(select from care_tasks t where t.id=e.ref and ((staff and e.source='complete' and t.created_by_staff_id=s.id and t.done_at is not null)
    or (not staff and e.source='due' and live(f,e.org_id) and t.done_at is null and t.due_day=e.at_time::date and (t.assigned_member_id is null or t.assigned_member_id=m.id))));
 else
   select * into c from cards where id=e.ref;
   if not found or c.closed or not visible(c,u,f,o) then return false; end if;
   if c.kind='invite' and not exists(select from cards opt where opt.kind='outreach' and opt.family_id=f and opt.org_id=c.org_id and (staff or opt.member_id=m.id)) then return false; end if;
   if e.source='relief' then return not exists(select from replies where card_id=c.id); end if;
   if e.source='signal' then return signal(c) is not null; end if;
   if e.source='outreach' then return alumni(f,c.org_id) and not exists(select from program_replies a join family_links l on l.id=a.link_id
    where l.family_id=f and l.org_id=c.org_id and a.changed_at>now()-c.step*interval '1 day'); end if;
   if e.source='lesson' then return not staff and m.id=e.member_id and not exists(select from replies where card_id=c.id and actor=u); end if;
   if e.source='question' then return staff and (c.assigned is null or c.assigned=s.id); end if;
   if e.source='conflict' then return exists(select from replies where card_id=c.id group by card_id having count(distinct message)>1); end if;
   return true;
 end case;
end $$;
-- The scheduler runs as the migration owner. No long-lived provider credential goes to a client.
create function fb_support.deliver() returns int language plpgsql security definer
set search_path=pg_catalog,fb_support,public as $$
declare p record; device record; batch bigint[]; local_now timestamp; n int:=0; sent_count int;
begin
 if not pg_try_advisory_xact_lock(6647312951) or not feature_on('support_center',null,false) then return 0; end if;
 delete from events where at_time<now()-interval '30 days';
 insert into events(family_id,org_id,category,source,ref,at_time)
 select family_id,org_id,3,'signal',id,date_trunc('day',now()) from cards c
 where kind='consent' and signal(c) is not null and not exists(select from events where source='signal' and ref=c.id and at_time>now()-interval '7 days')
 on conflict do nothing;
 for p in
  with scopes as (
    select distinct actor,l.family_id,pref.org_id from preferences pref join family_links l on l.org_id=pref.org_id
     and (pref.family_id is null or l.family_id=pref.family_id) where l.kind='ongoing'
    union select actor,family_id,org_id from preferences where org_id is null
  )
  select x.family_id as fid,a.* from scopes x cross join lateral
    (select * from preferences b where b.actor=x.actor and b.org_id is not distinct from x.org_id
      and (b.family_id=x.family_id or b.family_id is null) order by b.family_id nulls last limit 1) a
    where cardinality(a.enabled)>0 and coalesce(a.muted_until,now())<=now()
 loop
  if not feature_on('support_center',p.fid,false) then continue; end if;
  local_now:=now() at time zone p.tz;
  if (not p.weekends and extract(isodow from local_now)>5) or
   (case when p.quiet_start>p.quiet_end then extract(hour from local_now)>=p.quiet_start or extract(hour from local_now)<p.quiet_end
    else extract(hour from local_now)>=p.quiet_start and extract(hour from local_now)<p.quiet_end end) then continue; end if;
  select array_agg(e.id) into batch from events e
  where (e.family_id=p.fid or e.family_id is null) and e.category=any(p.enabled)
   and e.at_time>=p.changed
   and (case when e.category=11 and p.weekly then
     (e.at_time at time zone p.tz)>=date_trunc('week',local_now)-interval '7 days' and
     (e.at_time at time zone p.tz)<date_trunc('week',local_now)
     else e.at_time>=now()-interval '3 days' end) and e.at_time<=now()
   and (not p.mentions or e.category<>1 or e.mentioned)
   and (p.cadence=0 or e.category=6 or
    floor(extract(epoch from (e.at_time at time zone p.tz))/(60*nullif(p.cadence,0)))<
    floor(extract(epoch from local_now)/(60*nullif(p.cadence,0))))
   and not exists(select from sent a where a.actor=p.actor and a.event_id=e.id)
   and not exists(select from feedback a where a.actor=p.actor and a.event_id=e.id)
   and allowed(e,p.actor,p.fid,p.org_id);
  if batch is null then continue; end if;
  sent_count:=0;
  for device in select token,locale from push_tokens where user_id=p.actor for share loop
    perform net.http_post(url:='https://exp.host/--/api/v2/push/send',body:=jsonb_build_object(
     'to',device.token,'title','FamilyBridge','sound','default','body',case when device.locale='es'
     then 'Hay una actualización en FamilyBridge.' else 'You have an update in FamilyBridge.' end,
     'data',jsonb_build_object('event','support_update')));
    sent_count:=sent_count+1;
  end loop;
  if sent_count>0 then
   insert into sent(event_id,actor) select unnest(batch),p.actor on conflict do nothing;
   n:=n+sent_count;
  end if;
 end loop;
 return n;
end $$;

-- Post or update a card within an already authenticated scope.
create function fb_support.write_card(f uuid,o uuid,u uuid,m uuid,s uuid,x jsonb)
returns void language plpgsql set search_path=pg_catalog,fb_support,public as $$
declare
 k text:=x->>'kind'; op text:=x->>'op'; staff boolean:=s is not null; a text;
 title_text text:=btrim(x->>'title'); details text:=coalesce(btrim(x->>'body'),'');
 destination uuid:=coalesce(o,(x->>'org')::uuid); selected_id uuid:=(x->>'subject')::uuid;
 due_day date:=(x->>'due')::date; offset_days int:=(x->>'step')::int;
 old_card cards; v cards; cat int; track record; office boolean; recipient uuid;
begin
 if op<>'create' then
  select * into old_card from cards where id=(x->>'id')::uuid for update;
  if not found or not visible(old_card,u,f,o) then raise exception 'unavailable'; end if;
  k:=old_card.kind;
  if op='remove' and (old_card.author=u or (staff and old_card.family_id is null and is_org_owner(o))) then
    delete from cards where id=old_card.id;
  elsif op='close' and (old_card.author=u or (staff and k in ('question','coordination'))) then
    update cards set closed=true,updated=clock_timestamp() where id=old_card.id;
  elsif op='assign' and staff and k='question' and not old_card.closed and exists(select from org_staff where id=selected_id and org_id=o and status='active') then
    update cards set assigned=selected_id,updated=clock_timestamp() where id=old_card.id;
    perform emit(f,o,7,'question',old_card.id,clock_timestamp(),null,null,selected_id);
  elsif op='reply' and not old_card.closed and k in ('scenario','question','trial','lesson','relief','coordination','packet','readiness','invite','celebrate','repair') then
    if (k='question' and not staff) or (k='lesson' and staff) or
      (k='scenario' and (staff or details not in ('A','B','C'))) or
      (k='relief' and (old_card.author=u or staff or exists(select from replies where card_id=old_card.id))) then raise exception 'invalid response'; end if;
    insert into replies values(old_card.id,u,m,s,details,clock_timestamp())
     on conflict(card_id,actor) do update set message=excluded.message,created=excluded.created;
    update cards set updated=clock_timestamp() where id=old_card.id;
    if k='relief' then
      perform emit(f,null,4,'relief_reply',old_card.id,clock_timestamp(),u);
    elsif k='scenario' and (select count(distinct message) from replies where card_id=old_card.id)>1 then
      perform emit(f,old_card.org_id,14,'conflict',old_card.id,clock_timestamp());
    elsif k in ('question','coordination','packet','invite','celebrate') then
      perform emit(f,old_card.org_id,case when k='question' then 7 when k='invite' then 10 when k='celebrate' then 11 else 13 end,case when k='invite' then 'invite_reply' when k='packet' then 'packet' else 'reply' end,old_card.id,clock_timestamp(),u);
    end if;
  else raise exception 'not available'; end if;
  return;
 end if;
 if title_text is null or title_text='' or k is null then raise exception 'incomplete'; end if;
 if staff then
  if f is null then
    if k not in ('lesson','faq','hours','interval') then raise exception 'choose family'; end if;
    if k in ('lesson','interval') and not exists(select from organizations where id=o and plan='organization' and org_plan_active(id)) then raise exception 'organization plan'; end if;
    if k='lesson' and (offset_days is null or offset_days<0 or details='') then raise exception 'lesson incomplete'; end if;
    if k='lesson' and selected_id is not null and not exists(select from program_items pi where pi.id=selected_id and pi.org_id=o and pi.kind='lesson' and pi.target is null and audience in ('current','both') and not archived) then raise exception 'lesson unavailable'; end if;
    if k='interval' and (offset_days is null or offset_days<7) then raise exception 'invalid interval'; end if;
    a:='program';
  else
    if k not in ('scenario','coverage','note','coordination','suggest','celebrate','invite') then raise exception 'unsupported'; end if;
    if k='invite' and (not alumni(f,o) or not exists(select from cards opt where kind='outreach' and family_id=f and org_id=o and visible(opt,u,f,o))) then raise exception 'no opt in'; end if;
    if k='coverage' and (not is_org_owner(o) or due_day is null or due_day<current_date or not exists(select from org_staff where id=selected_id and org_id=o and status='active')) then raise exception 'invalid backup'; end if;
    a:=case when k in ('note','coverage') then 'staff' else 'shared' end;
  end if;
 else
  if f is null or k not in ('scenario','trial','road','support','repair','readiness','question','packet','join','consent','labs','outreach','date','relief','coordination','win') then raise exception 'unsupported'; end if;
  if k in ('scenario','trial','repair') and not family_is_premium(f) then raise exception 'family plus required'; end if;
  if k in ('support','repair','road','relief','trial','win') then destination:=null; end if;
  if k in ('join','consent','labs','question','packet','outreach') and destination is null then raise exception 'choose practice'; end if;
  if destination is not null then
    perform 1 from family_links where family_id=f and org_id=destination for share;
    if not found or not (case when k='outreach' then alumni(f,destination) else live(f,destination) end) then raise exception 'inactive link'; end if;
  end if;
  if k='join' and not exists(select from organizations where id=destination and plan='organization' and org_plan_active(id)) then raise exception 'organization plan'; end if;
  if k='readiness' and destination is not null and not exists(select from program_enrollments where family_id=f and org_id=destination and primary_care) then raise exception 'primary required'; end if;
  if k='relief' and not exists(select from family_members where id=selected_id and family_id=f and status='active' and left_at is null and id<>m and role not in ('professional','recovery')) then raise exception 'choose helper'; end if;
  if k='outreach' then
    select step into offset_days from cards where org_id=destination and kind='interval' order by created desc limit 1;
    offset_days:=coalesce(offset_days,30);
  end if;
  if k='trial' and (due_day is null or due_day<=current_date) or k='date' and (due_day is null or due_day<current_date) then raise exception 'invalid date'; end if;
  a:=case when k in ('join','road','repair') then 'private'
          when k='relief' then 'selected'
          when k in ('consent','labs','question','packet','outreach') or (k='readiness' and destination is not null) then 'practice'
          when destination is not null then 'shared'
          when k in ('trial','scenario','coordination','win') or (k in ('date','support') and x->>'share'='yes') then 'family'
          else 'private' end;
 end if;
 if k='labs' and not feature_on('provider_lab_alerts',f,false) then raise exception 'unavailable'; end if;
 if k in ('road','consent','labs','join','interval','outreach','coverage','hours') then
  perform pg_advisory_xact_lock(hashtextextended(concat_ws('/',f,destination,k,case when not staff then m end),0));
  delete from cards z where z.family_id is not distinct from f and z.org_id is not distinct from destination and z.kind=k and (staff or z.member_id=m);
 end if;
 insert into cards(family_id,org_id,author,member_id,staff_id,kind,audience,subject,title,body,due,step,assigned)
 values(f,destination,u,m,s,k,a,selected_id,title_text,details,due_day,offset_days,case when k='coverage' then selected_id end)
 returning * into v;
 cat:=case k when 'question' then 7 when 'coordination' then 13 when 'packet' then 13 when 'date' then 15 when 'trial' then 14
 when 'win' then 11 when 'celebrate' then 11 when 'invite' then 10 when 'relief' then 4 when 'scenario' then 14 when 'readiness' then 5 end;
 if cat is not null then
  perform emit(f,destination,cat,k,v.id,
    case when k='date' then greatest(now(),(due_day-3)+time '14:00') when k='trial' then due_day+time '14:00' else now() end,
    case when k not in ('date','trial') then u end);
 end if;
 if k='outreach' then perform emit(f,destination,10,'outreach',v.id,now()+offset_days*interval '1 day'); end if;
 if k='join' then
   for track in select * from cards where org_id=destination and kind='lesson' loop
    perform emit(f,destination,9,'lesson',track.id,v.created+track.step*interval '1 day',null,m);
   end loop;
 elsif k='lesson' then
   for track in select * from cards where org_id=o and kind='join' and live(family_id,o,created) loop
    perform emit(track.family_id,o,9,'lesson',v.id,greatest(clock_timestamp(),track.created+offset_days*interval '1 day'),null,track.member_id);
   end loop;
 end if;
end $$;
create function public.support_center(p_family uuid,p_org uuid,p_action jsonb default '{"op":"read"}')
returns jsonb language plpgsql security definer set search_path=pg_catalog,fb_support,public as $$
declare u uuid:=auth.uid(); f uuid:=p_family; o uuid:=p_org; s uuid; m uuid; op text:=p_action->>'op';
 prefs preferences; owner boolean:=false; anchor text; entry events; selected int[]; full_plan boolean:=false;
begin
 if u is null or not feature_on('support_center',f,false) then raise exception 'not available'; end if;
 if o is null then
  select id into m from family_members where family_id=f and user_id=u and status='active' and left_at is null and role<>'professional' for share;
  if m is null then raise exception 'membership required'; end if;
 else
  select h.id,h.role='owner',a.plan='organization' and org_plan_active(a.id) into s,owner,full_plan
    from org_staff h join organizations a on a.id=h.org_id
    where h.org_id=o and h.user_id=u and h.status='active' and not a.is_crisis_line for share of h;
  if s is null then raise exception 'practice required'; end if;
  if f is not null then
    perform 1 from family_links where family_id=f and org_id=o for share;
    if not found or not (live(f,o) or alumni(f,o)) then raise exception 'no link'; end if;
    if not live(f,o) and op='create' and (p_action->>'kind') is distinct from 'invite' then raise exception 'alumni only'; end if;
  end if;
 end if;
 if op='prefs' then
  select array_agg(distinct v::int) into selected from jsonb_array_elements_text(p_action->'enabled') v;
  if exists(select from unnest(selected) n where n is null or n not between 1 and 15)
   or not exists(select from pg_timezone_names where name=p_action->>'tz') then raise exception 'invalid settings'; end if;
  insert into preferences(actor,family_id,org_id,enabled,cadence,quiet_start,quiet_end,weekends,mentions,weekly,muted_until,tz)
  values(u,f,o,coalesce(selected,'{}'),(p_action->>'cadence')::int,(p_action->>'quiet_start')::int,(p_action->>'quiet_end')::int,
    (p_action->>'weekends')::boolean,(p_action->>'mentions')::boolean,coalesce((p_action->>'weekly')::boolean,false),(p_action->>'muted_until')::timestamptz,p_action->>'tz')
  on conflict(actor,family_id,org_id) do update set enabled=excluded.enabled,cadence=excluded.cadence,quiet_start=excluded.quiet_start,
   quiet_end=excluded.quiet_end,weekends=excluded.weekends,mentions=excluded.mentions,weekly=excluded.weekly,muted_until=excluded.muted_until,tz=excluded.tz,changed=now();
 elsif op='inherit' and f is not null and o is not null then
   delete from preferences where actor=u and family_id=f and org_id=o;
 elsif op='feedback' then
   select * into entry from events where id=(p_action->>'id')::bigint;
   if not found or f is null or not allowed(entry,u,f,o) then raise exception 'unavailable'; end if;
   insert into feedback values(entry.id,u,p_action->>'response') on conflict(event_id,actor) do update set response=excluded.response;
 elsif op='read' then null;
 elsif op in ('create','reply','assign','remove','close') then
   perform write_card(f,o,u,m,s,p_action);
 else raise exception 'unknown action'; end if;
 select * into prefs from preferences where actor=u and org_id is not distinct from o and (family_id=f or family_id is null)
 order by family_id nulls last limit 1;
 return jsonb_build_object(
  'owner',owner,'academy',full_plan,'plus',case when m is not null then family_is_premium(f) else false end,
  'self',coalesce(s,m),'live',case when s is not null and f is not null then live(f,o) else true end,
  'prefs',to_jsonb(prefs)-'actor','labs',feature_on('provider_lab_alerts',f,false),
  'people',case when m is not null then (select jsonb_agg(jsonb_build_object('id',id,'name',name)) from family_members
   where family_id=f and id<>m and status='active' and left_at is null and role not in ('professional','recovery'))
   else (select jsonb_agg(jsonb_build_object('id',id,'name',name)) from org_staff where org_id=o and status='active') end,
  'links',(select jsonb_agg(jsonb_build_object('id',l.org_id,'name',coalesce(a.brand_name,a.name),'family',l.family_id,
    'live',l.status='active','academy',a.plan='organization' and org_plan_active(a.id),'primary',pe.primary_care,
    'pending',case when s is not null and f is null then (select count(*) from events e
       where e.family_id=l.family_id and e.at_time between now()-interval '14 days' and now()
       and not exists(select from feedback z where z.actor=u and z.event_id=e.id)
       and allowed(e,u,l.family_id,o)) end,
    'familyName',case when s is not null then fam.name end,'lead',l.lead_staff_id))
    from family_links l join organizations a on a.id=l.org_id join families fam on fam.id=l.family_id
    left join program_enrollments pe on pe.link_id=l.id
    where (case when s is null then l.family_id=f else l.org_id=o end) and l.kind='ongoing' and
     (live(l.family_id,l.org_id) or alumni(l.family_id,l.org_id))),
  'lessons',case when full_plan then (select jsonb_agg(jsonb_build_object('id',id,'name',title)) from program_items
   where org_id=o and kind='lesson' and target is null and audience in ('current','both') and not archived) end,
  'cards',(select jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'org',c.org_id,'mine',c.author=u,
   'name',case when c.audience<>'program' then coalesce(h.name,b.name) end,
   'audience',c.audience,'title',c.title,'body',c.body,'due',c.due,'step',c.step,'subject',c.subject,
   'assigned',c.assigned,'closed',c.closed,'created',c.created,
   'replies',(select jsonb_agg(jsonb_build_object('mine',q.actor=u,'message',q.message,'name',case when c.kind<>'scenario' then coalesce(ms.name,os.name) end) order by q.created)
     from replies q left join family_members ms on ms.id=q.member_id left join org_staff os on os.id=q.staff_id
     where q.card_id=c.id and (ms.id is null or (ms.status='active' and ms.left_at is null and ms.user_id=q.actor)) and (c.kind<>'lesson' or q.actor=u)
      and (c.kind<>'scenario' or s is not null or exists(select from replies where card_id=c.id and actor=u))))
    order by c.updated desc)
   from cards c left join family_members h on h.id=c.member_id left join org_staff b on b.id=c.staff_id
   where ((c.family_id=f and (o is null or c.org_id=o)) or (c.family_id is null and (o is null or c.org_id=o))) and visible(c,u,f,o)),
  'alerts',case when f is not null then (select jsonb_agg(a) from (
    select e.id::text as id,e.category,e.source,e.at_time as stamp,
      case when e.source='signal' then (select signal(c) from cards c where c.id=e.ref) end as evidence,
      case when e.source in ('lesson','date','scenario','trial','win','relief','packet','question','coordination','readiness') then e.ref end as card
    from events e where (e.family_id=f or e.family_id is null) and e.at_time between now()-interval '14 days' and now()
     and not exists(select from feedback q where q.actor=u and q.event_id=e.id) and allowed(e,u,f,o)
    order by e.at_time desc,e.id desc limit 50) a) end);
end $$;
revoke all on function public.support_center(uuid,uuid,jsonb) from public,anon;
grant execute on function public.support_center(uuid,uuid,jsonb) to authenticated;
revoke all on all functions in schema fb_support from public,anon,authenticated;
revoke all on all tables in schema fb_support from public,anon,authenticated;
insert into public.feature_switches(key,scope,enabled) values('support_center','global',true),('provider_lab_alerts','global',false) on conflict do nothing;
do $$ begin
 if to_regprocedure('cron.schedule(text,text,text)') is not null and to_regnamespace('net') is not null then
   perform cron.schedule('familybridge-support','* * * * *','select fb_support.deliver()');
 end if;
end $$;
commit;
