-- Whole-app audit (database / RLS). Every function below is recreated from its latest definition with the same
-- security definer / search_path / grants; only the lines each finding needs are changed.

-- 1) Care history after a handoff is the history *at the time of the handoff*. can_read_history ignored granted_at,
--    so a receiving practice kept reading the sending practice's new notes, messages, tasks and sessions for as long
--    as both stayed connected. The check now takes the row's time and only rows from before the grant are readable.
--    Notes have their own cut-off (notes_granted_at): it moves only when a handoff shares notes, so a later handoff
--    that shares history but not notes doesn't open the sending practice's newer private notes.
alter table public.care_history_access add column if not exists notes_granted_at timestamptz;
--    Rows written before this migration don't carry those cut-offs: a repeat handoff never moved granted_at (so a
--    later consent, e.g. a second handoff that shares notes, was lost), and inherited history got the time it was
--    inherited instead of the sending practice's own cut-off (so the next practice read history the sender couldn't).
--    The cut-offs are worked out again from the accepted handoffs, oldest first, by the same rules decide_handoff
--    follows below; a receiver gets the sender's cut-offs as they stood when that handoff was accepted. Who shares
--    notes (include_notes) isn't changed here, so the replay tracks it as the old code wrote it (a repeat handoff
--    could add notes to the sending practice's own history but never to what was inherited), and a notes cut-off
--    is passed on only from a sender that holds notes that way. Rows no handoff explains (e.g. a practice in the
--    chain was deleted) are left as they are. Re-running gives the same result.
do $$
declare h record; t timestamptz;
begin
  drop table if exists pg_temp.handoff_cutoffs;
  create temp table handoff_cutoffs (family_id uuid, org_id uuid, source_org uuid, include_notes boolean,
    granted_at timestamptz, notes_granted_at timestamptz, primary key (family_id, org_id, source_org));
  for h in select * from public.care_handoffs where status = 'accepted' and include_history and from_org is not null
           order by coalesce(decided_at, created_at), created_at, id loop
    t := coalesce(h.decided_at, h.created_at);
    -- The sending practice's own history: consent up to this handoff…
    insert into handoff_cutoffs values (h.family_id, h.to_org, h.from_org, h.include_notes, t, case when h.include_notes then t end)
    on conflict (family_id, org_id, source_org) do update set include_notes = handoff_cutoffs.include_notes or excluded.include_notes,
      granted_at = excluded.granted_at, notes_granted_at = coalesce(excluded.notes_granted_at, handoff_cutoffs.notes_granted_at);
    -- …and what it had inherited, up to its own cut-offs at that moment. include_notes stays as first inherited
    -- (the old code left an existing row alone), and notes widen only where the row shares them.
    insert into handoff_cutoffs
    select a.family_id, h.to_org, a.source_org, a.include_notes and h.include_notes, a.granted_at,
           case when a.include_notes and h.include_notes then a.notes_granted_at end
    from handoff_cutoffs a where a.family_id = h.family_id and a.org_id = h.from_org and a.source_org <> h.to_org
    on conflict (family_id, org_id, source_org) do update set
      granted_at = greatest(handoff_cutoffs.granted_at, excluded.granted_at),
      notes_granted_at = case when handoff_cutoffs.include_notes
                              then greatest(handoff_cutoffs.notes_granted_at, excluded.notes_granted_at) end;
  end loop;
  -- A row that shares notes the replay can't account for (they came through a practice since deleted) keeps the
  -- time it first held them, or the new history cut-off if that's earlier, not a later one.
  update public.care_history_access r
     set granted_at = c.granted_at,
         notes_granted_at = case when r.include_notes then coalesce(c.notes_granted_at, r.notes_granted_at, least(r.granted_at, c.granted_at)) end
    from handoff_cutoffs c
   where c.family_id = r.family_id and c.org_id = r.org_id and c.source_org = r.source_org
     and (r.granted_at, r.notes_granted_at) is distinct from
         (c.granted_at, case when r.include_notes then coalesce(c.notes_granted_at, r.notes_granted_at, least(r.granted_at, c.granted_at)) end);
  drop table handoff_cutoffs;
end $$;
-- Anything left that shares notes but has no notes cut-off yet takes its history cut-off.
update public.care_history_access set notes_granted_at = granted_at where include_notes and notes_granted_at is null;

create or replace function public.can_read_history(fid uuid, source uuid, notes boolean, row_at timestamptz)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from care_history_access a
    where a.family_id = fid and a.source_org = source and (not notes or a.include_notes)
      and row_at <= case when notes then a.notes_granted_at else a.granted_at end
      and is_org_staff(a.org_id)
      and exists (select 1 from family_links l where l.family_id = fid and l.org_id = a.org_id and l.status = 'active'
                  and l.kind = 'ongoing' and (l.expires_at is null or l.expires_at > now())));
$$;
revoke all on function public.can_read_history(uuid, uuid, boolean, timestamptz) from public, anon;
grant execute on function public.can_read_history(uuid, uuid, boolean, timestamptz) to authenticated;

-- A session is often booked before the handoff and held (and summarised) after it: it counts from whichever is
-- later, when it was booked or when it takes place.
drop policy if exists history_tasks on public.care_tasks;
drop policy if exists history_messages on public.care_messages;
drop policy if exists history_sessions on public.care_sessions;
drop policy if exists history_notes on public.pro_notes;
create policy history_tasks on public.care_tasks for select using (public.can_read_history(family_id, org_id, false, created_at));
create policy history_messages on public.care_messages for select using (public.can_read_history(family_id, org_id, false, at));
create policy history_sessions on public.care_sessions for select
  using (public.can_read_history(family_id, org_id, false, greatest(created_at, at)));
create policy history_notes on public.pro_notes for select using (public.can_read_history(family_id, org_id, true, created_at));
-- The unbounded three-argument version was used only by those policies.
drop function if exists public.can_read_history(uuid, uuid, boolean);

-- 8) Capacity: two families connecting (or two handoffs being accepted) at the same moment both passed the count and
--    the practice went over its plan. The check now locks the practice row first, so concurrent checks take turns
--    and each one counts the links the one before it committed. (Volatile now: a stable function can't lock rows.)
create or replace function public.assert_org_capacity(oid uuid, fid uuid)
returns void language plpgsql security definer set search_path = public as $$
declare lim int;
begin
  perform 1 from organizations where id = oid for update;
  lim := org_family_limit(oid);
  if lim is null then return; end if;
  if exists (select 1 from family_links where org_id = oid and family_id = fid and status = 'active' and kind = 'ongoing') then return; end if;
  if org_family_count(oid) >= lim then raise exception 'practice at capacity'; end if;
end $$;

-- 1, cont.) Accepting a handoff stamps the grant time, also when the practice already had this source's history
--    (a new handoff is new consent for history up to now). The notes cut-off moves only when this handoff shares
--    notes. History the sending practice had inherited keeps its own cut-offs: the receiving practice sees no more
--    of it than the sending practice could.
create or replace function public.decide_handoff(p_handoff uuid, p_accept boolean, p_scopes jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare h record; scopes jsonb; lid uuid;
begin
  select * into h from care_handoffs where id = p_handoff for update;
  if h.id is null or h.status <> 'pending' then raise exception 'not pending'; end if;
  if not is_family_approver(h.family_id) then raise exception 'only a parent or partner can decide'; end if;

  if not coalesce(p_accept, false) then
    update care_handoffs set status = 'declined', decided_by = my_member_id(h.family_id), decided_at = now() where id = h.id;
    return null;
  end if;

  perform assert_org_capacity(h.to_org, h.family_id);
  scopes := coalesce(p_scopes, (select l.scopes from family_links l where l.family_id = h.family_id and l.org_id = h.from_org),
            '{"money":true,"meetings":true,"appointments":true,"meds":true,"tests":true,"plan":true,"checkins":true,"chat":false}'::jsonb);
  insert into family_links(family_id, org_id, status, kind, scopes, connected_by)
  values (h.family_id, h.to_org, 'active', 'ongoing', scopes, my_member_id(h.family_id))
  on conflict (family_id, org_id) do update set status = 'active', kind = 'ongoing', expires_at = null, scopes = excluded.scopes,
    revoked_at = null, ended_by = null, end_note = null, connected_by = excluded.connected_by
  returning id into lid;

  if h.include_history and h.from_org is not null then
    -- The sending practice's own history…
    insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, handoff_id, granted_at, notes_granted_at)
    values (h.family_id, h.to_org, h.from_org, h.from_org_name, h.include_notes, h.id, now(), case when h.include_notes then now() end)
    on conflict (family_id, org_id, source_org) do update set include_notes = care_history_access.include_notes or excluded.include_notes,
      handoff_id = excluded.handoff_id, granted_at = now(),
      notes_granted_at = case when excluded.include_notes then now() else care_history_access.notes_granted_at end;
    -- …and everything it had inherited, so the whole journey follows the family.
    insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, handoff_id, granted_at, notes_granted_at)
    select a.family_id, h.to_org, a.source_org, a.source_org_name, a.include_notes and h.include_notes, h.id, a.granted_at,
           case when a.include_notes and h.include_notes then a.notes_granted_at end
    from care_history_access a where a.family_id = h.family_id and a.org_id = h.from_org and a.source_org <> h.to_org
    -- Already held (inherited earlier, or directly from that practice): a new handoff is new consent, so it can
    -- widen what's held up to the sending practice's own cut-offs (and add notes when both share them), never less.
    on conflict (family_id, org_id, source_org) do update set include_notes = care_history_access.include_notes or excluded.include_notes,
      granted_at = greatest(care_history_access.granted_at, excluded.granted_at),
      notes_granted_at = greatest(care_history_access.notes_granted_at, excluded.notes_granted_at);
  end if;

  if h.end_my_care then
    update family_links set status = 'revoked', revoked_at = now(), ended_by = 'handoff'
    where family_id = h.family_id and org_id = h.from_org and status = 'active' and kind = 'ongoing';
  end if;

  update care_handoffs set status = 'accepted', decided_by = my_member_id(h.family_id), decided_at = now() where id = h.id;
  perform call_edge('notify', jsonb_build_object('event', 'handoff_accepted', 'id', h.id, 'internal', true));
  return lid;
end $$;

-- 2) Family Insights are written from chat, conversations, outreach (chat), boundaries, goals, moments and warning
--    signs (plan), check-ins, money requests, appointments, drug tests and meetings. A practice could read them with
--    only "chat" shared. It now needs every one of those shared, on one connection.
create or replace function public.pro_can_view_all(fid uuid, p_scopes text[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_links l join org_staff s on s.org_id = l.org_id
    where l.family_id = fid and l.status = 'active' and (l.expires_at is null or l.expires_at > now())
      and s.user_id = auth.uid() and s.status = 'active'
      and not exists (select 1 from unnest(p_scopes) k where not coalesce((l.scopes ->> k)::boolean, false))
  );
$$;
revoke all on function public.pro_can_view_all(uuid, text[]) from public, anon;
grant execute on function public.pro_can_view_all(uuid, text[]) to authenticated;

drop policy if exists insights_read on public.family_insights;
create policy insights_read on public.family_insights for select using (
  (public.is_family_member(family_id) and not public.i_am_recovery(family_id))
  or public.pro_can_view_all(family_id, array['chat', 'plan', 'checkins', 'money', 'appointments', 'tests', 'meetings']));

-- 3) Letters shared with "your professional" are for a practice that's working with the family: an ongoing
--    connection, not a 24-hour SOS session (which shares nothing).
create or replace function public.pro_has_ongoing_link(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_links l join org_staff s on s.org_id = l.org_id
    where l.family_id = fid and l.status = 'active' and l.kind = 'ongoing' and (l.expires_at is null or l.expires_at > now())
      and s.user_id = auth.uid() and s.status = 'active'
  );
$$;
revoke all on function public.pro_has_ongoing_link(uuid) from public, anon;
grant execute on function public.pro_has_ongoing_link(uuid) to authenticated;

drop policy if exists letters_read on public.intervention_letters;
create policy letters_read on public.intervention_letters for select using (
  author_id = public.my_member_id(family_id)
  or (share_family and public.is_family_member(family_id) and not public.i_am_recovery(family_id))
  or (share_pro and public.pro_has_ongoing_link(family_id)));

-- 4) Meetings and wins: anyone in the family could move someone's record to themselves (then delete it under
--    owner_delete) or rewrite it. A record stays in its family; who it belongs to and what it says change only by
--    that person (or whoever acts for them). Cheers on a win stay open to everyone (merge_win_cheers).
--    Only direct app writes are checked (security-definer RPCs and the service role run as other roles).
create or replace function public.guard_meeting_log_update()
returns trigger language plpgsql set search_path = public as $$  -- runs as the caller, so it can tell app writes apart
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  new.family_id := old.family_id;
  new.created_at := old.created_at;
  if not can_act_for(old.member_id) then
    new.member_id := old.member_id;
    new.type := old.type; new.name := old.name; new.date := old.date;
    new.verification := old.verification; new.takeaway := old.takeaway;
  elsif new.member_id is distinct from old.member_id
        and not (can_act_for(new.member_id)
                 and exists (select 1 from family_members m where m.id = new.member_id and m.family_id = old.family_id)) then
    new.member_id := old.member_id;
  end if;
  return new;
end $$;
drop trigger if exists guard_meeting_log_update on public.meeting_logs;
create trigger guard_meeting_log_update before update on public.meeting_logs for each row execute function public.guard_meeting_log_update();

create or replace function public.guard_win_update()
returns trigger language plpgsql set search_path = public as $$  -- runs as the caller, so it can tell app writes apart
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  new.family_id := old.family_id;
  if not can_act_for(old.member_id) then
    new.member_id := old.member_id;
    new.text := old.text; new.at := old.at;
  elsif new.member_id is distinct from old.member_id
        and not (can_act_for(new.member_id)
                 and exists (select 1 from family_members m where m.id = new.member_id and m.family_id = old.family_id)) then
    new.member_id := old.member_id;
  end if;
  return new;
end $$;
drop trigger if exists guard_win_update on public.wins;
create trigger guard_win_update before update on public.wins for each row execute function public.guard_win_update();

-- 4, cont.) Adding one: the person it's for must be in the same family (a member of two families could file a
--    record under someone from the other one). Anyone can log a meeting for anyone in the family, as the app does;
--    a win is your own, or a no-account member's you answer for. A new win starts with no cheers but the author's
--    own: others cheer for themselves.
drop policy if exists family_insert on public.meeting_logs;
create policy family_insert on public.meeting_logs for insert with check (
  public.is_family_member(family_id)
  and exists (select 1 from public.family_members m where m.id = meeting_logs.member_id and m.family_id = meeting_logs.family_id));
drop policy if exists family_insert on public.wins;
create policy family_insert on public.wins for insert with check (
  public.is_family_member(family_id) and public.can_act_for(member_id)
  and exists (select 1 from public.family_members m where m.id = wins.member_id and m.family_id = wins.family_id));

create or replace function public.guard_win_insert()
returns trigger language plpgsql set search_path = public as $$  -- runs as the caller, so it can tell app writes apart
declare me uuid := my_member_id(new.family_id);
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  new.cheers := case when me is not null and me = any(new.cheers) then array[me] else '{}'::uuid[] end;
  return new;
end $$;
drop trigger if exists guard_win_insert on public.wins;
create trigger guard_win_insert before insert on public.wins for each row execute function public.guard_win_insert();

-- 5) Alignment Check: "never who" needs at least three answers. With two, each person could subtract their own
--    answers from the counts (and see the one other shared need) and read the other's private answers exactly.
create or replace function public.alignment_map(p_family uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare out jsonb;
begin
  if not (is_family_helper(p_family) or pro_can_view(p_family, 'plan')) then raise exception 'not allowed'; end if;
  with r as (
    select a.* from alignment_responses a
    join family_members m on m.id = a.member_id and m.status = 'active' and m.left_at is null
    where a.family_id = p_family
  ), rounds as (
    select round, count(*) n from r group by round order by round desc limit 12
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'round', x.round,
      'respondents', x.n,
      'counts', case when x.n >= 3 then (
        select coalesce(jsonb_object_agg(q.key, q.counts), '{}') from (
          select e.key, jsonb_build_array(
                   count(*) filter (where e.value = '1'), count(*) filter (where e.value = '2'), count(*) filter (where e.value = '3'),
                   count(*) filter (where e.value = '4'), count(*) filter (where e.value = '5')) counts
            from r, jsonb_each_text(r.answers) e where r.round = x.round group by e.key) q) else '{}'::jsonb end,
      'needs', case when x.n >= 3 then (
        select coalesce(jsonb_agg(r.need order by md5(r.id::text)), '[]') from r
         where r.round = x.round and r.share_need and r.need <> '') else '[]'::jsonb end
    ) order by x.round desc), '[]')
    into out from rounds x;
  return out;
end $$;

-- 6) Family Pact: removing whoever last edited the pact cascades updated_by to null; the versioning trigger put the
--    removed member's id back (body unchanged), leaving updated_by pointing at a member that no longer exists (the
--    FK isn't rechecked when the key ends up unchanged). Only an app write keeps who changed it; a cascade or any
--    other system write (nested trigger, definer, service role) is left as it is.
create or replace function public.pact_versioning()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.version := 1;
  else
    new.family_id := old.family_id;
    new.version := case when new.body is distinct from old.body then old.version + 1 else old.version end;
    if new.body is not distinct from old.body then
      if pg_trigger_depth() <= 1 and current_user in ('authenticated', 'anon') then
        new.updated_by := old.updated_by;
      end if;
      new.updated_at := old.updated_at;
      return new;
    end if;
  end if;
  new.updated_at := now();
  new.updated_by := coalesce(my_member_id(new.family_id), new.updated_by);
  return new;
end $$;

-- One-time repair: pacts whose updated_by already points at a removed member.
update public.family_pacts p set updated_by = null
where p.updated_by is not null and not exists (select 1 from public.family_members m where m.id = p.updated_by);

-- 7) Account deletion: a pending join request counted as "another account", so the last active account deleting
--    itself left a family nobody could approve or open again. Only active accounts count; deleting the family
--    removes pending requests with it (family_members cascades). Someone whose own request is still pending only
--    withdraws it: their deletion never removes the family.
create or replace function public.delete_account_membership(p_member uuid)
returns text language plpgsql security definer set search_path = public as $$
declare fid uuid; mine text;
begin
  select family_id into fid from family_members where id = p_member;
  if fid is null then return 'gone'; end if;
  perform 1 from families where id = fid for update;
  select status into mine from family_members where id = p_member;
  if mine is null then return 'gone'; end if;
  if mine = 'active'
     and not exists (select 1 from family_members where family_id = fid and id <> p_member and user_id is not null and status = 'active') then
    delete from families where id = fid;
    return 'family';
  end if;
  -- Their own words leave with them; shared family records they're part of are removed by cascade.
  delete from chat_messages where member_id = p_member;
  delete from care_messages where sender_member_id = p_member;
  delete from family_members where id = p_member;
  return 'member';
end $$;

-- 9) Drug tests a professional logged: correcting or removing one needs the family to still share tests with that
--    professional (a revoked or expired link could blind-update or delete them).
drop policy if exists tests_update on public.drug_tests;
drop policy if exists tests_delete on public.drug_tests;
create policy tests_update on public.drug_tests for update
  using ((logged_by_member is not null and logged_by_member = public.my_member_id(family_id))
         or (logged_by_staff is not null and public.is_my_staff_id(logged_by_staff) and public.pro_can_view(family_id, 'tests')))
  with check ((logged_by_member is not null and logged_by_member = public.my_member_id(family_id))
         or (logged_by_staff is not null and public.is_my_staff_id(logged_by_staff) and public.pro_can_view(family_id, 'tests')));
create policy tests_delete on public.drug_tests for delete
  using ((logged_by_member is not null and logged_by_member = public.my_member_id(family_id))
         or (logged_by_staff is not null and public.is_my_staff_id(logged_by_staff) and public.pro_can_view(family_id, 'tests')));

-- 10) Lead professional: set_link_guidance took any staff id, including another practice's. A lead from outside the
--     family's practice is ignored (the current lead is kept).
create or replace function public.set_link_guidance(p_link uuid, p_guidance text, p_lead uuid)
returns void language plpgsql security definer set search_path = public as $$
declare l family_links;
begin
  select * into l from family_links where id = p_link;
  if l.id is null or not pro_linked(l.family_id, l.org_id) then raise exception 'not your family'; end if;
  update family_links set guidance = left(coalesce(p_guidance, ''), 2000),
    lead_staff_id = case when p_lead is not null and exists (select 1 from org_staff s where s.id = p_lead and s.org_id = l.org_id)
                         then p_lead else lead_staff_id end
  where id = p_link;
end $$;

-- 11) Boundaries: anyone could set or clear the agreement of someone who was removed from the family (their row has
--     no account, like a no-account member). Only current no-account members are answered for by others.
create or replace function public.merge_boundary_agreements()
returns trigger language plpgsql set search_path = public as $$  -- runs as the caller, so it can tell app writes apart
declare
  me uuid := my_member_id(new.family_id);
  merged jsonb := old.agreements;
  k text;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  for k in select key from jsonb_each(new.agreements) union select key from jsonb_each(old.agreements) loop
    if k = me::text or exists (select 1 from family_members m where m.id::text = k and m.family_id = new.family_id and m.user_id is null and m.left_at is null) then
      merged := case when new.agreements ? k then merged || jsonb_build_object(k, new.agreements -> k) else merged - k end;
    end if;
  end loop;
  new.agreements := merged;
  return new;
end $$;

-- 12) Like meetings and wins (4): check-ins, medications, boundaries, appointments, goals, drug tests, care-team
--     contacts and care tasks took a member id from another family (a member of two families could file one under
--     someone from the other, who could then read or remove it, and removing that person took the record with
--     them). The person a record is for must be in the record's family, whoever writes it. Rows that already point
--     elsewhere are left as they are and can still be edited; only setting or changing the person (or the family)
--     is checked. Named to run after the other row triggers, so it checks what they leave.
create or replace function public.verify_member_family()
returns trigger language plpgsql security definer set search_path = public as $$
declare c text; v uuid;
begin
  foreach c in array tg_argv loop
    v := (to_jsonb(new) ->> c)::uuid;
    continue when v is null;
    continue when tg_op = 'UPDATE' and new.family_id = old.family_id and v is not distinct from (to_jsonb(old) ->> c)::uuid;
    if not exists (select 1 from family_members m where m.id = v and m.family_id = new.family_id) then
      raise exception 'that person is not in this family' using errcode = '23514';
    end if;
  end loop;
  return new;
end $$;
revoke all on function public.verify_member_family() from public, anon, authenticated;
do $$
declare t text[];
begin
  foreach t slice 1 in array array[['check_ins', 'member_id', null], ['medications', 'member_id', null],
      ['boundaries', 'owner_id', null], ['appointments', 'member_id', null], ['goals', 'owner_id', null],
      ['drug_tests', 'member_id', 'logged_by_member'], ['care_contacts', 'for_member_id', null],
      ['care_tasks', 'assigned_member_id', 'done_by_member_id']] loop
    execute format('drop trigger if exists verify_member_family on public.%I', t[1]);
    execute format('create trigger verify_member_family before insert or update of family_id, %s on public.%I '
                   'for each row execute function public.verify_member_family(%s)',
                   concat_ws(', ', quote_ident(t[2]), quote_ident(t[3])), t[1],
                   concat_ws(', ', quote_literal(t[2]), quote_literal(t[3])));
  end loop;
end $$;
--     Medications and check-ins: changing or removing one also needs you to be in its family (reading one did
--     too, through meds_write, for anyone who could act for the person it names).
drop policy if exists meds_write on public.medications;
create policy meds_write on public.medications for all
  using (public.can_act_for(member_id) and public.is_family_member(family_id))
  with check (public.can_act_for(member_id) and public.is_family_member(family_id));
drop policy if exists checkins_update on public.check_ins;
create policy checkins_update on public.check_ins for update
  using (public.is_family_member(family_id) and public.can_act_for(member_id))
  with check (public.is_family_member(family_id) and public.can_act_for(member_id));
drop policy if exists checkins_delete on public.check_ins;
create policy checkins_delete on public.check_ins for delete
  using (public.is_family_member(family_id) and public.can_act_for(member_id));

-- 13) Care tasks: someone in the family could rewrite who ticked a task off and when (after it was done), and when
--     and by whom it was set (which also moved it in or out of a handoff's history). Ticking it off still stamps
--     you and now; unticking still clears it; the rest stays as the professional set it.
create or replace function public.guard_task_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if pg_trigger_depth() > 1 then return new; end if;
  if not pro_linked(old.family_id, old.org_id) then
    if new.title <> old.title or new.detail is distinct from old.detail or new.due_day is distinct from old.due_day
       or new.assigned_member_id is distinct from old.assigned_member_id or new.family_id <> old.family_id or new.org_id <> old.org_id then
      raise exception 'only the professional can change a task';
    end if;
    new.created_at := old.created_at;
    new.created_by_staff_id := old.created_by_staff_id;
    if new.done_at is not null and old.done_at is null then
      new.done_by_member_id := my_member_id(old.family_id);
      new.done_at := now();
    elsif new.done_at is not null then
      new.done_by_member_id := old.done_by_member_id;
      new.done_at := old.done_at;
    else
      new.done_by_member_id := null;
    end if;
  end if;
  return new;
end $$;

--     Drug tests: a lab's correction (written as the service role) can replace the report link; nobody else can.
create or replace function public.guard_drug_test()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and pg_trigger_depth() > 1 then return new; end if;
  if tg_op = 'UPDATE' then
    new.family_id := old.family_id;
    new.logged_by_member := old.logged_by_member;
    new.logged_by_staff := old.logged_by_staff;
    new.lab_id := old.lab_id;
    new.external_ref := old.external_ref;
    if coalesce(auth.role(), '') <> 'service_role' then
      new.report_url := old.report_url;
    end if;
    new.created_at := old.created_at;
  else
    new.created_at := now();
    if coalesce(auth.role(), '') <> 'service_role' then
      new.lab_id := null;
      new.external_ref := null;
      new.report_url := null;
    end if;
  end if;
  new.substances := coalesce(new.substances, '{}');
  if new.result <> 'positive' then new.substances := '{}'; end if;
  return new;
end $$;

-- 14) Disconnecting a practice ended the link again even when it had already ended: the 14 days of sponsored Family
--     Plus after care ends started over each time (without the link counting toward the practice's plan), and care
--     the practice had completed showed as disconnected. Only a live link is ended now; an ended one stays as it
--     ended. That's not an error: the screen may still show a link the practice has just ended.
create or replace function public.revoke_link(p_link uuid)
returns void language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  select family_id into fid from family_links where id = p_link;
  if fid is null or not is_family_approver(fid) then raise exception 'only a parent or partner can disconnect a professional'; end if;
  update family_links set status = 'revoked', revoked_at = now(), ended_by = 'family' where id = p_link and status = 'active';
end $$;

-- 15) SOS with the crisis-line practice after that practice's ongoing care had ended: the family has one row per
--     practice, and the 24-hour session took it over, so the end of care (when, who, the practice's note) was
--     erased (the note stayed behind on the crisis row) and the family lost the rest of its 14 days of sponsored
--     Family Plus at once. The session now moves the end of care into care_ended_* first. Those columns describe
--     the ongoing care a crisis row took over and are read only while the row is a crisis one (the row's own
--     revoked_at / ended_by / end_note keep meaning what they did, so apps already out keep working).
alter table public.family_links add column if not exists care_ended_at timestamptz;
alter table public.family_links add column if not exists care_ended_by text check (care_ended_by in ('family', 'practice', 'handoff'));
alter table public.family_links add column if not exists care_end_note text check (char_length(care_end_note) <= 2000);
--     Crisis rows the old session start already took over still carry the practice's note in end_note (only
--     complete_care writes one) and nothing else of that end; the real end date isn't recoverable. Move the note to
--     care_ended_*, with an approximate date: no later than the row's first SOS, and at least 15 days ago, so the
--     move alone never opens a sponsored Family Plus window (14 days, plus a day's margin so no time zone or clock
--     change opens one either; left empty when no session is on record).
--     Re-running finds nothing to move.
update public.family_links l
   set care_end_note = l.end_note, care_ended_by = 'practice',
       care_ended_at = (select case when min(c.started_at) is not null then least(min(c.started_at), now() - interval '15 days') end
                          from public.crisis_sessions c where c.link_id = l.id),
       end_note = null
 where l.kind = 'crisis' and l.end_note is not null and l.care_ended_at is null and l.care_end_note is null;

create or replace function public.start_crisis_session(p_family uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  oid uuid;
  lid uuid;
  needs_plus boolean;
  cyc record;
  credit uuid;
  src text;
begin
  if my_member_id(p_family) is null then raise exception 'not a member of this family'; end if;

  -- Serialize the entire check/claim/link/session transition per family. Lock a
  -- row that already exists, not the possibly absent link or included allowance.
  -- A waiting READ COMMITTED caller then sees the committed open session and
  -- returns it without spending a second credit or duplicating the allowance.
  perform 1 from families where id = p_family for update;
  -- Membership may have changed while waiting for the lock.
  if my_member_id(p_family) is null then raise exception 'not a member of this family'; end if;

  select id into oid from organizations where is_crisis_line order by created_at limit 1;
  if oid is null then raise exception 'crisis line not configured'; end if;
  select coalesce(scope_on(jsonb_build_object('v', value), 'v'), false) into needs_plus from app_config where key = 'crisis_requires_plus';
  if coalesce(needs_plus, false) and not family_is_premium(p_family) then raise exception 'plus required'; end if;

  -- Preserve an already-active practice connection and its explicit consent.
  select id into lid from family_links where family_id = p_family and org_id = oid and status = 'active' and (expires_at is null or expires_at > now());
  if lid is not null then return lid; end if;

  select * into cyc from crisis_cycle(p_family);
  if family_is_premium(p_family)
     and not exists (select 1 from crisis_sessions where family_id = p_family and source = 'included' and started_at >= cyc.cycle_start) then
    src := 'included';
  else
    select id into credit from crisis_credits where family_id = p_family and used_at is null and refunded_at is null order by created_at limit 1 for update skip locked;
    if credit is null then raise exception 'purchase required'; end if;
    src := 'purchased';
    update crisis_credits set used_at = now() where id = credit;
  end if;

  insert into family_links(family_id, org_id, status, kind, scopes, expires_at, connected_by)
  values (p_family, oid, 'active', 'crisis',
          '{"money":false,"meetings":false,"appointments":false,"meds":false,"tests":false,"plan":false,"checkins":false,"chat":false}',
          now() + interval '24 hours', my_member_id(p_family))
  on conflict (family_id, org_id) do update
    -- Expired/revoked consent must not be revived by starting a new SOS session.
    -- Ended ongoing care keeps its end (and an earlier crisis row the one it already carries).
    set status = 'active', kind = 'crisis', scopes = excluded.scopes,
        care_ended_at = case when family_links.kind = 'ongoing' then family_links.revoked_at else family_links.care_ended_at end,
        care_ended_by = case when family_links.kind = 'ongoing' then family_links.ended_by else family_links.care_ended_by end,
        care_end_note = case when family_links.kind = 'ongoing' then family_links.end_note else family_links.care_end_note end,
        expires_at = now() + interval '24 hours', revoked_at = null, ended_by = null, end_note = null, connected_by = excluded.connected_by
  returning id into lid;

  insert into crisis_sessions(family_id, link_id, started_by, ends_at, source, credit_id)
  values (p_family, lid, my_member_id(p_family), now() + interval '24 hours', src, credit);
  return lid;
end $$;
revoke all on function public.start_crisis_session(uuid) from public, anon;
grant execute on function public.start_crisis_session(uuid) to authenticated;

--     Sponsored Family Plus still runs 14 days from the end of ongoing care when an SOS took the row over.
create or replace function public.family_sponsor(fid uuid)
returns table (org_id uuid, org_name text, until timestamptz) language sql stable security definer set search_path = public as $$
  select o.id, coalesce(o.brand_name, o.name),
         case when l.kind = 'ongoing' and l.status = 'active' then o.plan_until
              else least(o.plan_until, case when l.kind = 'ongoing' then l.revoked_at else l.care_ended_at end + interval '14 days') end
  from family_links l join organizations o on o.id = l.org_id
  where l.family_id = fid and o.plan <> 'none' and o.plan_until > now()
    and ((l.kind = 'ongoing' and (l.status = 'active' or (l.status = 'revoked' and l.revoked_at > now() - interval '14 days')))
         or (l.kind = 'crisis' and l.care_ended_at > now() - interval '14 days'))
  order by (l.kind = 'ongoing' and l.status = 'active') desc, 3 desc
  limit 1;
$$;

--     Completing care: a disconnect that landed between the check and the update was overwritten (and the family
--     told care was completed). Only a link that is still live is completed.
create or replace function public.complete_care(p_link uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare l record;
begin
  select * into l from family_links where id = p_link;
  if l.id is null or l.status <> 'active' or l.kind <> 'ongoing' or not is_org_staff(l.org_id) then raise exception 'not your family'; end if;
  update family_links set status = 'revoked', revoked_at = now(), ended_by = 'practice', end_note = left(trim(coalesce(p_note, '')), 2000)
   where id = p_link and status = 'active' and kind = 'ongoing';
  if not found then return; end if;
  perform call_edge('notify', jsonb_build_object('event', 'care_completed', 'id', p_link, 'internal', true));
end $$;

-- 16) An invite to become a client (sent during an SOS) stayed pending after a parent connected with the practice's
--     code instead: the family kept seeing it, and accepting it reset what they share to the invite card's choices and
--     told the practice about a "new client". Connecting (or accepting a handoff to that practice) now answers the
--     invite, and accepting an invite to a practice the family is already a client of changes nothing.
create or replace function public.connect_org(p_family uuid, p_code text, p_scopes jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare oid uuid; lid uuid;
begin
  if not is_family_approver(p_family) then raise exception 'only a parent or partner can connect a professional'; end if;
  select id into oid from organizations where connect_code = upper(trim(p_code));
  if oid is null then raise exception 'invalid connect code'; end if;
  perform assert_org_capacity(oid, p_family);
  insert into family_links(family_id, org_id, status, kind, scopes, connected_by)
  values (p_family, oid, 'active', 'ongoing', p_scopes, my_member_id(p_family))
  on conflict (family_id, org_id) do update set status = 'active', kind = 'ongoing', expires_at = null, scopes = excluded.scopes,
    revoked_at = null, ended_by = null, end_note = null, connected_by = excluded.connected_by
  returning id into lid;
  update care_handoffs set status = 'cancelled', decided_at = now()
   where family_id = p_family and to_org = oid and kind = 'invite' and status = 'pending';
  return lid;
end $$;

create or replace function public.decide_handoff(p_handoff uuid, p_accept boolean, p_scopes jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare h record; scopes jsonb; lid uuid;
begin
  select * into h from care_handoffs where id = p_handoff for update;
  if h.id is null or h.status <> 'pending' then raise exception 'not pending'; end if;
  if not is_family_approver(h.family_id) then raise exception 'only a parent or partner can decide'; end if;

  if not coalesce(p_accept, false) then
    update care_handoffs set status = 'declined', decided_by = my_member_id(h.family_id), decided_at = now() where id = h.id;
    return null;
  end if;

  -- An invite to a practice the family is already a client of changes nothing (scopes stay as the family set them).
  if h.kind = 'invite' then
    select id into lid from family_links
     where family_id = h.family_id and org_id = h.to_org and status = 'active' and kind = 'ongoing';
    if lid is not null then
      update care_handoffs set status = 'cancelled', decided_at = now() where id = h.id;
      return lid;
    end if;
  end if;

  perform assert_org_capacity(h.to_org, h.family_id);
  scopes := coalesce(p_scopes, (select l.scopes from family_links l where l.family_id = h.family_id and l.org_id = h.from_org),
            '{"money":true,"meetings":true,"appointments":true,"meds":true,"tests":true,"plan":true,"checkins":true,"chat":false}'::jsonb);
  insert into family_links(family_id, org_id, status, kind, scopes, connected_by)
  values (h.family_id, h.to_org, 'active', 'ongoing', scopes, my_member_id(h.family_id))
  on conflict (family_id, org_id) do update set status = 'active', kind = 'ongoing', expires_at = null, scopes = excluded.scopes,
    revoked_at = null, ended_by = null, end_note = null, connected_by = excluded.connected_by
  returning id into lid;

  if h.include_history and h.from_org is not null then
    -- The sending practice's own history…
    insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, handoff_id, granted_at, notes_granted_at)
    values (h.family_id, h.to_org, h.from_org, h.from_org_name, h.include_notes, h.id, now(), case when h.include_notes then now() end)
    on conflict (family_id, org_id, source_org) do update set include_notes = care_history_access.include_notes or excluded.include_notes,
      handoff_id = excluded.handoff_id, granted_at = now(),
      notes_granted_at = case when excluded.include_notes then now() else care_history_access.notes_granted_at end;
    -- …and everything it had inherited, so the whole journey follows the family.
    insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, handoff_id, granted_at, notes_granted_at)
    select a.family_id, h.to_org, a.source_org, a.source_org_name, a.include_notes and h.include_notes, h.id, a.granted_at,
           case when a.include_notes and h.include_notes then a.notes_granted_at end
    from care_history_access a where a.family_id = h.family_id and a.org_id = h.from_org and a.source_org <> h.to_org
    -- Already held (inherited earlier, or directly from that practice): a new handoff is new consent, so it can
    -- widen what's held up to the sending practice's own cut-offs (and add notes when both share them), never less.
    on conflict (family_id, org_id, source_org) do update set include_notes = care_history_access.include_notes or excluded.include_notes,
      granted_at = greatest(care_history_access.granted_at, excluded.granted_at),
      notes_granted_at = greatest(care_history_access.notes_granted_at, excluded.notes_granted_at);
  end if;

  if h.end_my_care then
    update family_links set status = 'revoked', revoked_at = now(), ended_by = 'handoff'
    where family_id = h.family_id and org_id = h.from_org and status = 'active' and kind = 'ongoing';
  end if;

  update care_handoffs set status = 'accepted', decided_by = my_member_id(h.family_id), decided_at = now() where id = h.id;
  -- The family is now that practice's client: an invite from it still pending is answered.
  update care_handoffs set status = 'cancelled', decided_at = now()
   where family_id = h.family_id and to_org = h.to_org and kind = 'invite' and status = 'pending' and id <> h.id;
  perform call_edge('notify', jsonb_build_object('event', 'handoff_accepted', 'id', h.id, 'internal', true));
  return lid;
end $$;

-- 17) Money requests: a member of two families could move their own request to the other family, approve it there
--     (as that family's member it isn't their own request), and move it back approved. A request can't change
--     family, and its votes and approvals are counted in the family it was made in.
create or replace function public.guard_finance_request()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  me uuid := my_member_id(new.family_id);
  k text;
  approvers int;
  needed int;
  yes int;
  no int;
