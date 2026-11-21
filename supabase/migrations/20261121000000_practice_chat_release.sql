-- Practices and the family chat (Matt's rules, November 20):
--   * Everyone at a practice sees the chat of every family the practice has, and anyone there can reply (someone can
--     step in when the person responsible is away). Unchanged.
--   * The practice owner assigns which staff member is responsible for each family (family_links.lead_staff_id, the
--     "Lead"). Only the owner assigns or changes it. A practice with one active staff member gets that person on
--     every family automatically.
--   * A family a practice pays for (connected, ongoing, to a practice on a paid plan: the family_sponsor rule) shares
--     its chat with that practice through each family member's own signed release, not the family's "Family chat"
--     switch. Someone who declines, or later takes the release back, keeps their own messages from the practice;
--     everyone else's are shared. A message counts as shared when it was written while its author's release stood.
--     That covers the family chat, conversation notes and outreach drafts (what the switch shares), each by its
--     author. Family Insights stay with the switch: they sum up everyone, including anyone who declined.
--   * A practice the family doesn't get through a paid plan: the family's switch decides, as before.

-- 1) Only the owner assigns the person responsible, and only someone active at the practice.
create or replace function public.set_link_guidance(p_link uuid, p_guidance text, p_lead uuid, p_fields text[] default null)
returns void language plpgsql security definer set search_path = public as $$
declare l family_links; set_guidance boolean; set_lead boolean;
begin
  if p_fields is not null and (cardinality(p_fields) = 0
       or exists (select 1 from unnest(p_fields) f where f is null or f not in ('guidance', 'lead'))) then
    raise exception 'unknown field' using errcode = '22023', hint = 'p_fields names ''guidance'' and/or ''lead''.';
  end if;
  set_guidance := p_fields is null or 'guidance' = any(p_fields);
  set_lead := p_fields is null or 'lead' = any(p_fields);
  select * into l from family_links where id = p_link;
  if l.id is null or not pro_linked(l.family_id, l.org_id) then raise exception 'not your family'; end if;
  if set_lead and p_lead is not null and p_lead is distinct from l.lead_staff_id then
    if not exists (select 1 from org_staff where org_id = l.org_id and user_id = auth.uid() and status = 'active' and role = 'owner') then
      -- Apps from before this rule let anyone pick the lead and send it along with a guidance save (with no p_fields,
      -- or with both fields): the guidance still saves and the lead stays. A change of the lead alone is told no.
      if p_fields is not null and not set_guidance then
        raise exception 'only the practice owner assigns who is responsible for a family' using errcode = '42501';
      end if;
      set_lead := false;
    elsif not exists (select 1 from org_staff s where s.id = p_lead and s.org_id = l.org_id and s.status = 'active') then
      -- Someone outside the practice, or no longer active there: the lead stays, and a change asked for by name says so.
      if p_fields is not null and not set_guidance then raise exception 'that person is not active at your practice'; end if;
      set_lead := false;
    end if;
  end if;
  update family_links set
    guidance = case when set_guidance then left(coalesce(p_guidance, ''), 2000) else guidance end,
    lead_staff_id = case when set_lead and p_lead is not null then p_lead else lead_staff_id end
  where id = p_link;
end $$;
revoke all on function public.set_link_guidance(uuid, text, uuid, text[]) from public, anon;
grant execute on function public.set_link_guidance(uuid, text, uuid, text[]) to authenticated;

-- 2) A one-person practice: that person is responsible for every family, without anyone assigning it. Filled in
--    when a family connects, when the lead's place empties (they left or were removed), and when a practice drops
--    to one active person. A second person joining changes nothing.
create or replace function public.sole_active_staff(p_org uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select (array_agg(id))[1] from org_staff where org_id = p_org and status = 'active' having count(*) = 1
$$;
revoke all on function public.sole_active_staff(uuid) from public, anon, authenticated;

create or replace function public.fill_sole_lead()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.lead_staff_id is null
     or not exists (select 1 from org_staff s where s.id = new.lead_staff_id and s.org_id = new.org_id and s.status = 'active') then
    new.lead_staff_id := coalesce(sole_active_staff(new.org_id), new.lead_staff_id);
  end if;
  return new;
end $$;
revoke all on function public.fill_sole_lead() from public, anon, authenticated;
drop trigger if exists fill_sole_lead on public.family_links;
create trigger fill_sole_lead before insert or update of org_id, status, lead_staff_id on public.family_links
  for each row execute function public.fill_sole_lead();

create or replace function public.refill_sole_leads()
returns trigger language plpgsql security definer set search_path = public as $$
declare o uuid := coalesce(new.org_id, old.org_id); s uuid;
begin
  s := sole_active_staff(o);
  if s is not null then
    update family_links l set lead_staff_id = s
     where l.org_id = o and l.lead_staff_id is distinct from s
       and (l.lead_staff_id is null
            or not exists (select 1 from org_staff x where x.id = l.lead_staff_id and x.org_id = o and x.status = 'active'));
  end if;
  return null;
end $$;
revoke all on function public.refill_sole_leads() from public, anon, authenticated;
drop trigger if exists refill_sole_leads on public.org_staff;
create trigger refill_sole_leads after insert or delete or update of status on public.org_staff
  for each row execute function public.refill_sole_leads();

update family_links l set lead_staff_id = sole_active_staff(l.org_id)
 where sole_active_staff(l.org_id) is not null and l.lead_staff_id is distinct from sole_active_staff(l.org_id)
   and (l.lead_staff_id is null
        or not exists (select 1 from org_staff x where x.id = l.lead_staff_id and x.org_id = l.org_id and x.status = 'active'));

-- 3) Each family member's answer to a practice's chat release. A new answer ends the one before (kept, for the
--    record of what was shared when). Written only through answer_chat_release; read by the family (everyone sees
--    whose messages the practice gets) and by that practice's staff.
create table if not exists public.chat_releases (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  answer text not null check (answer in ('signed', 'declined')),
  signed_name text check (signed_name is null or char_length(signed_name) <= 200),
  answered_at timestamptz not null default now(),
  ended_at timestamptz,
  form_version int not null default 1 check (form_version >= 1),
  language text not null default 'en' check (language in ('en', 'es')),
  check (answer <> 'signed' or btrim(coalesce(signed_name, '')) <> '')
);
create unique index if not exists chat_releases_current on public.chat_releases (member_id, org_id) where ended_at is null;
create index if not exists chat_releases_family on public.chat_releases (family_id);
create index if not exists chat_releases_org on public.chat_releases (org_id);
-- Read for every chat row, note and check-in a practice reads: by person and practice, ended answers included.
create index if not exists chat_releases_member_org on public.chat_releases (member_id, org_id, answered_at);
alter table public.chat_releases enable row level security;
drop policy if exists chat_releases_read on public.chat_releases;
create policy chat_releases_read on public.chat_releases for select to authenticated
  using (public.is_family_member(family_id) or public.pro_linked(family_id, org_id));
revoke all on public.chat_releases from anon;
revoke insert, update, delete, truncate on public.chat_releases from authenticated;
grant select on public.chat_releases to authenticated;
grant all on public.chat_releases to service_role;
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_releases') then
    alter publication supabase_realtime add table public.chat_releases;
  end if;
end $$;

create or replace function public.answer_chat_release(p_family uuid, p_org uuid, p_answer text, p_name text, p_version int, p_language text)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid; rid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  me := my_member_id(p_family);
  if me is null then raise exception 'you can only answer for yourself in your own family'; end if;
  if p_answer is null or p_answer not in ('signed', 'declined') then raise exception 'unknown answer'; end if;
  if p_answer = 'signed' and btrim(coalesce(p_name, '')) = '' then raise exception 'type your name to sign'; end if;
  if not exists (select 1 from family_links where family_id = p_family and org_id = p_org and kind = 'ongoing'
                   and status = 'active' and (expires_at is null or expires_at > now())) then
    raise exception 'your family is not connected with this practice';
  end if;
  perform pg_advisory_xact_lock(hashtext('chat_release:' || me::text || ':' || p_org::text));
  update chat_releases set ended_at = now() where member_id = me and org_id = p_org and ended_at is null;
  insert into chat_releases (family_id, member_id, org_id, answer, signed_name, form_version, language)
  values (p_family, me, p_org, p_answer, case when p_answer = 'signed' then left(btrim(p_name), 200) end,
          greatest(coalesce(p_version, 1), 1), case when p_language = 'es' then 'es' else 'en' end)
  returning id into rid;
  return rid;