begin
  if tg_op = 'INSERT' then
    if not exists (select 1 from family_members where id = new.requester_id and family_id = new.family_id) then
      raise exception 'the person asking must be in this family';
    end if;
    -- Logging a request "for" another parent/partner would take their vote away; they log their own.
    if me is not null and new.requester_id <> me and exists (
      select 1 from family_members where id = new.requester_id and user_id is not null and status = 'active'
        and role in ('parent', 'spouse', 'grandparent')) then
      raise exception 'a parent or partner logs their own money requests';
    end if;
    new.status := 'pending';
    new.votes := '{}';
    new.receipt_confirmed := false;
    new.decided_at := null;
    return new;
  end if;

  -- A request stays in its family: who may vote, and how many yeses it needs, are that family's.
  if new.family_id is distinct from old.family_id then raise exception 'a money request stays in its family'; end if;
  me := my_member_id(old.family_id);

  -- Request details are fixed once created.
  new.requester_id := old.requester_id;
  new.amount := old.amount;
  new.purpose := old.purpose;
  new.pay_to := old.pay_to;
  new.category := old.category;
  new.created_at := old.created_at;

  -- Only the caller's own vote is taken from the update; everyone else's votes come from the database.
  -- (Two parents voting at once from stale copies then both count, instead of one being rejected.)
  if (old.votes -> me::text) is distinct from (new.votes -> me::text) then
    if me is null then raise exception 'you can only cast your own vote'; end if;
    if me = old.requester_id then raise exception 'you cannot vote on your own request'; end if;
    if not exists (select 1 from family_members where id = me and role in ('parent','spouse','grandparent')) then
      raise exception 'only parents or partners vote on money';
    end if;
  end if;
  new.votes := case
    when me is null then old.votes
    when new.votes ? me::text then (old.votes - me::text) || jsonb_build_object(me::text, new.votes -> me::text)
    else old.votes - me::text
  end;

  if old.status = 'pending' then
    select count(*) into approvers from family_members
      where family_id = old.family_id and role in ('parent','spouse','grandparent') and id <> new.requester_id
        and status = 'active' and user_id is not null;
    -- approvalsNeeded as the parents saved it: a whole number (a huge one means every approver), anything else 2.
    select greatest(1, least(case when jsonb_typeof(f.finance_rules -> 'approvalsNeeded') = 'number'
                                       and (f.finance_rules ->> 'approvalsNeeded') ~ '^[0-9]+$'
                                  then case when length(f.finance_rules ->> 'approvalsNeeded') > 6 then 999999
                                            else (f.finance_rules ->> 'approvalsNeeded')::int end
                                  else 2 end,
                             greatest(approvers, 1))) into needed
      from families f where f.id = old.family_id;
    select count(*) filter (where v.value = 'yes'), count(*) filter (where v.value = 'no') into yes, no
      from jsonb_each_text(new.votes) v
      join family_members m on m.id::text = v.key and m.role in ('parent','spouse','grandparent') and m.id <> new.requester_id
        and m.family_id = old.family_id and m.status = 'active' and m.user_id is not null;
    new.status := case when yes >= needed then 'approved' when no > approvers - needed then 'declined' else 'pending' end;
    new.decided_at := case when new.status <> 'pending' then now() else null end;
  else
    new.status := old.status;
    new.decided_at := old.decided_at;
    new.votes := old.votes;
  end if;
  return new;
end $$;

-- 18) Practice checkouts: a renewal whose set-up failed before Square had a customer for the practice is marked, so
--     the billing code stops retrying it. Written only by the service role (the table has no policies, so app users
--     can't read or write it).
alter table public.practice_checkouts add column if not exists renewal_setup text check (renewal_setup in ('no_customer'));

-- 19) Nightly Family Insights: the queue took any family with activity since its last insight, oldest first. The
--     insights function writes nothing unless the last 30 days hold at least two chat messages and conversation logs
--     together, or a check-in, so families below that (one old message, lab results only) came first every night
--     and, once there were 40 of them, nobody else got an insight. The queue now asks for the same minimum.
create or replace function public.families_needing_insights(p_limit int default 40)
returns table (family_id uuid) language sql stable security definer set search_path = public as $$
  with last as (select f.id, coalesce(max(i.created_at), 'epoch'::timestamptz) at from families f
                left join family_insights i on i.family_id = f.id
                where f.insights_enabled
                group by f.id)
  select l.id from last l
  where l.at < now() - interval '20 hours'
    and family_is_premium(l.id)
    and (exists (select 1 from chat_messages c where c.family_id = l.id and c.at > l.at)
      or exists (select 1 from conversation_logs v where v.family_id = l.id and v.created_at > l.at)
      or exists (select 1 from check_ins k where k.family_id = l.id and k.day > (l.at)::date)
      or exists (select 1 from drug_tests d where d.family_id = l.id and d.created_at > l.at))
    -- Enough to read (as the insights function counts it: chat since 30 days ago; logs and check-ins by UTC day).
    and ((select count(*) from (select 1 from chat_messages c where c.family_id = l.id and c.at >= now() - interval '30 days' limit 2) x)
         + (select count(*) from (select 1 from conversation_logs v where v.family_id = l.id
                                  and v.day >= ((now() - interval '30 days') at time zone 'UTC')::date limit 2) y) >= 2
      or exists (select 1 from check_ins k where k.family_id = l.id and k.day >= ((now() - interval '30 days') at time zone 'UTC')::date))
    and exists (select 1 from family_members m where m.family_id = l.id and m.status = 'active' and m.role <> 'recovery' and m.user_id is not null)
  order by l.at
  limit p_limit;
$$;
revoke all on function public.families_needing_insights(int) from public, anon, authenticated;

-- 20) Trust steps and boundaries say who agreed, and only each person's own answer was protected on update. A new
--     row could arrive with everyone's "agree" already filled in (and a trust step already earned); a helper could
--     reword a trust step the person in recovery had agreed to and keep that "agree"; and a helper could mark a step
--     earned while someone still wanted to talk about it. Now:
--       - a new row keeps only the writer's own answer (plus, on boundaries, answers for members without an account,
--         which the writer can give for them), as the update merges do;
--       - new wording on a trust step (title, requirement, days) is a new agreement: everyone else answers again,
--         as protect_boundary does for boundaries;
--       - a step only becomes earned when every member with an account who answers (not professionals, not pending,
--         not gone) has said "agree", the app's own everyoneAgrees rule. Otherwise the status stays as it was.
--     Writes without a signed-in person (service role, migrations) are left alone.
create or replace function public.trust_step_agreed(p_family uuid, p_agreements jsonb)
returns boolean language sql stable set search_path = public as $$
  select exists (select 1 from family_members m where m.family_id = p_family and m.status = 'active' and m.left_at is null
                 and m.user_id is not null and m.role <> 'professional')
     and not exists (select 1 from family_members m where m.family_id = p_family and m.status = 'active' and m.left_at is null
                     and m.user_id is not null and m.role <> 'professional'
                     and (case when jsonb_typeof(p_agreements) = 'object' then p_agreements ->> m.id::text end) is distinct from 'agree');
$$;
revoke all on function public.trust_step_agreed(uuid, jsonb) from public, anon;
grant execute on function public.trust_step_agreed(uuid, jsonb) to authenticated;

create or replace function public.start_trust_step()
returns trigger language plpgsql set search_path = public as $$  -- runs as the caller, so it can tell app writes apart
declare me uuid;
begin
  if current_user not in ('authenticated', 'anon') or auth.uid() is null then return new; end if;
  me := my_member_id(new.family_id);
  new.agreements := case when me is not null and jsonb_typeof(new.agreements) = 'object' and new.agreements ? me::text
                         then jsonb_build_object(me::text, new.agreements -> me::text) else '{}'::jsonb end;
  if me is not null then new.created_by := me; end if;
  if new.status = 'earned' and not trust_step_agreed(new.family_id, new.agreements) then new.status := 'working'; end if;
  new.earned_at := case when new.status = 'earned' then now() end;
  return new;
end $$;
drop trigger if exists start_trust_step on public.trust_steps;
create trigger start_trust_step before insert on public.trust_steps for each row execute function public.start_trust_step();

create or replace function public.merge_trust_step()
returns trigger language plpgsql set search_path = public as $$  -- runs as the caller, so it can tell app writes apart
declare me uuid := my_member_id(new.family_id); merged jsonb := old.agreements;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if me is null then raise exception 'not a member of this family'; end if;
  merged := case when new.agreements ? me::text then merged || jsonb_build_object(me::text, new.agreements -> me::text) else merged - me::text end;
  new.agreements := merged;
  new.family_id := old.family_id; new.created_by := old.created_by; new.created_at := old.created_at;
  if not is_family_helper(old.family_id) then
    new.title := old.title; new.requirement := old.requirement; new.days := old.days;
    new.status := old.status; new.earned_at := old.earned_at;
  else
    -- New wording is a new agreement: everyone else answers again.
    if new.title is distinct from old.title or new.requirement is distinct from old.requirement or new.days is distinct from old.days then
      new.agreements := case when merged ? me::text then jsonb_build_object(me::text, merged -> me::text) else '{}'::jsonb end;
    end if;
    -- Earned only once everyone agrees.
    if new.status = 'earned' and old.status <> 'earned' and not trust_step_agreed(old.family_id, new.agreements) then
      new.status := old.status; new.earned_at := old.earned_at;
    elsif new.status = 'earned' and old.status <> 'earned' then
      new.earned_at := now();
    elsif new.status <> 'earned' then
      new.earned_at := null;
    end if;
  end if;
  return new;
end $$;

create or replace function public.start_boundary_agreements()
returns trigger language plpgsql set search_path = public as $$  -- runs as the caller, so it can tell app writes apart
declare me uuid; kept jsonb := '{}'::jsonb; k text;
begin
  if current_user not in ('authenticated', 'anon') or auth.uid() is null then return new; end if;
  if jsonb_typeof(new.agreements) is distinct from 'object' then new.agreements := '{}'::jsonb; return new; end if;
  me := my_member_id(new.family_id);
  for k in select key from jsonb_each(new.agreements) loop
    if k = me::text or exists (select 1 from family_members m where m.id::text = k and m.family_id = new.family_id
                                 and m.user_id is null and m.left_at is null) then
      kept := kept || jsonb_build_object(k, new.agreements -> k);
    end if;
  end loop;
  new.agreements := kept;
  return new;
end $$;
drop trigger if exists start_boundary_agreements on public.boundaries;
create trigger start_boundary_agreements before insert on public.boundaries for each row execute function public.start_boundary_agreements();

-- 21) Signing the Family Pact recorded the current version whatever the person was shown, so someone still looking
--     at an older pact (another helper had just changed it) was counted as having signed the new one. The version the
--     app sends is now kept when it is an older one; nothing sent, or a newer one (the app shows the next version
--     right after its own edit, before the server has it), records the current version. The app already reads an
--     older version as "needs to sign again".
create or replace function public.pact_signature_version()
returns trigger language plpgsql security definer set search_path = public as $$
declare v int;
begin
  select version into v from family_pacts where family_id = new.family_id;
  if v is null then raise exception 'there is no pact to sign yet'; end if;
  new.version := case when new.version >= 1 and new.version < v then new.version else v end;
  new.signed_at := now();
  return new;
end $$;

-- 22) Family alignment: one person's answers saved as something other than an object (a direct API write) made
--     the whole map fail for everyone. Such rows are now skipped, and new ones are refused (existing rows are left
--     as they are, so the check is added without validating them).
create or replace function public.alignment_map(p_family uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare out jsonb;
begin
  if not (is_family_helper(p_family) or pro_can_view(p_family, 'plan')) then raise exception 'not allowed'; end if;
  with r as (
    select a.* from alignment_responses a
    join family_members m on m.id = a.member_id and m.status = 'active' and m.left_at is null
    where a.family_id = p_family and jsonb_typeof(a.answers) = 'object'
  ), rounds as (
    select round, count(*) n from r group by round order by round desc limit 12
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'round', x.round,
      'respondents', x.n,
      'counts', case when x.n >= 3 then (
        select coalesce(jsonb_object_agg(q.key, q.counts), '{}') from (
          select e.key, jsonb_build_array(
                   count(*) filter (where e.value = '1'), count(*) filter (where e.value = '2'), count(*) filter (where e.value = '3'),
                   count(*) filter (where e.value = '4'), count(*) filter (where e.value = '5')) counts
            from r, jsonb_each_text(r.answers) e where r.round = x.round group by e.key) q) else '{}'::jsonb end,
      'needs', case when x.n >= 3 then (
        select coalesce(jsonb_agg(r.need order by md5(r.id::text)), '[]') from r
         where r.round = x.round and r.share_need and r.need <> '') else '[]'::jsonb end
    ) order by x.round desc), '[]')
    into out from rounds x;
  return out;
end $$;
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.alignment_responses'::regclass
                 and conname = 'alignment_responses_answers_object') then
    alter table public.alignment_responses add constraint alignment_responses_answers_object
      check (jsonb_typeof(answers) = 'object') not valid;
  end if;
end $$;

-- 23) A boundary's follow-through log is saved as the whole list, so two people logging from copies of the same list
--     kept only the last write, and a stale copy could drop entries. The app only ever adds entries, so an app write
--     now keeps every saved entry and adds each entry the client holds more copies of than the saved list does, in
--     the client's order. That holds however far behind the client's copy is, including a second entry logged before
--     it was re-read. (Entries have no ids: two people logging the very same entry, same day and same answer, at the
--     same moment are kept once.)
--     Fires after merge_boundary_agreements and before protect_boundary; the three touch different columns.
create or replace function public.merge_boundary_log()
returns trigger language plpgsql set search_path = public as $$  -- runs as the caller, so it can tell app writes apart
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if new.log is not distinct from old.log or jsonb_typeof(old.log) is distinct from 'array' then return new; end if;
  if jsonb_typeof(new.log) is distinct from 'array' then new.log := old.log; return new; end if;
  new.log := old.log || coalesce((select jsonb_agg(x.e order by x.i) from (
      select e, i, row_number() over (partition by e order by i) rn from jsonb_array_elements(new.log) with ordinality t(e, i)) x
    left join (select f, count(*) c from jsonb_array_elements(old.log) y(f) group by f) oc on oc.f = x.e  -- counted once
    where x.rn > coalesce(oc.c, 0)), '[]'::jsonb);
  return new;
end $$;
drop trigger if exists merge_boundary_log on public.boundaries;
create trigger merge_boundary_log before update on public.boundaries for each row execute function public.merge_boundary_log();

-- 24) Indexes for the reads the app makes per family and per practice. The app loads each family's lists with
--     family_id = ..., once per family in a caseload and again for each page, and a practice's messages, sessions,
--     tasks, notes, links and access log by org_id; none of these had an index to use, so every read scanned the whole
--     table. (Checked first: none of these columns leads an existing index or key.) Built without CONCURRENTLY,
--     since migrations run in a transaction: on a large live table each build briefly blocks writes to that table.
create index if not exists dose_logs_family_id_idx on public.dose_logs (family_id);
create index if not exists chat_messages_family_id_idx on public.chat_messages (family_id);
create index if not exists check_ins_family_id_idx on public.check_ins (family_id);
create index if not exists medications_family_id_idx on public.medications (family_id);
create index if not exists finance_requests_family_id_idx on public.finance_requests (family_id);
create index if not exists meeting_logs_family_id_idx on public.meeting_logs (family_id);
create index if not exists appointments_family_id_idx on public.appointments (family_id);
create index if not exists boundaries_family_id_idx on public.boundaries (family_id);
create index if not exists goals_family_id_idx on public.goals (family_id);
create index if not exists agenda_items_family_id_idx on public.agenda_items (family_id);
create index if not exists wins_family_id_idx on public.wins (family_id);
create index if not exists care_contacts_family_id_idx on public.care_contacts (family_id);
create index if not exists alignment_responses_family_id_idx on public.alignment_responses (family_id);
create index if not exists family_scripts_family_id_idx on public.family_scripts (family_id);
create index if not exists trust_steps_family_id_idx on public.trust_steps (family_id);
create index if not exists program_progress_family_id_idx on public.program_progress (family_id);
create index if not exists family_meetings_family_id_idx on public.family_meetings (family_id);
create index if not exists safety_training_family_id_idx on public.safety_training (family_id);
create index if not exists care_messages_family_id_idx on public.care_messages (family_id);
create index if not exists care_sessions_family_id_idx on public.care_sessions (family_id);
create index if not exists care_tasks_family_id_idx on public.care_tasks (family_id);
create index if not exists pro_notes_family_id_idx on public.pro_notes (family_id);
create index if not exists care_messages_org_id_at_idx on public.care_messages (org_id, at);
create index if not exists care_sessions_org_id_at_idx on public.care_sessions (org_id, at);
create index if not exists care_tasks_org_id_idx on public.care_tasks (org_id);
create index if not exists pro_notes_org_id_idx on public.pro_notes (org_id);
create index if not exists family_links_org_id_idx on public.family_links (org_id);
-- The access log is read newest first (a family's last 50, a practice's last 200), and log_access looks for a
-- recent duplicate by family, so both of its indexes end in at desc. An earlier draft of this section had a plain
-- (org_id) index; the (org_id, at desc) one replaces it.
drop index if exists public.access_log_org_id_idx;
create index if not exists access_log_org_id_at_idx on public.access_log (org_id, at desc);
create index if not exists access_log_family_id_at_idx on public.access_log (family_id, at desc);

-- 25) Deletes never reached the rest of the family. The app listens to each family table with family_id = <family>,
--     but Realtime matches a DELETE against the old row, which holds only the primary key, so the filter never
--     matches: an un-ticked dose stayed "taken", a removed medication or appointment stayed on other phones, and
--     edits to it then matched nothing. (Replica identity full would put the deleted rows in the event, and Realtime
--     doesn't apply row security to DELETE events, so that isn't an option.) Now a delete from any of those tables
--     adds one row per family it removed rows from, once per statement, to family_change_events, which the app can
--     listen to with family_id = <family>; an INSERT event carries the row, so the filter matches and row security
--     applies. Nothing is written to the families row: a delete holds its child rows, and deleting an account or a
--     family locks families first and then deletes those child rows, so locking families here could deadlock.
--     The table has no foreign key, so a family that is being deleted still gets its event; members read their own
--     family's events only, and only the server writes them. Each write clears that family's events older than an
--     hour (skipping rows another delete is clearing), so the table stays small.
create table if not exists public.family_change_events (
  id bigint generated always as identity primary key,
  family_id uuid not null,
  at timestamptz not null default now()
);
create index if not exists family_change_events_family_id_at_idx on public.family_change_events (family_id, at);
alter table public.family_change_events enable row level security;
drop policy if exists family_change_events_read on public.family_change_events;
create policy family_change_events_read on public.family_change_events for select using (is_family_member(family_id));
revoke insert, update, delete, truncate on public.family_change_events from public, anon, authenticated;
grant select on public.family_change_events to authenticated;
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public'
                 and tablename = 'family_change_events') then
    alter publication supabase_realtime add table public.family_change_events;
  end if;
end $$;

create or replace function public.announce_family_delete()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into family_change_events(family_id) select distinct g.family_id from gone g where g.family_id is not null;
  delete from family_change_events where id in (
    select e.id from family_change_events e
    where e.family_id in (select g.family_id from gone g) and e.at < now() - interval '1 hour'
    for update skip locked);
  return null;
end $$;
revoke all on function public.announce_family_delete() from public, anon, authenticated;

do $$ declare t text; begin
  -- Every table the app subscribes to with a family_id filter (SYNCED_TABLES in src/store/sync.ts, all but families).
  foreach t in array array[
    'family_members', 'family_subscriptions', 'family_links', 'care_handoffs', 'care_tasks', 'care_messages', 'care_sessions',
    'access_log', 'family_insights', 'lab_kits', 'finance_requests', 'meeting_logs', 'appointments', 'medications', 'dose_logs',
    'chat_messages', 'boundaries', 'goals', 'agenda_items', 'wins', 'check_ins', 'care_contacts', 'drug_tests',
    'intervention_letters', 'conversation_logs', 'alignment_responses', 'asks', 'family_pacts', 'pact_signatures',
    'family_scripts', 'treatment_plans', 'trust_steps', 'program_progress', 'family_meetings', 'family_moments',
    'outreach_messages', 'warning_observations', 'naloxone_kits', 'safety_training'] loop
    execute format('drop trigger if exists announce_family_delete on public.%I', t);
    execute format('create trigger announce_family_delete after delete on public.%I referencing old table as gone '
                   'for each statement execute function public.announce_family_delete()', t);
  end loop;
end $$;