end $$;
revoke all on function public.answer_chat_release(uuid, uuid, text, text, int, text) from public, anon;
grant execute on function public.answer_chat_release(uuid, uuid, text, text, int, text) to authenticated;

-- A release ends with the connection it was given under: disconnecting (or the practice completing care, or a handoff
-- away) closes every open answer to that practice, so reconnecting later asks everyone again.
create or replace function public.end_releases_with_link()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update chat_releases set ended_at = now()
   where family_id = new.family_id and org_id = new.org_id and ended_at is null;
  return null;
end $$;
revoke all on function public.end_releases_with_link() from public, anon, authenticated;
drop trigger if exists end_releases_with_link on public.family_links;
create trigger end_releases_with_link after update of status on public.family_links
  for each row when (old.status = 'active' and new.status <> 'active' and coalesce(new.kind, 'ongoing') = 'ongoing')
  execute function public.end_releases_with_link();

-- Someone's standing answer to a practice is "no": what's theirs stays from it whichever way it would otherwise reach
-- it (a family switch turned on, or the practice's plan lapsing back to the switches).
create or replace function public.member_declined(member uuid, oid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from chat_releases r where r.member_id = member and r.org_id = oid and r.answer = 'declined' and r.ended_at is null)
$$;
revoke all on function public.member_declined(uuid, uuid) from public, anon, authenticated;

-- 4) What a practice's staff see of what the "Family chat" switch covers. On a family the practice pays for: its
--    own messages, and each family member's while their release stood. Otherwise: everything, when the switch is on.
create or replace function public.pro_sees_chat_item(fid uuid, author uuid, written timestamptz, from_org uuid default null)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_links l join org_staff s on s.org_id = l.org_id
     where l.family_id = fid and l.status = 'active' and (l.expires_at is null or l.expires_at > now())
       and s.user_id = auth.uid() and s.status = 'active'
       and case when l.kind = 'ongoing' and org_plan_active(l.org_id) then
             from_org = l.org_id
             or exists (select 1 from chat_releases r
                         where r.family_id = fid and r.member_id = author and r.org_id = l.org_id and r.answer = 'signed'
                           -- Only a release given during this connection: one from before a disconnect stays closed.
                           and r.answered_at >= coalesce(l.connected_at, l.created_at)
                           and r.answered_at <= written and (r.ended_at is null or written < r.ended_at))
           else scope_on(l.scopes, 'chat') and (author is null or not member_declined(author, l.org_id)) end
  );
$$;
revoke all on function public.pro_sees_chat_item(uuid, uuid, timestamptz, uuid) from public, anon;
grant execute on function public.pro_sees_chat_item(uuid, uuid, timestamptz, uuid) to authenticated;

-- Posting: anyone active at a practice the family shares chat with, or pays for.
create or replace function public.pro_can_post_chat(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_links l join org_staff s on s.org_id = l.org_id
     where l.family_id = fid and l.status = 'active' and (l.expires_at is null or l.expires_at > now())
       and s.user_id = auth.uid() and s.status = 'active'
       and (scope_on(l.scopes, 'chat') or (l.kind = 'ongoing' and org_plan_active(l.org_id)))
  );
$$;
revoke all on function public.pro_can_post_chat(uuid) from public, anon;
grant execute on function public.pro_can_post_chat(uuid) to authenticated;

drop policy if exists pro_read on public.chat_messages;
create policy pro_read on public.chat_messages for select
  using (public.pro_sees_chat_item(family_id, coalesce(posted_by, member_id), at, org_id));
drop policy if exists chat_pro_insert on public.chat_messages;
create policy chat_pro_insert on public.chat_messages for insert with check (
  sender_staff_id is not null and member_id is null and public.pro_can_post_chat(family_id));
drop policy if exists convo_read on public.conversation_logs;
create policy convo_read on public.conversation_logs for select using (
  (public.is_family_member(family_id) and not public.i_am_recovery(family_id))
  or public.pro_sees_chat_item(family_id, member_id, created_at));
drop policy if exists outreach_read on public.outreach_messages;
create policy outreach_read on public.outreach_messages for select using (
  public.is_family_helper(family_id) or public.pro_sees_chat_item(family_id, member_id, created_at));

-- The chat guard: a professional may post in a family that shares chat with their practice, or that it pays for.
create or replace function public.guard_chat_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare so uuid; me uuid; nm text;
begin
  -- Over the 4000-character limit: refuse before the filter runs, with the check constraint's own error.
  if char_length(new.text) > 4000 then
    raise exception using errcode = 'check_violation', table = 'chat_messages', constraint = 'chat_messages_text_check',
      message = 'new row for relation "chat_messages" violates check constraint "chat_messages_text_check"';
  end if;
  if new.kind not in ('message', 'pause', 'win') then raise exception 'unknown message kind'; end if;
  if new.sender_staff_id is not null then
    -- A professional posting as themselves, in a family that shares chat with their practice or that it pays for.
    select org_id into so from org_staff where id = new.sender_staff_id and user_id = auth.uid() and status = 'active';
    if so is null then raise exception 'you can only post as yourself'; end if;
    if not exists (select 1 from family_links l where l.family_id = new.family_id and l.org_id = so and l.status = 'active'
                   and (l.expires_at is null or l.expires_at > now())
                   and (scope_on(l.scopes, 'chat') or (l.kind = 'ongoing' and org_plan_active(l.org_id)))) then
      raise exception 'this family has not shared chat with your practice';
    end if;
    new.org_id := so;
    new.member_id := null;
    new.kind := 'message';
    new.posted_by := null;
  elsif new.kind = 'pause' then
    -- Every pause follows the pause rules, whatever member_id says: a pause sent with the poster's own member id
    -- (the app sends none) is stored as a notice like any other, and someone else's id is refused.
    me := my_member_id(new.family_id);
    if me is null then raise exception 'you can only post in your own family'; end if;
    if new.member_id is not null and new.member_id <> me then raise exception 'you can only post as yourself'; end if;
    new.member_id := null;
    -- A pause notice is the poster's own: it starts with their name and is no longer than the app's wording.
    select name into nm from family_members where id = me;
    if nm is null or nm = '' or left(new.text, char_length(nm) + 1) <> nm || ' ' then
      raise exception 'a pause notice starts with your own name';
    end if;
    if char_length(new.text) - char_length(nm) > 400 then
      raise exception 'a pause notice is at most 400 characters after your name';
    end if;
    new.org_id := null;
    new.posted_by := me;
  elsif new.member_id is null then
    raise exception 'system messages are pause notices only';
  elsif new.member_id <> my_member_id(new.family_id) then
    raise exception 'you can only post as yourself';
  else
    -- (Outside the family my_member_id is null: the insert policy refuses the row.)
    new.org_id := null;
    new.posted_by := my_member_id(new.family_id);
  end if;
  if new.reply_to is not null and not exists (select 1 from chat_messages m where m.id = new.reply_to and m.family_id = new.family_id) then
    new.reply_to := null;
  end if;
  if chat_is_abusive(new.text) then
    raise exception 'blocked by the family respect filter';
  end if;
  new.at := now();
  return new;
end $$;