-- 26) Settings saved as JSON were cast straight to a type, so one odd value broke every read that used it. A family's
--     link scopes are read as booleans by pro_can_view, pro_can_view_all (behind many of a practice's reads) and the
--     chat guard; a value such as "maybe" (update_link_scopes takes any JSON) made those reads fail for the whole
--     practice, not only for that family. scope_on accepts exactly what the cast read as true (JSON true; a string
--     true, yes, on, 1, t, y and their prefixes, in any case, with the same surrounding whitespace; the number 1) and
--     reads anything else as not shared. (The money
--     rules' approvalsNeeded, read by guard_finance_request, is handled in section 17.)
create or replace function public.scope_on(p_scopes jsonb, p_key text)
returns boolean language sql immutable as $$  -- no search_path setting, so it can be inlined into the scope checks
  -- ->> gives a JSON true as true and a number as its digits; trim the same whitespace the boolean cast does
  -- (\x0b is the vertical tab: E-strings have no \v).
  select coalesce(lower(btrim(p_scopes ->> p_key, E' \t\n\r\x0b\f')) in ('t', 'tr', 'tru', 'true', 'y', 'ye', 'yes', 'on', '1'), false);
$$;

create or replace function public.pro_can_view(fid uuid, scope text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_links l join org_staff s on s.org_id = l.org_id
    where l.family_id = fid and l.status = 'active' and (l.expires_at is null or l.expires_at > now())
      and s.user_id = auth.uid() and s.status = 'active'
      and (scope is null or scope_on(l.scopes, scope))
  );
$$;

create or replace function public.pro_can_view_all(fid uuid, p_scopes text[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_links l join org_staff s on s.org_id = l.org_id
    where l.family_id = fid and l.status = 'active' and (l.expires_at is null or l.expires_at > now())
      and s.user_id = auth.uid() and s.status = 'active'
      and not exists (select 1 from unnest(p_scopes) k where not scope_on(l.scopes, k))
  );
$$;

create or replace function public.guard_chat_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare so uuid;
begin
  if new.kind not in ('message', 'pause', 'win') then raise exception 'unknown message kind'; end if;
  if new.sender_staff_id is not null then
    -- A professional posting as themselves, in a family that shares chat with their practice.
    select org_id into so from org_staff where id = new.sender_staff_id and user_id = auth.uid() and status = 'active';
    if so is null then raise exception 'you can only post as yourself'; end if;
    if not exists (select 1 from family_links l where l.family_id = new.family_id and l.org_id = so and l.status = 'active'
                   and (l.expires_at is null or l.expires_at > now()) and scope_on(l.scopes, 'chat')) then
      raise exception 'this family has not shared chat with your practice';
    end if;
    new.org_id := so;
    new.member_id := null;
    new.kind := 'message';
  elsif new.member_id is null then
    if new.kind <> 'pause' then raise exception 'system messages are pause notices only'; end if;
    if my_member_id(new.family_id) is null then raise exception 'you can only post in your own family'; end if;
    new.org_id := null;
  elsif new.member_id <> my_member_id(new.family_id) then
    raise exception 'you can only post as yourself';
  else
    new.org_id := null;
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

-- 27) crisis_requires_plus was read as value::text::boolean, so a JSON string ("true", with its quotes in the text)
--     made every SOS start and every crisis status read fail. It is now read the way scope_on reads a scope: JSON
--     true or false, the string "true" and the other spellings the cast took, 1 and 0; anything else, or no row,
--     gives the default (not required). start_crisis_session's read is in section 15.
create or replace function public.crisis_line_status(p_family uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare cyc record;
begin
  if my_member_id(p_family) is null then return null; end if;
  select * into cyc from crisis_cycle(p_family);
  return jsonb_build_object(
    'configured', exists (select 1 from organizations where is_crisis_line),
    'requires_plus', coalesce((select scope_on(jsonb_build_object('v', value), 'v') from app_config where key = 'crisis_requires_plus'), false),
    'premium', family_is_premium(p_family),
    'included_remaining', case
      when not family_is_premium(p_family) then 0
      when exists (select 1 from crisis_sessions where family_id = p_family and source = 'included' and started_at >= cyc.cycle_start) then 0
      else 1 end,
    'credits', (select count(*) from crisis_credits where family_id = p_family and used_at is null and refunded_at is null),
    'cycle_ends_at', cyc.cycle_end);
end $$;

-- 28) The insights queue counted a check-in as new when its day came after the last insight's UTC date. A check-in's
--     day is the family's own calendar day, and the nightly run is at 22:00 UTC, so an evening check-in in the US
--     (same local day as the last run's UTC date) never counted, and a family whose only activity was that check-in
--     got Insights every other day. Check-ins now record when they were saved (created_at, from now on) and when
--     their answers last changed (updated_at, set by touch_check_in), and the queue compares the later of those with
--     the last insight. Rows from before this have neither and fall back to the start of their day (UTC), which is
--     what the old rule compared. Both columns are added without a default value for existing rows, so the table
--     isn't rewritten. The app neither sends nor reads them.
alter table public.check_ins add column if not exists created_at timestamptz;
alter table public.check_ins alter column created_at set default now();
alter table public.check_ins add column if not exists updated_at timestamptz;
create or replace function public.touch_check_in()
returns trigger language plpgsql set search_path = public as $$
begin
  if (new.mood, new.stress, new.craving, new.self_care, new.note)
     is distinct from (old.mood, old.stress, old.craving, old.self_care, old.note) then
    new.updated_at := now();
  else
    new.updated_at := old.updated_at;
  end if;
  new.created_at := old.created_at;
  return new;
end $$;
drop trigger if exists touch_check_in on public.check_ins;
create trigger touch_check_in before update on public.check_ins for each row execute function public.touch_check_in();
create or replace function public.families_needing_insights(p_limit int default 40)
returns table (family_id uuid) language sql stable security definer set search_path = public as $$
  with last as (select f.id, coalesce(max(i.created_at), 'epoch'::timestamptz) at from families f
                left join family_insights i on i.family_id = f.id
                where f.insights_enabled
                group by f.id)
  select l.id from last l
  where l.at < now() - interval '20 hours'
    and family_is_premium(l.id)
    and (exists (select 1 from chat_messages c where c.family_id = l.id and c.at > l.at)
      or exists (select 1 from conversation_logs v where v.family_id = l.id and v.created_at > l.at)
      or exists (select 1 from check_ins k where k.family_id = l.id
                 and coalesce(k.updated_at, k.created_at, k.day::timestamp at time zone 'UTC') > l.at)
      or exists (select 1 from drug_tests d where d.family_id = l.id and d.created_at > l.at))
    -- Enough to read (as the insights function counts it: chat since 30 days ago; logs and check-ins by UTC day).
    and ((select count(*) from (select 1 from chat_messages c where c.family_id = l.id and c.at >= now() - interval '30 days' limit 2) x)
         + (select count(*) from (select 1 from conversation_logs v where v.family_id = l.id
                                  and v.day >= ((now() - interval '30 days') at time zone 'UTC')::date limit 2) y) >= 2
      or exists (select 1 from check_ins k where k.family_id = l.id and k.day >= ((now() - interval '30 days') at time zone 'UTC')::date))
    and exists (select 1 from family_members m where m.family_id = l.id and m.status = 'active' and m.role <> 'recovery' and m.user_id is not null)
  order by l.at
  limit p_limit;
$$;
revoke all on function public.families_needing_insights(int) from public, anon, authenticated;

-- 29) The respect filter blocked everyday phrases as threats: "I'll hit you up when I'm out of the meeting", "gonna
--     beat you home tonight". "hit <someone>" no longer matches when "up" follows, and "beat <someone>" no longer
--     matches when "home", "there" or "to it" follows; every other match is as it was. Curly apostrophes (’ and ‘,
--     what iPhone keyboards type) are read as ' first, so "I’ll kill you" is matched like "I'll kill you".
--     (src/lib/moderation.ts mirrors this.)
create or replace function public.chat_is_abusive(p text)
returns boolean language plpgsql immutable as $$
declare
  t text := translate(lower(p), '’‘', '''''');  -- curly apostrophes (iPhone keyboards) read as '
  m text;
begin
  loop
    m := substring(t from '(?:^|[^a-z0-9@$!*])([a-z0-9@$!*](?:[.\-_* ][a-z0-9@$!*]){2,})(?:$|[^a-z0-9@$!*.\-_])');
    exit when m is null;
    t := replace(t, m, regexp_replace(m, '[.\-_* ]', '', 'g'));
  end loop;
  t := translate(t, '013457@$!', 'oieastasi');
  t := regexp_replace(t, '\*', '', 'g');
  t := regexp_replace(t, '([a-z])\1{2,}', '\1', 'g');
  return t ~ '\m(f+u+c*k+\w*|fck\w*|fuk\w*|motherf\w*|sh+i+t+(s|ty|ting|head|show|bag)?|bullshit|b+i+t+c+h+(es|y|ing)?|bastard\w*|a+s+s+h+o+l+e+\w*|dick(head)?s?|cunt\w*|whore\w*|slut\w*|twat\w*|stfu|gtfo|wtf)\M'
      or t ~ '\m(junkie|junky|crackhead|crack\s*head|tweaker|pillhead|druggie|drunkard|dope\s*fiend)s?\M'
      or t ~ '\m(you(''| a)?re|your|ur|you|such an?)\s+(a\s+|an\s+|so\s+|such\s+a\s+)?(worthless|pathetic|loser|idiot|stupid|moron|disgusting|useless|failure|disgrace|liar|embarrassment|psycho|retard\w*|trash|garbage)\M'
      or t ~ '\m(i(''| a)?ll|i will|i''m going to|im going to|gonna|going to)\s+((kill|hurt|punch|slap|destroy|end)\s+(you|u|him|her|them)\M|hit\s+(you|u|him|her|them)\M(?!\s+up\M)|beat\s+(you|u|him|her|them)\M(?!\s+(home|there|to\s+it)\M))'
      or t ~ '\m(kill|hurt) (yourself|urself)\M|\mkys\M|\mwatch your back\M'
      or t ~ '\m(shut up|shut your mouth|nobody (cares|loves you|wants you)|no one (cares|loves you|wants you)|i hate you|go to hell|drop dead|you disgust me|you make me sick)\M';
end $$;

-- 30) The respect filter read every "!" as the letter i (as in "sh!t"), so "I'll kill you!", "Kill yourself!" and
--     "you're worthless!" no longer ended the word and got through. @, $ and ! now read as letters only inside a
--     word. Other apostrophe-like characters (´ ʼ ` ′ ＇ besides ’ ‘) and no-break spaces are read as ' and a space.
--     Order: lower case, apostrophes, spaces, joining spaced-out letters (as before), digits, then @ $ !, then the
--     rest as before. The section 29 exemptions are narrower: "hit <someone> up" is
--     exempt only when "up" ends the clause or a contact or time word follows (later, tomorrow, tonight, when,
--     after, soon, sometime, on, at, with), so "hit you up the side of the head" is a threat again; "beat <someone>
--     there" is no longer exempt ("home" and "to it" still are). (src/lib/moderation.ts mirrors this.)
create or replace function public.chat_is_abusive(p text)
returns boolean language plpgsql immutable as $$
declare
  t text;
  m text;
begin
  -- 1-3: lower case; apostrophe-likes (’ ‘ ´ ʼ ` ′ ＇) read as '; no-break and figure spaces read as a space.
  t := lower(p);
  t := translate(t, E'\u2019\u2018\u00b4\u02bc\u0060\u2032\uff07', repeat('''', 7));
  t := translate(t, E'\u00a0\u2007\u202f', '   ');
  loop
    m := substring(t from '(?:^|[^a-z0-9@$!*])([a-z0-9@$!*](?:[.\-_* ][a-z0-9@$!*]){2,})(?:$|[^a-z0-9@$!*.\-_])');
    exit when m is null;
    t := replace(t, m, regexp_replace(m, '[.\-_* ]', '', 'g'));
  end loop;
  -- 4: digits as letters.
  t := translate(t, '013457', 'oieast');
  -- 5: @ $ ! as letters only inside a word (a letter follows, after any more of them): "sh!t", "$hit", "@sshole".
  --    A trailing or standalone one stays, so "I'll kill you!" still ends the word.
  t := regexp_replace(t, '@(?=[@$!]*[a-z])', 'a', 'g');
  t := regexp_replace(t, '\$(?=[@$!]*[a-z])', 's', 'g');
  t := regexp_replace(t, '!(?=[@$!]*[a-z])', 'i', 'g');
  t := regexp_replace(t, '\*', '', 'g');
  t := regexp_replace(t, '([a-z])\1{2,}', '\1', 'g');
  return t ~ '\m(f+u+c*k+\w*|fck\w*|fuk\w*|motherf\w*|sh+i+t+(s|ty|ting|head|show|bag)?|bullshit|b+i+t+c+h+(es|y|ing)?|bastard\w*|a+s+s+h+o+l+e+\w*|dick(head)?s?|cunt\w*|whore\w*|slut\w*|twat\w*|stfu|gtfo|wtf)\M'
      or t ~ '\m(junkie|junky|crackhead|crack\s*head|tweaker|pillhead|druggie|drunkard|dope\s*fiend)s?\M'
      or t ~ '\m(you(''| a)?re|your|ur|you|such an?)\s+(a\s+|an\s+|so\s+|such\s+a\s+)?(worthless|pathetic|loser|idiot|stupid|moron|disgusting|useless|failure|disgrace|liar|embarrassment|psycho|retard\w*|trash|garbage)\M'
      or t ~ '\m(i(''| a)?ll|i will|i''m going to|im going to|gonna|going to)\s+((kill|hurt|punch|slap|destroy|end)\s+(you|u|him|her|them)\M|hit\s+(you|u|him|her|them)\M(?!\s+up(\s+(later|tomorrow|tonight|when|after|soon|sometime|on|at|with)\M|\s*[.,!?;:]|\s*$))|beat\s+(you|u|him|her|them)\M(?!\s+(home|to\s+it)\M))'
      or t ~ '\m(kill|hurt) (yourself|urself)\M|\mkys\M|\mwatch your back\M'
      or t ~ '\m(shut up|shut your mouth|nobody (cares|loves you|wants you)|no one (cares|loves you|wants you)|i hate you|go to hell|drop dead|you disgust me|you make me sick)\M';
end $$;

-- 31) Respect filter: no back-reference. Collapsing letter runs with '([a-z])\1{2,}' backtracks badly on crafted
--     input (repeat('ab', 2000) took ~80 s inside the chat insert trigger), so it is now 26 linear passes, one per
--     letter, with the same results. The join of spaced-out letters and every other pattern stay linear in practice
--     on 4000-character crafted input (measured: each well under 100 ms).
--     "Hit you up" is friendly unless a violent tail follows it (up the side, against, so bad/hard, good, in the
--     face/head/mouth): "I'll hit you up this weekend / in a bit / tmrw / by text" are everyday messages.
--     Normalisation order (the client mirrors it): NFKC + lower; strip invisibles; apostrophes; spaces collapse;
--     join spaced letters; @ $ ! inside words; digits; drop "*" and collapse letter runs.
create or replace function public.chat_is_abusive(p text)
returns boolean language plpgsql immutable as $$
declare
  t text;
  m text;
  c text;
begin
  -- 1: compatibility forms read as plain ones (fullwidth "ｋｉｌｌ", ligatures, superscript digits), then lower case.
  t := lower(normalize(p, NFKC));
  -- 2: invisible characters go: zero-width space / non-joiner / joiner, word joiner, byte-order mark, soft hyphen.
  t := translate(t, E'\u200b\u200c\u200d\u2060\ufeff\u00ad', '');
  -- 3: apostrophe-likes (’ ‘ ´ ʼ ` ′ ＇) read as '. NFKC has already turned ´ into a space and a combining acute
  --    (U+0301) and ＇ into ', so that pair is mapped too.
  t := replace(t, E' \u0301', '''');
  t := translate(t, E'\u2019\u2018\u00b4\u02bc\u0060\u2032\uff07', repeat('''', 7));
  -- 4: no-break, figure and narrow no-break spaces read as a space; then every run of space, tab, newline, carriage
  --    return, form feed or vertical tab reads as one plain space ("kill  yourself", "kill\nyourself").
  t := translate(t, E'\u00a0\u2007\u202f', '   ');
  t := regexp_replace(t, E'[ \t\n\r\f\x0b]+', ' ', 'g');
  -- 5: spaced-out letters join up ("k.i.l.l", "f u c k").
  loop
    m := substring(t from '(?:^|[^a-z0-9@$!*])([a-z0-9@$!*](?:[.\-_* ][a-z0-9@$!*]){2,})(?:$|[^a-z0-9@$!*.\-_])');
    exit when m is null;
    t := replace(t, m, regexp_replace(m, '[.\-_* ]', '', 'g'));
  end loop;
  -- 6: @ $ ! as letters only inside a word (a letter follows, after any more of them): "sh!t", "$hit", "@sshole".
  --    This runs before digits, so a digit after the symbol is not yet a letter: "I'll kill you!1" keeps its "!",
  --    which still ends the word.
  t := regexp_replace(t, '@(?=[@$!]*[a-z])', 'a', 'g');
  t := regexp_replace(t, '\$(?=[@$!]*[a-z])', 's', 'g');
  t := regexp_replace(t, '!(?=[@$!]*[a-z])', 'i', 'g');
  -- 7: digits as letters.
  t := translate(t, '013457', 'oieast');
  -- 8: "*" goes; then a run of three or more of one letter reads as one ("fuuuck"). One linear pass per letter: the
  --    old back-reference '([a-z])\1{2,}' sent the regex engine into backtracking (a 4000-character "abab..." took ~80 s).
  t := replace(t, '*', '');
  foreach c in array regexp_split_to_array('abcdefghijklmnopqrstuvwxyz', '') loop
    t := regexp_replace(t, c || '{3,}', c, 'g');
  end loop;
  return t ~ '\m(f+u+c*k+\w*|fck\w*|fuk\w*|motherf\w*|sh+i+t+(s|ty|ting|head|show|bag)?|bullshit|b+i+t+c+h+(es|y|ing)?|bastard\w*|a+s+s+h+o+l+e+\w*|dick(head)?s?|cunt\w*|whore\w*|slut\w*|twat\w*|stfu|gtfo|wtf)\M'
      or t ~ '\m(junkie|junky|crackhead|crack\s*head|tweaker|pillhead|druggie|drunkard|dope\s*fiend)s?\M'
      or t ~ '\m(you(''| a)?re|your|ur|you|such an?)\s+(a\s+|an\s+|so\s+|such\s+a\s+)?(worthless|pathetic|loser|idiot|stupid|moron|disgusting|useless|failure|disgrace|liar|embarrassment|psycho|retard\w*|trash|garbage)\M'
      or t ~ '\m(i(''| a)?ll|i will|i''m going to|im going to|gonna|going to)\s+((kill|hurt|punch|slap|destroy|end)\s+(you|u|him|her|them)\M|hit\s+(you|u|him|her|them)\M(?!\s+up\M(?!\s+(side|the\s+side|against|so\s+(bad|hard)|good|in\s+the\s+(face|head|mouth))\M))|beat\s+(you|u|him|her|them)\M(?!\s+(home|to\s+it)\M))'
      or t ~ '\m(kill|hurt) (yourself|urself)\M|\mkys\M|\mwatch your back\M'
      or t ~ '\m(shut up|shut your mouth|nobody (cares|loves you|wants you)|no one (cares|loves you|wants you)|i hate you|go to hell|drop dead|you disgust me|you make me sick)\M';
end $$;

-- 32) Respect filter, round two of normalisation and the narrow exemptions:
--     - Digits other than 1 read as letters before @ $ !, so "sh!7", "b!7ch", "you're $7up!d" block again; 1 still
--       reads as i only after them, so "I'll kill you!1" blocks and "Proud of you!1" passes.
--     - The @ $ ! lookaheads look at most 8 symbols ahead: "‼" x 3999 (NFKC "!!" each) took ~360 ms unbounded.
--     - A wider strip of invisible and format characters, and next-line, ogham, line and paragraph separators as space.
--     - A spaced-out word may end with a mark ("f.u.c.k. you", "k y s!"); "A.S.A.P." and "F.Y.I." stay ordinary.
--     - "Hit you up" also blocks before -side, the head/face, (real/really) bad/badly/hard, till/until, "and hurt...",
--       in your/his/... face; "hit you with" is friendly only before an everyday thing ("the address", "a text").
--     - "your trash / garbage / embarrassment" are ordinary ("take your trash out"); "you're trash" still blocks.
create or replace function public.chat_is_abusive(p text)
returns boolean language plpgsql immutable as $$
declare
  t text;
  m text;
  c text;
begin
  -- 1: compatibility forms read as plain ones (fullwidth "ｋｉｌｌ", ligatures, superscript digits), then lower case.
  t := lower(normalize(p, NFKC));
  -- 2: invisible and format characters go (soft hyphen, combining grapheme joiner, zero-width and direction marks,
  --    word joiner and invisible operators, Hangul fillers, variation selectors, byte-order mark, tag characters).
  t := regexp_replace(t, E'[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\U000e0000-\U000e0fff]', '', 'g');
  -- 3: apostrophe-likes (’ ‘ ´ ʼ ` ′ ＇) read as '. NFKC has already turned ´ into a space and a combining acute
  --    (U+0301) and ＇ into ', so that pair is mapped too.
  t := replace(t, E' \u0301', '''');
  t := translate(t, E'\u2019\u2018\u00b4\u02bc\u0060\u2032\uff07', repeat('''', 7));
  -- 4: no-break, figure and narrow no-break spaces read as a space; then every run of space, tab, newline, carriage
  --    return, form feed, vertical tab, next line, ogham space, line or paragraph separator reads as one plain space.
  t := translate(t, E'\u00a0\u2007\u202f', '   ');
  t := regexp_replace(t, E'[ \t\n\r\f\x0b\u0085\u1680\u2028\u2029]+', ' ', 'g');
  -- 5: spaced-out letters join up ("k.i.l.l", "f u c k"), also before a closing mark: "f.u.c.k.", "k y s!", "f u c k!!".
  --    A run of @ $ ! * counts as closing only when no letter or digit follows it ("a b c!d" stays apart). One closing
  --    . - _ * goes with the joined word, so "k.i.l.l. yourself" reads "kill yourself".
  loop
    m := substring(t from '(?:^|[^a-z0-9@$!*])([a-z0-9@$!*](?:[.\-_* ][a-z0-9@$!*]){2,}[.\-_*]?)(?:$|[^a-z0-9@$!*]|[@$!*]+(?:$|[^a-z0-9@$!*]))');
    exit when m is null;
    t := replace(t, m, regexp_replace(m, '[.\-_* ]', '', 'g'));
  end loop;
  -- 6: digits other than 1 read as letters first, so a symbol before one still sits inside a word ("sh!7", "b!7ch").
  t := translate(t, '03457', 'oeast');
  -- 7: @ $ ! as letters only inside a word (a letter follows within the next 8 symbols): "sh!t", "$hit", "@sshole".
  --    The bound keeps a long run of them linear. 1 reads as i only after this, so "I'll kill you!1" keeps its "!",
  --    which still ends the word, and "Proud of you!1" stays ordinary.
  t := regexp_replace(t, '@(?=[@$!]{0,8}[a-z])', 'a', 'g');
  t := regexp_replace(t, '\$(?=[@$!]{0,8}[a-z])', 's', 'g');
  t := regexp_replace(t, '!(?=[@$!]{0,8}[a-z])', 'i', 'g');
  t := translate(t, '1', 'i');
  -- 8: "*" goes; then a run of three or more of one letter reads as one ("fuuuck"). One linear pass per letter: the
  --    old back-reference '([a-z])\1{2,}' sent the regex engine into backtracking (a 4000-character "abab..." took ~80 s).
  t := replace(t, '*', '');
  foreach c in array regexp_split_to_array('abcdefghijklmnopqrstuvwxyz', '') loop
    t := regexp_replace(t, c || '{3,}', c, 'g');
  end loop;
  return t ~ '\m(f+u+c*k+\w*|fck\w*|fuk\w*|motherf\w*|sh+i+t+(s|ty|ting|head|show|bag)?|bullshit|b+i+t+c+h+(es|y|ing)?|bastard\w*|a+s+s+h+o+l+e+\w*|dick(head)?s?|cunt\w*|whore\w*|slut\w*|twat\w*|stfu|gtfo|wtf)\M'
      or t ~ '\m(junkie|junky|crackhead|crack\s*head|tweaker|pillhead|druggie|drunkard|dope\s*fiend)s?\M'
      or t ~ '\m(you(''| a)?re|you|such an?)\s+(a\s+|an\s+|so\s+|such\s+a\s+)?(worthless|pathetic|loser|idiot|stupid|moron|disgusting|useless|failure|disgrace|liar|embarrassment|psycho|retard\w*|trash|garbage)\M'
      or t ~ '\m(your|ur)\s+(a\s+|an\s+|so\s+|such\s+a\s+)?(worthless|pathetic|loser|idiot|stupid|moron|disgusting|useless|failure|disgrace|liar|psycho|retard\w*)\M'
      or t ~ '\m(i(''| a)?ll|i will|i''m going to|im going to|gonna|going to)\s+((kill|hurt|punch|slap|destroy|end)\s+(you|u|him|her|them)\M|hit\s+(you|u|him|her|them)\M(?!\s+up\M(?!\s*-?\s*side\M|\s+(the\s+(side|head|face)|against|((so|real|really)\s+)?(bad|badly|hard)|till|until|and\s+(hurt|kill|beat|punch|slap)|in\s+(the|your|ur|his|her|their)\s+(face|head|mouth)|good)\M)|\s+with\s+(the|my|this|that|some|a|an)\s+(address|info|details|news|update|link|reminder|list|plan|number|time|times|schedule|question|questions|idea|ideas|text|call|email|pics|photos)\M)|beat\s+(you|u|him|her|them)\M(?!\s+(home|to\s+it)\M))'
      or t ~ '\m(kill|hurt) (yourself|urself)\M|\mkys\M|\mwatch your back\M'
      or t ~ '\m(shut up|shut your mouth|nobody (cares|loves you|wants you)|no one (cares|loves you|wants you)|i hate you|go to hell|drop dead|you disgust me|you make me sick)\M';
end $$;

-- 33) Respect filter, round three: let reports of danger and caring messages through.
--     - An urgent care message from a family member (SOS "Message lead") skips the filter; the crisis team must
--       hear "he's drunk and says he's going to hurt them".
--     - Threats: "gonna" / "going to" with no subject block only against you/u; him/her/them block only after a
--       first-person subject (i'll, i will, i'm/im/i am going to, i'm/im/i am gonna), so "she's going to end them"
--       is a report, not a threat.
--     - "Hit you up till/until" blocks only before a harm ("till you bleed"), "and kill/beat..." only before a person.
--     - "Hurt/kill yourself" passes right after don't / did you / not to / careful / if you / want to / wanna.
--     - "such a/an" is no longer a subject ("I feel like such a failure"); "you're such an idiot" still blocks.
--     - "your/ur" blocks before an insulting adjective, or before a noun only after a/an/so/such a ("your a liar").
--     - "I hate you have to / you're hurting / you had to" is empathy; "drop dead gorgeous"; "Hell's Kitchen";
--       "no one cares more about you"; "watch your back" only to open a sentence or after "better".
--     - "you trash/garbage" before an object is a verb ("Can you trash the boxes?"); "dick" only aimed at a person
--       ("Uncle Dick", "Dick's" pass; "you're a dick", "dickhead" block).
--     - Both message guards refuse text over 4000 characters before the filter runs (a 48k message took ~2 s in it).
create or replace function public.chat_is_abusive(p text)
returns boolean language plpgsql immutable as $$
declare
  t text;
  m text;
  c text;
begin
  -- 1: compatibility forms read as plain ones (fullwidth "ｋｉｌｌ", ligatures, superscript digits), then lower case.
  t := lower(normalize(p, NFKC));
  -- 2: invisible and format characters go (soft hyphen, combining grapheme joiner, zero-width and direction marks,
  --    word joiner and invisible operators, Hangul fillers, variation selectors, byte-order mark, tag characters).
  t := regexp_replace(t, E'[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\U000e0000-\U000e0fff]', '', 'g');
  -- 3: apostrophe-likes (’ ‘ ´ ʼ ` ′ ＇) read as '. NFKC has already turned ´ into a space and a combining acute
  --    (U+0301) and ＇ into ', so that pair is mapped too.
  t := replace(t, E' \u0301', '''');
  t := translate(t, E'\u2019\u2018\u00b4\u02bc\u0060\u2032\uff07', repeat('''', 7));
  -- 4: no-break, figure and narrow no-break spaces read as a space; then every run of space, tab, newline, carriage
  --    return, form feed, vertical tab, next line, ogham space, line or paragraph separator reads as one plain space.
  t := translate(t, E'\u00a0\u2007\u202f', '   ');
  t := regexp_replace(t, E'[ \t\n\r\f\x0b\u0085\u1680\u2028\u2029]+', ' ', 'g');
  -- 5: spaced-out letters join up ("k.i.l.l", "f u c k"), also before a closing mark: "f.u.c.k.", "k y s!", "f u c k!!".
  --    A run of @ $ ! * counts as closing only when no letter or digit follows it ("a b c!d" stays apart). One closing
  --    . - _ * goes with the joined word, so "k.i.l.l. yourself" reads "kill yourself".
  loop
    m := substring(t from '(?:^|[^a-z0-9@$!*])([a-z0-9@$!*](?:[.\-_* ][a-z0-9@$!*]){2,}[.\-_*]?)(?:$|[^a-z0-9@$!*]|[@$!*]+(?:$|[^a-z0-9@$!*]))');
    exit when m is null;
    t := replace(t, m, regexp_replace(m, '[.\-_* ]', '', 'g'));
  end loop;
  -- 6: digits other than 1 read as letters first, so a symbol before one still sits inside a word ("sh!7", "b!7ch").
  t := translate(t, '03457', 'oeast');
  -- 7: @ $ ! as letters only inside a word (a letter follows within the next 8 symbols): "sh!t", "$hit", "@sshole".
  --    The bound keeps a long run of them linear. 1 reads as i only after this, so "I'll kill you!1" keeps its "!",
  --    which still ends the word, and "Proud of you!1" stays ordinary.
  t := regexp_replace(t, '@(?=[@$!]{0,8}[a-z])', 'a', 'g');
  t := regexp_replace(t, '\$(?=[@$!]{0,8}[a-z])', 's', 'g');
  t := regexp_replace(t, '!(?=[@$!]{0,8}[a-z])', 'i', 'g');
  t := translate(t, '1', 'i');
  -- 8: "*" goes; then a run of three or more of one letter reads as one ("fuuuck"). One linear pass per letter: the
  --    old back-reference '([a-z])\1{2,}' sent the regex engine into backtracking (a 4000-character "abab..." took ~80 s).
  t := replace(t, '*', '');
  foreach c in array regexp_split_to_array('abcdefghijklmnopqrstuvwxyz', '') loop
    t := regexp_replace(t, c || '{3,}', c, 'g');
  end loop;
  return t ~ '\m(f+u+c*k+\w*|fck\w*|fuk\w*|motherf\w*|sh+i+t+(s|ty|ting|head|show|bag)?|bullshit|b+i+t+c+h+(es|y|ing)?|bastard\w*|a+s+s+h+o+l+e+\w*|dickhead\w*|cunt\w*|whore\w*|slut\w*|twat\w*|stfu|gtfo|wtf)\M'
      or t ~ '\m((you(''| a)?re|you|your|ur)\s+(an?\s+|such\s+an?\s+|so\s+)?|(such|what|be|being)\s+an?\s+)((total|real|big|huge|complete)\s+)?dicks?\M'
      or t ~ '\m(junkie|junky|crackhead|crack\s*head|tweaker|pillhead|druggie|drunkard|dope\s*fiend)s?\M'
      or t ~ '\m(you(''| a)?re|you)\s+(an?\s+|so\s+|such\s+an?\s+)?((worthless|pathetic|loser|idiot|stupid|moron|disgusting|useless|failure|disgrace|liar|embarrassment|psycho|retard\w*)\M|(trash|garbage)\M(?!\s+(the|it|that|those|this|these|my|our|them|all|your|talk\w*)\M))'
      or t ~ '\m(your|ur)\s+((so\s+|such\s+an?\s+|an?\s+)?(worthless|pathetic|stupid|useless|disgusting)|(an?|so|such\s+an?)\s+(loser|idiot|moron|failure|disgrace|liar|embarrassment|psycho|retard\w*|trash|garbage))\M'
      or t ~ '\m(i(''| a)?ll|i will|i''m going to|im going to|i am going to|i''m gonna|im gonna|i am gonna)\s+((kill|hurt|punch|slap|destroy|end)\s+(you|u|him|her|them)\M|hit\s+(you|u|him|her|them)\M(?!\s+up\M(?!\s*-?\s*side\M|\s+(the\s+(side|head|face)|against|((so|real|really)\s+)?(bad|badly|hard)|(till|until)\s+(you|u|he|she|they)\s+((bleed|cry|scream|beg|die)s?|pass(es)?\s+out|can''?t\s+(walk|breathe|move))|and\s+(hurt|kill|beat|punch|slap)\s+(you|u|him|her|them)|in\s+(the|your|ur|his|her|their)\s+(face|head|mouth)|good)\M)|\s+with\s+(the|my|this|that|some|a|an)\s+(address|info|details|news|update|link|reminder|list|plan|number|time|times|schedule|question|questions|idea|ideas|text|call|email|pics|photos)\M)|beat\s+(you|u|him|her|them)\M(?!\s+(home|to\s+it)\M))|\m(gonna|going to)\s+((kill|hurt|punch|slap|destroy|end)\s+(you|u)\M|hit\s+(you|u)\M(?!\s+up\M(?!\s*-?\s*side\M|\s+(the\s+(side|head|face)|against|((so|real|really)\s+)?(bad|badly|hard)|(till|until)\s+(you|u|he|she|they)\s+((bleed|cry|scream|beg|die)s?|pass(es)?\s+out|can''?t\s+(walk|breathe|move))|and\s+(hurt|kill|beat|punch|slap)\s+(you|u|him|her|them)|in\s+(the|your|ur|his|her|their)\s+(face|head|mouth)|good)\M)|\s+with\s+(the|my|this|that|some|a|an)\s+(address|info|details|news|update|link|reminder|list|plan|number|time|times|schedule|question|questions|idea|ideas|text|call|email|pics|photos)\M)|beat\s+(you|u)\M(?!\s+(home|to\s+it)\M))'
      or t ~ '(?<!\m(don''t|dont|do not|didn''t|didnt|did you|did u|not to|careful,?|if you|if u|want to|wanna|wants to|wanted to) )\m(kill|hurt) (yourself|urself)\M|\mkys\M|(^|[.!?;:] ?)watch your back\M(?! (lifting|carrying|bending|when|while)\M)|\mbetter watch your back\M'
      or t ~ '\m(shut up|shut your mouth|(nobody|no one) (loves you|wants you)|(nobody|no one) cares(?! (more|as much|about you (more|as much))\M)|i hate you(?!''re| (have|had|has|are|were|feel|felt|went|got|need|lost|can''t|cant)\M)|go to hell(?!''s\M| kitchen\M)|drop dead(?! (gorgeous|beautiful|handsome|funny|sexy)\M)|you disgust me|you make me sick)\M';
end $$;

create or replace function public.guard_care_message()
returns trigger language plpgsql as $$
begin
  -- Over the 4000-character limit: refuse before the filter runs, with the check constraint's own error.
  if char_length(new.text) > 4000 then
    raise exception using errcode = 'check_violation', table = 'care_messages', constraint = 'care_messages_text_check',
      message = 'new row for relation "care_messages" violates check constraint "care_messages_text_check"';
  end if;
  -- Only families can mark a message urgent.
  if new.sender_staff_id is not null then new.urgent := false; end if;
  -- An urgent message from a family member to the practice (SOS "Message lead") always gets through: a family
  -- reporting danger quotes it. Every other message goes through the filter.
  if not (new.urgent and new.sender_member_id is not null and new.sender_staff_id is null) and chat_is_abusive(new.text) then
    raise exception 'blocked by the family respect filter';
  end if;
  new.at := now();
  return new;
end $$;

create or replace function public.guard_chat_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare so uuid;
begin
  -- Over the 4000-character limit: refuse before the filter runs, with the check constraint's own error.
  if char_length(new.text) > 4000 then
    raise exception using errcode = 'check_violation', table = 'chat_messages', constraint = 'chat_messages_text_check',
      message = 'new row for relation "chat_messages" violates check constraint "chat_messages_text_check"';
  end if;
  if new.kind not in ('message', 'pause', 'win') then raise exception 'unknown message kind'; end if;
  if new.sender_staff_id is not null then
    -- A professional posting as themselves, in a family that shares chat with their practice.
    select org_id into so from org_staff where id = new.sender_staff_id and user_id = auth.uid() and status = 'active';
    if so is null then raise exception 'you can only post as yourself'; end if;
    if not exists (select 1 from family_links l where l.family_id = new.family_id and l.org_id = so and l.status = 'active'
                   and (l.expires_at is null or l.expires_at > now()) and scope_on(l.scopes, 'chat')) then
      raise exception 'this family has not shared chat with your practice';
    end if;
    new.org_id := so;
    new.member_id := null;
    new.kind := 'message';
  elsif new.member_id is null then
    if new.kind <> 'pause' then raise exception 'system messages are pause notices only'; end if;
    if my_member_id(new.family_id) is null then raise exception 'you can only post in your own family'; end if;
    new.org_id := null;
  elsif new.member_id <> my_member_id(new.family_id) then
    raise exception 'you can only post as yourself';
  else
    new.org_id := null;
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

-- 34) Respect filter redesign.
--     The server now blocks only clear-cut abuse; context-dependent phrases are warnings in the app ("send anyway").
--     - Kept: profanity, "dick" aimed at a person (not "Thank you Dick!"), drug slurs, the two insult lines (retarded
--       now blocks after your/ur), a narrow direct threat to the reader (I'll / I'm going to / we're gonna, or a
--       clause-opening gonna, then kill/hurt/stab/... you), "kys", and "kill yourself" as an order.
--     - Dropped (client warns): third-person threats, every hit-you-up rule, "beat you" without a harm phrase,
--       "watch your back", "hurt yourself", and the contempt line (shut up, i hate you, go to hell, drop dead, ...).
--     - chat_is_abusive reads at most 4000 characters, and PUBLIC / anon can no longer call it through the API.
--     - A family member's message to a crisis-line organisation skips the filter, like an urgent one: a family quoting
--       a threat in the 24-hour crisis conversation must get through.
create or replace function public.chat_is_abusive(p text)
returns boolean language plpgsql immutable as $$
declare
  t text;
  m text;
  c text;
begin
  -- 0: only the first 4000 characters are read (the message limit), so a huge argument can't run long.
  if char_length(p) > 4000 then p := left(p, 4000); end if;
  -- 1: compatibility forms read as plain ones (fullwidth "ｋｉｌｌ", ligatures, superscript digits), then lower case.
  t := lower(normalize(p, NFKC));
  -- 2: invisible and format characters go (soft hyphen, combining grapheme joiner, zero-width and direction marks,
  --    word joiner and invisible operators, Hangul fillers, variation selectors, byte-order mark, tag characters).
  t := regexp_replace(t, E'[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\U000e0000-\U000e0fff]', '', 'g');
  -- 3: apostrophe-likes (’ ‘ ´ ʼ ` ′ ＇) read as '. NFKC has already turned ´ into a space and a combining acute
  --    (U+0301) and ＇ into ', so that pair is mapped too.
  t := replace(t, E' \u0301', '''');
  t := translate(t, E'\u2019\u2018\u00b4\u02bc\u0060\u2032\uff07', repeat('''', 7));
  -- 4: no-break, figure and narrow no-break spaces read as a space; then every run of space, tab, newline, carriage
  --    return, form feed, vertical tab, next line, ogham space, line or paragraph separator reads as one plain space.
  t := translate(t, E'\u00a0\u2007\u202f', '   ');
  t := regexp_replace(t, E'[ \t\n\r\f\x0b\u0085\u1680\u2028\u2029]+', ' ', 'g');
  -- 5: spaced-out letters join up ("k.i.l.l", "f u c k"), also before a closing mark: "f.u.c.k.", "k y s!", "f u c k!!".
  --    A run of @ $ ! * counts as closing only when no letter or digit follows it ("a b c!d" stays apart). One closing
  --    . - _ * goes with the joined word, so "k.i.l.l. yourself" reads "kill yourself".
  loop
    m := substring(t from '(?:^|[^a-z0-9@$!*])([a-z0-9@$!*](?:[.\-_* ][a-z0-9@$!*]){2,}[.\-_*]?)(?:$|[^a-z0-9@$!*]|[@$!*]+(?:$|[^a-z0-9@$!*]))');
    exit when m is null;
    t := replace(t, m, regexp_replace(m, '[.\-_* ]', '', 'g'));
  end loop;
  -- 6: digits other than 1 read as letters first, so a symbol before one still sits inside a word ("sh!7", "b!7ch").
  t := translate(t, '03457', 'oeast');
  -- 7: @ $ ! as letters only inside a word (a letter follows within the next 8 symbols): "sh!t", "$hit", "@sshole".
  --    The bound keeps a long run of them linear. 1 reads as i only after this, so "I'll kill you!1" keeps its "!",
  --    which still ends the word, and "Proud of you!1" stays ordinary.
  t := regexp_replace(t, '@(?=[@$!]{0,8}[a-z])', 'a', 'g');
  t := regexp_replace(t, '\$(?=[@$!]{0,8}[a-z])', 's', 'g');
  t := regexp_replace(t, '!(?=[@$!]{0,8}[a-z])', 'i', 'g');
  t := translate(t, '1', 'i');
  -- 8: "*" goes; then a run of three or more of one letter reads as one ("fuuuck"). One linear pass per letter: the
  --    old back-reference '([a-z])\1{2,}' sent the regex engine into backtracking (a 4000-character "abab..." took ~80 s).
  t := replace(t, '*', '');
  foreach c in array regexp_split_to_array('abcdefghijklmnopqrstuvwxyz', '') loop
    t := regexp_replace(t, c || '{3,}', c, 'g');
  end loop;
  return t ~ '\m(f+u+c*k+\w*|fck\w*|fuk\w*|motherf\w*|sh+i+t+(s|ty|ting|head|show|bag)?|bullshit|b+i+t+c+h+(es|y|ing)?|bastard\w*|a+s+s+h+o+l+e+\w*|dickhead\w*|cunt\w*|whore\w*|slut\w*|twat\w*|stfu|gtfo|wtf)\M'
      or t ~ '(\m(you(''| a)?re|your|ur)\s+(an?\s+|such\s+an?\s+|so\s+)?|(?<!\m(thank|thanks|love|miss|see|hug) )\myou\s+(an?\s+|such\s+an?\s+|so\s+)?|\m(such|what|be|being)\s+an?\s+)((total|real|big|huge|complete)\s+)?dicks?\M'
      or t ~ '\m(junkie|junky|crackhead|crack\s*head|tweaker|pillhead|druggie|drunkard|dope\s*fiend)s?\M'
      or t ~ '\m(you(''| a)?re|you)\s+(an?\s+|so\s+|such\s+an?\s+)?((worthless|pathetic|loser|idiot|stupid|moron|disgusting|useless|failure|disgrace|liar|embarrassment|psycho|retard\w*)\M|(trash|garbage)\M(?!\s+(the|it|that|those|this|these|my|our|them|all|your|talk\w*)\M))'
      or t ~ '\m(your|ur)\s+((so\s+|such\s+an?\s+|an?\s+)?(worthless|pathetic|stupid|useless|disgusting|retard\w*)|(an?|so|such\s+an?)\s+(loser|idiot|moron|failure|disgrace|liar|embarrassment|psycho|trash|garbage))\M'
      or t ~ '\m(i(''| a)?ll|i will|we''ll|we will)(\s+(really|seriously|literally|just|totally|actually|definitely|honestly|so|gonna?))?\s+((kill|hurt|punch|slap|stab|strangle|choke|murder|end|destroy)\s+(you(\s+all)?|u|y''all|ya)\M|shoot\s+(you(\s+all)?|u|y''all|ya)\M(?!\s+(a|an|the|some|my|this|that|over|back)\M)|beat\s+the\s+(crap|hell|shit|life)\s+out\s+of\s+(you(\s+all)?|u|y''all|ya)\M)|\m(i''m|im|i am|we''re|we are)(\s+(really|seriously|literally|just|totally|actually|definitely|honestly|so|gonna?))?\s+(going to|gonna)\s+((kill|hurt|punch|slap|stab|strangle|choke|murder|end|destroy)\s+(you(\s+all)?|u|y''all|ya)\M|shoot\s+(you(\s+all)?|u|y''all|ya)\M(?!\s+(a|an|the|some|my|this|that|over|back)\M)|beat\s+the\s+(crap|hell|shit|life)\s+out\s+of\s+(you(\s+all)?|u|y''all|ya)\M)|(^|[.!?;:,]) ?(gonna|going to)\s+((kill|hurt|punch|slap|stab|strangle|choke|murder|end|destroy)\s+(you(\s+all)?|u|y''all|ya)\M|shoot\s+(you(\s+all)?|u|y''all|ya)\M(?!\s+(a|an|the|some|my|this|that|over|back)\M)|beat\s+the\s+(crap|hell|shit|life)\s+out\s+of\s+(you(\s+all)?|u|y''all|ya)\M)'
      or t ~ '\mkys\M|((^|[.!?;:,]) ?|\m(go|just|should|please|why don''t you|why dont you|why not) )kill (yourself|urself)\M';
end $$;

revoke all on function public.chat_is_abusive(text) from public, anon;
grant execute on function public.chat_is_abusive(text) to authenticated, service_role;

create or replace function public.guard_care_message()
returns trigger language plpgsql as $$
begin
  -- Over the 4000-character limit: refuse before the filter runs, with the check constraint's own error.
  if char_length(new.text) > 4000 then
    raise exception using errcode = 'check_violation', table = 'care_messages', constraint = 'care_messages_text_check',
      message = 'new row for relation "care_messages" violates check constraint "care_messages_text_check"';
  end if;
  -- Only families can mark a message urgent.
  if new.sender_staff_id is not null then new.urgent := false; end if;
  -- A family member's urgent message (SOS "Message lead"), or any message of theirs to a crisis-line organisation (the
  -- 24-hour crisis conversation), always gets through: a family reporting danger quotes it. Every other message goes
  -- through the filter. (The insert policy already requires an active link, which also lets the member read the org.)
  if not (new.sender_member_id is not null and new.sender_staff_id is null
          and (new.urgent or exists (select 1 from organizations o where o.id = new.org_id and o.is_crisis_line)))
     and chat_is_abusive(new.text) then
    raise exception 'blocked by the family respect filter';
  end if;
  new.at := now();
  return new;
end $$;

-- 35) Respect filter: the server stops judging threats.
--     - The server no longer judges threats: the direct-threat line is gone ("Drinking is going to kill you" is the
--       most common caring line in a recovery app). The app keeps warning on threats ("send anyway").
--     - "kys" / "kill yourself" as an order: not after don't / do not / never (+ just / go); a line break, or an emoji
--       or other symbol (not a quote mark) before it, counts as a clause start.
--     - Insults: not after make / call / said / think / believe / telling yourself ("One relapse doesn't make you a
--       failure", "I'm sorry I called you a liar", "Stop telling yourself you're worthless").
--     - "dick": bare "you dick" no longer blocks ("Proud of you Dick!", "Are you Dick's daughter?").
--     The normalisation (apart from the line-break mark), the 4000-character cap, the grants and both guards are as
--     in section 34.
create or replace function public.chat_is_abusive(p text)
returns boolean language plpgsql immutable as $$
declare
  t text;
  m text;
  c text;
begin
  -- 0: only the first 4000 characters are read (the message limit), so a huge argument can't run long.
  if char_length(p) > 4000 then p := left(p, 4000); end if;
  -- 1: compatibility forms read as plain ones (fullwidth "ｋｉｌｌ", ligatures, superscript digits), then lower case.
  t := lower(normalize(p, NFKC));
  -- 2: invisible and format characters go (soft hyphen, combining grapheme joiner, zero-width and direction marks,
  --    word joiner and invisible operators, Hangul fillers, variation selectors, byte-order mark, tag characters).
  t := regexp_replace(t, E'[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\U000e0000-\U000e0fff]', '', 'g');
  -- 3: apostrophe-likes (’ ‘ ´ ʼ ` ′ ＇) read as '. NFKC has already turned ´ into a space and a combining acute
  --    (U+0301) and ＇ into ', so that pair is mapped too.
  t := replace(t, E' \u0301', '''');
  t := translate(t, E'\u2019\u2018\u00b4\u02bc\u0060\u2032\uff07', repeat('''', 7));
  -- 4: no-break, figure and narrow no-break spaces read as a space; then a run of whitespace that holds a line break
  --    (newline, carriage return, next line, line or paragraph separator) reads as one newline, and any other run of
  --    space, tab, form feed, vertical tab or ogham space as one plain space. The newline marks a clause start for the
  --    "kill yourself" line; every other line reads it through \s or \m, as it read the space before.
  t := translate(t, E'\u00a0\u2007\u202f', '   ');
  t := regexp_replace(t, E'[ \t\f\x0b\u1680]*[\n\r\u0085\u2028\u2029][ \t\n\r\f\x0b\u0085\u1680\u2028\u2029]*', E'\n', 'g');
  t := regexp_replace(t, E'[ \t\f\x0b\u1680]+', ' ', 'g');
  -- 5: spaced-out letters join up ("k.i.l.l", "f u c k", one letter a line), also before a closing mark: "f.u.c.k.",
  --    "k y s!", "f u c k!!".
  --    A run of @ $ ! * counts as closing only when no letter or digit follows it ("a b c!d" stays apart). One closing
  --    . - _ * goes with the joined word, so "k.i.l.l. yourself" reads "kill yourself".
  loop
    m := substring(t from '(?:^|[^a-z0-9@$!*])([a-z0-9@$!*](?:[.\-_* \n][a-z0-9@$!*]){2,}[.\-_*]?)(?:$|[^a-z0-9@$!*]|[@$!*]+(?:$|[^a-z0-9@$!*]))');
    exit when m is null;
    t := replace(t, m, regexp_replace(m, '[.\-_* \n]', '', 'g'));
  end loop;
  -- 6: digits other than 1 read as letters first, so a symbol before one still sits inside a word ("sh!7", "b!7ch").
  t := translate(t, '03457', 'oeast');
  -- 7: @ $ ! as letters only inside a word (a letter follows within the next 8 symbols): "sh!t", "$hit", "@sshole".
  --    The bound keeps a long run of them linear. 1 reads as i only after this, so "I'll kill you!1" keeps its "!",
  --    which still ends the word, and "Proud of you!1" stays ordinary.
  t := regexp_replace(t, '@(?=[@$!]{0,8}[a-z])', 'a', 'g');
  t := regexp_replace(t, '\$(?=[@$!]{0,8}[a-z])', 's', 'g');
  t := regexp_replace(t, '!(?=[@$!]{0,8}[a-z])', 'i', 'g');
  t := translate(t, '1', 'i');
  -- 8: "*" goes; then a run of three or more of one letter reads as one ("fuuuck"). One linear pass per letter: the
  --    old back-reference '([a-z])\1{2,}' sent the regex engine into backtracking (a 4000-character "abab..." took ~80 s).
  t := replace(t, '*', '');
  foreach c in array regexp_split_to_array('abcdefghijklmnopqrstuvwxyz', '') loop
    t := regexp_replace(t, c || '{3,}', c, 'g');
  end loop;
  return t ~ '\m(f+u+c*k+\w*|fck\w*|fuk\w*|motherf\w*|sh+i+t+(s|ty|ting|head|show|bag)?|bullshit|b+i+t+c+h+(es|y|ing)?|bastard\w*|a+s+s+h+o+l+e+\w*|dickhead\w*|cunt\w*|whore\w*|slut\w*|twat\w*|stfu|gtfo|wtf)\M'
      or t ~ '(\myou(''|\s+a)?re\s+(an?\s+|such\s+an?\s+|so\s+)?|(you|your|ur)\s+(an?|such\s+an?)\s+|(such|what|be|being)\s+an?\s+)((total|real|big|huge|complete)\s+)?dicks?\M'
      or t ~ '\m(junkie|junky|crackhead|crack\s*head|tweaker|pillhead|druggie|drunkard|dope\s*fiend)s?\M'
      or t ~ '(?<!\m(make|makes|made|making|call|called|calling|said|say|says|think|thinks|thought|believe|believes|telling\s+yourself|tell\s+yourself)\s)\m(you(''|\s+a)?re|you)\s+(an?\s+|so\s+|such\s+an?\s+)?((worthless|pathetic|loser|idiot|stupid|moron|disgusting|useless|failure|disgrace|liar|embarrassment|psycho|retard\w*)\M|(trash|garbage)\M(?!\s+(the|it|that|those|this|these|my|our|them|all|your|talk\w*)\M))'
      or t ~ '(?<!\m(make|makes|made|making|call|called|calling|said|say|says|think|thinks|thought|believe|believes|telling\s+yourself|tell\s+yourself)\s)\m(your|ur)\s+((so\s+|such\s+an?\s+|an?\s+)?(worthless|pathetic|stupid|useless|disgusting|retard\w*)|(an?|so|such\s+an?)\s+(loser|idiot|moron|failure|disgrace|liar|embarrassment|psycho|trash|garbage))\M'
      or t ~ '\mkys\M|((^|[.!?;:,\n]|[^[:alnum:][:space:]''"“”«»„])\s?|\m(go|just|should|please|why\s+don''t\s+you|why\s+dont\s+you|why\s+not)\s)(?<!\m(don''t|dont|do\s+not|never)\s(just\s|go\s)?)kill\s+(yourself|urself)\M';
end $$;

-- 36) Respect filter: the server stops judging insults.
--     - The server no longer judges insults: both "you're a <insult>" lines are gone ("A relapse doesn't mean you're a
--       failure", "Who told you you're stupid?", "Did you trash everything in his room?"). The app keeps warning on
--       them. Aimed abuse with profanity or a slur still blocks through the lines that remain.
--     - "retard" / "retarded" moved from the insult lines to the slur line, so it still blocks ("ur retarded");
--       "retardant" passes.
--     - "dick" aimed at a person: you / your / ur and such / what / be / being must start a word ("Somewhat a dick
--       move", "Maybe a Dick's gift card" pass), and "dick's" (the shop) never counts ("Thank you a Dick's card").
--     - "kill yourself" as an order: not after don't / do not / never (+ just, go, or an emoji between them); not
--       after "you / u / we / they / i just" or "we / they / i should" (a description, not an order); a symbol
--       is a clause start only after a space or at the start, or before one ("Don't over-kill yourself" passes);
--       and "kill yourself laughing / with kindness / over / for / trying" are idioms and pass.
--     The normalisation, the 4000-character cap, the grants and both guards are as in section 35.
create or replace function public.chat_is_abusive(p text)
returns boolean language plpgsql immutable as $$
declare
  t text;
  m text;
  c text;
begin
  -- 0: only the first 4000 characters are read (the message limit), so a huge argument can't run long.
  if char_length(p) > 4000 then p := left(p, 4000); end if;
  -- 1: compatibility forms read as plain ones (fullwidth "ｋｉｌｌ", ligatures, superscript digits), then lower case.
  t := lower(normalize(p, NFKC));
  -- 2: invisible and format characters go (soft hyphen, combining grapheme joiner, zero-width and direction marks,
  --    word joiner and invisible operators, Hangul fillers, variation selectors, byte-order mark, tag characters).
  t := regexp_replace(t, E'[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\U000e0000-\U000e0fff]', '', 'g');
  -- 3: apostrophe-likes (’ ‘ ´ ʼ ` ′ ＇) read as '. NFKC has already turned ´ into a space and a combining acute
  --    (U+0301) and ＇ into ', so that pair is mapped too.
  t := replace(t, E' \u0301', '''');
  t := translate(t, E'\u2019\u2018\u00b4\u02bc\u0060\u2032\uff07', repeat('''', 7));
  -- 4: no-break, figure and narrow no-break spaces read as a space; then a run of whitespace that holds a line break
  --    (newline, carriage return, next line, line or paragraph separator) reads as one newline, and any other run of
  --    space, tab, form feed, vertical tab or ogham space as one plain space. The newline marks a clause start for the
  --    "kill yourself" line; every other line reads it through \s or \m, as it read the space before.
  t := translate(t, E'\u00a0\u2007\u202f', '   ');
  t := regexp_replace(t, E'[ \t\f\x0b\u1680]*[\n\r\u0085\u2028\u2029][ \t\n\r\f\x0b\u0085\u1680\u2028\u2029]*', E'\n', 'g');
  t := regexp_replace(t, E'[ \t\f\x0b\u1680]+', ' ', 'g');
  -- 5: spaced-out letters join up ("k.i.l.l", "f u c k", one letter a line), also before a closing mark: "f.u.c.k.",
  --    "k y s!", "f u c k!!".
  --    A run of @ $ ! * counts as closing only when no letter or digit follows it ("a b c!d" stays apart). One closing
  --    . - _ * goes with the joined word, so "k.i.l.l. yourself" reads "kill yourself".
  loop
    m := substring(t from '(?:^|[^a-z0-9@$!*])([a-z0-9@$!*](?:[.\-_* \n][a-z0-9@$!*]){2,}[.\-_*]?)(?:$|[^a-z0-9@$!*]|[@$!*]+(?:$|[^a-z0-9@$!*]))');
    exit when m is null;
    t := replace(t, m, regexp_replace(m, '[.\-_* \n]', '', 'g'));
  end loop;
  -- 6: digits other than 1 read as letters first, so a symbol before one still sits inside a word ("sh!7", "b!7ch").
  t := translate(t, '03457', 'oeast');
  -- 7: @ $ ! as letters only inside a word (a letter follows within the next 8 symbols): "sh!t", "$hit", "@sshole".
  --    The bound keeps a long run of them linear. 1 reads as i only after this, so "I'll kill you!1" keeps its "!",
  --    which still ends the word, and "Proud of you!1" stays ordinary.
  t := regexp_replace(t, '@(?=[@$!]{0,8}[a-z])', 'a', 'g');
  t := regexp_replace(t, '\$(?=[@$!]{0,8}[a-z])', 's', 'g');
  t := regexp_replace(t, '!(?=[@$!]{0,8}[a-z])', 'i', 'g');
  t := translate(t, '1', 'i');
  -- 8: "*" goes; then a run of three or more of one letter reads as one ("fuuuck"). One linear pass per letter: the
  --    old back-reference '([a-z])\1{2,}' sent the regex engine into backtracking (a 4000-character "abab..." took ~80 s).
  t := replace(t, '*', '');
  foreach c in array regexp_split_to_array('abcdefghijklmnopqrstuvwxyz', '') loop
    t := regexp_replace(t, c || '{3,}', c, 'g');
  end loop;
  return t ~ '\m(f+u+c*k+\w*|fck\w*|fuk\w*|motherf\w*|sh+i+t+(s|ty|ting|head|show|bag)?|bullshit|b+i+t+c+h+(es|y|ing)?|bastard\w*|a+s+s+h+o+l+e+\w*|dickhead\w*|cunt\w*|whore\w*|slut\w*|twat\w*|stfu|gtfo|wtf)\M'
      or t ~ '(\myou(''|\s+a)?re\s+(an?\s+|such\s+an?\s+|so\s+)?|\m(you|your|ur)\s+(an?|such\s+an?)\s+|\m(such|what|be|being)\s+an?\s+)((total|real|big|huge|complete)\s+)?dicks?\M(?!''s\M)'
      or t ~ '\m(junkie|junky|crackhead|crack\s*head|tweaker|pillhead|druggie|drunkard|dope\s*fiend|retard|retarded)s?\M'
      or t ~ '\mkys\M|((^|[.!?;:,\n])\s?|(?<![^[:space:]])[^[:alnum:][:space:]''"“”«»„]+\s?|[^[:alnum:][:space:]''"“”«»„]+\s|\m(go|just|should|please|why\s+don''t\s+you|why\s+dont\s+you|why\s+not)\s)(?<!\m(don''t|dont|do\s+not|never)\s([^[:alnum:][:space:]''"“”«»„]+\s)?(just\s)?(go\s)?)(?<!\m((you|u|we|they|i)\sjust|(we|they|i)\sshould)\s)kill\s+(yourself|urself)\M(?!\s+(laughing|with\s+kindness|over|for|trying)\M)';
end $$;

-- 36b) Money requests: in a family with no one eligible to vote (no other active parent or partner with an account),
--      "no > approvers - needed" read 0 > -1, so a request was declined on its first update, e.g. when a receipt was
--      attached. It is declined only once a "no" makes approval impossible; such a request stays pending, as it is
--      saved on insert. Approval is unchanged.
create or replace function public.guard_finance_request()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  me uuid := my_member_id(new.family_id);
  k text;
  approvers int;
  needed int;
  yes int;
  no int;
begin
  if tg_op = 'INSERT' then
    if not exists (select 1 from family_members where id = new.requester_id and family_id = new.family_id) then
      raise exception 'the person asking must be in this family';
    end if;
    -- Logging a request "for" another parent/partner would take their vote away; they log their own.
    if me is not null and new.requester_id <> me and exists (
      select 1 from family_members where id = new.requester_id and user_id is not null and status = 'active'
        and role in ('parent', 'spouse', 'grandparent')) then
      raise exception 'a parent or partner logs their own money requests';
    end if;
    new.status := 'pending';
    new.votes := '{}';
    new.receipt_confirmed := false;
    new.decided_at := null;
    return new;
  end if;

  -- A request stays in its family: who may vote, and how many yeses it needs, are that family's.
  if new.family_id is distinct from old.family_id then raise exception 'a money request stays in its family'; end if;
  me := my_member_id(old.family_id);

  -- Request details are fixed once created.
  new.requester_id := old.requester_id;
  new.amount := old.amount;
  new.purpose := old.purpose;
  new.pay_to := old.pay_to;
  new.category := old.category;
  new.created_at := old.created_at;

  -- Only the caller's own vote is taken from the update; everyone else's votes come from the database.
  -- (Two parents voting at once from stale copies then both count, instead of one being rejected.)
  if (old.votes -> me::text) is distinct from (new.votes -> me::text) then
    if me is null then raise exception 'you can only cast your own vote'; end if;
    if me = old.requester_id then raise exception 'you cannot vote on your own request'; end if;
    if not exists (select 1 from family_members where id = me and role in ('parent','spouse','grandparent')) then
      raise exception 'only parents or partners vote on money';
    end if;
  end if;
  new.votes := case
    when me is null then old.votes
    when new.votes ? me::text then (old.votes - me::text) || jsonb_build_object(me::text, new.votes -> me::text)
    else old.votes - me::text
  end;

  if old.status = 'pending' then
    select count(*) into approvers from family_members
      where family_id = old.family_id and role in ('parent','spouse','grandparent') and id <> new.requester_id
        and status = 'active' and user_id is not null;
    -- approvalsNeeded as the parents saved it: a whole number (a huge one means every approver), anything else 2.
    select greatest(1, least(case when jsonb_typeof(f.finance_rules -> 'approvalsNeeded') = 'number'
                                       and (f.finance_rules ->> 'approvalsNeeded') ~ '^[0-9]+$'
                                  then case when length(f.finance_rules ->> 'approvalsNeeded') > 6 then 999999
                                            else (f.finance_rules ->> 'approvalsNeeded')::int end
                                  else 2 end,
                             greatest(approvers, 1))) into needed
      from families f where f.id = old.family_id;
    select count(*) filter (where v.value = 'yes'), count(*) filter (where v.value = 'no') into yes, no
      from jsonb_each_text(new.votes) v
      join family_members m on m.id::text = v.key and m.role in ('parent','spouse','grandparent') and m.id <> new.requester_id
        and m.family_id = old.family_id and m.status = 'active' and m.user_id is not null;
    -- Declined only when a "no" was cast and the noes leave too few voters to reach the yeses needed. With no one
    -- eligible to vote (approvers = 0) a request stays pending, as it is saved, instead of being declined on its
    -- first update (a receipt attached).
    new.status := case when yes >= needed then 'approved' when no > 0 and no > approvers - needed then 'declined' else 'pending' end;
    new.decided_at := case when new.status <> 'pending' then now() else null end;
  else
    new.status := old.status;
    new.decided_at := old.decided_at;
    new.votes := old.votes;
  end if;
  return new;
end $$;

-- 37) Respect filter: "kill yourself" blocks only as a bare order. The "kill yourself as an order" line could not be
--     made precise (caring messages such as "Please don't... kill yourself" and "I don't think you should kill yourself"
--     blocked, embedded orders such as "Nobody cares, kill yourself" passed, and a symbol-run prefix cost more on long
--     input), so it becomes one linear rule: "kill yourself" / "kill urself" / "kys" blocks only when the whole
--     message, apart from symbols, punctuation, emoji and spaces around the words, is the order: at most just / go /
--     please / plz / pls / u / you / should / now / seriously / literally / so / then / ok / okay before it, and now /
--     already / lol / then / please / pls / plz after it. No "don't", "never" or "won't" fits. An order inside a longer
--     message ("Nobody cares. Kill yourself", "kys, loser") passes, and so does a report ("Kids at school say kys, what
--     does that mean?"); the app warns on them.
--     Profanity, the aimed "dick" line and the slur line (with "retard"), the normalisation, the 4000-character cap,
--     the grants and both guards are as in section 36.
create or replace function public.chat_is_abusive(p text)
returns boolean language plpgsql immutable as $$
declare
  t text;
  m text;
  c text;
begin
  -- 0: only the first 4000 characters are read (the message limit), so a huge argument can't run long.
  if char_length(p) > 4000 then p := left(p, 4000); end if;
  -- 1: compatibility forms read as plain ones (fullwidth "ｋｉｌｌ", ligatures, superscript digits), then lower case.
  t := lower(normalize(p, NFKC));
  -- 2: invisible and format characters go (soft hyphen, combining grapheme joiner, zero-width and direction marks,
  --    word joiner and invisible operators, Hangul fillers, variation selectors, byte-order mark, tag characters).
  t := regexp_replace(t, E'[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\U000e0000-\U000e0fff]', '', 'g');
  -- 3: apostrophe-likes (’ ‘ ´ ʼ ` ′ ＇) read as '. NFKC has already turned ´ into a space and a combining acute
  --    (U+0301) and ＇ into ', so that pair is mapped too.
  t := replace(t, E' \u0301', '''');
  t := translate(t, E'\u2019\u2018\u00b4\u02bc\u0060\u2032\uff07', repeat('''', 7));
  -- 4: no-break, figure and narrow no-break spaces read as a space; then a run of whitespace that holds a line break
  --    (newline, carriage return, next line, line or paragraph separator) reads as one newline, and any other run of
  --    space, tab, form feed, vertical tab or ogham space as one plain space. The newline marks a clause start for the
  --    "kill yourself" line; every other line reads it through \s or \m, as it read the space before.
  t := translate(t, E'\u00a0\u2007\u202f', '   ');
  t := regexp_replace(t, E'[ \t\f\x0b\u1680]*[\n\r\u0085\u2028\u2029][ \t\n\r\f\x0b\u0085\u1680\u2028\u2029]*', E'\n', 'g');
  t := regexp_replace(t, E'[ \t\f\x0b\u1680]+', ' ', 'g');
  -- 5: spaced-out letters join up ("k.i.l.l", "f u c k", one letter a line), also before a closing mark: "f.u.c.k.",
  --    "k y s!", "f u c k!!".
  --    A run of @ $ ! * counts as closing only when no letter or digit follows it ("a b c!d" stays apart). One closing
  --    . - _ * goes with the joined word, so "k.i.l.l. yourself" reads "kill yourself".
  loop
    m := substring(t from '(?:^|[^a-z0-9@$!*])([a-z0-9@$!*](?:[.\-_* \n][a-z0-9@$!*]){2,}[.\-_*]?)(?:$|[^a-z0-9@$!*]|[@$!*]+(?:$|[^a-z0-9@$!*]))');
    exit when m is null;
    t := replace(t, m, regexp_replace(m, '[.\-_* \n]', '', 'g'));
  end loop;
  -- 6: digits other than 1 read as letters first, so a symbol before one still sits inside a word ("sh!7", "b!7ch").
  t := translate(t, '03457', 'oeast');
  -- 7: @ $ ! as letters only inside a word (a letter follows within the next 8 symbols): "sh!t", "$hit", "@sshole".
  --    The bound keeps a long run of them linear. 1 reads as i only after this, so "I'll kill you!1" keeps its "!",
  --    which still ends the word, and "Proud of you!1" stays ordinary.
  t := regexp_replace(t, '@(?=[@$!]{0,8}[a-z])', 'a', 'g');
  t := regexp_replace(t, '\$(?=[@$!]{0,8}[a-z])', 's', 'g');
  t := regexp_replace(t, '!(?=[@$!]{0,8}[a-z])', 'i', 'g');
  t := translate(t, '1', 'i');
  -- 8: "*" goes; then a run of three or more of one letter reads as one ("fuuuck"). One linear pass per letter: the
  --    old back-reference '([a-z])\1{2,}' sent the regex engine into backtracking (a 4000-character "abab..." took ~80 s).
  t := replace(t, '*', '');
  foreach c in array regexp_split_to_array('abcdefghijklmnopqrstuvwxyz', '') loop
    t := regexp_replace(t, c || '{3,}', c, 'g');
  end loop;
  return t ~ '\m(f+u+c*k+\w*|fck\w*|fuk\w*|motherf\w*|sh+i+t+(s|ty|ting|head|show|bag)?|bullshit|b+i+t+c+h+(es|y|ing)?|bastard\w*|a+s+s+h+o+l+e+\w*|dickhead\w*|cunt\w*|whore\w*|slut\w*|twat\w*|stfu|gtfo|wtf)\M'
      or t ~ '(\myou(''|\s+a)?re\s+(an?\s+|such\s+an?\s+|so\s+)?|\m(you|your|ur)\s+(an?|such\s+an?)\s+|\m(such|what|be|being)\s+an?\s+)((total|real|big|huge|complete)\s+)?dicks?\M(?!''s\M)'
      or t ~ '\m(junkie|junky|crackhead|crack\s*head|tweaker|pillhead|druggie|drunkard|dope\s*fiend|retard|retarded)s?\M'
      or t ~ '^[^[:alnum:]]*((just|go|please|plz|pls|u|you|should|now|seriously|literally|so|then|ok|okay)[^[:alnum:]]+)*(kill\s+(yourself|urself)|kys)([^[:alnum:]]+(now|already|lol|then|please|pls|plz))*[^[:alnum:]]*$';
end $$;

-- 37b) Money requests the approvers = 0 bug declined (section 36b) can't be reopened by anyone, so they are reopened
--      here once: a declined request whose votes hold no "no" goes back to pending with no decision time. This can't
--      reopen a real decline: every version of guard_finance_request has computed the status itself (an insert is
--      always pending), freezes the votes once decided, and caps the yeses needed at greatest(approvers, 1). With
--      approvers >= 1 that makes "approvers - needed" >= 0, so a decline needed at least one counted "no" vote (an
--      eligible member's "no" in votes); only approvers = 0 (0 > -1) declined with none. Approved and pending
--      requests, and declines with any "no", are not touched. The guard is switched off only around this update
--      (it would keep a decided request as it is) and on again in the same transaction; a second run finds nothing.
--      Only the owner can run the function (the migration does, once).
create or replace function public.reopen_bug_declined_finance_requests()
returns int language plpgsql set search_path = public as $$
declare n int;
begin
  alter table public.finance_requests disable trigger guard_finance_request;
  update public.finance_requests r set status = 'pending', decided_at = null
   where r.status = 'declined' and jsonb_typeof(r.votes) = 'object'
     and not exists (select 1 from jsonb_each_text(case when jsonb_typeof(r.votes) = 'object' then r.votes else '{}' end) v
                     where v.value = 'no');
  get diagnostics n = row_count;
  alter table public.finance_requests enable trigger guard_finance_request;
  return n;
end $$;
revoke all on function public.reopen_bug_declined_finance_requests() from public, anon, authenticated, service_role;
select public.reopen_bug_declined_finance_requests();

-- 38) Respect filter: the slur line blocked the everyday adjective "junky" ("The old car is so junky, we need a new
--     one"), as it had since the first guards migration. "junky" is dropped; "junkie(s)" and the other slurs still
--     block. Everything else is as in section 37.
create or replace function public.chat_is_abusive(p text)
returns boolean language plpgsql immutable as $$
declare
  t text;
  m text;
  c text;
begin
  -- 0: only the first 4000 characters are read (the message limit), so a huge argument can't run long.
  if char_length(p) > 4000 then p := left(p, 4000); end if;
  -- 1: compatibility forms read as plain ones (fullwidth "ｋｉｌｌ", ligatures, superscript digits), then lower case.
  t := lower(normalize(p, NFKC));
  -- 2: invisible and format characters go (soft hyphen, combining grapheme joiner, zero-width and direction marks,
  --    word joiner and invisible operators, Hangul fillers, variation selectors, byte-order mark, tag characters).
  t := regexp_replace(t, E'[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\U000e0000-\U000e0fff]', '', 'g');
  -- 3: apostrophe-likes (’ ‘ ´ ʼ ` ′ ＇) read as '. NFKC has already turned ´ into a space and a combining acute
  --    (U+0301) and ＇ into ', so that pair is mapped too.
  t := replace(t, E' \u0301', '''');
  t := translate(t, E'\u2019\u2018\u00b4\u02bc\u0060\u2032\uff07', repeat('''', 7));
  -- 4: no-break, figure and narrow no-break spaces read as a space; then a run of whitespace that holds a line break
  --    (newline, carriage return, next line, line or paragraph separator) reads as one newline, and any other run of
  --    space, tab, form feed, vertical tab or ogham space as one plain space. The newline marks a clause start for the
  --    "kill yourself" line; every other line reads it through \s or \m, as it read the space before.
  t := translate(t, E'\u00a0\u2007\u202f', '   ');
  t := regexp_replace(t, E'[ \t\f\x0b\u1680]*[\n\r\u0085\u2028\u2029][ \t\n\r\f\x0b\u0085\u1680\u2028\u2029]*', E'\n', 'g');
  t := regexp_replace(t, E'[ \t\f\x0b\u1680]+', ' ', 'g');
  -- 5: spaced-out letters join up ("k.i.l.l", "f u c k", one letter a line), also before a closing mark: "f.u.c.k.",
  --    "k y s!", "f u c k!!".
  --    A run of @ $ ! * counts as closing only when no letter or digit follows it ("a b c!d" stays apart). One closing
  --    . - _ * goes with the joined word, so "k.i.l.l. yourself" reads "kill yourself".
  loop
    m := substring(t from '(?:^|[^a-z0-9@$!*])([a-z0-9@$!*](?:[.\-_* \n][a-z0-9@$!*]){2,}[.\-_*]?)(?:$|[^a-z0-9@$!*]|[@$!*]+(?:$|[^a-z0-9@$!*]))');
    exit when m is null;
    t := replace(t, m, regexp_replace(m, '[.\-_* \n]', '', 'g'));
  end loop;
  -- 6: digits other than 1 read as letters first, so a symbol before one still sits inside a word ("sh!7", "b!7ch").
  t := translate(t, '03457', 'oeast');
  -- 7: @ $ ! as letters only inside a word (a letter follows within the next 8 symbols): "sh!t", "$hit", "@sshole".
  --    The bound keeps a long run of them linear. 1 reads as i only after this, so "I'll kill you!1" keeps its "!",
  --    which still ends the word, and "Proud of you!1" stays ordinary.
  t := regexp_replace(t, '@(?=[@$!]{0,8}[a-z])', 'a', 'g');
  t := regexp_replace(t, '\$(?=[@$!]{0,8}[a-z])', 's', 'g');
  t := regexp_replace(t, '!(?=[@$!]{0,8}[a-z])', 'i', 'g');
  t := translate(t, '1', 'i');
  -- 8: "*" goes; then a run of three or more of one letter reads as one ("fuuuck"). One linear pass per letter: the
  --    old back-reference '([a-z])\1{2,}' sent the regex engine into backtracking (a 4000-character "abab..." took ~80 s).
  t := replace(t, '*', '');
  foreach c in array regexp_split_to_array('abcdefghijklmnopqrstuvwxyz', '') loop
    t := regexp_replace(t, c || '{3,}', c, 'g');
  end loop;
  return t ~ '\m(f+u+c*k+\w*|fck\w*|fuk\w*|motherf\w*|sh+i+t+(s|ty|ting|head|show|bag)?|bullshit|b+i+t+c+h+(es|y|ing)?|bastard\w*|a+s+s+h+o+l+e+\w*|dickhead\w*|cunt\w*|whore\w*|slut\w*|twat\w*|stfu|gtfo|wtf)\M'
      or t ~ '(\myou(''|\s+a)?re\s+(an?\s+|such\s+an?\s+|so\s+)?|\m(you|your|ur)\s+(an?|such\s+an?)\s+|\m(such|what|be|being)\s+an?\s+)((total|real|big|huge|complete)\s+)?dicks?\M(?!''s\M)'
      or t ~ '\m(junkie|crackhead|crack\s*head|tweaker|pillhead|druggie|drunkard|dope\s*fiend|retard|retarded)s?\M'
      or t ~ '^[^[:alnum:]]*((just|go|please|plz|pls|u|you|should|now|seriously|literally|so|then|ok|okay)[^[:alnum:]]+)*(kill\s+(yourself|urself)|kys)([^[:alnum:]]+(now|already|lol|then|please|pls|plz))*[^[:alnum:]]*$';
end $$;

-- 39) Practice sessions: sessions_write checked only pro_linked(family_id, org_id), so staff at one practice could save
--     a session credited (staff_id) to a staff member of another practice. Nothing was shared by it, but the session
--     named the wrong person. A session's staff_id is now empty or a staff member of the session's own practice. Any
--     colleague in that practice counts, not only the person saving it: the app lists a session under the family's
--     lead clinician, and an owner can log one for a colleague. The read side (USING) is unchanged.
drop policy if exists sessions_write on public.care_sessions;
create policy sessions_write on public.care_sessions for all using (pro_linked(family_id, org_id))
  with check (pro_linked(family_id, org_id)
              and (staff_id is null or exists (select 1 from public.org_staff s
                                               where s.id = care_sessions.staff_id and s.org_id = care_sessions.org_id)));

-- 40) Practice branding: storage.objects had insert, update and delete policies for the branding bucket but no select
--     policy, and Storage's remove() deletes with RETURNING, which needs the row to be readable too. An owner's remove
--     of a replaced logo matched nothing (0 rows, no error), so the old file stayed public. The owner can now read the
--     objects under their practice's folder, with the same test as branding_delete. Public URLs don't go through this
--     (the bucket is public); an upload, with or without upsert, only gains from it.
drop policy if exists branding_read on storage.objects;
create policy branding_read on storage.objects for select to authenticated
  using (bucket_id = 'branding' and public.is_org_owner(((storage.foldername(name))[1])::uuid));

-- 40b) Practice staff: staff_update_self let a staff member change their own created_at, and deleteAccount hands a
--      departing sole owner's practice to the earliest-joined active colleague, so backdating it jumped the queue. A
--      staff row's created_at now stays as it was when an app user (authenticated / anon) updates the row, unless
--      the owner's approval path (familybridge.approving) or the service role changes it; an admin's SQL edit as
--      postgres still can. Name and title edits are unchanged.
create or replace function public.guard_staff_update()
returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('familybridge.approving', true), '') <> 'on'
     and (new.role <> old.role or new.status <> old.status or new.user_id is distinct from old.user_id or new.org_id <> old.org_id) then
    raise exception 'staff role and status are managed by the practice owner';
  end if;
  -- Only an app user's own update is held (as in guard_org_update): an admin's hand edit in the SQL editor or psql
  -- (postgres, no JWT) can still repair the handover order.
  if coalesce(current_setting('familybridge.approving', true), '') <> 'on' and coalesce(auth.role(), '') <> 'service_role'
     and current_user in ('authenticated', 'anon') then
    new.created_at := old.created_at;
  end if;
  return new;
end $$;


-- 41) Chat pause notices: a pause is posted with no sender (member_id null) and shows as a system notice, but its text
--     was free, so any member could post "Mom asked for a pause. Mom: I'll send Sam $500 tomorrow." as a notice
--     worded as someone else's, with no record of who posted it. The server now records the poster in posted_by,
--     which it sets itself on every insert (whatever the app sends): the poster's own member id for a family
--     member's message or pause, null for a professional's message. A pause notice must start with the poster's own
--     name followed by a space (as the app's "{name} asked for a pause ..." wording does in every language) and carry
--     at most 400 characters after it (the longest wording with a 300-character topic is under 400). Chat rows have
--     no update or delete policy, so a pause can't be edited afterwards. These rules hold for every kind 'pause'
--     row, also one sent with the poster's own member_id (stored with member_id null like the app's own), and a
--     professional's message is always kind 'message'. member_id stays null on a pause, so apps
--     already out keep showing it as a notice. Pauses posted before this have no posted_by (who posted them isn't
--     on record). When a member is deleted their pauses go with them (as their own messages already do), so a
--     deleted member's pause never looks like a pre-migration one with no poster.
alter table public.chat_messages add column if not exists posted_by uuid;
alter table public.chat_messages drop constraint if exists chat_messages_posted_by_fkey;
alter table public.chat_messages add constraint chat_messages_posted_by_fkey
  foreign key (posted_by) references public.family_members(id) on delete cascade;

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
    -- A professional posting as themselves, in a family that shares chat with their practice.
    select org_id into so from org_staff where id = new.sender_staff_id and user_id = auth.uid() and status = 'active';
    if so is null then raise exception 'you can only post as yourself'; end if;
    if not exists (select 1 from family_links l where l.family_id = new.family_id and l.org_id = so and l.status = 'active'
                   and (l.expires_at is null or l.expires_at > now()) and scope_on(l.scopes, 'chat')) then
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

-- 42) Drug tests a professional logged: only the staff member who logged one could correct or remove it, and removing
--     that staff member (remove_staff, an admin removal, account deletion) empties logged_by_staff, so nobody at the
--     practice could fix the result any more. The practice is now recorded in logged_by_org, which the server sets
--     itself when the test is logged (the logging staff member's practice; null for a family's own entry) and keeps
--     afterwards, and active staff of that practice can correct or remove the test while the family shares tests
--     with it. The existing rules stand: whoever logged it still can, the family can't change a professional's
--     result, and nobody can re-assign who logged it or change the lab's fields. Tests logged before this are filled
--     in from the staff member who logged them (rows whose staff member is already gone stay without a practice).
alter table public.drug_tests add column if not exists logged_by_org uuid references public.organizations(id) on delete set null;
update public.drug_tests t set logged_by_org = s.org_id
  from public.org_staff s
 where s.id = t.logged_by_staff and t.logged_by_org is null;

-- The signed-in professional is active staff at this practice, and the family shares this area with it.
create or replace function public.pro_org_can_view(fid uuid, oid uuid, scope text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_links l join org_staff s on s.org_id = l.org_id
    where l.family_id = fid and l.org_id = oid and l.status = 'active' and (l.expires_at is null or l.expires_at > now())
      and s.user_id = auth.uid() and s.status = 'active'
      and (scope is null or scope_on(l.scopes, scope))
  );
$$;
revoke all on function public.pro_org_can_view(uuid, uuid, text) from public, anon;
grant execute on function public.pro_org_can_view(uuid, uuid, text) to authenticated, service_role;

create or replace function public.guard_drug_test()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and pg_trigger_depth() > 1 then return new; end if;
  if tg_op = 'UPDATE' then
    new.family_id := old.family_id;
    new.logged_by_member := old.logged_by_member;
    new.logged_by_staff := old.logged_by_staff;
    -- The practice stays the one that logged it (an admin's SQL edit or the service role can repair it).
    if current_user in ('authenticated', 'anon') then
      new.logged_by_org := old.logged_by_org;
    end if;
    new.lab_id := old.lab_id;
    new.external_ref := old.external_ref;
    if coalesce(auth.role(), '') <> 'service_role' then
      new.report_url := old.report_url;
    end if;
    new.created_at := old.created_at;
  else
    new.created_at := now();
    new.logged_by_org := case when new.logged_by_staff is not null
                              then (select org_id from org_staff where id = new.logged_by_staff) end;
    if coalesce(auth.role(), '') <> 'service_role' then
      new.lab_id := null;
      new.external_ref := null;
      new.report_url := null;
    end if;
  end if;
  new.substances := coalesce(new.substances, '{}');
  if new.result <> 'positive' then new.substances := '{}'; end if;
  return new;
end $$;

drop policy if exists tests_update on public.drug_tests;
drop policy if exists tests_delete on public.drug_tests;
create policy tests_update on public.drug_tests for update
  using ((logged_by_member is not null and logged_by_member = public.my_member_id(family_id))
         or (logged_by_staff is not null and public.is_my_staff_id(logged_by_staff) and public.pro_can_view(family_id, 'tests'))
         or (logged_by_org is not null and public.pro_org_can_view(family_id, logged_by_org, 'tests')))
  with check ((logged_by_member is not null and logged_by_member = public.my_member_id(family_id))
         or (logged_by_staff is not null and public.is_my_staff_id(logged_by_staff) and public.pro_can_view(family_id, 'tests'))
         or (logged_by_org is not null and public.pro_org_can_view(family_id, logged_by_org, 'tests')));
create policy tests_delete on public.drug_tests for delete
  using ((logged_by_member is not null and logged_by_member = public.my_member_id(family_id))
         or (logged_by_staff is not null and public.is_my_staff_id(logged_by_staff) and public.pro_can_view(family_id, 'tests'))
         or (logged_by_org is not null and public.pro_org_can_view(family_id, logged_by_org, 'tests')));

-- 43) Admin staff changes: the admin function refuses to demote (or set back to pending) a practice's only active
--     owner (409 last_owner), but admin_set_staff itself didn't, so any other caller of the RPC could still leave a
--     practice with nobody who can manage or cancel its plan. The RPC now refuses it too, unless another active owner
--     exists. Changes to the same practice wait for each other (the practice row is locked), so two admins demoting
--     its two owners at once can't both pass. Promoting someone to owner (as the hand-on when an owner leaves does)
--     and every other change go through as before.
create or replace function public.admin_set_staff(p_staff uuid, p_status text, p_role text)
returns void language plpgsql security definer set search_path = public as $$
declare o uuid; t org_staff;
begin
  select org_id into o from org_staff where id = p_staff;
  if o is null then raise exception 'staff not found'; end if;
  perform 1 from organizations where id = o for update;
  select * into t from org_staff where id = p_staff;
  if t.id is null then raise exception 'staff not found'; end if;
  if t.role = 'owner' and t.status = 'active'
     and (coalesce(p_role, t.role) <> 'owner' or coalesce(p_status, t.status) <> 'active')
     and not exists (select 1 from org_staff s where s.org_id = t.org_id and s.id <> t.id and s.role = 'owner' and s.status = 'active') then
    raise exception 'last_owner'
      using hint = 'This is the practice''s only active owner: make another active member owner first.';
  end if;
  perform set_config('familybridge.approving', 'on', true);
  update org_staff set status = coalesce(p_status, status), role = coalesce(p_role, role) where id = p_staff;
  if not found then raise exception 'staff not found'; end if;
end $$;
revoke all on function public.admin_set_staff(uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_set_staff(uuid, text, text) to service_role;

-- 44) Leaving or removing a family member: remove_member let the last account leave its own family, and two parents
--     removing each other at the same moment could both succeed. Either way the family was left with no account at
--     all: its practice link stayed active (the practice kept reading and posting), pending join requests could
--     never be approved, and a later Delete account found no membership, so the family's data was never deleted.
--     remove_member now takes the family's lock first (as account deletion does), re-reads who is being removed and
--     whether the caller may still remove them, and refuses with 'last_account' when no other active member with an
--     account would remain. The last account leaves with Delete account instead, which deletes the family.
create or replace function public.remove_member(p_member uuid)
returns void language plpgsql security definer set search_path = public as $$
declare fid uuid; target family_members;
begin
  select family_id into fid from family_members where id = p_member;
  if fid is null then raise exception 'no such member'; end if;
  perform 1 from families where id = fid for update;
  select * into target from family_members where id = p_member;
  if target.id is null or target.user_id is null then raise exception 'no such member'; end if;
  if target.user_id <> auth.uid() and not is_family_approver(target.family_id) then
    raise exception 'only a parent or partner can remove someone';
  end if;
  if target.status = 'active' and not exists (
       select 1 from family_members m where m.family_id = target.family_id and m.id <> target.id
         and m.user_id is not null and m.status = 'active') then
    raise exception 'last_account'
      using hint = 'You''re the last account in this family: use Delete account instead.';
  end if;
  perform set_config('familybridge.removing', 'on', true);
  update family_members set user_id = null, left_at = now() where id = p_member;
  delete from push_tokens where user_id = target.user_id
    and not exists (select 1 from family_members m where m.user_id = target.user_id and m.status = 'active')
    and not exists (select 1 from org_staff o where o.user_id = target.user_id and o.status = 'active');
end $$;
revoke all on function public.remove_member(uuid) from public, anon;
grant execute on function public.remove_member(uuid) to authenticated;

-- 45) Removing practice staff: two owners removing each other at the same moment could both succeed (each checked
--     its own owner role before the other's delete committed), leaving the practice with no staff at all, still
--     billed and still linked to its families. remove_staff now takes the practice's lock first (as admin_set_staff
--     does), then re-reads the staff member and the caller's owner role, so the second removal sees the first and
--     is refused. As a safeguard it also refuses to remove the practice's last active member ('last_seat'), as the
--     admin function does (an owner can't remove themselves, so this only holds if that ever changes).
create or replace function public.remove_staff(p_staff uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o uuid; target org_staff;
begin
  select org_id into o from org_staff where id = p_staff;
  if o is null then raise exception 'no such staff member'; end if;
  perform 1 from organizations where id = o for update;
  select * into target from org_staff where id = p_staff;
  if target.id is null then raise exception 'no such staff member'; end if;
  if not is_org_owner(target.org_id) then raise exception 'only the practice owner can remove staff'; end if;
  if target.user_id = auth.uid() then raise exception 'you cannot remove yourself'; end if;
  if target.status = 'active' and not exists (
       select 1 from org_staff s where s.org_id = target.org_id and s.id <> target.id and s.status = 'active') then
    raise exception 'last_seat';
  end if;
  delete from org_staff where id = p_staff;
end $$;
revoke all on function public.remove_staff(uuid) from public, anon;
grant execute on function public.remove_staff(uuid) to authenticated;

-- 46) Practice notes: notes_rw (for all) let any colleague at the practice rewrite another staff member's note, and
--     name themselves its author, or delete it through the API; the app offers delete only on your own notes. The
--     policy is split: everyone at a linked practice reads its notes; you write notes as yourself; only the author
--     changes or deletes a note; and an owner can delete a note whose author has since been removed (no author). A
--     trigger keeps a note's author, family, practice and created_at as they were on every app edit, and stamps a
--     new note's created_at with the server's time (the app doesn't send one), so a note can't be backdated past a
--     handoff's notes cut-off. An admin's SQL edit and the service role are unaffected.
drop policy if exists notes_rw on public.pro_notes;
drop policy if exists notes_read on public.pro_notes;
drop policy if exists notes_insert on public.pro_notes;
drop policy if exists notes_update on public.pro_notes;
drop policy if exists notes_delete on public.pro_notes;
create policy notes_read on public.pro_notes for select using (public.pro_linked(family_id, org_id));
create policy notes_insert on public.pro_notes for insert
  with check (public.pro_linked(family_id, org_id) and author_staff_id = public.my_staff_id(org_id));
create policy notes_update on public.pro_notes for update
  using (public.pro_linked(family_id, org_id) and author_staff_id = public.my_staff_id(org_id))
  with check (public.pro_linked(family_id, org_id) and author_staff_id = public.my_staff_id(org_id));
create policy notes_delete on public.pro_notes for delete
  using (public.pro_linked(family_id, org_id)
         and (author_staff_id = public.my_staff_id(org_id) or (author_staff_id is null and public.is_org_owner(org_id))));

create or replace function public.guard_pro_note()
returns trigger language plpgsql as $$
begin
  -- App requests only: an admin's SQL edit, the service role and the cascade when a staff member is removed
  -- (which empties author_staff_id) go through as they are.
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'INSERT' then
    new.created_at := now();
  else
    new.author_staff_id := old.author_staff_id;
    new.family_id := old.family_id;
    new.org_id := old.org_id;
    new.created_at := old.created_at;
  end if;
  return new;
end $$;
drop trigger if exists guard_pro_note on public.pro_notes;
create trigger guard_pro_note before insert or update on public.pro_notes
  for each row execute function public.guard_pro_note();

-- 47) Deleting an account, a family or a practice member walked unindexed foreign keys: every deleted chat message
--     scanned the whole chat table for replies to it (reply_to, on delete set null), and every deleted member,
--     family, staff member or practice scanned each table that points at it, all while the family's (or practice's)
--     lock was held. A family with about 2,000 messages in a 200,000-row chat table took 212 s to delete; with the
--     reply_to index, about 1.4 s. Every foreign key that references family_members, families, org_staff or
--     organizations (each one a delete cascades through or sets to null) now has an index that starts with its
--     column, as does chat_messages.reply_to. Plain create index (the migration runs in one transaction); re-running
--     creates nothing new.
create index if not exists chat_messages_reply_to_idx on public.chat_messages (reply_to) where reply_to is not null;
-- Pointing at families:
create index if not exists crisis_credits_family_id_idx on public.crisis_credits (family_id);
create index if not exists crisis_session_reports_family_id_idx on public.crisis_session_reports (family_id);
create index if not exists crisis_sessions_family_id_idx on public.crisis_sessions (family_id);
create index if not exists rehearsal_sessions_family_id_idx on public.rehearsal_sessions (family_id);
-- Pointing at family_members:
create index if not exists agenda_items_added_by_idx on public.agenda_items (added_by);
create index if not exists appointments_member_id_idx on public.appointments (member_id);
create index if not exists asks_member_id_idx on public.asks (member_id);
create index if not exists boundaries_owner_id_idx on public.boundaries (owner_id);
create index if not exists care_contacts_for_member_id_idx on public.care_contacts (for_member_id);
create index if not exists care_handoffs_decided_by_idx on public.care_handoffs (decided_by);
create index if not exists care_messages_sender_member_id_idx on public.care_messages (sender_member_id);
create index if not exists care_tasks_assigned_member_id_idx on public.care_tasks (assigned_member_id);
create index if not exists care_tasks_done_by_member_id_idx on public.care_tasks (done_by_member_id);
create index if not exists chat_messages_member_id_idx on public.chat_messages (member_id);
create index if not exists chat_messages_posted_by_idx on public.chat_messages (posted_by);
create index if not exists conversation_logs_member_id_idx on public.conversation_logs (member_id);
create index if not exists crisis_sessions_started_by_idx on public.crisis_sessions (started_by);
create index if not exists drug_tests_logged_by_member_idx on public.drug_tests (logged_by_member);
create index if not exists drug_tests_member_id_idx on public.drug_tests (member_id);
create index if not exists families_insights_enabled_by_idx on public.families (insights_enabled_by);
create index if not exists family_links_connected_by_idx on public.family_links (connected_by);
create index if not exists family_meetings_created_by_idx on public.family_meetings (created_by);
create index if not exists family_moments_member_id_idx on public.family_moments (member_id);
create index if not exists family_pacts_updated_by_idx on public.family_pacts (updated_by);
create index if not exists family_scripts_created_by_idx on public.family_scripts (created_by);
create index if not exists finance_requests_requester_id_idx on public.finance_requests (requester_id);
create index if not exists goals_owner_id_idx on public.goals (owner_id);
create index if not exists intervention_letters_author_id_idx on public.intervention_letters (author_id);
create index if not exists lab_kits_member_id_idx on public.lab_kits (member_id);
create index if not exists lab_kits_registered_by_idx on public.lab_kits (registered_by);
create index if not exists medications_member_id_idx on public.medications (member_id);
create index if not exists meeting_logs_member_id_idx on public.meeting_logs (member_id);
create index if not exists naloxone_kits_created_by_idx on public.naloxone_kits (created_by);
create index if not exists naloxone_kits_holder_id_idx on public.naloxone_kits (holder_id);
create index if not exists outreach_messages_member_id_idx on public.outreach_messages (member_id);
create index if not exists pact_signatures_member_id_idx on public.pact_signatures (member_id);
create index if not exists trust_steps_created_by_idx on public.trust_steps (created_by);
create index if not exists warning_observations_member_id_idx on public.warning_observations (member_id);
create index if not exists wins_member_id_idx on public.wins (member_id);
-- Pointing at org_staff:
create index if not exists access_log_staff_id_idx on public.access_log (staff_id);
create index if not exists care_handoffs_created_by_staff_idx on public.care_handoffs (created_by_staff);
create index if not exists care_messages_sender_staff_id_idx on public.care_messages (sender_staff_id);
create index if not exists care_sessions_staff_id_idx on public.care_sessions (staff_id);
create index if not exists care_tasks_created_by_staff_id_idx on public.care_tasks (created_by_staff_id);
create index if not exists chat_messages_sender_staff_id_idx on public.chat_messages (sender_staff_id);
create index if not exists drug_tests_logged_by_staff_idx on public.drug_tests (logged_by_staff);
create index if not exists family_links_lead_staff_id_idx on public.family_links (lead_staff_id);
create index if not exists pro_notes_author_staff_id_idx on public.pro_notes (author_staff_id);
-- Pointing at organizations:
create index if not exists care_handoffs_from_org_idx on public.care_handoffs (from_org);
create index if not exists care_handoffs_to_org_idx on public.care_handoffs (to_org);
create index if not exists care_history_access_org_id_idx on public.care_history_access (org_id);
create index if not exists care_history_access_source_org_idx on public.care_history_access (source_org);
create index if not exists chat_messages_org_id_idx on public.chat_messages (org_id);
create index if not exists crisis_session_reports_org_id_idx on public.crisis_session_reports (org_id);
create index if not exists drug_tests_logged_by_org_idx on public.drug_tests (logged_by_org);

-- 48) Reading practices and their staff: org_read and staff_read went through every family link of a practice and
--     asked is_family_member of each one, so every organizations / org_staff row read cost one check per family the
--     practice has ever been linked to (2.6 s at 20,000 links, e.g. the crisis line, for every family that reads it).
--     The "a family linked to this practice" branch now starts from the caller's own active memberships
--     (my_family_linked_to, on a new family_members(user_id) index) and meets the practice's links by
--     (family_id, org_id). The rows it lets through are the same: an active member of any family with a link to the
--     practice, whatever the link's status, as before. Every other branch of both policies is unchanged. They now
--     apply to signed-in users only (as before, anon matched none of their branches, and anon can't call the helper).
create index if not exists family_members_user_id_idx on public.family_members (user_id);

create or replace function public.my_family_linked_to(oid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_members m join family_links l on l.family_id = m.family_id and l.org_id = oid
    where m.user_id = auth.uid() and m.status = 'active'
  );
$$;
revoke all on function public.my_family_linked_to(uuid) from public, anon;
grant execute on function public.my_family_linked_to(uuid) to authenticated;

drop policy if exists org_read on public.organizations;
create policy org_read on public.organizations for select to authenticated using (
  public.is_org_staff(id)
  or public.my_family_linked_to(id)
  or exists (select 1 from public.org_staff s where s.org_id = organizations.id and s.user_id = auth.uid()));

drop policy if exists staff_read on public.org_staff;
create policy staff_read on public.org_staff for select to authenticated using (
  public.is_org_staff(org_id)
  or user_id = auth.uid()
  or (status = 'active' and public.my_family_linked_to(org_id)));

-- 49) Foreign keys section 47 missed, whose parent rows are deleted in bulk or once per account:
--     - lab_kits.test_id (drug tests): deleting a family scanned every lab kit once per deleted drug test (6.9 s at
--       100,000 kits);
--     - crisis_sessions.link_id (family links): deleting a practice scanned the crisis sessions once per link, so it
--       grew with the square of the practice's size (2.3 s at 5,000 links);
--     - care_history_access.handoff_id and crisis_sessions.credit_id, deleted with handoffs and credits;
--     - the columns that point at auth.users (admin_audit, crisis_credits, family_subscriptions, org_staff,
--       practice_checkouts, push_tokens): one scan each per deleted account.
--     Every foreign key in the public schema now has an index that starts with its column.
create index if not exists lab_kits_test_id_idx on public.lab_kits (test_id) where test_id is not null;
create index if not exists crisis_sessions_link_id_idx on public.crisis_sessions (link_id);
create index if not exists care_history_access_handoff_id_idx on public.care_history_access (handoff_id);
create index if not exists crisis_sessions_credit_id_idx on public.crisis_sessions (credit_id);
create index if not exists admin_audit_admin_user_id_idx on public.admin_audit (admin_user_id);
create index if not exists crisis_credits_purchased_by_idx on public.crisis_credits (purchased_by);
create index if not exists family_subscriptions_subscriber_user_id_idx on public.family_subscriptions (subscriber_user_id);
create index if not exists org_staff_user_id_idx on public.org_staff (user_id);
create index if not exists practice_checkouts_created_by_idx on public.practice_checkouts (created_by);
create index if not exists push_tokens_user_id_idx on public.push_tokens (user_id);

-- 50) Announcing deletes (section 25): the cleanup of an announced family's old events was planned as a loop over
--     every event row, each one re-running the "is this family among the deleted ones" lookup with an index scan on
--     the event time alone, and it ran on every table a delete cascaded through, even where nothing was deleted.
--     Deleting the crisis line practice with 5,000 family links took about 4.3 s, almost all of it here. The
--     cleanup now starts from the deleted families (one index lookup per family on (family_id, at)), locks what it
--     removes once (still skipping rows another delete holds), and a delete that removed no rows with a family
--     does nothing at all. The same events are written and the same one-hour window is kept.
create or replace function public.announce_family_delete()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from gone g where g.family_id is not null) then return null; end if;
  insert into family_change_events(family_id) select distinct g.family_id from gone g where g.family_id is not null;
  with doomed as materialized (
    select e.id
      from (select distinct g.family_id from gone g where g.family_id is not null) f
      join family_change_events e on e.family_id = f.family_id and e.at < now() - interval '1 hour'
       for update of e skip locked)
  delete from family_change_events d using doomed where d.id = doomed.id;
  return null;
end $$;
revoke all on function public.announce_family_delete() from public, anon, authenticated;

-- 51) The server's clock for the app: a phone whose clock is hours off judged time-limited things by it (a clock 25 h
--     fast ended a fresh 24-hour SOS session at once, and showed a paying family as free near the end of its
--     period). server_now() lets the app measure its clock's offset against the server's. It only reads the time,
--     so it needs no definer rights; signed-in users only.
create or replace function public.server_now()
returns timestamptz language sql stable as $$
  select now();
$$;
revoke all on function public.server_now() from public, anon;
grant execute on function public.server_now() to authenticated;

-- 52) radar_is_shared answered for any family to any signed-in user, so someone outside a family could learn whether
--     it shares its warning-signs radar. It now answers only for a family the caller is an active member of (false
--     otherwise). Its one caller, the warning_observations read policy, already requires membership.
create or replace function public.radar_is_shared(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select radar_shared from families where id = fid and is_family_member(fid)), false);
$$;
revoke all on function public.radar_is_shared(uuid) from public, anon;
grant execute on function public.radar_is_shared(uuid) to authenticated;

-- 53) Money requests: a pending request was decided only when its own row was updated, so a change to who can vote
--     or to the family's rule left it pending though it now met the rule (or could no longer be approved): after one
--     parent's yes, removing the other parent (remove_member, an admin removal, account deletion) or lowering
--     approvalsNeeded changed nothing until some unrelated edit of the request flipped it. Now a change to a
--     member's status, role or account, a member's deletion, or a change to finance_rules re-checks that family's
--     pending requests by a no-op update, so guard_finance_request recounts them as it does for a vote. The no-op
--     changes no vote (the guard takes only the caller's own vote from an update, and this one sends theirs back
--     unchanged), and nothing loops: the guard writes neither table these triggers watch. A family that is being
--     deleted is skipped (its requests go with it).
create or replace function public.recheck_pending_money()
returns trigger language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  if tg_table_name = 'families' then fid := new.id;
  elsif tg_op = 'DELETE' then fid := old.family_id;
  else fid := new.family_id;
  end if;
  if fid is null or not exists (select 1 from families where id = fid) then return null; end if;
  update finance_requests set votes = votes where family_id = fid and status = 'pending';
  return null;
end $$;
revoke all on function public.recheck_pending_money() from public, anon, authenticated;

drop trigger if exists recheck_pending_money on public.family_members;
create trigger recheck_pending_money after update on public.family_members
  for each row when (old.status is distinct from new.status or old.role is distinct from new.role
                     or old.user_id is distinct from new.user_id)
  execute function public.recheck_pending_money();
drop trigger if exists recheck_pending_money_delete on public.family_members;
create trigger recheck_pending_money_delete after delete on public.family_members
  for each row execute function public.recheck_pending_money();
drop trigger if exists recheck_pending_money on public.families;
create trigger recheck_pending_money after update on public.families
  for each row when (old.finance_rules is distinct from new.finance_rules)
  execute function public.recheck_pending_money();

-- 54) Re-checking money requests (section 53) updated a family's pending requests in the order the table scan met
--     them. A vote committed in between moves a request to another place in the table, so two re-checks in one
--     family at once (a parent approved while another is removed) could meet the rows in different orders and
--     deadlock, failing one of them. The re-check now locks that family's pending requests in id order first, then
--     updates them, so concurrent re-checks queue instead. (It doesn't lock the family row: a pending joiner
--     withdrawing would then deadlock with it.)
create or replace function public.recheck_pending_money()
returns trigger language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  if tg_table_name = 'families' then fid := new.id;
  elsif tg_op = 'DELETE' then fid := old.family_id;
  else fid := new.family_id;
  end if;
  if fid is null or not exists (select 1 from families where id = fid) then return null; end if;
  perform 1 from finance_requests where family_id = fid and status = 'pending' order by id for update;
  update finance_requests set votes = votes where family_id = fid and status = 'pending';
  return null;
end $$;
revoke all on function public.recheck_pending_money() from public, anon, authenticated;

-- 55) Deleting a member who has pending money requests (account deletion, an admin removal) deleted those requests
--     through the foreign-key cascade, in the order the table scan met them, while a re-check in the same family
--     (section 54: a parent approved, a role changed, a pending joiner withdrew) locks the pending requests in id
--     order. The two could each hold a request the other wanted and deadlock, failing one of them. A member's
--     deletion now first locks the family's pending requests in id order, as the re-check does, so the cascade
--     finds them already held and the two queue instead. A family that is being deleted is skipped (its requests
--     go with it, and the re-check skips it too).
create or replace function public.lock_pending_money_before_delete()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from families where id = old.family_id) then return old; end if;
  perform 1 from finance_requests where family_id = old.family_id and status = 'pending' order by id for update;
  return old;
end $$;
revoke all on function public.lock_pending_money_before_delete() from public, anon, authenticated;

drop trigger if exists lock_pending_money_before_delete on public.family_members;
create trigger lock_pending_money_before_delete before delete on public.family_members
  for each row execute function public.lock_pending_money_before_delete();

-- 55b) One statement that deleted several members of a family that stays (a bulk delete), one of whom had pending
--     requests, failed: the re-check (section 53) run for an earlier row of the statement updated that member's
--     requests before the cascade for the member's own row had deleted them, and the update's foreign-key check
--     found the member gone. The re-check now leaves out requests whose requester is gone; the cascade deletes them.
create or replace function public.recheck_pending_money()
returns trigger language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  if tg_table_name = 'families' then fid := new.id;
  elsif tg_op = 'DELETE' then fid := old.family_id;
  else fid := new.family_id;
  end if;
  if fid is null or not exists (select 1 from families where id = fid) then return null; end if;
  perform 1 from finance_requests where family_id = fid and status = 'pending' order by id for update;
  update finance_requests f set votes = votes where f.family_id = fid and f.status = 'pending'
    and exists (select 1 from family_members m where m.id = f.requester_id);
  return null;
end $$;
revoke all on function public.recheck_pending_money() from public, anon, authenticated;

-- 55c) Money requests: any family member could set a request's receipt_path to anything, such as an outside web
--     address or another request's photo in the family's folder (the app shows neither, but a member's account
--     deletion removes the stored photos of their own requests, so pointing at another request's photo would remove
--     it). guard_finance_request now takes a new or changed receipt_path only when it is empty or the path the app's
--     upload writes for that request: <family id>/<request id>-<milliseconds>.jpg in the receipts bucket, with no
--     scheme and no "..". A value already saved is kept when an update leaves it unchanged. Everything else in the
--     guard is as in section 36b.
create or replace function public.guard_finance_request()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  me uuid := my_member_id(new.family_id);
  k text;
  approvers int;
  needed int;
  yes int;
  no int;
begin
  if tg_op = 'INSERT' then
    if not exists (select 1 from family_members where id = new.requester_id and family_id = new.family_id) then
      raise exception 'the person asking must be in this family';
    end if;
    -- Logging a request "for" another parent/partner would take their vote away; they log their own.
    if me is not null and new.requester_id <> me and exists (
      select 1 from family_members where id = new.requester_id and user_id is not null and status = 'active'
        and role in ('parent', 'spouse', 'grandparent')) then
      raise exception 'a parent or partner logs their own money requests';
    end if;
    if new.receipt_path is not null and new.receipt_path !~ ('^' || new.family_id::text || '/' || new.id::text || '-[0-9]{1,15}\.jpg$') then
      raise exception 'a receipt is a photo in this request''s own receipts folder';
    end if;
    new.status := 'pending';
    new.votes := '{}';
    new.receipt_confirmed := false;
    new.decided_at := null;
    return new;
  end if;

  -- A request stays in its family: who may vote, and how many yeses it needs, are that family's.
  if new.family_id is distinct from old.family_id then raise exception 'a money request stays in its family'; end if;
  me := my_member_id(old.family_id);

  -- A receipt is the photo the app uploaded for this request (receipts.ts: <family id>/<request id>-<ms>.jpg), never
  -- an outside address or another request's photo. An unchanged value is kept as it is.
  if new.receipt_path is distinct from old.receipt_path and new.receipt_path is not null
     and new.receipt_path !~ ('^' || old.family_id::text || '/' || old.id::text || '-[0-9]{1,15}\.jpg$') then
    raise exception 'a receipt is a photo in this request''s own receipts folder';
  end if;

  -- Request details are fixed once created.
  new.requester_id := old.requester_id;
  new.amount := old.amount;
  new.purpose := old.purpose;
  new.pay_to := old.pay_to;
  new.category := old.category;
  new.created_at := old.created_at;

  -- Only the caller's own vote is taken from the update; everyone else's votes come from the database.
  -- (Two parents voting at once from stale copies then both count, instead of one being rejected.)
  if (old.votes -> me::text) is distinct from (new.votes -> me::text) then
    if me is null then raise exception 'you can only cast your own vote'; end if;
    if me = old.requester_id then raise exception 'you cannot vote on your own request'; end if;
    if not exists (select 1 from family_members where id = me and role in ('parent','spouse','grandparent')) then
      raise exception 'only parents or partners vote on money';
    end if;
  end if;
  new.votes := case
    when me is null then old.votes
    when new.votes ? me::text then (old.votes - me::text) || jsonb_build_object(me::text, new.votes -> me::text)
    else old.votes - me::text
  end;

  if old.status = 'pending' then
    select count(*) into approvers from family_members
      where family_id = old.family_id and role in ('parent','spouse','grandparent') and id <> new.requester_id
        and status = 'active' and user_id is not null;
    -- approvalsNeeded as the parents saved it: a whole number (a huge one means every approver), anything else 2.
    select greatest(1, least(case when jsonb_typeof(f.finance_rules -> 'approvalsNeeded') = 'number'
                                       and (f.finance_rules ->> 'approvalsNeeded') ~ '^[0-9]+$'
                                  then case when length(f.finance_rules ->> 'approvalsNeeded') > 6 then 999999
                                            else (f.finance_rules ->> 'approvalsNeeded')::int end
                                  else 2 end,
                             greatest(approvers, 1))) into needed
      from families f where f.id = old.family_id;
    select count(*) filter (where v.value = 'yes'), count(*) filter (where v.value = 'no') into yes, no
      from jsonb_each_text(new.votes) v
      join family_members m on m.id::text = v.key and m.role in ('parent','spouse','grandparent') and m.id <> new.requester_id
        and m.family_id = old.family_id and m.status = 'active' and m.user_id is not null;
    -- Declined only when a "no" was cast and the noes leave too few voters to reach the yeses needed. With no one
    -- eligible to vote (approvers = 0) a request stays pending, as it is saved, instead of being declined on its
    -- first update (a receipt attached).
    new.status := case when yes >= needed then 'approved' when no > 0 and no > approvers - needed then 'declined' else 'pending' end;
    new.decided_at := case when new.status <> 'pending' then now() else null end;
  else
    new.status := old.status;
    new.decided_at := old.decided_at;
    new.votes := old.votes;
  end if;
  return new;
end $$;

-- 56) Medications: meds_read let a member read a private medication only when it was their own. Whoever looks after a
--     member with no account of their own (can_act_for: yourself, or a member of your family with no account who
--     hasn't left) could still read it back, but only through meds_write, which is "for all" and so also covers
--     reading; splitting that policy by command would have hidden such a medication from everyone. meds_read now
--     says it itself, matching the app's visibleMeds: shared ones, plus the ones you look after. A member with an
--     account still reads their own private medications alone (can_act_for gives no one else theirs).
drop policy if exists meds_read on public.medications;
create policy meds_read on public.medications for select
  using (public.is_family_member(family_id) and (share_with_family or public.can_act_for(member_id)));

-- 56b) The admin portal's member removal deleted the member row (and their chat and practice messages) with plain
--     deletes and no family lock. When the member was the one who turned insights on, the delete's
--     "on delete set null" updates the family row after the member's requests are locked (section 55), while
--     account deletion, remove_member and a finance-rules change lock the family row first and the requests after:
--     the two could deadlock. admin_remove_member does the removal in one transaction under the family's lock,
--     taken first as delete_account_membership and remove_member do. Under that lock it also re-checks that the
--     family keeps another active account ('last_account', as the portal's own check said before the delete).
--     Only the service role (the admin function) may call it. It answers 'gone' when there is no such member.
create or replace function public.admin_remove_member(p_member uuid)
returns text language plpgsql security definer set search_path = public as $$
declare fid uuid; target family_members;
begin
  select family_id into fid from family_members where id = p_member;
  if fid is null then return 'gone'; end if;
  perform 1 from families where id = fid for update;
  select * into target from family_members where id = p_member;
  if target.id is null then return 'gone'; end if;
  if target.status = 'active' and target.user_id is not null and not exists (
       select 1 from family_members m where m.family_id = fid and m.id <> p_member and m.user_id is not null and m.status = 'active') then
    raise exception 'last_account';
  end if;
  delete from chat_messages where member_id = p_member;
  delete from care_messages where sender_member_id = p_member;
  delete from family_members where id = p_member;
  return 'removed';
end $$;
revoke all on function public.admin_remove_member(uuid) from public, anon, authenticated;
grant execute on function public.admin_remove_member(uuid) to service_role;

-- 57) Turning sharing off didn't reach the family's other phones until their next full read: once a letter's
--     share_family (or share_pro) or a medication's share_with_family goes from on to off, the others can no longer
--     read the row, so Realtime sends them no UPDATE, and the item stayed on their screens. Such an update now adds
--     the same cue a delete does (section 25): one family_change_events row per family the statement withdrew
--     something from, which makes the family's phones read again (subscribeFamily in src/store/sync.ts). Old cues
--     of those families are cleared as announce_family_delete does. An update that withdraws nothing adds nothing.
create or replace function public.announce_share_withdrawn()
returns trigger language plpgsql security definer set search_path = public as $$
declare fids uuid[];
begin
  if tg_table_name = 'medications' then
    select array_agg(distinct o.family_id) into fids
      from was o join now_rows n on n.id = o.id
     where o.share_with_family and not n.share_with_family;
  else
    select array_agg(distinct o.family_id) into fids
      from was o join now_rows n on n.id = o.id
     where (o.share_family and not n.share_family) or (o.share_pro and not n.share_pro);
  end if;
  if fids is null then return null; end if;
  insert into family_change_events(family_id) select unnest(fids);
  with doomed as materialized (
    select e.id
      from unnest(fids) f(family_id)
      join family_change_events e on e.family_id = f.family_id and e.at < now() - interval '1 hour'
       for update of e skip locked)
  delete from family_change_events d using doomed where d.id = doomed.id;
  return null;
end $$;
revoke all on function public.announce_share_withdrawn() from public, anon, authenticated;

drop trigger if exists announce_share_withdrawn on public.intervention_letters;
create trigger announce_share_withdrawn after update on public.intervention_letters
  referencing old table as was new table as now_rows
  for each statement execute function public.announce_share_withdrawn();
drop trigger if exists announce_share_withdrawn on public.medications;
create trigger announce_share_withdrawn after update on public.medications
  referencing old table as was new table as now_rows
  for each statement execute function public.announce_share_withdrawn();

-- 58a) Family Insights: the nightly run (22:00 UTC) asked for at most 40 families, so past 40 families a day the
--     rest waited days for the evening refresh the app promises. The same job now runs every hour with the same
--     limit; families_needing_insights still skips a family read in the last 20 hours, so none is read twice a day.
--     (A plain replay without pg_cron has no cron.job: nothing to schedule there.)
do $$
begin
  if to_regclass('cron.job') is null then return; end if;
  if exists (select 1 from cron.job where jobname = 'family-insights') then perform cron.unschedule('family-insights'); end if;
  perform cron.schedule('family-insights', '0 * * * *', $cron$ select public.call_edge('insights', jsonb_build_object('familyId', family_id, 'trigger', 'daily')) from public.families_needing_insights(40) $cron$);
end $$;

-- 58b) A family couldn't change its invite code, so a removed member kept it and could keep asking to join (each
--     request alerting every approver). regenerate_family_code gives the family a new code, in the format and
--     alphabet new families get (8 upper-case hex characters), trying again if it is taken, and returns it. Only an
--     active approver of that family may call it. remove_member doesn't change the code itself: the family may have
--     shared it on purpose.
create or replace function public.regenerate_family_code(p_family uuid)
returns text language plpgsql security definer set search_path = public as $$
declare code text; tries int := 0;
begin
  if p_family is null or not is_family_approver(p_family) then
    raise exception 'only a parent or partner can change the family code';
  end if;
  loop
    tries := tries + 1;
    code := upper(substr(encode(extensions.gen_random_bytes(6), 'hex'), 1, 8));
    begin
      update families set invite_code = code where id = p_family and invite_code is distinct from code;
      if found then return code; end if;
    exception when unique_violation then
      null; -- another family has it: try another
    end;
    if tries >= 10 then raise exception 'could not make a new family code, please try again'; end if;
  end loop;
end $$;
revoke all on function public.regenerate_family_code(uuid) from public, anon, service_role;
grant execute on function public.regenerate_family_code(uuid) to authenticated;

-- 58c) Hourly insights (58a) would try a family whose read keeps failing (the AI or a read fails, nothing is stored)
--     every hour: it keeps its old last-read time, so it is picked first again each run. families_needing_insights
--     is now the run's claim: it skips a family tried in the last 6 hours and stamps insights_tried_at on the families
--     it returns, in the same statement (it is no longer stable). The 20-hour rule after a stored read, the ordering
--     (oldest read first) and the limit are unchanged. Only the hourly job calls it; asking for a read in the app
--     doesn't use it or the stamp. insights_tried_at is the server's: an app write can't change it (as radar_alert_at).
alter table public.families add column if not exists insights_tried_at timestamptz;

-- Same as 20261031000100_stage_onboarding, plus insights_tried_at.
create or replace function public.guard_family_update()
returns trigger language plpgsql as $$
begin
  -- Only direct app writes are checked (security-definer RPCs and the service role run as other roles).
  if current_user in ('authenticated', 'anon') then
    if new.insights_enabled is distinct from old.insights_enabled or new.insights_enabled_by is distinct from old.insights_enabled_by then
      raise exception 'use set_insights_enabled to change Family Insights';
    end if;
    if not is_family_approver(old.id)
       and (new.finance_rules is distinct from old.finance_rules or new.name is distinct from old.name or new.invite_code is distinct from old.invite_code
            or new.radar_shared is distinct from old.radar_shared) then
      raise exception 'only a parent or partner can change family settings';
    end if;
    if not is_family_helper(old.id)
       and (new.stage is distinct from old.stage or new.program_started_at is distinct from old.program_started_at
            or new.outreach_rotation is distinct from old.outreach_rotation or new.risk_dates is distinct from old.risk_dates
            or new.came_home is distinct from old.came_home
            or new.focus is distinct from old.focus or new.first_step_done_at is distinct from old.first_step_done_at) then
      raise exception 'family helpers set the family''s stage, program and safety plan';
    end if;
    if new.radar_alert_at is distinct from old.radar_alert_at then
      raise exception 'radar alerts are set by the server';
    end if;
    if new.insights_tried_at is distinct from old.insights_tried_at then
      raise exception 'insights runs are set by the server';
    end if;
  end if;
  return new;
end $$;

create or replace function public.families_needing_insights(p_limit int default 40)
returns table (family_id uuid) language sql volatile security definer set search_path = public as $$
  with last as (select f.id, coalesce(max(i.created_at), 'epoch'::timestamptz) at from families f
                left join family_insights i on i.family_id = f.id
                where f.insights_enabled
                  and (f.insights_tried_at is null or f.insights_tried_at < now() - interval '6 hours')
                group by f.id),
  picked as materialized (
    select l.id, l.at from last l
    where l.at < now() - interval '20 hours'
      and family_is_premium(l.id)
      and (exists (select 1 from chat_messages c where c.family_id = l.id and c.at > l.at)
        or exists (select 1 from conversation_logs v where v.family_id = l.id and v.created_at > l.at)
        or exists (select 1 from check_ins k where k.family_id = l.id
                   and coalesce(k.updated_at, k.created_at, k.day::timestamp at time zone 'UTC') > l.at)
        or exists (select 1 from drug_tests d where d.family_id = l.id and d.created_at > l.at))
      -- Enough to read (as the insights function counts it: chat since 30 days ago; logs and check-ins by UTC day).
      and ((select count(*) from (select 1 from chat_messages c where c.family_id = l.id and c.at >= now() - interval '30 days' limit 2) x)
           + (select count(*) from (select 1 from conversation_logs v where v.family_id = l.id
                                    and v.day >= ((now() - interval '30 days') at time zone 'UTC')::date limit 2) y) >= 2
        or exists (select 1 from check_ins k where k.family_id = l.id and k.day >= ((now() - interval '30 days') at time zone 'UTC')::date))
      and exists (select 1 from family_members m where m.family_id = l.id and m.status = 'active' and m.role <> 'recovery' and m.user_id is not null)
    order by l.at
    limit p_limit),
  -- The claim. Checked again on the row it updates, so a run overlapping another doesn't take a family twice.
  claimed as (
    update families f set insights_tried_at = now() from picked p
     where f.id = p.id and (f.insights_tried_at is null or f.insights_tried_at < now() - interval '6 hours')
    returning f.id)
  select p.id from picked p join claimed c on c.id = p.id order by p.at;
$$;
revoke all on function public.families_needing_insights(int) from public, anon, authenticated;

-- 59a) A family member added without an account (a placeholder, e.g. "Grandma") could never be removed by the
--     family: remove_member answered 'no such member' for any row without an account, family_members has no delete
--     policy, and only the admin portal could delete it. remove_member now also takes a placeholder that hasn't left,
--     for an approver only, under the same family lock, and marks it left the way a removed account is marked
--     (left_at; the row stays, so dose logs, money requests and other references keep their member). A left
--     member is already left out everywhere a removed account is: the app's member lists (left), can_act_for (no one
--     acts for them or reads their private medications), boundary and pact answers, and the money re-check (a
--     member without an account never counts as an approver). Accounts are handled exactly as before; an
--     already-removed member still answers 'no such member'.
create or replace function public.remove_member(p_member uuid)
returns void language plpgsql security definer set search_path = public as $$
declare fid uuid; target family_members;
begin
  select family_id into fid from family_members where id = p_member;
  if fid is null then raise exception 'no such member'; end if;
  perform 1 from families where id = fid for update;
  select * into target from family_members where id = p_member;
  if target.id is null then raise exception 'no such member'; end if;
  if target.user_id is null then
    -- A placeholder (no account). One removed before, or an account removed before (user_id cleared), has left.
    if target.left_at is not null then raise exception 'no such member'; end if;
    if not is_family_approver(target.family_id) then
      raise exception 'only a parent or partner can remove someone';
    end if;
    perform set_config('familybridge.removing', 'on', true);
    update family_members set left_at = now() where id = p_member;
    return;
  end if;
  if target.user_id <> auth.uid() and not is_family_approver(target.family_id) then
    raise exception 'only a parent or partner can remove someone';
  end if;
  if target.status = 'active' and not exists (
       select 1 from family_members m where m.family_id = target.family_id and m.id <> target.id
         and m.user_id is not null and m.status = 'active') then
    raise exception 'last_account'
      using hint = 'You''re the last account in this family: use Delete account instead.';
  end if;
  perform set_config('familybridge.removing', 'on', true);
  update family_members set user_id = null, left_at = now() where id = p_member;
  delete from push_tokens where user_id = target.user_id
    and not exists (select 1 from family_members m where m.user_id = target.user_id and m.status = 'active')
    and not exists (select 1 from org_staff o where o.user_id = target.user_id and o.status = 'active');
end $$;
revoke all on function public.remove_member(uuid) from public, anon;
grant execute on function public.remove_member(uuid) to authenticated;

-- 59b) A practice owner couldn't change the staff code, so a removed staff member could keep asking to rejoin.
--     regenerate_staff_code gives the practice a new staff code in the format new practices get (8 upper-case hex
--     characters), trying again when it is taken or equals the current one, and returns it. Only an active owner of
--     the practice may call it. (guard_org_update keeps app writes off staff_code; this runs as its owner, so the
--     guard leaves it alone.)
create or replace function public.regenerate_staff_code(p_org uuid)
returns text language plpgsql security definer set search_path = public as $$
declare code text; tries int := 0;
begin
  if p_org is null or not is_org_owner(p_org) then
    raise exception 'only the practice owner can change the staff code';
  end if;
  loop
    tries := tries + 1;
    code := upper(substr(encode(extensions.gen_random_bytes(6), 'hex'), 1, 8));
    begin
      update organizations set staff_code = code where id = p_org and staff_code is distinct from code;
      if found then return code; end if;
    exception when unique_violation then
      null; -- another practice has it: try another
    end;
    if tries >= 10 then raise exception 'could not make a new staff code, please try again'; end if;
  end loop;
end $$;
revoke all on function public.regenerate_staff_code(uuid) from public, anon, service_role;
grant execute on function public.regenerate_staff_code(uuid) to authenticated;

-- 59c) Care tasks for someone who left: removing a member (or leaving on your own) left their open tasks assigned to
--     them, so a task stayed on its own for someone who is gone (and the practice could still give a new task to a
--     member who had left). remove_member now makes each open task for the member a whole-family one (assigned to
--     no one), in the same transaction that marks them left, for an account and a member without one alike. Done
--     tasks keep who they were for, as history. The task guard lets exactly that change through while a removal
--     runs: an open task whose assignee has left goes to no one, and nothing else on the row changes; every other
--     client change is checked as before. Deleting a member (account deletion, the admin portal) already clears
--     every task for them through the foreign key. Tasks already assigned to someone who left are cleared once here.
--     And a care task can no longer be given to a member who has left, when it is made or reassigned ('that person
--     has left this family'); other records keep pointing at members who left, as history.
create or replace function public.guard_task_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if pg_trigger_depth() > 1 then return new; end if;
  -- A removal (remove_member) making an open task for the member who left a whole-family one, and nothing else.
  if coalesce(current_setting('familybridge.removing', true), '') = 'on'
     and old.done_at is null and old.assigned_member_id is not null and new.assigned_member_id is null
     and (to_jsonb(new) - 'assigned_member_id') = (to_jsonb(old) - 'assigned_member_id')
     and exists (select 1 from family_members m where m.id = old.assigned_member_id and m.left_at is not null) then
    return new;
  end if;
  if not pro_linked(old.family_id, old.org_id) then
    if new.title <> old.title or new.detail is distinct from old.detail or new.due_day is distinct from old.due_day
       or new.assigned_member_id is distinct from old.assigned_member_id or new.family_id <> old.family_id or new.org_id <> old.org_id then
      raise exception 'only the professional can change a task';
    end if;
    new.created_at := old.created_at;
    new.created_by_staff_id := old.created_by_staff_id;
    if new.done_at is not null and old.done_at is null then
      new.done_by_member_id := my_member_id(old.family_id);
      new.done_at := now();
    elsif new.done_at is not null then
      new.done_by_member_id := old.done_by_member_id;
      new.done_at := old.done_at;
    else
      new.done_by_member_id := null;
    end if;
  end if;
  return new;
end $$;

create or replace function public.verify_member_family()
returns trigger language plpgsql security definer set search_path = public as $$
declare c text; v uuid;
begin
  foreach c in array tg_argv loop
    v := (to_jsonb(new) ->> c)::uuid;
    continue when v is null;
    continue when tg_op = 'UPDATE' and new.family_id = old.family_id and v is not distinct from (to_jsonb(old) ->> c)::uuid;
    if not exists (select 1 from family_members m where m.id = v and m.family_id = new.family_id) then
      raise exception 'that person is not in this family' using errcode = '23514';
    end if;
    -- A care task is for someone still in the family (other records keep a member who left, as history).
    if tg_table_name = 'care_tasks' and c = 'assigned_member_id'
       and exists (select 1 from family_members m where m.id = v and m.left_at is not null) then
      raise exception 'that person has left this family' using errcode = '23514';
    end if;
  end loop;
  return new;
end $$;
revoke all on function public.verify_member_family() from public, anon, authenticated;

create or replace function public.remove_member(p_member uuid)
returns void language plpgsql security definer set search_path = public as $$
declare fid uuid; target family_members;
begin
  select family_id into fid from family_members where id = p_member;
  if fid is null then raise exception 'no such member'; end if;
  perform 1 from families where id = fid for update;
  select * into target from family_members where id = p_member;
  if target.id is null then raise exception 'no such member'; end if;
  if target.user_id is null then
    -- A placeholder (no account). One removed before, or an account removed before (user_id cleared), has left.
    if target.left_at is not null then raise exception 'no such member'; end if;
    if not is_family_approver(target.family_id) then
      raise exception 'only a parent or partner can remove someone';
    end if;
    perform set_config('familybridge.removing', 'on', true);
    update family_members set left_at = now() where id = p_member;
    update care_tasks set assigned_member_id = null
     where family_id = target.family_id and assigned_member_id = p_member and done_at is null;
    return;
  end if;
  if target.user_id <> auth.uid() and not is_family_approver(target.family_id) then
    raise exception 'only a parent or partner can remove someone';
  end if;
  if target.status = 'active' and not exists (
       select 1 from family_members m where m.family_id = target.family_id and m.id <> target.id
         and m.user_id is not null and m.status = 'active') then
    raise exception 'last_account'
      using hint = 'You''re the last account in this family: use Delete account instead.';
  end if;
  perform set_config('familybridge.removing', 'on', true);
  update family_members set user_id = null, left_at = now() where id = p_member;
  update care_tasks set assigned_member_id = null
   where family_id = target.family_id and assigned_member_id = p_member and done_at is null;
  delete from push_tokens where user_id = target.user_id
    and not exists (select 1 from family_members m where m.user_id = target.user_id and m.status = 'active')
    and not exists (select 1 from org_staff o where o.user_id = target.user_id and o.status = 'active');
end $$;
revoke all on function public.remove_member(uuid) from public, anon;
grant execute on function public.remove_member(uuid) to authenticated;


do $$
begin
  perform set_config('familybridge.removing', 'on', true);
  update care_tasks t set assigned_member_id = null
    from family_members m
   where m.id = t.assigned_member_id and m.left_at is not null and t.done_at is null;
  perform set_config('familybridge.removing', '', true);
end $$;

-- 59d) Reopening a done task for someone who has left brought back an open task for a member who is gone (the
--     family or the practice un-ticking it; verify_member_family doesn't look, since the assignee isn't changing).
--     A done task reopened with the same assignee, who has left, now reopens as a whole-family one, whoever reopens
--     it. Nothing else changes: a family member still can't change who a task is for, and a task for a current
--     member reopens as theirs.
create or replace function public.guard_task_update()
returns trigger language plpgsql security definer set search_path = public as $$
declare reopened_unassigned boolean := false;
begin
  if pg_trigger_depth() > 1 then return new; end if;
  -- A removal (remove_member) making an open task for the member who left a whole-family one, and nothing else.
  if coalesce(current_setting('familybridge.removing', true), '') = 'on'
     and old.done_at is null and old.assigned_member_id is not null and new.assigned_member_id is null
     and (to_jsonb(new) - 'assigned_member_id') = (to_jsonb(old) - 'assigned_member_id')
     and exists (select 1 from family_members m where m.id = old.assigned_member_id and m.left_at is not null) then
    return new;
  end if;
  -- Reopening a done task whose assignee (unchanged) has left: it reopens for the whole family.
  if old.done_at is not null and new.done_at is null and old.assigned_member_id is not null
     and new.assigned_member_id is not distinct from old.assigned_member_id
     and exists (select 1 from family_members m where m.id = old.assigned_member_id and m.left_at is not null) then
    new.assigned_member_id := null;
    reopened_unassigned := true;
  end if;
  if not pro_linked(old.family_id, old.org_id) then
    if new.title <> old.title or new.detail is distinct from old.detail or new.due_day is distinct from old.due_day
       or (new.assigned_member_id is distinct from old.assigned_member_id and not reopened_unassigned)
       or new.family_id <> old.family_id or new.org_id <> old.org_id then
      raise exception 'only the professional can change a task';
    end if;
    new.created_at := old.created_at;
    new.created_by_staff_id := old.created_by_staff_id;
    if new.done_at is not null and old.done_at is null then
      new.done_by_member_id := my_member_id(old.family_id);
      new.done_at := now();
    elsif new.done_at is not null then
      new.done_by_member_id := old.done_by_member_id;
      new.done_at := old.done_at;
    else
      new.done_by_member_id := null;
    end if;
  end if;
  return new;
end $$;

-- 59e) A lab kit could be registered for a member who has left (register_lab_kit checked only status = 'active',
--     which a removed member keeps). It now also needs the member not to have left ('unknown member', as before for
--     anyone not in the family). Signature, grants and everything else are as they were.
create or replace function public.register_lab_kit(p_family uuid, p_member uuid, p_lab uuid, p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare kid uuid;
begin
  if my_member_id(p_family) is null then raise exception 'not a member of this family'; end if;
  if not exists (select 1 from family_members where id = p_member and family_id = p_family and status = 'active'
                 and left_at is null) then raise exception 'unknown member'; end if;
  if not exists (select 1 from lab_partners where id = p_lab and active) then raise exception 'lab not available'; end if;
  insert into lab_kits(family_id, member_id, lab_id, kit_code, registered_by)
  values (p_family, p_member, p_lab, upper(trim(p_code)), my_member_id(p_family))
  returning id into kid;
  return kid;
exception when unique_violation then
  raise exception 'kit already registered';
end $$;
revoke all on function public.register_lab_kit(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.register_lab_kit(uuid, uuid, uuid, text) to authenticated;

-- 59f) A drug test a family member logged could never be removed once that member had left (or deleted their
--     account, which clears logged_by_member): only its logger could delete it. A parent or partner (an approver)
--     can now delete the family's own entry whose logger is gone: left (no account, left_at set) or deleted. Lab
--     results and tests a professional or practice logged stay as they were, and nobody else's rights change;
--     correcting such a test (update) is still for its logger only. guard_drug_test runs on insert and update only,
--     and the delete still sends the family's change cue (announce_family_delete).
drop policy if exists tests_delete on public.drug_tests;
create policy tests_delete on public.drug_tests for delete
  using ((logged_by_member is not null and logged_by_member = public.my_member_id(family_id))
         or (logged_by_staff is not null and public.is_my_staff_id(logged_by_staff) and public.pro_can_view(family_id, 'tests'))
         or (logged_by_org is not null and public.pro_org_can_view(family_id, logged_by_org, 'tests'))
         or (lab_id is null and external_ref is null and logged_by_staff is null and logged_by_org is null
             and public.is_family_approver(family_id)
             and (logged_by_member is null
                  or exists (select 1 from public.family_members m where m.id = logged_by_member
                             and m.user_id is null and m.left_at is not null))));

-- 59g) Likewise a lab kit: one registered by a member who later left (or deleted their account, which clears
--     registered_by) could never be removed, since only its registrant could delete it. A parent or partner can now
--     delete a kit that is still only registered and whose registrant is gone (no account and left_at set, or
--     deleted). A kit the lab has moved on (collected, received, resulted, rejected) stays, as does a current
--     member's kit; there is still no update policy (status comes only from the lab). The delete still sends the
--     family's change cue (announce_family_delete).
drop policy if exists kits_delete on public.lab_kits;
create policy kits_delete on public.lab_kits for delete
  using ((status = 'registered' and registered_by = public.my_member_id(family_id))
         or (status = 'registered' and public.is_family_approver(family_id)
             and (registered_by is null
                  or exists (select 1 from public.family_members m where m.id = registered_by
                             and m.user_id is null and m.left_at is not null))));

-- 59h) Letters of a member who was removed: only a letter's author could change or delete it, so once the author
--     had left (remove_member keeps the row, without an account) nobody could delete their letters or stop sharing
--     them, and a letter shared with the practice stayed visible to it. A parent or partner (an approver) can now
--     delete such a letter (letters_delete), or turn its sharing off with unshare_letter, and nothing else: the text,
--     the recipient, the status and the feedback stay as the author left them, and sharing can't be turned on. The
--     author's own rights are as before (letters_update is unchanged). Unsharing is an RPC rather than an update
--     policy because an unshared letter is no longer readable by the approver, and an update the caller can't read
--     back is refused; the approver still can't read a removed author's unshared letters. Unsharing sends the
--     family's cue (announce_share_withdrawn) and a delete does too (announce_family_delete). (author_id can't be
--     null: deleting the author's row deletes their letters.)
drop policy if exists letters_delete on public.intervention_letters;
create policy letters_delete on public.intervention_letters for delete
  using (author_id = public.my_member_id(family_id)
         or (public.is_family_approver(family_id)
             and exists (select 1 from public.family_members m where m.id = author_id
                         and m.user_id is null and m.left_at is not null)));

create or replace function public.unshare_letter(p_letter uuid)
returns void language plpgsql security definer set search_path = public as $$
declare l intervention_letters;
begin
  select * into l from intervention_letters where id = p_letter;
  if l.id is null then raise exception 'no such letter'; end if;
  if not is_family_approver(l.family_id) then raise exception 'only a parent or partner can do this'; end if;
  if not exists (select 1 from family_members m where m.id = l.author_id and m.user_id is null and m.left_at is not null) then
    raise exception 'only the author can change a letter';
  end if;
  update intervention_letters set share_family = false, share_pro = false
   where id = p_letter and (share_family or share_pro);
end $$;
revoke all on function public.unshare_letter(uuid) from public, anon, service_role;
grant execute on function public.unshare_letter(uuid) to authenticated;

-- 59i) A practice's guidance and lead for a family: set_link_guidance always wrote both, so a staff member changing
--     only the lead from an older copy of the screen wiped a teammate's newer guidance (and a guidance edit wrote
--     back a stale lead). It takes p_fields now: the fields to change, 'guidance' and/or 'lead'; the other keeps
--     what is stored. Without p_fields (null) both are written, as before. Any other name, a null in the list or an
--     empty list is refused ('unknown field'). The caller checks are as before (an active link and staff of its
--     practice; a lead from outside the practice is ignored and the current lead kept; a null lead keeps it). A
--     new parameter rather than reading a null guidance as "keep", so a client that sends p_fields to a server
--     without this migration fails (no such function) instead of wiping the guidance. The old three-argument
--     function is dropped, so there is one set_link_guidance.
drop function if exists public.set_link_guidance(uuid, text, uuid);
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
  update family_links set
    guidance = case when set_guidance then left(coalesce(p_guidance, ''), 2000) else guidance end,
    lead_staff_id = case when set_lead and p_lead is not null
                              and exists (select 1 from org_staff s where s.id = p_lead and s.org_id = l.org_id)
                         then p_lead else lead_staff_id end
  where id = p_link;
end $$;
revoke all on function public.set_link_guidance(uuid, text, uuid, text[]) from public, anon;
grant execute on function public.set_link_guidance(uuid, text, uuid, text[]) to authenticated;

-- 59j) Insights queue: a family counted as having something new only for chat, conversation logs, check-ins and
--     drug tests, but the insights read also uses warning signs, hard moments, outreach, money requests,
--     appointments and meeting logs, so a family whose only news was, say, two warning signs and a hard moment
--     waited until someone chatted. Each of those counts now: a warning sign, a moment, a money request or a
--     meeting log saved since the last read (created_at), an outreach message sent since then (sent_at), and an
--     appointment whose time has come since then (appointments have no created_at; an upcoming one counting
--     would make the family new every day until it). The claim, the limit, the 20-hour spacing, Plus and the
--     enough-to-read rule are unchanged.
create or replace function public.families_needing_insights(p_limit int default 40)
returns table (family_id uuid) language sql volatile security definer set search_path = public as $$
  with last as (select f.id, coalesce(max(i.created_at), 'epoch'::timestamptz) at from families f
                left join family_insights i on i.family_id = f.id
                where f.insights_enabled
                  and (f.insights_tried_at is null or f.insights_tried_at < now() - interval '6 hours')
                group by f.id),
  picked as materialized (
    select l.id, l.at from last l
    where l.at < now() - interval '20 hours'
      and family_is_premium(l.id)
      and (exists (select 1 from chat_messages c where c.family_id = l.id and c.at > l.at)
        or exists (select 1 from conversation_logs v where v.family_id = l.id and v.created_at > l.at)
        or exists (select 1 from check_ins k where k.family_id = l.id
                   and coalesce(k.updated_at, k.created_at, k.day::timestamp at time zone 'UTC') > l.at)
        or exists (select 1 from drug_tests d where d.family_id = l.id and d.created_at > l.at)
        or exists (select 1 from warning_observations w where w.family_id = l.id and w.created_at > l.at)
        or exists (select 1 from family_moments o where o.family_id = l.id and o.created_at > l.at)
        or exists (select 1 from outreach_messages t where t.family_id = l.id and t.sent_at > l.at)
        or exists (select 1 from finance_requests r where r.family_id = l.id and r.created_at > l.at)
        or exists (select 1 from meeting_logs g where g.family_id = l.id and g.created_at > l.at)
        -- appointments keep no created_at: one whose time has come since the last read counts.
        or exists (select 1 from appointments a where a.family_id = l.id and a.at > l.at and a.at <= now()))
      -- Enough to read (as the insights function counts it: chat since 30 days ago; logs and check-ins by UTC day).
      and ((select count(*) from (select 1 from chat_messages c where c.family_id = l.id and c.at >= now() - interval '30 days' limit 2) x)
           + (select count(*) from (select 1 from conversation_logs v where v.family_id = l.id
                                    and v.day >= ((now() - interval '30 days') at time zone 'UTC')::date limit 2) y) >= 2
        or exists (select 1 from check_ins k where k.family_id = l.id and k.day >= ((now() - interval '30 days') at time zone 'UTC')::date))
      and exists (select 1 from family_members m where m.family_id = l.id and m.status = 'active' and m.role <> 'recovery' and m.user_id is not null)
    order by l.at
    limit p_limit),
  -- The claim. Checked again on the row it updates, so a run overlapping another doesn't take a family twice.
  claimed as (
    update families f set insights_tried_at = now() from picked p
     where f.id = p.id and (f.insights_tried_at is null or f.insights_tried_at < now() - interval '6 hours')
    returning f.id)
  select p.id from picked p join claimed c on c.id = p.id order by p.at;
$$;
revoke all on function public.families_needing_insights(int) from public, anon, authenticated;

-- 59k) Insights queue, continued: a new boundary didn't count as something new, and outreach was compared on sent_at,
--     which the phone sets, so a phone whose clock ran behind hid its outreach from the queue. A boundary saved
--     since the last read counts now, and outreach counts by a new created_at, the time the server saved the row
--     (existing rows take their sent_at, or now when that is in the future; sent_at stays the time the person
--     gave). The server sets created_at: an app write can't set or change it (the app doesn't send it). A "not
--     held" entry in a boundary's log has only a day, so it still doesn't count on its own (known gap). Everything
--     else in the queue is as in 59j.
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'outreach_messages' and column_name = 'created_at') then
    alter table public.outreach_messages add column created_at timestamptz not null default now();
    -- (59q) never in the future: a phone whose clock ran ahead set sent_at ahead too.
    update public.outreach_messages set created_at = least(sent_at, now());
  end if;
end $$;
create index if not exists outreach_family_created on public.outreach_messages (family_id, created_at desc);
create or replace function public.stamp_outreach_created()
returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then new.created_at := now(); else new.created_at := old.created_at; end if;
  end if;
  return new;
end $$;
revoke all on function public.stamp_outreach_created() from public, anon, authenticated;
drop trigger if exists stamp_outreach_created on public.outreach_messages;
create trigger stamp_outreach_created before insert or update on public.outreach_messages
  for each row execute function public.stamp_outreach_created();
create or replace function public.families_needing_insights(p_limit int default 40)
returns table (family_id uuid) language sql volatile security definer set search_path = public as $$
  with last as (select f.id, coalesce(max(i.created_at), 'epoch'::timestamptz) at from families f
                left join family_insights i on i.family_id = f.id
                where f.insights_enabled
                  and (f.insights_tried_at is null or f.insights_tried_at < now() - interval '6 hours')
                group by f.id),
  picked as materialized (
    select l.id, l.at from last l
    where l.at < now() - interval '20 hours'
      and family_is_premium(l.id)
      and (exists (select 1 from chat_messages c where c.family_id = l.id and c.at > l.at)
        or exists (select 1 from conversation_logs v where v.family_id = l.id and v.created_at > l.at)
        or exists (select 1 from check_ins k where k.family_id = l.id
                   and coalesce(k.updated_at, k.created_at, k.day::timestamp at time zone 'UTC') > l.at)
        or exists (select 1 from drug_tests d where d.family_id = l.id and d.created_at > l.at)
        or exists (select 1 from warning_observations w where w.family_id = l.id and w.created_at > l.at)
        or exists (select 1 from family_moments o where o.family_id = l.id and o.created_at > l.at)
        or exists (select 1 from outreach_messages t where t.family_id = l.id and t.created_at > l.at)
        or exists (select 1 from boundaries b where b.family_id = l.id and b.created_at > l.at)
        or exists (select 1 from finance_requests r where r.family_id = l.id and r.created_at > l.at)
        or exists (select 1 from meeting_logs g where g.family_id = l.id and g.created_at > l.at)
        -- appointments keep no created_at: one whose time has come since the last read counts.
        or exists (select 1 from appointments a where a.family_id = l.id and a.at > l.at and a.at <= now()))
      -- Enough to read (as the insights function counts it: chat since 30 days ago; logs and check-ins by UTC day).
      and ((select count(*) from (select 1 from chat_messages c where c.family_id = l.id and c.at >= now() - interval '30 days' limit 2) x)
           + (select count(*) from (select 1 from conversation_logs v where v.family_id = l.id
                                    and v.day >= ((now() - interval '30 days') at time zone 'UTC')::date limit 2) y) >= 2
        or exists (select 1 from check_ins k where k.family_id = l.id and k.day >= ((now() - interval '30 days') at time zone 'UTC')::date))
      and exists (select 1 from family_members m where m.family_id = l.id and m.status = 'active' and m.role <> 'recovery' and m.user_id is not null)
    order by l.at
    limit p_limit),
  -- The claim. Checked again on the row it updates, so a run overlapping another doesn't take a family twice.
  claimed as (
    update families f set insights_tried_at = now() from picked p
     where f.id = p.id and (f.insights_tried_at is null or f.insights_tried_at < now() - interval '6 hours')
    returning f.id)
  select p.id from picked p join claimed c on c.id = p.id order by p.at;
$$;
revoke all on function public.families_needing_insights(int) from public, anon, authenticated;

-- 59l) Push tokens: push_tokens_own was FOR ALL, so a signed-in user could insert or update any token text and
--     platform directly, around claim_push_token's checks. The app writes only through claim_push_token and
--     release_push_token (src/lib/push.ts) and the edge functions use the service role, so the owner keeps read
--     and delete only. The table also refuses a token that isn't an Expo push token and a platform other than ios
--     or android, the rules claim_push_token applies; NOT VALID, so rows already stored can't stop the migration
--     (a new or changed row is checked).
drop policy if exists push_tokens_own on public.push_tokens;
drop policy if exists push_tokens_read on public.push_tokens;
create policy push_tokens_read on public.push_tokens for select using (user_id = auth.uid());
drop policy if exists push_tokens_delete on public.push_tokens;
create policy push_tokens_delete on public.push_tokens for delete using (user_id = auth.uid());
alter table public.push_tokens drop constraint if exists push_tokens_token_format;
alter table public.push_tokens add constraint push_tokens_token_format
  check (token ~ '^Expo(nent)?PushToken\[[^\]]{8,200}\]$') not valid;
alter table public.push_tokens drop constraint if exists push_tokens_platform_check;
alter table public.push_tokens add constraint push_tokens_platform_check check (platform in ('ios', 'android')) not valid;

-- 59m) Deleting an account removed the person's chat and care messages, but the family's stored Family Insights
--     kept exact quotes of their words (the window's signals, the coaching's "said"). On deleting a membership, that
--     family's stored insights are deleted too; a Plus family with Insights on gets a fresh one on the next run
--     (the queue reads no insight as a long time since the last). crisis_session_reports (the practice's record)
--     are left alone. Everything else in the function is as in section 7.
create or replace function public.delete_account_membership(p_member uuid)
returns text language plpgsql security definer set search_path = public as $$
declare fid uuid; mine text;
begin
  select family_id into fid from family_members where id = p_member;
  if fid is null then return 'gone'; end if;
  perform 1 from families where id = fid for update;
  select status into mine from family_members where id = p_member;
  if mine is null then return 'gone'; end if;
  if mine = 'active'
     and not exists (select 1 from family_members where family_id = fid and id <> p_member and user_id is not null and status = 'active') then
    delete from families where id = fid;
    return 'family';
  end if;
  -- Their own words leave with them; shared family records they're part of are removed by cascade.
  delete from chat_messages where member_id = p_member;
  delete from care_messages where sender_member_id = p_member;
  -- Stored Family Insights quote their words (signals, coaching): the family's are removed; the next run makes new ones.
  delete from family_insights where family_id = fid;
  delete from family_members where id = p_member;
  return 'member';
end $$;

-- 59n) The admin portal's member removal (admin_remove_member, section 56b) has the same gap 59m closed for account
--     deletion: it removes the person's chat and care messages but kept the family's stored insights, which quote
--     them. It now deletes that family's stored insights too. Everything else is as in 56b (the lock, 'gone',
--     'last_account', service role only).
create or replace function public.admin_remove_member(p_member uuid)
returns text language plpgsql security definer set search_path = public as $$
declare fid uuid; target family_members;
begin
  select family_id into fid from family_members where id = p_member;
  if fid is null then return 'gone'; end if;
  perform 1 from families where id = fid for update;
  select * into target from family_members where id = p_member;
  if target.id is null then return 'gone'; end if;
  if target.status = 'active' and target.user_id is not null and not exists (
       select 1 from family_members m where m.family_id = fid and m.id <> p_member and m.user_id is not null and m.status = 'active') then
    raise exception 'last_account';
  end if;
  delete from chat_messages where member_id = p_member;
  delete from care_messages where sender_member_id = p_member;
  -- Stored Family Insights quote their words (signals, coaching): the family's are removed; the next run makes new ones.
  delete from family_insights where family_id = fid;
  delete from family_members where id = p_member;
  return 'removed';
end $$;
revoke all on function public.admin_remove_member(uuid) from public, anon, authenticated;
grant execute on function public.admin_remove_member(uuid) to service_role;

-- 59o) 59m and 59n cleared the family's stored insights for any membership deleted, a pending join request included.
--     A pending member can't post anything (is_family_member and my_member_id need 'active'), so that was pure loss,
--     and anyone with the invite code could ask to join and withdraw to wipe a family's insights again and again.
--     Insights are cleared now only when an active member's account goes (delete_account_membership) or an active
--     account is removed in the admin portal (admin_remove_member). clear_family_insights does the clearing for
--     both (service role and these functions only).
create or replace function public.clear_family_insights(p_family uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from family_insights where family_id = p_family;
end $$;
revoke all on function public.clear_family_insights(uuid) from public, anon, authenticated;
grant execute on function public.clear_family_insights(uuid) to service_role;
create or replace function public.delete_account_membership(p_member uuid)
returns text language plpgsql security definer set search_path = public as $$
declare fid uuid; mine text;
begin
  select family_id into fid from family_members where id = p_member;
  if fid is null then return 'gone'; end if;
  perform 1 from families where id = fid for update;
  select status into mine from family_members where id = p_member;
  if mine is null then return 'gone'; end if;
  if mine = 'active'
     and not exists (select 1 from family_members where family_id = fid and id <> p_member and user_id is not null and status = 'active') then
    delete from families where id = fid;
    return 'family';
  end if;
  -- Their own words leave with them; shared family records they're part of are removed by cascade.
  delete from chat_messages where member_id = p_member;
  delete from care_messages where sender_member_id = p_member;
  -- Stored Family Insights quote their words: cleared, but only for an active member (a pending one never posted).
  if mine = 'active' then perform clear_family_insights(fid); end if;
  delete from family_members where id = p_member;
  return 'member';
end $$;
create or replace function public.admin_remove_member(p_member uuid)
returns text language plpgsql security definer set search_path = public as $$
declare fid uuid; target family_members;
begin
  select family_id into fid from family_members where id = p_member;
  if fid is null then return 'gone'; end if;
  perform 1 from families where id = fid for update;
  select * into target from family_members where id = p_member;
  if target.id is null then return 'gone'; end if;
  if target.status = 'active' and target.user_id is not null and not exists (
       select 1 from family_members m where m.family_id = fid and m.id <> p_member and m.user_id is not null and m.status = 'active') then
    raise exception 'last_account';
  end if;
  delete from chat_messages where member_id = p_member;
  delete from care_messages where sender_member_id = p_member;
  -- Stored Family Insights quote their words: cleared, but only for an active account (a pending one never posted).
  if target.status = 'active' and target.user_id is not null then perform clear_family_insights(fid); end if;
  delete from family_members where id = p_member;
  return 'removed';
end $$;
revoke all on function public.admin_remove_member(uuid) from public, anon, authenticated;
grant execute on function public.admin_remove_member(uuid) to service_role;

-- 59p) An insights run already under way when a member's account went (it read the family first, then asked the AI)
--     stored its result afterwards, with the quotes of the person just removed. Clearing now stamps the family
--     (family_insights_cleared.cleared_at), and family_insights refuses a row made from a read that started before
--     that stamp (created_at is when the run started gathering) with 'insights_cleared'. The insights function
--     treats a failed insert like any other failure: the daily run logs it, a requested run answers that insights
--     are unavailable right now and doesn't count the free use (it's counted only after the insert); the next run
--     reads the family again. The stamp table is the server's only (no app access).
create table if not exists public.family_insights_cleared (
  family_id uuid primary key references public.families(id) on delete cascade,
  cleared_at timestamptz not null
);
alter table public.family_insights_cleared enable row level security;
revoke all on public.family_insights_cleared from public, anon, authenticated;

create or replace function public.clear_family_insights(p_family uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from family_insights where family_id = p_family;
  insert into family_insights_cleared(family_id, cleared_at) values (p_family, now())
  on conflict (family_id) do update set cleared_at = excluded.cleared_at;
end $$;
revoke all on function public.clear_family_insights(uuid) from public, anon, authenticated;
grant execute on function public.clear_family_insights(uuid) to service_role;

create or replace function public.guard_insight_after_clear()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from family_insights_cleared c where c.family_id = new.family_id and new.created_at < c.cleared_at) then
    raise exception 'insights_cleared' using errcode = '23514',
      detail = 'This insight was read before the family''s insights were cleared.';
  end if;
  return new;
end $$;
revoke all on function public.guard_insight_after_clear() from public, anon, authenticated;
drop trigger if exists guard_insight_after_clear on public.family_insights;
create trigger guard_insight_after_clear before insert on public.family_insights
  for each row execute function public.guard_insight_after_clear();

-- 59r) Registering a lab kit again after the answer was lost (a retry) said 'kit already registered' for the
--     family's own kit. When the kit code is already registered at that lab for the same family, member and lab, the
--     existing kit's id is returned; a kit registered to anyone else still answers 'kit already registered'. The
--     checks and everything else are as in 59e.
create or replace function public.register_lab_kit(p_family uuid, p_member uuid, p_lab uuid, p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare kid uuid;
begin
  if my_member_id(p_family) is null then raise exception 'not a member of this family'; end if;
  if not exists (select 1 from family_members where id = p_member and family_id = p_family and status = 'active'
                 and left_at is null) then raise exception 'unknown member'; end if;
  if not exists (select 1 from lab_partners where id = p_lab and active) then raise exception 'lab not available'; end if;
  insert into lab_kits(family_id, member_id, lab_id, kit_code, registered_by)
  values (p_family, p_member, p_lab, upper(trim(p_code)), my_member_id(p_family))
  returning id into kid;
  return kid;
exception when unique_violation then
  select k.id into kid from lab_kits k
   where k.lab_id = p_lab and k.kit_code = upper(trim(p_code)) and k.family_id = p_family and k.member_id = p_member;
  if kid is not null then return kid; end if;
  raise exception 'kit already registered';
end $$;
revoke all on function public.register_lab_kit(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.register_lab_kit(uuid, uuid, uuid, text) to authenticated;

-- 59s) 59o cleared insights in the admin portal only for an active member with an account. A member the family had
--     already removed (remove_member keeps status 'active', clears the account and sets left_at) still has chat and
--     care messages, which the admin removal deletes, but insights quoting them were kept. Such a member clears
--     them now too; a pending member still doesn't, and neither does a placeholder that never had an account.
create or replace function public.admin_remove_member(p_member uuid)
returns text language plpgsql security definer set search_path = public as $$
declare fid uuid; target family_members;
begin
  select family_id into fid from family_members where id = p_member;
  if fid is null then return 'gone'; end if;
  perform 1 from families where id = fid for update;
  select * into target from family_members where id = p_member;
  if target.id is null then return 'gone'; end if;
  if target.status = 'active' and target.user_id is not null and not exists (
       select 1 from family_members m where m.family_id = fid and m.id <> p_member and m.user_id is not null and m.status = 'active') then
    raise exception 'last_account';
  end if;
  delete from chat_messages where member_id = p_member;
  delete from care_messages where sender_member_id = p_member;
  -- Stored Family Insights quote their words: cleared for an active account, or one the family already removed
  -- (status stays 'active', the account is cleared and left_at set); not for a pending one, who never posted.
  if target.status = 'active' and (target.user_id is not null or target.left_at is not null) then
    perform clear_family_insights(fid);
  end if;
  delete from family_members where id = p_member;
  return 'removed';
end $$;
revoke all on function public.admin_remove_member(uuid) from public, anon, authenticated;
grant execute on function public.admin_remove_member(uuid) to service_role;

-- 59t) 59p stamped the clear with now(), when its transaction started, so a run that started while the clearing
--     transaction was still open (it read the old messages) had a later created_at and passed the check. The stamp is
--     now the clock at the end of the clear (clock_timestamp(), its last statement), and the insert check first
--     takes a share lock on the family's row, so it waits for a clear still in progress (which holds the row for
--     update) and then reads its stamp. Only the insights function adds insights, one insert on its own, so the
--     share lock can only wait, never deadlock (delete_account_membership and admin_remove_member lock the family
--     first, then delete; nothing locks the family and then inserts an insight).
create or replace function public.clear_family_insights(p_family uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from family_insights where family_id = p_family;
  insert into family_insights_cleared(family_id, cleared_at) values (p_family, clock_timestamp())
  on conflict (family_id) do update set cleared_at = excluded.cleared_at;
end $$;
revoke all on function public.clear_family_insights(uuid) from public, anon, authenticated;
grant execute on function public.clear_family_insights(uuid) to service_role;

create or replace function public.guard_insight_after_clear()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Wait for a clear of this family still in progress, then read its stamp (a new snapshot for this statement).
  perform 1 from families where id = new.family_id for share;
  if exists (select 1 from family_insights_cleared c where c.family_id = new.family_id and new.created_at < c.cleared_at) then
    raise exception 'insights_cleared' using errcode = '23514',
      detail = 'This insight was read before the family''s insights were cleared.';
  end if;
  return new;
end $$;
revoke all on function public.guard_insight_after_clear() from public, anon, authenticated;

-- 59u) The SOS cycle for a family without a Plus period (crisis_cycle's calendar month) was cut in the session's
--     time zone, which a signed-in caller can choose (PostgREST's Prefer: timezone=), so start_crisis_session could
--     count a different month and give a second included SOS. The month is now the UTC calendar month whatever the
--     session's time zone, start and end alike. (The AI usage counters cut their day with current_date too, but they
--     gate only when the edge functions call them, in sessions the caller doesn't set; see the report.)
create or replace function public.crisis_cycle(fid uuid, out cycle_start timestamptz, out cycle_end timestamptz)
language sql stable security definer set search_path = public as $$
  select coalesce(s.period_start, date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'),
         coalesce(s.active_until, (date_trunc('month', now() at time zone 'UTC') + interval '1 month') at time zone 'UTC')
  from (select 1) x
  left join family_subscriptions s on s.family_id = fid and s.active_until > now() and s.period_start is not null;
$$;
revoke all on function public.crisis_cycle(uuid) from public, anon, authenticated;
grant execute on function public.crisis_cycle(uuid) to service_role;

-- 59v) family_change_events.id was a bigint identity, one sequence for the whole app, and members read their own
--     family's rows, so the gaps between their ids counted every other family's deletes. Nothing reads the id's value
--     or order (the app listens for INSERTs filtered by family_id and reads nothing from the row; the clean-ups match
--     rows by id only), so it becomes a random uuid. It stays the primary key, which realtime and the clean-ups use.
--     Runs once: on a later run the column is already a uuid.
do $$ begin
  if (select data_type from information_schema.columns
      where table_schema = 'public' and table_name = 'family_change_events' and column_name = 'id') = 'bigint' then
    alter table public.family_change_events alter column id drop identity if exists;
    alter table public.family_change_events alter column id type uuid using gen_random_uuid();
    alter table public.family_change_events alter column id set default gen_random_uuid();
  end if;
end $$;

-- 59w) 59s cleared insights for any active member with an account or a left_at, which also matched a placeholder the
--     family had already removed (left_at set, never an account), though a placeholder never posted. It now clears
--     only when the person could have been quoted: an active member with an account, or anyone whose chat or care
--     messages this removal deleted (which keeps 59s's case: an account the family already removed, with its chat).
--     A pending member with nothing posted still keeps them. (Wrong: see 59x, which replaces this rule.)
create or replace function public.admin_remove_member(p_member uuid)
returns text language plpgsql security definer set search_path = public as $$
declare fid uuid; target family_members; n_chat bigint; n_care bigint;
begin
  select family_id into fid from family_members where id = p_member;
  if fid is null then return 'gone'; end if;
  perform 1 from families where id = fid for update;
  select * into target from family_members where id = p_member;
  if target.id is null then return 'gone'; end if;
  if target.status = 'active' and target.user_id is not null and not exists (
       select 1 from family_members m where m.family_id = fid and m.id <> p_member and m.user_id is not null and m.status = 'active') then
    raise exception 'last_account';
  end if;
  delete from chat_messages where member_id = p_member;
  get diagnostics n_chat = row_count;
  delete from care_messages where sender_member_id = p_member;
  get diagnostics n_care = row_count;
  -- Stored Family Insights quote their words: cleared when the person could have been quoted.
  if (target.status = 'active' and target.user_id is not null) or n_chat > 0 or n_care > 0 then
    perform clear_family_insights(fid);
  end if;
  delete from family_members where id = p_member;
  return 'removed';
end $$;
revoke all on function public.admin_remove_member(uuid) from public, anon, authenticated;
grant execute on function public.admin_remove_member(uuid) to service_role;

-- 59x) 59w cleared insights only for an active account or when the removal deleted chat or care messages, but the
--     member delete also cascades away everything else insights quote: their check-ins, conversation logs, moments,
--     warning observations, outreach, finance requests and boundaries, and pause notices they posted (posted_by,
--     member_id null). A placeholder has such content too, logged for them by other members (can_act_for). So
--     admin_remove_member now clears for every active target (account, former account or placeholder alike) and
--     keeps the insights only for a pending member, who never had anything in the family. delete_account_membership
--     already clears for any active member.
create or replace function public.admin_remove_member(p_member uuid)
returns text language plpgsql security definer set search_path = public as $$
declare fid uuid; target family_members;
begin
  select family_id into fid from family_members where id = p_member;
  if fid is null then return 'gone'; end if;
  perform 1 from families where id = fid for update;
  select * into target from family_members where id = p_member;
  if target.id is null then return 'gone'; end if;
  if target.status = 'active' and target.user_id is not null and not exists (
       select 1 from family_members m where m.family_id = fid and m.id <> p_member and m.user_id is not null and m.status = 'active') then
    raise exception 'last_account';
  end if;
  delete from chat_messages where member_id = p_member;
  delete from care_messages where sender_member_id = p_member;
  -- Stored Family Insights may quote anything of theirs the member delete removes: cleared for every active member.
  if target.status = 'active' then
    perform clear_family_insights(fid);
  end if;
  delete from family_members where id = p_member;
  return 'removed';
end $$;
revoke all on function public.admin_remove_member(uuid) from public, anon, authenticated;
grant execute on function public.admin_remove_member(uuid) to service_role;

-- 59y) Disconnecting during an SOS (revoke_link on a 'crisis' link) left the session's 24-hour ends_at, and a new SOS
--     takes over the same link row, so crisis-close's report for the first session (its messages from started_at to
--     ends_at) also took in the second session's messages, showed the original end, and went out only a day later.
--     Revoking a crisis link now ends that link's open sessions there and then (ends_at = now()). A new SOS then
--     starts a new session as it does after a session's natural end (the link is no longer active, so the cycle and
--     credit checks run as usual), and crisis-close reports the ended one on its next run.
create or replace function public.revoke_link(p_link uuid)
returns void language plpgsql security definer set search_path = public as $$
declare fid uuid; k text;
begin
  select family_id into fid from family_links where id = p_link;
  if fid is null or not is_family_approver(fid) then raise exception 'only a parent or partner can disconnect a professional'; end if;
  update family_links set status = 'revoked', revoked_at = now(), ended_by = 'family' where id = p_link and status = 'active'
  returning kind into k;
  if k = 'crisis' then
    update crisis_sessions set ends_at = now() where link_id = p_link and ends_at > now();
  end if;
end $$;

-- 59z) The respect filter skipped a family member's message in the 24-hour crisis conversation only while the
--     practice was the crisis line (organizations.is_crisis_line), so moving crisis coverage to another practice
--     mid-session put an open crisis conversation back through the filter. A family member's message is also let
--     through now while the family's link to that practice is a live crisis one (kind 'crisis', status 'active',
--     expires_at in the future). The urgent exemption is as it was; staff messages still go through the filter.
create or replace function public.guard_care_message()
returns trigger language plpgsql as $$
begin
  -- Over the 4000-character limit: refuse before the filter runs, with the check constraint's own error.
  if char_length(new.text) > 4000 then
    raise exception using errcode = 'check_violation', table = 'care_messages', constraint = 'care_messages_text_check',
      message = 'new row for relation "care_messages" violates check constraint "care_messages_text_check"';
  end if;
  -- Only families can mark a message urgent.
  if new.sender_staff_id is not null then new.urgent := false; end if;
  -- A family member's urgent message (SOS "Message lead"), or any message of theirs to a crisis-line organisation or
  -- over a live crisis link (the 24-hour crisis conversation), always gets through: a family reporting danger quotes
  -- it. Every other message goes through the filter. (The insert policy already requires an active link, which also
  -- lets the member read the org and the link.)
  if not (new.sender_member_id is not null and new.sender_staff_id is null
          and (new.urgent
               or exists (select 1 from organizations o where o.id = new.org_id and o.is_crisis_line)
               or exists (select 1 from family_links l where l.family_id = new.family_id and l.org_id = new.org_id
                          and l.kind = 'crisis' and l.status = 'active' and l.expires_at > now())))
     and chat_is_abusive(new.text) then
    raise exception 'blocked by the family respect filter';
  end if;
  new.at := now();
  return new;
end $$;

-- 60a) 59y ends an SOS session when the family disconnects the crisis link, but a link that became ongoing care during
--     the SOS (an accepted invite or handoff, or connecting with the crisis line's code) and was then disconnected or
--     completed left its session open; a new SOS on the same row added a second open session, so crisis-close's
--     report for the first took in the second's messages, showed the old end and went out a day late. Starting a new
--     session now first ends that link's sessions still marked open. This runs only when the family has no live link
--     to the crisis line (a live one is returned before), so it never ends the live session; the cycle and credit
--     checks are as before (they count started_at only).
create or replace function public.start_crisis_session(p_family uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  oid uuid;
  lid uuid;
  needs_plus boolean;
  cyc record;
  credit uuid;
  src text;
begin
  if my_member_id(p_family) is null then raise exception 'not a member of this family'; end if;

  -- Serialize the entire check/claim/link/session transition per family. Lock a
  -- row that already exists, not the possibly absent link or included allowance.
  -- A waiting READ COMMITTED caller then sees the committed open session and
  -- returns it without spending a second credit or duplicating the allowance.
  perform 1 from families where id = p_family for update;
  -- Membership may have changed while waiting for the lock.
  if my_member_id(p_family) is null then raise exception 'not a member of this family'; end if;

  select id into oid from organizations where is_crisis_line order by created_at limit 1;
  if oid is null then raise exception 'crisis line not configured'; end if;
  select coalesce(scope_on(jsonb_build_object('v', value), 'v'), false) into needs_plus from app_config where key = 'crisis_requires_plus';
  if coalesce(needs_plus, false) and not family_is_premium(p_family) then raise exception 'plus required'; end if;

  -- Preserve an already-active practice connection and its explicit consent.
  select id into lid from family_links where family_id = p_family and org_id = oid and status = 'active' and (expires_at is null or expires_at > now());
  if lid is not null then return lid; end if;

  select * into cyc from crisis_cycle(p_family);
  if family_is_premium(p_family)
     and not exists (select 1 from crisis_sessions where family_id = p_family and source = 'included' and started_at >= cyc.cycle_start) then
    src := 'included';
  else
    select id into credit from crisis_credits where family_id = p_family and used_at is null and refunded_at is null order by created_at limit 1 for update skip locked;
    if credit is null then raise exception 'purchase required'; end if;
    src := 'purchased';
    update crisis_credits set used_at = now() where id = credit;
  end if;

  insert into family_links(family_id, org_id, status, kind, scopes, expires_at, connected_by)
  values (p_family, oid, 'active', 'crisis',
          '{"money":false,"meetings":false,"appointments":false,"meds":false,"tests":false,"plan":false,"checkins":false,"chat":false}',
          now() + interval '24 hours', my_member_id(p_family))
  on conflict (family_id, org_id) do update
    -- Expired/revoked consent must not be revived by starting a new SOS session.
    -- Ended ongoing care keeps its end (and an earlier crisis row the one it already carries).
    set status = 'active', kind = 'crisis', scopes = excluded.scopes,
        care_ended_at = case when family_links.kind = 'ongoing' then family_links.revoked_at else family_links.care_ended_at end,
        care_ended_by = case when family_links.kind = 'ongoing' then family_links.ended_by else family_links.care_ended_by end,
        care_end_note = case when family_links.kind = 'ongoing' then family_links.end_note else family_links.care_end_note end,
        expires_at = now() + interval '24 hours', revoked_at = null, ended_by = null, end_note = null, connected_by = excluded.connected_by
  returning id into lid;

  -- A session of this link still marked open belongs to a link that is no longer a live crisis one (a live link
  -- returned above): it ended when the link did (e.g. it became ongoing care and was then disconnected or completed).
  update crisis_sessions set ends_at = now() where link_id = lid and ends_at > now();
  insert into crisis_sessions(family_id, link_id, started_by, ends_at, source, credit_id)
  values (p_family, lid, my_member_id(p_family), now() + interval '24 hours', src, credit);
  return lid;
end $$;
revoke all on function public.start_crisis_session(uuid) from public, anon;
grant execute on function public.start_crisis_session(uuid) to authenticated;

-- 60b) set_link_guidance kept the current lead without a word when the lead asked for wasn't staff of the practice
--     (e.g. removed on another device a moment before), so the pick counted as saved and the screen showed them as
--     lead. That is refused now: 'staff not on this team' (P0002), and nothing is written, guidance included. A null
--     lead, a guidance-only call, the field list and the caller checks are as in 59i.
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
  if set_lead and p_lead is not null
     and not exists (select 1 from org_staff s where s.id = p_lead and s.org_id = l.org_id) then
    raise exception 'staff not on this team' using errcode = 'P0002',
      hint = 'The lead picked is no longer (or never was) staff of this practice.';
  end if;
  update family_links set
    guidance = case when set_guidance then left(coalesce(p_guidance, ''), 2000) else guidance end,
    lead_staff_id = case when set_lead and p_lead is not null then p_lead else lead_staff_id end
  where id = p_link;
end $$;
revoke all on function public.set_link_guidance(uuid, text, uuid, text[]) from public, anon;
grant execute on function public.set_link_guidance(uuid, text, uuid, text[]) to authenticated;

-- 60c) A crisis link that became ongoing care during the SOS (e.g. the crisis line's invite accepted) and was then
--     disconnected (revoke_link ended sessions only for a 'crisis' link) or completed (complete_care ended none) left
--     its SOS session open until its 24-hour end, so crisis-close's report went out a day late with the old end.
--     Both now end that link's sessions still open (ends_at = now()) when they end the link, whatever its kind. A
--     link with no open session is unaffected. Otherwise both are as before (14 and 59y).
create or replace function public.revoke_link(p_link uuid)
returns void language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  select family_id into fid from family_links where id = p_link;
  if fid is null or not is_family_approver(fid) then raise exception 'only a parent or partner can disconnect a professional'; end if;
  update family_links set status = 'revoked', revoked_at = now(), ended_by = 'family' where id = p_link and status = 'active';
  if found then
    update crisis_sessions set ends_at = now() where link_id = p_link and ends_at > now();
  end if;
end $$;

create or replace function public.complete_care(p_link uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare l record;
begin
  select * into l from family_links where id = p_link;
  if l.id is null or l.status <> 'active' or l.kind <> 'ongoing' or not is_org_staff(l.org_id) then raise exception 'not your family'; end if;
  update family_links set status = 'revoked', revoked_at = now(), ended_by = 'practice', end_note = left(trim(coalesce(p_note, '')), 2000)
   where id = p_link and status = 'active' and kind = 'ongoing';
  if not found then return; end if;
  update crisis_sessions set ends_at = now() where link_id = p_link and ends_at > now();
  perform call_edge('notify', jsonb_build_object('event', 'care_completed', 'id', p_link, 'internal', true));
end $$;

-- 60d) The same gap as 60c in a handoff: accepting one with end_my_care revokes the sending practice's link, and a
--     link that became ongoing care during an SOS (the crisis line's invite accepted) kept its session open until its
--     24-hour end. The handoff now ends that link's sessions still open (ends_at = now()). Otherwise decide_handoff
--     is as before.
create or replace function public.decide_handoff(p_handoff uuid, p_accept boolean, p_scopes jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare h record; scopes jsonb; lid uuid; ended uuid;
begin
  select * into h from care_handoffs where id = p_handoff for update;
  if h.id is null or h.status <> 'pending' then raise exception 'not pending'; end if;
  if not is_family_approver(h.family_id) then raise exception 'only a parent or partner can decide'; end if;

  if not coalesce(p_accept, false) then
    update care_handoffs set status = 'declined', decided_by = my_member_id(h.family_id), decided_at = now() where id = h.id;
    return null;
  end if;

  -- An invite to a practice the family is already a client of changes nothing (scopes stay as the family set them).
  if h.kind = 'invite' then
    select id into lid from family_links
     where family_id = h.family_id and org_id = h.to_org and status = 'active' and kind = 'ongoing';
    if lid is not null then
      update care_handoffs set status = 'cancelled', decided_at = now() where id = h.id;
      return lid;
    end if;
  end if;

  perform assert_org_capacity(h.to_org, h.family_id);
  scopes := coalesce(p_scopes, (select l.scopes from family_links l where l.family_id = h.family_id and l.org_id = h.from_org),
            '{"money":true,"meetings":true,"appointments":true,"meds":true,"tests":true,"plan":true,"checkins":true,"chat":false}'::jsonb);
  insert into family_links(family_id, org_id, status, kind, scopes, connected_by)
  values (h.family_id, h.to_org, 'active', 'ongoing', scopes, my_member_id(h.family_id))
  on conflict (family_id, org_id) do update set status = 'active', kind = 'ongoing', expires_at = null, scopes = excluded.scopes,
    revoked_at = null, ended_by = null, end_note = null, connected_by = excluded.connected_by
  returning id into lid;

  if h.include_history and h.from_org is not null then
    -- The sending practice's own history…
    insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, handoff_id, granted_at, notes_granted_at)
    values (h.family_id, h.to_org, h.from_org, h.from_org_name, h.include_notes, h.id, now(), case when h.include_notes then now() end)
    on conflict (family_id, org_id, source_org) do update set include_notes = care_history_access.include_notes or excluded.include_notes,
      handoff_id = excluded.handoff_id, granted_at = now(),
      notes_granted_at = case when excluded.include_notes then now() else care_history_access.notes_granted_at end;
    -- …and everything it had inherited, so the whole journey follows the family.
    insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, handoff_id, granted_at, notes_granted_at)
    select a.family_id, h.to_org, a.source_org, a.source_org_name, a.include_notes and h.include_notes, h.id, a.granted_at,
           case when a.include_notes and h.include_notes then a.notes_granted_at end
    from care_history_access a where a.family_id = h.family_id and a.org_id = h.from_org and a.source_org <> h.to_org
    -- Already held (inherited earlier, or directly from that practice): a new handoff is new consent, so it can
    -- widen what's held up to the sending practice's own cut-offs (and add notes when both share them), never less.
    on conflict (family_id, org_id, source_org) do update set include_notes = care_history_access.include_notes or excluded.include_notes,
      granted_at = greatest(care_history_access.granted_at, excluded.granted_at),
      notes_granted_at = greatest(care_history_access.notes_granted_at, excluded.notes_granted_at);
  end if;

  if h.end_my_care then
    update family_links set status = 'revoked', revoked_at = now(), ended_by = 'handoff'
    where family_id = h.family_id and org_id = h.from_org and status = 'active' and kind = 'ongoing'
    returning id into ended;
    if ended is not null then update crisis_sessions set ends_at = now() where link_id = ended and ends_at > now(); end if;
  end if;

  update care_handoffs set status = 'accepted', decided_by = my_member_id(h.family_id), decided_at = now() where id = h.id;
  -- The family is now that practice's client: an invite from it still pending is answered.
  update care_handoffs set status = 'cancelled', decided_at = now()
   where family_id = h.family_id and to_org = h.to_org and kind = 'invite' and status = 'pending' and id <> h.id;
  perform call_edge('notify', jsonb_build_object('event', 'handoff_accepted', 'id', h.id, 'internal', true));
  return lid;
end $$;

-- 60e) 60b's check took any org_staff row of the practice, so a pending join request (join_org, not yet approved)
--     could be set as a family's lead by a hand-made call. The lead must be active staff now; otherwise as in 60b.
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
  if set_lead and p_lead is not null
     and not exists (select 1 from org_staff s where s.id = p_lead and s.org_id = l.org_id and s.status = 'active') then
    raise exception 'staff not on this team' using errcode = 'P0002',
      hint = 'The lead picked is no longer (or never was) staff of this practice.';
  end if;
  update family_links set
    guidance = case when set_guidance then left(coalesce(p_guidance, ''), 2000) else guidance end,
    lead_staff_id = case when set_lead and p_lead is not null then p_lead else lead_staff_id end
  where id = p_link;
end $$;
revoke all on function public.set_link_guidance(uuid, text, uuid, text[]) from public, anon;
grant execute on function public.set_link_guidance(uuid, text, uuid, text[]) to authenticated;

-- 60f) A practice session (care_sessions) could be credited to a pending join request: sessions_write (39) checks
--     only that staff_id is staff of the session's practice, whatever their status. A new session with a staff_id, or
--     a change of staff_id, now needs that staff member to be active ('staff not on this team', P0002, as for a
--     lead in 60b/60e). Not in the policy: a session already credited to someone who is later set back to pending
--     stays editable, as long as its staff_id isn't changed. Clearing staff_id (null) is allowed as before.
create or replace function public.guard_care_session_staff()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.staff_id is not null and (tg_op = 'INSERT' or new.staff_id is distinct from old.staff_id)
     and not exists (select 1 from org_staff s where s.id = new.staff_id and s.status = 'active') then
    raise exception 'staff not on this team' using errcode = 'P0002',
      hint = 'A session can be credited only to active staff of the practice.';
  end if;
  return new;
end $$;
revoke all on function public.guard_care_session_staff() from public, anon, authenticated;
drop trigger if exists guard_care_session_staff on public.care_sessions;
create trigger guard_care_session_staff before insert or update of staff_id on public.care_sessions
  for each row execute function public.guard_care_session_staff();

-- 60g) Connecting again with a practice's code while the family is already its client (an active ongoing link)
--     overwrote what the family shares with what the call sent (usually the defaults). Such a link now keeps its
--     scopes and who connected it; sharing changes go through update_link_scopes. Reconnecting a revoked or ended
--     link, or turning a crisis link into ongoing care, takes the new scopes as before. Otherwise as in 16.
create or replace function public.connect_org(p_family uuid, p_code text, p_scopes jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare oid uuid; lid uuid;
begin
  if not is_family_approver(p_family) then raise exception 'only a parent or partner can connect a professional'; end if;
  select id into oid from organizations where connect_code = upper(trim(p_code));
  if oid is null then raise exception 'invalid connect code'; end if;
  perform assert_org_capacity(oid, p_family);
  insert into family_links(family_id, org_id, status, kind, scopes, connected_by)
  values (p_family, oid, 'active', 'ongoing', p_scopes, my_member_id(p_family))
  on conflict (family_id, org_id) do update set status = 'active', kind = 'ongoing', expires_at = null,
    -- Already the family's practice (active, ongoing): what they share, and who connected, stay as they set them.
    scopes = case when family_links.status = 'active' and family_links.kind = 'ongoing' then family_links.scopes else excluded.scopes end,
    revoked_at = null, ended_by = null, end_note = null,
    connected_by = case when family_links.status = 'active' and family_links.kind = 'ongoing' then family_links.connected_by else excluded.connected_by end
  returning id into lid;
  update care_handoffs set status = 'cancelled', decided_at = now()
   where family_id = p_family and to_org = oid and kind = 'invite' and status = 'pending';
  return lid;
end $$;

-- 60h) Two requests to the same practice at once (create_handoff or invite_to_practice) both passed the "already
--     pending" check, so the family had two pending requests to one practice; accepting one cancelled only other
--     pending invites, and accepting the leftover later reset what the family shares. Both now lock the family row
--     before the check, and decide_handoff takes the same lock first (family row, then the request), so decisions
--     and new requests for a family go one at a time and two decisions can't deadlock on each other's rows. On
--     accept it cancels every other pending request to that practice, of either kind. Otherwise all three are as
--     before.
create or replace function public.create_handoff(p_family uuid, p_from_org uuid, p_to_code text, p_note text, p_history boolean, p_notes boolean, p_end boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare src record; dst record; hid uuid;
begin
  if not is_org_staff(p_from_org) or not exists (
    select 1 from family_links where family_id = p_family and org_id = p_from_org and status = 'active' and kind = 'ongoing') then
    raise exception 'not your family';
  end if;
  select id, name, coalesce(brand_name, name) display into src from organizations where id = p_from_org;
  select id, coalesce(brand_name, name) display, kind into dst from organizations where connect_code = upper(trim(p_to_code));
  if dst.id is null then raise exception 'invalid connect code'; end if;
  if dst.id = p_from_org then raise exception 'cannot hand off to yourself'; end if;
  -- The family row is locked first, so two requests at once can't both pass this check.
  perform 1 from families where id = p_family for update;
  if exists (select 1 from care_handoffs where family_id = p_family and to_org = dst.id and status = 'pending') then raise exception 'already pending'; end if;
  insert into care_handoffs(family_id, from_org, to_org, from_org_name, to_org_name, to_org_kind, created_by_staff, note, include_history, include_notes, end_my_care)
  values (p_family, p_from_org, dst.id, src.display, dst.display, dst.kind, my_staff_id(p_from_org), left(trim(coalesce(p_note, '')), 4000),
          coalesce(p_history, true), coalesce(p_notes, false) and coalesce(p_history, true), coalesce(p_end, false))
  returning id into hid;
  perform call_edge('notify', jsonb_build_object('event', 'handoff_request', 'id', hid, 'internal', true));
  return hid;
end $$;

create or replace function public.invite_to_practice(p_family uuid, p_org uuid, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare o record; hid uuid;
begin
  if not is_org_staff(p_org) or not exists (
    select 1 from family_links where family_id = p_family and org_id = p_org and status = 'active' and (expires_at is null or expires_at > now())) then
    raise exception 'not your family';
  end if;
  if exists (select 1 from family_links where family_id = p_family and org_id = p_org and status = 'active' and kind = 'ongoing') then
    raise exception 'already a client';
  end if;
  -- The family row is locked first, so two requests at once can't both pass this check.
  perform 1 from families where id = p_family for update;
  if exists (select 1 from care_handoffs where family_id = p_family and to_org = p_org and status = 'pending') then raise exception 'already pending'; end if;
  select id, coalesce(brand_name, name) display, kind into o from organizations where id = p_org;
  insert into care_handoffs(family_id, from_org, to_org, from_org_name, to_org_name, to_org_kind, created_by_staff, note, include_history, include_notes, end_my_care, kind)
  values (p_family, p_org, p_org, o.display, o.display, o.kind, my_staff_id(p_org), left(trim(coalesce(p_note, '')), 4000), false, false, false, 'invite')
  returning id into hid;
  perform call_edge('notify', jsonb_build_object('event', 'handoff_request', 'id', hid, 'internal', true));
  return hid;
end $$;
revoke all on function public.invite_to_practice(uuid, uuid, text) from public, anon;
grant execute on function public.invite_to_practice(uuid, uuid, text) to authenticated;

create or replace function public.decide_handoff(p_handoff uuid, p_accept boolean, p_scopes jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare h record; scopes jsonb; lid uuid; ended uuid; fid uuid;
begin
  -- One decision at a time per family (the family row first, as create_handoff and invite_to_practice take it).
  select family_id into fid from care_handoffs where id = p_handoff;
  if fid is not null then perform 1 from families where id = fid for update; end if;
  select * into h from care_handoffs where id = p_handoff for update;
  if h.id is null or h.status <> 'pending' then raise exception 'not pending'; end if;
  if not is_family_approver(h.family_id) then raise exception 'only a parent or partner can decide'; end if;

  if not coalesce(p_accept, false) then
    update care_handoffs set status = 'declined', decided_by = my_member_id(h.family_id), decided_at = now() where id = h.id;
    return null;
  end if;

  -- An invite to a practice the family is already a client of changes nothing (scopes stay as the family set them).
  if h.kind = 'invite' then
    select id into lid from family_links
     where family_id = h.family_id and org_id = h.to_org and status = 'active' and kind = 'ongoing';
    if lid is not null then
      update care_handoffs set status = 'cancelled', decided_at = now() where id = h.id;
      return lid;
    end if;
  end if;

  perform assert_org_capacity(h.to_org, h.family_id);
  scopes := coalesce(p_scopes, (select l.scopes from family_links l where l.family_id = h.family_id and l.org_id = h.from_org),
            '{"money":true,"meetings":true,"appointments":true,"meds":true,"tests":true,"plan":true,"checkins":true,"chat":false}'::jsonb);
  insert into family_links(family_id, org_id, status, kind, scopes, connected_by)
  values (h.family_id, h.to_org, 'active', 'ongoing', scopes, my_member_id(h.family_id))
  on conflict (family_id, org_id) do update set status = 'active', kind = 'ongoing', expires_at = null, scopes = excluded.scopes,
    revoked_at = null, ended_by = null, end_note = null, connected_by = excluded.connected_by
  returning id into lid;

  if h.include_history and h.from_org is not null then
    -- The sending practice's own history…
    insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, handoff_id, granted_at, notes_granted_at)
    values (h.family_id, h.to_org, h.from_org, h.from_org_name, h.include_notes, h.id, now(), case when h.include_notes then now() end)
    on conflict (family_id, org_id, source_org) do update set include_notes = care_history_access.include_notes or excluded.include_notes,
      handoff_id = excluded.handoff_id, granted_at = now(),
      notes_granted_at = case when excluded.include_notes then now() else care_history_access.notes_granted_at end;
    -- …and everything it had inherited, so the whole journey follows the family.
    insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, handoff_id, granted_at, notes_granted_at)
    select a.family_id, h.to_org, a.source_org, a.source_org_name, a.include_notes and h.include_notes, h.id, a.granted_at,
           case when a.include_notes and h.include_notes then a.notes_granted_at end
    from care_history_access a where a.family_id = h.family_id and a.org_id = h.from_org and a.source_org <> h.to_org
    -- Already held (inherited earlier, or directly from that practice): a new handoff is new consent, so it can
    -- widen what's held up to the sending practice's own cut-offs (and add notes when both share them), never less.
    on conflict (family_id, org_id, source_org) do update set include_notes = care_history_access.include_notes or excluded.include_notes,
      granted_at = greatest(care_history_access.granted_at, excluded.granted_at),
      notes_granted_at = greatest(care_history_access.notes_granted_at, excluded.notes_granted_at);
  end if;

  if h.end_my_care then
    update family_links set status = 'revoked', revoked_at = now(), ended_by = 'handoff'
    where family_id = h.family_id and org_id = h.from_org and status = 'active' and kind = 'ongoing'
    returning id into ended;
    if ended is not null then update crisis_sessions set ends_at = now() where link_id = ended and ends_at > now(); end if;
  end if;

  update care_handoffs set status = 'accepted', decided_by = my_member_id(h.family_id), decided_at = now() where id = h.id;
  -- The family is now that practice's client: any other request to it still pending (an invite, or a duplicate made
  -- before the family lock) is answered.
  update care_handoffs set status = 'cancelled', decided_at = now()
   where family_id = h.family_id and to_org = h.to_org and status = 'pending' and id <> h.id;
  perform call_edge('notify', jsonb_build_object('event', 'handoff_accepted', 'id', h.id, 'internal', true));
  return lid;
end $$;

-- 60i) Approving and declining a join request at the same time: approve_member and approve_staff read the request
--     with no lock and then updated or deleted it by id alone, so an approve and a decline could both pass the
--     check, the decline deleting the member (or staff member) the approve had just made active, and both callers
--     were told it worked. Each now locks the family (approve_member) or the practice (approve_staff) first, then
--     reads the request again; its update or delete only touches a row still pending, and 'no pending request' is
--     raised when nothing matched. The caller checks and grants are as before.
create or replace function public.approve_member(p_member uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  target family_members;
  fid uuid;
begin
  select family_id into fid from family_members where id = p_member;
  if fid is null then raise exception 'no pending request'; end if;
  perform 1 from families where id = fid for update;
  select * into target from family_members where id = p_member;
  if target.id is null or target.status <> 'pending' then raise exception 'no pending request'; end if;
  if my_member_id(target.family_id) is null then raise exception 'not a member of this family'; end if;
  -- Parents/partners approve. If the family has none with an account, other members can (not the person in recovery).
  if not is_family_approver(target.family_id) then
    raise exception 'only a parent or partner can approve new members';
  end if;
  if p_approve then
    perform set_config('familybridge.approving', 'on', true);
    update family_members set status = 'active' where id = p_member and status = 'pending';
  else
    delete from family_members where id = p_member and status = 'pending';
  end if;
  if not found then raise exception 'no pending request'; end if;
end $$;
revoke all on function public.approve_member(uuid, boolean) from public, anon;
grant execute on function public.approve_member(uuid, boolean) to authenticated;

create or replace function public.approve_staff(p_staff uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare target org_staff; oid uuid;
begin
  select org_id into oid from org_staff where id = p_staff;
  if oid is null then raise exception 'no pending request'; end if;
  perform 1 from organizations where id = oid for update;
  select * into target from org_staff where id = p_staff;
  if target.id is null or target.status <> 'pending' then raise exception 'no pending request'; end if;
  if not is_org_owner(target.org_id) then raise exception 'only the practice owner can approve staff'; end if;
  if p_approve then
    perform set_config('familybridge.approving', 'on', true);
    update org_staff set status = 'active' where id = p_staff and status = 'pending';
  else
    delete from org_staff where id = p_staff and status = 'pending';
  end if;
  if not found then raise exception 'no pending request'; end if;
end $$;
revoke all on function public.approve_staff(uuid, boolean) from public, anon;
grant execute on function public.approve_staff(uuid, boolean) to authenticated;

-- 60j) Locks for handoffs and invites, after 60h:
--     - 60h's family lock was FOR UPDATE, which also blocks the foreign-key check (FOR KEY SHARE) of an insert that
--       references the family. connect_org locks the practice and then inserts a family link, while decide_handoff
--       and create_handoff held the family and then needed the practice (capacity check, or a row referencing it),
--       so the two could deadlock. The family lock is FOR NO KEY UPDATE in all three now: they still go one at a
--       time per family, and a foreign-key check on the family no longer waits for them.
--     - decide_handoff locked the request and then the receiving practice; remove_staff locks the practice and then,
--       deleting a staff member, updates the requests they created (created_by_staff set null). decide_handoff now
--       takes the family, then on accept the receiving practice, then the request.
--     - create_handoff and invite_to_practice checked the active link and "already a client" before the family lock,
--       so a referral made while the family was ending that practice's care could still be saved after the wait. The
--       family lock is now taken first, before any check.
--     Otherwise all three are as in 60h.
create or replace function public.create_handoff(p_family uuid, p_from_org uuid, p_to_code text, p_note text, p_history boolean, p_notes boolean, p_end boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare src record; dst record; hid uuid;
begin
  -- The family row is locked first, before any check, so a request made while the family is ending that practice's
  -- care (or another request) is checked against what that leaves. No key update: it serialises these calls but
  -- doesn't block a foreign-key check on the family (connect_org inserting a link), which could deadlock.
  perform 1 from families where id = p_family for no key update;
  if not is_org_staff(p_from_org) or not exists (
    select 1 from family_links where family_id = p_family and org_id = p_from_org and status = 'active' and kind = 'ongoing') then
    raise exception 'not your family';
  end if;
  select id, name, coalesce(brand_name, name) display into src from organizations where id = p_from_org;
  select id, coalesce(brand_name, name) display, kind into dst from organizations where connect_code = upper(trim(p_to_code));
  if dst.id is null then raise exception 'invalid connect code'; end if;
  if dst.id = p_from_org then raise exception 'cannot hand off to yourself'; end if;
  if exists (select 1 from care_handoffs where family_id = p_family and to_org = dst.id and status = 'pending') then raise exception 'already pending'; end if;
  insert into care_handoffs(family_id, from_org, to_org, from_org_name, to_org_name, to_org_kind, created_by_staff, note, include_history, include_notes, end_my_care)
  values (p_family, p_from_org, dst.id, src.display, dst.display, dst.kind, my_staff_id(p_from_org), left(trim(coalesce(p_note, '')), 4000),
          coalesce(p_history, true), coalesce(p_notes, false) and coalesce(p_history, true), coalesce(p_end, false))
  returning id into hid;
  perform call_edge('notify', jsonb_build_object('event', 'handoff_request', 'id', hid, 'internal', true));
  return hid;
end $$;

create or replace function public.invite_to_practice(p_family uuid, p_org uuid, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare o record; hid uuid;
begin
  -- The family row first, before any check (as in create_handoff).
  perform 1 from families where id = p_family for no key update;
  if not is_org_staff(p_org) or not exists (
    select 1 from family_links where family_id = p_family and org_id = p_org and status = 'active' and (expires_at is null or expires_at > now())) then
    raise exception 'not your family';
  end if;
  if exists (select 1 from family_links where family_id = p_family and org_id = p_org and status = 'active' and kind = 'ongoing') then
    raise exception 'already a client';
  end if;
  if exists (select 1 from care_handoffs where family_id = p_family and to_org = p_org and status = 'pending') then raise exception 'already pending'; end if;
  select id, coalesce(brand_name, name) display, kind into o from organizations where id = p_org;
  insert into care_handoffs(family_id, from_org, to_org, from_org_name, to_org_name, to_org_kind, created_by_staff, note, include_history, include_notes, end_my_care, kind)
  values (p_family, p_org, p_org, o.display, o.display, o.kind, my_staff_id(p_org), left(trim(coalesce(p_note, '')), 4000), false, false, false, 'invite')
  returning id into hid;
  perform call_edge('notify', jsonb_build_object('event', 'handoff_request', 'id', hid, 'internal', true));
  return hid;
end $$;
revoke all on function public.invite_to_practice(uuid, uuid, text) from public, anon;
grant execute on function public.invite_to_practice(uuid, uuid, text) to authenticated;

create or replace function public.decide_handoff(p_handoff uuid, p_accept boolean, p_scopes jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare h record; scopes jsonb; lid uuid; ended uuid; fid uuid; tid uuid;
begin
  -- Locks in one order: the family (no key update, as create_handoff and invite_to_practice take it), then on
  -- accept the receiving practice (assert_org_capacity locks it again), then the request. remove_staff locks the
  -- practice and then, deleting a staff member, sets care_handoffs.created_by_staff null, so taking the request
  -- before the practice could deadlock with it.
  select family_id, to_org into fid, tid from care_handoffs where id = p_handoff;
  if fid is not null then perform 1 from families where id = fid for no key update; end if;
  if coalesce(p_accept, false) and tid is not null then perform 1 from organizations where id = tid for update; end if;
  select * into h from care_handoffs where id = p_handoff for update;
  if h.id is null or h.status <> 'pending' then raise exception 'not pending'; end if;
  if not is_family_approver(h.family_id) then raise exception 'only a parent or partner can decide'; end if;

  if not coalesce(p_accept, false) then
    update care_handoffs set status = 'declined', decided_by = my_member_id(h.family_id), decided_at = now() where id = h.id;
    return null;
  end if;

  -- An invite to a practice the family is already a client of changes nothing (scopes stay as the family set them).
  if h.kind = 'invite' then
    select id into lid from family_links
     where family_id = h.family_id and org_id = h.to_org and status = 'active' and kind = 'ongoing';
    if lid is not null then
      update care_handoffs set status = 'cancelled', decided_at = now() where id = h.id;
      return lid;
    end if;
  end if;

  perform assert_org_capacity(h.to_org, h.family_id);
  scopes := coalesce(p_scopes, (select l.scopes from family_links l where l.family_id = h.family_id and l.org_id = h.from_org),
            '{"money":true,"meetings":true,"appointments":true,"meds":true,"tests":true,"plan":true,"checkins":true,"chat":false}'::jsonb);
  insert into family_links(family_id, org_id, status, kind, scopes, connected_by)
  values (h.family_id, h.to_org, 'active', 'ongoing', scopes, my_member_id(h.family_id))
  on conflict (family_id, org_id) do update set status = 'active', kind = 'ongoing', expires_at = null, scopes = excluded.scopes,
    revoked_at = null, ended_by = null, end_note = null, connected_by = excluded.connected_by
  returning id into lid;

  if h.include_history and h.from_org is not null then
    -- The sending practice's own history…
    insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, handoff_id, granted_at, notes_granted_at)
    values (h.family_id, h.to_org, h.from_org, h.from_org_name, h.include_notes, h.id, now(), case when h.include_notes then now() end)
    on conflict (family_id, org_id, source_org) do update set include_notes = care_history_access.include_notes or excluded.include_notes,
      handoff_id = excluded.handoff_id, granted_at = now(),
      notes_granted_at = case when excluded.include_notes then now() else care_history_access.notes_granted_at end;
    -- …and everything it had inherited, so the whole journey follows the family.
    insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, handoff_id, granted_at, notes_granted_at)
    select a.family_id, h.to_org, a.source_org, a.source_org_name, a.include_notes and h.include_notes, h.id, a.granted_at,
           case when a.include_notes and h.include_notes then a.notes_granted_at end
    from care_history_access a where a.family_id = h.family_id and a.org_id = h.from_org and a.source_org <> h.to_org
    -- Already held (inherited earlier, or directly from that practice): a new handoff is new consent, so it can
    -- widen what's held up to the sending practice's own cut-offs (and add notes when both share them), never less.
    on conflict (family_id, org_id, source_org) do update set include_notes = care_history_access.include_notes or excluded.include_notes,
      granted_at = greatest(care_history_access.granted_at, excluded.granted_at),
      notes_granted_at = greatest(care_history_access.notes_granted_at, excluded.notes_granted_at);
  end if;

  if h.end_my_care then
    update family_links set status = 'revoked', revoked_at = now(), ended_by = 'handoff'
    where family_id = h.family_id and org_id = h.from_org and status = 'active' and kind = 'ongoing'
    returning id into ended;
    if ended is not null then update crisis_sessions set ends_at = now() where link_id = ended and ends_at > now(); end if;
  end if;

  update care_handoffs set status = 'accepted', decided_by = my_member_id(h.family_id), decided_at = now() where id = h.id;
  -- The family is now that practice's client: any other request to it still pending (an invite, or a duplicate made
  -- before the family lock) is answered.
  update care_handoffs set status = 'cancelled', decided_at = now()
   where family_id = h.family_id and to_org = h.to_org and status = 'pending' and id <> h.id;
  perform call_edge('notify', jsonb_build_object('event', 'handoff_accepted', 'id', h.id, 'internal', true));
  return lid;
end $$;

-- 60k) decide_handoff, after 60j: on accept it locked the receiving practice and the request, but the history grant
--     (care_history_access, source_org) then takes a key-share lock on the sending practice, so it could still
--     deadlock with remove_staff on the sending practice (whose staff created the request: created_by_staff) and
--     with an accept in the opposite direction (B to A while A to B). 60j's comment wrongly assumed the staff
--     member would be at the receiving practice. Both practices are now locked in one statement in id order before
--     the request. Otherwise as in 60j.
create or replace function public.decide_handoff(p_handoff uuid, p_accept boolean, p_scopes jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare h record; scopes jsonb; lid uuid; ended uuid; fid uuid; tid uuid; sid uuid;
begin
  -- Locks in one order: the family (no key update, as create_handoff and invite_to_practice take it), then on
  -- accept both practices, sending and receiving, in one statement in id order (assert_org_capacity locks the
  -- receiving one again), then the request. remove_staff locks a practice and then, deleting a staff member, sets
  -- created_by_staff null on the requests they made (the sending practice's staff), and the history grant below
  -- takes a key-share lock on the sending practice; two accepts in opposite directions take the two practices in
  -- the same order, so neither can deadlock with this.
  select family_id, to_org, from_org into fid, tid, sid from care_handoffs where id = p_handoff;
  if fid is not null then perform 1 from families where id = fid for no key update; end if;
  if coalesce(p_accept, false) then perform 1 from organizations where id in (tid, sid) order by id for update; end if;
  select * into h from care_handoffs where id = p_handoff for update;
  if h.id is null or h.status <> 'pending' then raise exception 'not pending'; end if;
  if not is_family_approver(h.family_id) then raise exception 'only a parent or partner can decide'; end if;

  if not coalesce(p_accept, false) then
    update care_handoffs set status = 'declined', decided_by = my_member_id(h.family_id), decided_at = now() where id = h.id;
    return null;
  end if;

  -- An invite to a practice the family is already a client of changes nothing (scopes stay as the family set them).
  if h.kind = 'invite' then
    select id into lid from family_links
     where family_id = h.family_id and org_id = h.to_org and status = 'active' and kind = 'ongoing';
    if lid is not null then
      update care_handoffs set status = 'cancelled', decided_at = now() where id = h.id;
      return lid;
    end if;
  end if;

  perform assert_org_capacity(h.to_org, h.family_id);
  scopes := coalesce(p_scopes, (select l.scopes from family_links l where l.family_id = h.family_id and l.org_id = h.from_org),
            '{"money":true,"meetings":true,"appointments":true,"meds":true,"tests":true,"plan":true,"checkins":true,"chat":false}'::jsonb);
  insert into family_links(family_id, org_id, status, kind, scopes, connected_by)
  values (h.family_id, h.to_org, 'active', 'ongoing', scopes, my_member_id(h.family_id))
  on conflict (family_id, org_id) do update set status = 'active', kind = 'ongoing', expires_at = null, scopes = excluded.scopes,
    revoked_at = null, ended_by = null, end_note = null, connected_by = excluded.connected_by
  returning id into lid;

  if h.include_history and h.from_org is not null then
    -- The sending practice's own history…
    insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, handoff_id, granted_at, notes_granted_at)
    values (h.family_id, h.to_org, h.from_org, h.from_org_name, h.include_notes, h.id, now(), case when h.include_notes then now() end)
    on conflict (family_id, org_id, source_org) do update set include_notes = care_history_access.include_notes or excluded.include_notes,
      handoff_id = excluded.handoff_id, granted_at = now(),
      notes_granted_at = case when excluded.include_notes then now() else care_history_access.notes_granted_at end;
    -- …and everything it had inherited, so the whole journey follows the family.
    insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, handoff_id, granted_at, notes_granted_at)
    select a.family_id, h.to_org, a.source_org, a.source_org_name, a.include_notes and h.include_notes, h.id, a.granted_at,
           case when a.include_notes and h.include_notes then a.notes_granted_at end
    from care_history_access a where a.family_id = h.family_id and a.org_id = h.from_org and a.source_org <> h.to_org
    -- Already held (inherited earlier, or directly from that practice): a new handoff is new consent, so it can
    -- widen what's held up to the sending practice's own cut-offs (and add notes when both share them), never less.
    on conflict (family_id, org_id, source_org) do update set include_notes = care_history_access.include_notes or excluded.include_notes,
      granted_at = greatest(care_history_access.granted_at, excluded.granted_at),
      notes_granted_at = greatest(care_history_access.notes_granted_at, excluded.notes_granted_at);
  end if;

  if h.end_my_care then
    update family_links set status = 'revoked', revoked_at = now(), ended_by = 'handoff'
    where family_id = h.family_id and org_id = h.from_org and status = 'active' and kind = 'ongoing'
    returning id into ended;
    if ended is not null then update crisis_sessions set ends_at = now() where link_id = ended and ends_at > now(); end if;
  end if;

  update care_handoffs set status = 'accepted', decided_by = my_member_id(h.family_id), decided_at = now() where id = h.id;
  -- The family is now that practice's client: any other request to it still pending (an invite, or a duplicate made
  -- before the family lock) is answered.
  update care_handoffs set status = 'cancelled', decided_at = now()
   where family_id = h.family_id and to_org = h.to_org and status = 'pending' and id <> h.id;
  perform call_edge('notify', jsonb_build_object('event', 'handoff_accepted', 'id', h.id, 'internal', true));
  return lid;
end $$;

-- 60l) connect_org took no family lock. Against start_crisis_session (the family locked, then the family_links
--     upsert) it could deadlock, or, with an earlier ended link to the crisis line, the SOS (which had already found
--     no live link) overwrote the ongoing link connect_org had just made with a 24-hour crisis link with every
--     scope off, while connect_org had reported success. connect_org now locks the family first (no key update,
--     then the practice in assert_org_capacity), so the SOS waits for it and then finds the live link. Nothing locks
--     a practice and then the family (assert_org_capacity's callers now all take the family first; remove_staff,
--     admin_set_staff and approve_staff lock a practice and touch only staff rows and the rows referring to them),
--     so this adds no cycle. Otherwise as in 60g.
create or replace function public.connect_org(p_family uuid, p_code text, p_scopes jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare oid uuid; lid uuid;
begin
  -- The family first (no key update), then the practice in assert_org_capacity, as decide_handoff takes them; an SOS
  -- (start_crisis_session, which locks the family) and this then go one after the other.
  perform 1 from families where id = p_family for no key update;
  if not is_family_approver(p_family) then raise exception 'only a parent or partner can connect a professional'; end if;
  select id into oid from organizations where connect_code = upper(trim(p_code));
  if oid is null then raise exception 'invalid connect code'; end if;
  perform assert_org_capacity(oid, p_family);
  insert into family_links(family_id, org_id, status, kind, scopes, connected_by)
  values (p_family, oid, 'active', 'ongoing', p_scopes, my_member_id(p_family))
  on conflict (family_id, org_id) do update set status = 'active', kind = 'ongoing', expires_at = null,
    -- Already the family's practice (active, ongoing): what they share, and who connected, stay as they set them.
    scopes = case when family_links.status = 'active' and family_links.kind = 'ongoing' then family_links.scopes else excluded.scopes end,
    revoked_at = null, ended_by = null, end_note = null,
    connected_by = case when family_links.status = 'active' and family_links.kind = 'ongoing' then family_links.connected_by else excluded.connected_by end
  returning id into lid;
  update care_handoffs set status = 'cancelled', decided_at = now()
   where family_id = p_family and to_org = oid and kind = 'invite' and status = 'pending';
  return lid;
end $$;

-- 60m) A stale Agree on a trust step counted for wording the person never saw: a parent rewords a step (agreements
--     reset to the parent's own), the person in recovery taps Agree on the old copy before the change reaches them,
--     and the merge put that agreement onto the new wording, so the step could then be marked earned.
--     trust_steps.wording_version (integer, not null, default 0; existing rows 0) counts the step's wording: the
--     server sets it, 0 on insert, and adds 1 on every app update that changes the title, the requirement or the
--     days (the same change that resets the agreements); a value the app sends is ignored. The app sends its
--     agreement only where wording_version is the one it showed (an eq filter), so an Agree on old wording updates
--     no row. Writes outside the app (service role, SQL) are as before and leave it as they set it.
alter table public.trust_steps add column if not exists wording_version integer not null default 0;
create or replace function public.start_trust_step()
returns trigger language plpgsql set search_path = public as $$  -- runs as the caller, so it can tell app writes apart
declare me uuid;
begin
  if current_user not in ('authenticated', 'anon') or auth.uid() is null then return new; end if;
  me := my_member_id(new.family_id);
  new.agreements := case when me is not null and jsonb_typeof(new.agreements) = 'object' and new.agreements ? me::text
                         then jsonb_build_object(me::text, new.agreements -> me::text) else '{}'::jsonb end;
  if me is not null then new.created_by := me; end if;
  if new.status = 'earned' and not trust_step_agreed(new.family_id, new.agreements) then new.status := 'working'; end if;
  new.earned_at := case when new.status = 'earned' then now() end;
  new.wording_version := 0;  -- the server's count, not the app's
  return new;
end $$;

create or replace function public.merge_trust_step()
returns trigger language plpgsql set search_path = public as $$  -- runs as the caller, so it can tell app writes apart
declare me uuid := my_member_id(new.family_id); merged jsonb := old.agreements;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if me is null then raise exception 'not a member of this family'; end if;
  merged := case when new.agreements ? me::text then merged || jsonb_build_object(me::text, new.agreements -> me::text) else merged - me::text end;
  new.agreements := merged;
  new.family_id := old.family_id; new.created_by := old.created_by; new.created_at := old.created_at;
  new.wording_version := old.wording_version;  -- the server's count, not the app's
  if not is_family_helper(old.family_id) then
    new.title := old.title; new.requirement := old.requirement; new.days := old.days;
    new.status := old.status; new.earned_at := old.earned_at;
  else
    -- New wording is a new agreement: everyone else answers again.
    if new.title is distinct from old.title or new.requirement is distinct from old.requirement or new.days is distinct from old.days then
      new.agreements := case when merged ? me::text then jsonb_build_object(me::text, merged -> me::text) else '{}'::jsonb end;
      new.wording_version := old.wording_version + 1;
    end if;
    -- Earned only once everyone agrees.
    if new.status = 'earned' and old.status <> 'earned' and not trust_step_agreed(old.family_id, new.agreements) then
      new.status := old.status; new.earned_at := old.earned_at;
    elsif new.status = 'earned' and old.status <> 'earned' then
      new.earned_at := now();
    elsif new.status <> 'earned' then
      new.earned_at := null;
    end if;
  end if;
  return new;
end $$;

-- 60n) An insights run already under way when a helper turned Family Insights off still stored its reading: the
--     check before the insert (59p, 59t) only looked at the clear stamp, and set_insights_enabled only flips the
--     flag. The check now also refuses a reading for a family whose insights are off: 'insights_off' (23514, as
--     'insights_cleared'). It already waits on the family row (for share), so a switch-off still in progress (an
--     update of that row) is waited for and then read. Both of the insights function's paths require insights to be
--     on before they run, so nothing else stores a reading for a family with insights off.
create or replace function public.guard_insight_after_clear()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Wait for a clear or a switch-off of this family still in progress, then read (a new snapshot for each statement).
  perform 1 from families where id = new.family_id for share;
  if not exists (select 1 from families f where f.id = new.family_id and f.insights_enabled) then
    raise exception 'insights_off' using errcode = '23514',
      detail = 'Family Insights were turned off for this family.';
  end if;
  if exists (select 1 from family_insights_cleared c where c.family_id = new.family_id and new.created_at < c.cleared_at) then
    raise exception 'insights_cleared' using errcode = '23514',
      detail = 'This insight was read before the family''s insights were cleared.';
  end if;
  return new;
end $$;
revoke all on function public.guard_insight_after_clear() from public, anon, authenticated;

-- 60o) With crisis_requires_plus on, start_crisis_session refused a family without Plus ('plus required') before
--     looking at its credits, so a family that had bought an extra SOS session and then lost Plus (or held a credit
--     when the setting was turned on) couldn't use what it paid for, while crisis_line_status still showed the
--     credit. The refusal now applies only when the family holds no unused, unrefunded credit; such a family spends
--     the credit (an included session is only ever for a Plus family). The lock order, included-first for Plus
--     families and the reuse of a live link are as before (60a).
create or replace function public.start_crisis_session(p_family uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  oid uuid;
  lid uuid;
  needs_plus boolean;
  cyc record;
  credit uuid;
  src text;
begin
  if my_member_id(p_family) is null then raise exception 'not a member of this family'; end if;

  -- Serialize the entire check/claim/link/session transition per family. Lock a
  -- row that already exists, not the possibly absent link or included allowance.
  -- A waiting READ COMMITTED caller then sees the committed open session and
  -- returns it without spending a second credit or duplicating the allowance.
  perform 1 from families where id = p_family for update;
  -- Membership may have changed while waiting for the lock.
  if my_member_id(p_family) is null then raise exception 'not a member of this family'; end if;

  select id into oid from organizations where is_crisis_line order by created_at limit 1;
  if oid is null then raise exception 'crisis line not configured'; end if;
  select coalesce(scope_on(jsonb_build_object('v', value), 'v'), false) into needs_plus from app_config where key = 'crisis_requires_plus';
  -- Plus is needed unless the family holds a paid session (a credit) to use: it is spent below, not an included one.
  if coalesce(needs_plus, false) and not family_is_premium(p_family)
     and not exists (select 1 from crisis_credits where family_id = p_family and used_at is null and refunded_at is null) then
    raise exception 'plus required';
  end if;

  -- Preserve an already-active practice connection and its explicit consent.
  select id into lid from family_links where family_id = p_family and org_id = oid and status = 'active' and (expires_at is null or expires_at > now());
  if lid is not null then return lid; end if;

  select * into cyc from crisis_cycle(p_family);
  if family_is_premium(p_family)
     and not exists (select 1 from crisis_sessions where family_id = p_family and source = 'included' and started_at >= cyc.cycle_start) then
    src := 'included';
  else
    select id into credit from crisis_credits where family_id = p_family and used_at is null and refunded_at is null order by created_at limit 1 for update skip locked;
    if credit is null then raise exception 'purchase required'; end if;
    src := 'purchased';
    update crisis_credits set used_at = now() where id = credit;
  end if;

  insert into family_links(family_id, org_id, status, kind, scopes, expires_at, connected_by)
  values (p_family, oid, 'active', 'crisis',
          '{"money":false,"meetings":false,"appointments":false,"meds":false,"tests":false,"plan":false,"checkins":false,"chat":false}',
          now() + interval '24 hours', my_member_id(p_family))
  on conflict (family_id, org_id) do update
    -- Expired/revoked consent must not be revived by starting a new SOS session.
    -- Ended ongoing care keeps its end (and an earlier crisis row the one it already carries).
    set status = 'active', kind = 'crisis', scopes = excluded.scopes,
        care_ended_at = case when family_links.kind = 'ongoing' then family_links.revoked_at else family_links.care_ended_at end,
        care_ended_by = case when family_links.kind = 'ongoing' then family_links.ended_by else family_links.care_ended_by end,
        care_end_note = case when family_links.kind = 'ongoing' then family_links.end_note else family_links.care_end_note end,
        expires_at = now() + interval '24 hours', revoked_at = null, ended_by = null, end_note = null, connected_by = excluded.connected_by
  returning id into lid;

  -- A session of this link still marked open belongs to a link that is no longer a live crisis one (a live link
  -- returned above): it ended when the link did (e.g. it became ongoing care and was then disconnected or completed).
  update crisis_sessions set ends_at = now() where link_id = lid and ends_at > now();
  insert into crisis_sessions(family_id, link_id, started_by, ends_at, source, credit_id)
  values (p_family, lid, my_member_id(p_family), now() + interval '24 hours', src, credit);
  return lid;
end $$;
revoke all on function public.start_crisis_session(uuid) from public, anon;
grant execute on function public.start_crisis_session(uuid) to authenticated;

-- 60p) With crisis_requires_plus on, start_crisis_session ran the Plus check before returning a live crisis link, so
--     once a family without Plus had spent its credit on the first start, a second start (another member, or the
--     same one while the 24-hour link was live) got 'plus required' instead of the link a Plus family gets back.
--     The live-link return now comes before the Plus check. The family-first lock order and everything else are
--     as in 60o.
create or replace function public.start_crisis_session(p_family uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  oid uuid;
  lid uuid;
  needs_plus boolean;
  cyc record;
  credit uuid;
  src text;
begin
  if my_member_id(p_family) is null then raise exception 'not a member of this family'; end if;

  -- Serialize the entire check/claim/link/session transition per family. Lock a
  -- row that already exists, not the possibly absent link or included allowance.
  -- A waiting READ COMMITTED caller then sees the committed open session and
  -- returns it without spending a second credit or duplicating the allowance.
  perform 1 from families where id = p_family for update;
  -- Membership may have changed while waiting for the lock.
  if my_member_id(p_family) is null then raise exception 'not a member of this family'; end if;

  select id into oid from organizations where is_crisis_line order by created_at limit 1;
  if oid is null then raise exception 'crisis line not configured'; end if;
  -- Preserve an already-active practice connection and its explicit consent. This comes before the Plus check, as
  -- it does before 'purchase required': a live link is returned to every member, whatever the family's plan.
  select id into lid from family_links where family_id = p_family and org_id = oid and status = 'active' and (expires_at is null or expires_at > now());
  if lid is not null then return lid; end if;
  select coalesce(scope_on(jsonb_build_object('v', value), 'v'), false) into needs_plus from app_config where key = 'crisis_requires_plus';
  -- Plus is needed unless the family holds a paid session (a credit) to use: it is spent below, not an included one.
  if coalesce(needs_plus, false) and not family_is_premium(p_family)
     and not exists (select 1 from crisis_credits where family_id = p_family and used_at is null and refunded_at is null) then
    raise exception 'plus required';
  end if;

  select * into cyc from crisis_cycle(p_family);
  if family_is_premium(p_family)
     and not exists (select 1 from crisis_sessions where family_id = p_family and source = 'included' and started_at >= cyc.cycle_start) then
    src := 'included';
  else
    select id into credit from crisis_credits where family_id = p_family and used_at is null and refunded_at is null order by created_at limit 1 for update skip locked;
    if credit is null then raise exception 'purchase required'; end if;
    src := 'purchased';
    update crisis_credits set used_at = now() where id = credit;
  end if;

  insert into family_links(family_id, org_id, status, kind, scopes, expires_at, connected_by)
  values (p_family, oid, 'active', 'crisis',
          '{"money":false,"meetings":false,"appointments":false,"meds":false,"tests":false,"plan":false,"checkins":false,"chat":false}',
          now() + interval '24 hours', my_member_id(p_family))
  on conflict (family_id, org_id) do update
    -- Expired/revoked consent must not be revived by starting a new SOS session.
    -- Ended ongoing care keeps its end (and an earlier crisis row the one it already carries).
    set status = 'active', kind = 'crisis', scopes = excluded.scopes,
        care_ended_at = case when family_links.kind = 'ongoing' then family_links.revoked_at else family_links.care_ended_at end,
        care_ended_by = case when family_links.kind = 'ongoing' then family_links.ended_by else family_links.care_ended_by end,
        care_end_note = case when family_links.kind = 'ongoing' then family_links.end_note else family_links.care_end_note end,
        expires_at = now() + interval '24 hours', revoked_at = null, ended_by = null, end_note = null, connected_by = excluded.connected_by
  returning id into lid;

  -- A session of this link still marked open belongs to a link that is no longer a live crisis one (a live link
  -- returned above): it ended when the link did (e.g. it became ongoing care and was then disconnected or completed).
  update crisis_sessions set ends_at = now() where link_id = lid and ends_at > now();
  insert into crisis_sessions(family_id, link_id, started_by, ends_at, source, credit_id)
  values (p_family, lid, my_member_id(p_family), now() + interval '24 hours', src, credit);
  return lid;
end $$;
revoke all on function public.start_crisis_session(uuid) from public, anon;
grant execute on function public.start_crisis_session(uuid) to authenticated;

-- 60q) crisis_line_status didn't say whether the family had a live crisis link, so with crisis_requires_plus on and
--     the only credit just spent, another member's app showed the Plus panel instead of the live session that
--     start_crisis_session (60p) would hand back. It now also returns 'live': true when the family has an active,
--     unexpired link to the crisis-line organization, the test start_crisis_session uses for that return. The other
--     keys, and null for a non-member, are unchanged.
create or replace function public.crisis_line_status(p_family uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare cyc record;
begin
  if my_member_id(p_family) is null then return null; end if;
  select * into cyc from crisis_cycle(p_family);
  return jsonb_build_object(
    'configured', exists (select 1 from organizations where is_crisis_line),
    'requires_plus', coalesce((select scope_on(jsonb_build_object('v', value), 'v') from app_config where key = 'crisis_requires_plus'), false),
    'premium', family_is_premium(p_family),
    'included_remaining', case
      when not family_is_premium(p_family) then 0
      when exists (select 1 from crisis_sessions where family_id = p_family and source = 'included' and started_at >= cyc.cycle_start) then 0
      else 1 end,
    'credits', (select count(*) from crisis_credits where family_id = p_family and used_at is null and refunded_at is null),
    'cycle_ends_at', cyc.cycle_end,
    -- The same test start_crisis_session uses to hand back a live link, so the app can open it (60q).
    'live', exists (select 1 from family_links l
                    where l.family_id = p_family
                      and l.org_id = (select id from organizations where is_crisis_line order by created_at limit 1)
                      and l.status = 'active' and (l.expires_at is null or l.expires_at > now())));
end $$;
revoke all on function public.crisis_line_status(uuid) from public, anon;
grant execute on function public.crisis_line_status(uuid) to authenticated;