-- 5) Everything else on a family a practice pays for (Matt, November 20: "everything that helps them coach with AI").
--    Family-wide areas (money, meetings, appointments, drug tests, the plan: boundaries, goals, pacts, wins, meetings
--    and the rest, and daily check-ins) are shared while the practice pays, whatever the switches say: the switches
--    are locked on in the app, and the family's way out is to disconnect. What is personal follows its owner's own
--    release, as the chat does: medications they share with the family (and their doses), their location check-ins,
--    and documents they keep to themselves. Documents shared with the family are family-wide. Family Insights sum up
--    everyone, so they're shared once everyone in the family with an account has signed.
create or replace function public.pro_licensed(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_links l join org_staff s on s.org_id = l.org_id
     where l.family_id = fid and l.kind = 'ongoing' and l.status = 'active' and (l.expires_at is null or l.expires_at > now())
       and s.user_id = auth.uid() and s.status = 'active' and org_plan_active(l.org_id)
  );
$$;
revoke all on function public.pro_licensed(uuid) from public, anon;
grant execute on function public.pro_licensed(uuid) to authenticated;

-- A family member's release to the caller's practice: standing now (written = null), or when something was written.
create or replace function public.pro_member_released(fid uuid, member uuid, written timestamptz default null)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_links l join org_staff s on s.org_id = l.org_id
      join chat_releases r on r.org_id = l.org_id and r.family_id = fid and r.member_id = member and r.answer = 'signed'
                           and r.answered_at >= coalesce(l.connected_at, l.created_at)
     where l.family_id = fid and l.kind = 'ongoing' and l.status = 'active' and (l.expires_at is null or l.expires_at > now())
       and s.user_id = auth.uid() and s.status = 'active' and org_plan_active(l.org_id)
       and case when written is null then r.ended_at is null
                else r.answered_at <= written and (r.ended_at is null or written < r.ended_at) end
  );
$$;
revoke all on function public.pro_member_released(uuid, uuid, timestamptz) from public, anon;
grant execute on function public.pro_member_released(uuid, uuid, timestamptz) to authenticated;

-- Everyone in the family with an account has a standing signed release to this practice.
create or replace function public.family_all_released(fid uuid, oid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (
    select 1 from family_members m
     where m.family_id = fid and m.status = 'active' and m.left_at is null and m.user_id is not null
       and not exists (select 1 from chat_releases r where r.member_id = m.id and r.org_id = oid and r.answer = 'signed' and r.ended_at is null)
  );
$$;
revoke all on function public.family_all_released(uuid, uuid) from public, anon, authenticated;

create or replace function public.pro_can_view(fid uuid, scope text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_links l join org_staff s on s.org_id = l.org_id
     where l.family_id = fid and l.status = 'active' and (l.expires_at is null or l.expires_at > now())
       and s.user_id = auth.uid() and s.status = 'active'
       and (scope is null
            or case when l.kind = 'ongoing' and org_plan_active(l.org_id)
                    -- Paid: the family-wide areas; medications and the chat go by each person's release instead.
                    then scope in ('money', 'meetings', 'appointments', 'tests', 'plan', 'checkins')
                    else scope_on(l.scopes, scope) end)
  );
$$;

create or replace function public.pro_can_view_all(fid uuid, p_scopes text[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_links l join org_staff s on s.org_id = l.org_id
     where l.family_id = fid and l.status = 'active' and (l.expires_at is null or l.expires_at > now())
       and s.user_id = auth.uid() and s.status = 'active'
       and not exists (
         select 1 from unnest(p_scopes) k
          where not case when l.kind = 'ongoing' and org_plan_active(l.org_id)
                         then k in ('money', 'meetings', 'appointments', 'tests', 'plan', 'checkins')
                              or (k = 'chat' and family_all_released(fid, l.org_id))
                         -- On the switches (unpaid, or a plan that lapsed): Insights carry everyone's words, so not while
                         -- anyone's standing answer to this practice is no.
                         else scope_on(l.scopes, k) and (k <> 'chat' or not exists (
                                select 1 from chat_releases r join family_members m on m.id = r.member_id
                                 where r.family_id = fid and r.org_id = l.org_id and r.answer = 'declined' and r.ended_at is null
                                   and m.status = 'active' and m.left_at is null)) end)
  );
$$;

-- A medication the family shares, as a practice sees it: on a family it pays for, its owner's release (or, for someone
-- with no account, who can't sign and whose medications the family keeps, the family's sharing); otherwise the switch,
-- unless its owner has said no to that practice.
create or replace function public.pro_sees_medication(fid uuid, owner uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_links l join org_staff s on s.org_id = l.org_id
     where l.family_id = fid and l.status = 'active' and (l.expires_at is null or l.expires_at > now())
       and s.user_id = auth.uid() and s.status = 'active'
       and case when l.kind = 'ongoing' and org_plan_active(l.org_id)
                then exists (select 1 from chat_releases r where r.family_id = fid and r.member_id = owner and r.org_id = l.org_id
                                and r.answer = 'signed' and r.ended_at is null and r.answered_at >= coalesce(l.connected_at, l.created_at))
                     or exists (select 1 from family_members m where m.id = owner and m.user_id is null)
                else scope_on(l.scopes, 'meds') and not member_declined(owner, l.org_id) end
  );
$$;
revoke all on function public.pro_sees_medication(uuid, uuid) from public, anon;
grant execute on function public.pro_sees_medication(uuid, uuid) to authenticated;

drop policy if exists pro_read on public.medications;
create policy pro_read on public.medications for select using (
  share_with_family and public.pro_sees_medication(family_id, member_id));
drop policy if exists pro_read on public.dose_logs;
create policy pro_read on public.dose_logs for select using (exists (
  select 1 from public.medications m where m.id = dose_logs.med_id and m.share_with_family and public.pro_sees_medication(m.family_id, m.member_id)));

drop policy if exists location_checkins_pro_read on public.location_checkins;
create policy location_checkins_pro_read on public.location_checkins for select
  using (public.pro_member_released(family_id, member_id, at));

-- Documents: the family's own rules, then a practice: one the family chose to share it with; on a family the practice
-- pays for, every document shared within the family, and a person's private ones under their release.
drop policy if exists docs_read on public.family_documents;
do $$ declare p text; begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'family_documents' and cmd = 'SELECT' loop
    execute format('drop policy %I on public.family_documents', p);
  end loop;
end $$;
create policy docs_read on public.family_documents for select using (
  uploaded_by = public.my_member_id(family_id)
  or (audience = 'family' and public.is_family_member(family_id))
  or (audience = 'helpers' and public.is_family_helper(family_id))
  or (share_pro and audience <> 'mine' and public.pro_has_ongoing_link(family_id))
  or (audience <> 'mine' and public.pro_licensed(family_id))
  or (audience = 'mine' and public.pro_member_released(family_id, uploaded_by)));

-- 6) Looking up a practice by its connect code also says whether it pays: connecting then puts the family under its
--    licence, and the app says what that shares instead of showing switches that wouldn't apply. (An older app reads
--    the first three columns only.)
drop function if exists public.preview_org(text);
create function public.preview_org(p_code text)
returns table(id uuid, name text, kind text, paid boolean) language sql stable security definer set search_path = public as $$
  select o.id, coalesce(nullif(trim(o.brand_name), ''), o.name), o.kind, org_plan_active(o.id) from organizations o where o.connect_code = upper(trim(p_code));
$$;
revoke all on function public.preview_org(text) from public, anon;
grant execute on function public.preview_org(text) to authenticated, service_role;

-- 7) The same for a handoff or invite the family is asked to accept: whether the practice it goes to pays (the app then
--    says what accepting shares instead of showing switches). Only to the family it's addressed to.
create or replace function public.handoff_org_paid(p_handoff uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select org_plan_active(h.to_org) from care_handoffs h where h.id = p_handoff and is_family_member(h.family_id)
$$;
revoke all on function public.handoff_org_paid(uuid) from public, anon;
grant execute on function public.handoff_org_paid(uuid) to authenticated, service_role;
