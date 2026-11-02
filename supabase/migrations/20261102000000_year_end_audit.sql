-- Year-end audit (database / RLS). Every function below is recreated from its latest definition with the same
-- security definer / search_path / grants; only the lines each finding needs are changed. Safe to run again.

-- 1) Helper-only agenda items: a radar huddle (say) on the family's agenda, which the person in recovery must never see.
--    They can't read, change or delete such a row, and can't write one (it would vanish on them); everyone else keeps
--    what they had. Builds already out don't send the column, so their rows default to everyone's.
alter table public.agenda_items add column if not exists helpers_only boolean not null default false;
drop policy if exists family_rw on public.agenda_items;
drop policy if exists agenda_read on public.agenda_items;
drop policy if exists agenda_insert on public.agenda_items;
drop policy if exists agenda_update on public.agenda_items;
drop policy if exists agenda_delete on public.agenda_items;
create policy agenda_read on public.agenda_items for select to authenticated
  using (public.is_family_member(family_id) and not (helpers_only and public.i_am_recovery(family_id)));
create policy agenda_insert on public.agenda_items for insert to authenticated
  with check (public.is_family_member(family_id) and not (helpers_only and public.i_am_recovery(family_id)));
create policy agenda_update on public.agenda_items for update to authenticated
  using (public.is_family_member(family_id) and not (helpers_only and public.i_am_recovery(family_id)))
  with check (public.is_family_member(family_id) and not (helpers_only and public.i_am_recovery(family_id)));
create policy agenda_delete on public.agenda_items for delete to authenticated
  using (public.is_family_member(family_id) and not (helpers_only and public.i_am_recovery(family_id)));

-- 2) Who approves for a family, in one place, so is_family_approver and the money rules can't drift apart. Parents and
--    partners with an account; with none, the other account holders; and when every account holder is the person in
--    recovery (a couple, or a mis-tap at sign-up), the earliest-joined of them, so someone can run the family.
--    Not callable from the app: it answers for others, and is_family_approver answers for the caller.
create or replace function public.family_approver_ids(fid uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  with holders as (
    select id, role, created_at from family_members where family_id = fid and status = 'active' and user_id is not null
  )
  select id from holders where role in ('parent', 'spouse', 'grandparent')
  union all
  select id from holders where role <> 'recovery'
    and not exists (select 1 from holders h where h.role in ('parent', 'spouse', 'grandparent'))
  union all
  (select id from holders where not exists (select 1 from holders h where h.role <> 'recovery') order by created_at, id limit 1);
$$;
revoke all on function public.family_approver_ids(uuid) from public, anon, authenticated;

create or replace function public.is_family_approver(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from family_members m where m.family_id = fid and m.user_id = auth.uid() and m.status = 'active'
                 and m.id in (select family_approver_ids(fid)));
$$;

-- 3) Money: votes followed the role alone, so a family with no parent or partner (siblings looking after a brother, a
--    recovery-only couple) could approve members and handoffs but never a money request. Anyone who approves for the
--    family now votes and counts in the votes needed; the requester still can't vote on their own. Everything else in
--    the guard is as in 20261101000000 section 55c.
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
  -- merge_placeholder_member moving a request to the same person's other row: nothing else about it changes.
  if tg_op = 'UPDATE' and coalesce(current_setting('familybridge.merging', true), '') = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    if not exists (select 1 from family_members where id = new.requester_id and family_id = new.family_id) then
      raise exception 'the person asking must be in this family';
    end if;
    -- Logging a request "for" another approver would take their vote away; they log their own.
    if me is not null and new.requester_id <> me and exists (
      select 1 from family_approver_ids(new.family_id) a(id) where a.id = new.requester_id) then
      raise exception 'a parent or partner logs their own money requests';
    end if;
    -- Nor as another account holder, a sibling say: a request shows as theirs, with nothing saying who logged it. Someone
    -- logs for themselves, the person in recovery, or a member with no account.
    if me is not null and new.requester_id <> me and not exists (
      select 1 from family_members m where m.id = new.requester_id and (m.role = 'recovery' or m.user_id is null)) then
      raise exception 'you can only log a money request for yourself, the person in recovery or someone with no account';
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
    if not exists (select 1 from family_approver_ids(old.family_id) a(id) where a.id = me) then
      raise exception 'only parents or partners vote on money';
    end if;
  end if;
  new.votes := case
    when me is null then old.votes
    when new.votes ? me::text then (old.votes - me::text) || jsonb_build_object(me::text, new.votes -> me::text)
    else old.votes - me::text
  end;

  if old.status = 'pending' then
    select count(*) into approvers from family_approver_ids(old.family_id) a(id) where a.id <> new.requester_id;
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
      join family_approver_ids(old.family_id) a(id) on a.id::text = v.key and a.id <> new.requester_id;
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

--    The repair in 20261101000000 reopened requests auto-declined with no "no" vote. Those of a family with no parent
--    or partner can now be voted on. One whose requester is the only approver still can't be (nobody else can vote and
--    the requester may not), so a pending request in that state goes back to declined, as it showed before the repair;
--    they can ask again once someone else has joined. This runs once, not on a re-run of this file (load_family_bundle,
--    at its end, exists by then): later requests stay pending, as a new request does, so someone can still join and
--    vote. The guard is switched off only around this update (it would keep a request's status as the votes say).
do $$
begin
  if to_regprocedure('public.load_family_bundle(uuid)') is null then
    alter table public.finance_requests disable trigger guard_finance_request;
    update public.finance_requests r set status = 'declined', decided_at = now()
     where r.status = 'pending'
       and not exists (select 1 from public.family_approver_ids(r.family_id) a(id) where a.id <> r.requester_id);
    alter table public.finance_requests enable trigger guard_finance_request;
  end if;
end $$;

-- 4) A practice's AI Assistant sent a family's records to the AI with only the professional's consent. The family now
--    decides, per practice (ai_allowed, off by default; pro-assistant refuses with family_ai_off). connected_at is when
--    this connection last began: created_at stays when a link is reconnected. A reconnection after the link ended,
--    or an SOS, starts with AI off again, as it starts with new sharing choices; connecting again to a live ongoing
--    link keeps the choice.
alter table public.family_links add column if not exists ai_allowed boolean not null default false;
alter table public.family_links add column if not exists connected_at timestamptz;
alter table public.family_links alter column connected_at set default now();
update public.family_links set connected_at = created_at where connected_at is null;

create or replace function public.set_link_ai(p_link uuid, p_allowed boolean)
returns void language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  select family_id into fid from family_links where id = p_link;
  if fid is null or not is_family_approver(fid) then raise exception 'only a parent or partner can change sharing'; end if;
  update family_links set ai_allowed = coalesce(p_allowed, false) where id = p_link;
end $$;
revoke all on function public.set_link_ai(uuid, boolean) from public, anon;
grant execute on function public.set_link_ai(uuid, boolean) to authenticated;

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
    revoked_at = null, ended_by = null, end_note = null, connected_by = excluded.connected_by,
    connected_at = case when family_links.status = 'active' and family_links.kind = 'ongoing' and family_links.expires_at is null then family_links.connected_at else now() end,
    ai_allowed = case when family_links.status = 'active' and family_links.kind = 'ongoing' and family_links.expires_at is null then family_links.ai_allowed else false end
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
    revoked_at = null, ended_by = null, end_note = null, connected_by = excluded.connected_by,
    connected_at = case when family_links.status = 'active' and family_links.kind = 'ongoing' and family_links.expires_at is null then family_links.connected_at else now() end,
    ai_allowed = case when family_links.status = 'active' and family_links.kind = 'ongoing' and family_links.expires_at is null then family_links.ai_allowed else false end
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

-- 5) Only one crisis line (start_crisis_session sends every SOS to the oldest): nothing stopped a second being set. If
--    there are several already, the oldest stays, which is where SOS sessions go today, and the others are turned off.
do $$
declare extra int;
begin
  update public.organizations o set is_crisis_line = false
   where o.is_crisis_line and exists (select 1 from public.organizations a where a.is_crisis_line and (a.created_at, a.id) < (o.created_at, o.id));
  get diagnostics extra = row_count;
  if extra > 0 then raise notice 'year-end audit: turned off % extra crisis line(s); the oldest stays', extra; end if;
end $$;
create unique index if not exists organizations_one_crisis_line on public.organizations (is_crisis_line) where is_crisis_line;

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
  -- Preserve an already-active practice connection and its explicit consent.
  select id into lid from family_links where family_id = p_family and org_id = oid and status = 'active' and (expires_at is null or expires_at > now());
  if lid is not null then
    -- Someone in recovery asking for help in a session a helper opened joins it. An urgent line in the thread alerts the
    -- crisis line, and makes them who the next answer reaches.
    if i_am_recovery(p_family) and not crisis_link_open_to_me(lid) then
      insert into crisis_participants(link_id, member_id) values (lid, my_member_id(p_family))
      on conflict (link_id, member_id) do update set joined_at = now();
      insert into care_messages(family_id, org_id, sender_member_id, text, urgent)
      values (p_family, oid, my_member_id(p_family), 'Asked for help here. / Pidió ayuda aquí.', true);
    end if;
    return lid;
  end if;

  select coalesce(scope_on(jsonb_build_object('v', value), 'v'), false) into needs_plus from app_config where key = 'crisis_requires_plus';
  if coalesce(needs_plus, false) and not family_is_premium(p_family) then raise exception 'plus required'; end if;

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
        expires_at = now() + interval '24 hours', revoked_at = null, ended_by = null, end_note = null, connected_by = excluded.connected_by,
        connected_at = now(), ai_allowed = false
  returning id into lid;

  insert into crisis_sessions(family_id, link_id, started_by, ends_at, source, credit_id)
  values (p_family, lid, my_member_id(p_family), now() + interval '24 hours', src, credit);
  return lid;
end $$;

-- 6) A crisis page was one attempt: when it failed (a read, Expo, Resend) nobody knew, and a paid SOS could start with
--    nobody alerted. notify records paged_at once a push or an email was accepted, and crisis-close (every 10 minutes)
--    pages again while a live session still has none. Sessions from before this are taken as paged.
do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'crisis_sessions' and column_name = 'paged_at') then
    alter table public.crisis_sessions add column paged_at timestamptz;
    update public.crisis_sessions set paged_at = started_at;
  end if;
end $$;

-- 7) Account deletion when the family goes on: crisis reports kept the person's words (name, relation, every message),
--    and stored insights quote them. The lines are redacted, the insights deleted (they regenerate). Reports already
--    emailed can't be recalled. New lines record sender_member_id (crisis-close); older ones are matched by name.
create or replace function public.report_line_is_member(line jsonb, p_member uuid, p_name text)
returns boolean language sql immutable as $$
  select coalesce(case when line ? 'sender_member_id' then line ->> 'sender_member_id' = p_member::text
                       else left(line ->> 'from', char_length(p_name) + 2) = p_name || ' (' and line ->> 'from' not like '% (interventionist)' end, false);
$$;
revoke all on function public.report_line_is_member(jsonb, uuid, text) from public, anon, authenticated;

create or replace function public.delete_account_membership(p_member uuid)
returns text language plpgsql security definer set search_path = public as $$
declare fid uuid; mine text; who text;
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
  delete from agenda_items where added_by = p_member;
  if mine = 'active' then
    select name into who from family_members where id = p_member;
    -- Lines of crisis reports: by the id each line records, and by the stored "Name (relation)" on older lines without
    -- one (the relation may have changed since; another member of the same name is redacted too, never left showing).
    -- The summary is the AI's reading of those lines and may quote them, so it goes too.
    update crisis_session_reports r
       set transcript = (select jsonb_agg(case when public.report_line_is_member(x.line, p_member, who)
                                               then jsonb_build_object('at', x.line -> 'at', 'from', 'Former family member', 'text', '[Removed: this person deleted their account.]', 'urgent', coalesce(x.line -> 'urgent', 'false'::jsonb), 'sender_member_id', null)
                                               else x.line end order by x.ord)
                           from jsonb_array_elements(r.transcript) with ordinality x(line, ord)),
           summary = 'Summary removed: someone in this conversation deleted their account.'
     where r.family_id = fid and jsonb_typeof(r.transcript) = 'array'
       and exists (select 1 from jsonb_array_elements(r.transcript) l(line) where public.report_line_is_member(l.line, p_member, who));
    -- Stored insights quote the family's words; they're built again from what's left.
    perform clear_family_insights(fid);
  end if;
  delete from family_members where id = p_member;
  return 'member';
end $$;

-- 8) Family Insights off didn't stop anyone seeing the stored ones: the read policy never looked at the switch. A
--    function so the policy doesn't depend on who may read the families table.
create or replace function public.family_insights_on(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select insights_enabled from families where id = fid), false);
$$;
revoke all on function public.family_insights_on(uuid) from public, anon;
grant execute on function public.family_insights_on(uuid) to authenticated;
drop policy if exists insights_read on public.family_insights;
create policy insights_read on public.family_insights for select using (
  public.family_insights_on(family_id)
  and ((public.is_family_member(family_id) and not public.i_am_recovery(family_id))
       or public.pro_can_view_all(family_id, array['chat', 'plan', 'checkins', 'money', 'appointments', 'tests', 'meetings'])));

-- 9) A goal whose steps isn't a list crashes the Goals screen for the whole family. New writes are refused now; old rows
--    are checked once and, if any fail, the constraint stays NOT VALID for them (a notice says so).
alter table public.goals drop constraint if exists goals_steps_is_array;
alter table public.goals add constraint goals_steps_is_array check (jsonb_typeof(steps) = 'array') not valid;
do $$
begin
  if exists (select 1 from public.goals where jsonb_typeof(steps) <> 'array') then
    raise notice 'year-end audit: goals with steps that are not a list exist; goals_steps_is_array left NOT VALID';
  else
    alter table public.goals validate constraint goals_steps_is_array;
  end if;
end $$;

-- 10) Starting a family as the person in recovery left it marked "still using". create_family sets the stage, and
--     families made that way are repaired (only the person in recovery holds an account, with a recovery start day).
create or replace function public.create_family(p_name text, p_member_name text, p_role text, p_relation text)
returns uuid language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  perform pg_advisory_xact_lock(hashtext('create_family:' || auth.uid()::text));
  if exists (select 1 from family_members where user_id = auth.uid()) then raise exception 'already a member of a family'; end if;
  insert into families(name) values (p_name) returning id into fid;
  insert into family_members(family_id, user_id, name, role, relation) values (fid, auth.uid(), p_member_name, p_role, p_relation);
  -- The person in recovery starts their own family: it's already in recovery, not "still using".
  if p_role = 'recovery' then update families set stage = 'recovery' where id = fid; end if;
  return fid;
end $$;

update public.families f set stage = 'recovery'
 where f.stage = 'active' and f.recovery_start_day is not null
   and exists (select 1 from public.family_members m where m.family_id = f.id and m.status = 'active' and m.user_id is not null)
   and not exists (select 1 from public.family_members m where m.family_id = f.id and m.status = 'active' and m.user_id is not null and m.role <> 'recovery');

-- 11) Someone waiting for approval couldn't start or join another family: nothing let them take the request back.
create or replace function public.cancel_pending_request()
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  delete from family_members where user_id = auth.uid() and status = 'pending';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.cancel_pending_request() from public, anon;
grant execute on function public.cancel_pending_request() to authenticated;

-- 12) Live Coaching: help and debrief used up the 150 cues a day, and so did calls the AI failed. Only cues count against
--     that limit; help and debrief have a budget of their own, so they still can't run unmetered. A call that gives the
--     person nothing is given back (by the function, with the service role: the app can't refund itself).
alter table public.live_coach_usage add column if not exists other_count int not null default 0;
drop function if exists public.bump_live_usage();
create or replace function public.bump_live_usage(p_kind text default 'cue')
returns boolean language plpgsql security definer set search_path = public as $$
declare n int; cue boolean := coalesce(p_kind, 'cue') = 'cue';
begin
  if auth.uid() is null or not exists (select 1 from family_members where user_id = auth.uid() and status = 'active') then return false; end if;
  insert into live_coach_usage(user_id, day, count, other_count) values (auth.uid(), current_date, case when cue then 1 else 0 end, case when cue then 0 else 1 end)
  on conflict (user_id, day) do update set count = live_coach_usage.count + case when cue then 1 else 0 end,
                                           other_count = live_coach_usage.other_count + case when cue then 0 else 1 end
  returning case when cue then count else other_count end into n;
  return n <= case when cue then 150 else 100 end;
end $$;
revoke all on function public.bump_live_usage(text) from public, anon;
grant execute on function public.bump_live_usage(text) to authenticated;

create or replace function public.refund_live_usage(p_user uuid, p_kind text default 'cue')
returns void language sql security definer set search_path = public as $$
  update live_coach_usage set count = greatest(count - case when coalesce(p_kind, 'cue') = 'cue' then 1 else 0 end, 0),
                              other_count = greatest(other_count - case when coalesce(p_kind, 'cue') = 'cue' then 0 else 1 end, 0)
   where user_id = p_user and day = current_date;
$$;
revoke all on function public.refund_live_usage(uuid, text) from public, anon, authenticated;
grant execute on function public.refund_live_usage(uuid, text) to service_role;

-- 13) Any member could rename any other through the API, which also defeated the pause-notice rule (a notice must start
--     with the poster's own name). And deleting a user directly (the dashboard, auth.admin) failed on these guards,
--     because the foreign key's "set null" looked like reassigning an account.
create or replace function public.guard_member_update()
returns trigger language plpgsql as $$
declare
  overriding boolean := coalesce(current_setting('familybridge.approving', true), '') = 'on';
  removing boolean := coalesce(current_setting('familybridge.removing', true), '') = 'on';
begin
  -- An account being deleted (the foreign key's "set null", a trigger inside the delete) only loses its user_id.
  if pg_trigger_depth() > 1 and new.user_id is null then return new; end if;
  if new.family_id <> old.family_id then raise exception 'cannot reassign a family member account'; end if;
  if new.user_id is distinct from old.user_id and not (removing and new.user_id is null) then
    raise exception 'cannot reassign a family member account';
  end if;
  if new.left_at is distinct from old.left_at and not removing then
    raise exception 'use remove_member to remove someone';
  end if;
  if new.role <> old.role and old.user_id is not null and not overriding then
    raise exception 'roles are set when someone joins and cannot be changed';
  end if;
  if new.status <> old.status and not overriding then
    raise exception 'use approve_member to change membership status';
  end if;
  -- A direct app write (RPCs and the service role run as other roles) can't rename someone else's account: their name
  -- is theirs. A person's own row, and members with no account, stay editable, as does meeting_goal on any row.
  -- Who joined first decides the stand-in approver (family_approver_ids), so it can't be rewritten.
  if current_user in ('authenticated', 'anon') then new.created_at := old.created_at; end if;
  if current_user in ('authenticated', 'anon') and old.user_id is not null and old.user_id is distinct from auth.uid() then
    new.name := old.name;
    new.relation := old.relation;
    new.color := old.color;
  end if;
  return new;
end $$;

create or replace function public.guard_staff_update()
returns trigger language plpgsql as $$
begin
  -- An account being deleted (the foreign key's "set null", a trigger inside the delete) only loses its user_id.
  if pg_trigger_depth() > 1 and new.user_id is null then return new; end if;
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

-- 14) Appointments were open to any member. Marking one kept, missed or moved is for the person it's about, whoever
--     looks after a member with no account, and a family's "professional" member, as the screen says; approvers can
--     also delete. Booking stays open: the add sheet and aftercare book for someone else, but only as upcoming, so nobody can
--     log a missed appointment (and its push) against another person. Practices only read appointments.
create or replace function public.i_am_family_professional(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from family_members where family_id = fid and user_id = auth.uid() and status = 'active' and role = 'professional');
$$;
revoke all on function public.i_am_family_professional(uuid) from public, anon;
grant execute on function public.i_am_family_professional(uuid) to authenticated;
drop policy if exists family_rw on public.appointments;
drop policy if exists appointments_read on public.appointments;
drop policy if exists appointments_insert on public.appointments;
drop policy if exists appointments_update on public.appointments;
drop policy if exists appointments_delete on public.appointments;
create policy appointments_read on public.appointments for select using (public.is_family_member(family_id));
create policy appointments_insert on public.appointments for insert
  with check (public.is_family_member(family_id)
              and (public.can_act_for(member_id) or public.i_am_family_professional(family_id) or status = 'upcoming'));
create policy appointments_update on public.appointments for update
  using (public.is_family_member(family_id) and (public.can_act_for(member_id) or public.i_am_family_professional(family_id)))
  with check (public.is_family_member(family_id) and (public.can_act_for(member_id) or public.i_am_family_professional(family_id)));
create policy appointments_delete on public.appointments for delete
  using (public.is_family_member(family_id) and (public.can_act_for(member_id) or public.is_family_approver(family_id)));

-- 15) Two people sending the same handoff or invite at once both passed the check and both inserted. Older duplicates
--     are cancelled (the oldest stays), one pending row per family and practice is enforced, and losing the race
--     gives the same 'already pending' as the check.
update public.care_handoffs h set status = 'cancelled', decided_at = now()
 where h.status = 'pending' and exists (select 1 from public.care_handoffs o where o.family_id = h.family_id and o.to_org = h.to_org
                                        and o.status = 'pending' and (o.created_at, o.id) < (h.created_at, h.id));
create unique index if not exists care_handoffs_one_pending on public.care_handoffs (family_id, to_org) where status = 'pending';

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
  if exists (select 1 from care_handoffs where family_id = p_family and to_org = dst.id and status = 'pending') then raise exception 'already pending'; end if;
  begin
    insert into care_handoffs(family_id, from_org, to_org, from_org_name, to_org_name, to_org_kind, created_by_staff, note, include_history, include_notes, end_my_care)
    values (p_family, p_from_org, dst.id, src.display, dst.display, dst.kind, my_staff_id(p_from_org), left(trim(coalesce(p_note, '')), 4000),
            coalesce(p_history, true), coalesce(p_notes, false) and coalesce(p_history, true), coalesce(p_end, false))
    returning id into hid;
  exception when unique_violation then
    raise exception 'already pending';
  end;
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
  if exists (select 1 from care_handoffs where family_id = p_family and to_org = p_org and status = 'pending') then raise exception 'already pending'; end if;
  select id, coalesce(brand_name, name) display, kind into o from organizations where id = p_org;
  begin
    insert into care_handoffs(family_id, from_org, to_org, from_org_name, to_org_name, to_org_kind, created_by_staff, note, include_history, include_notes, end_my_care, kind)
    values (p_family, p_org, p_org, o.display, o.display, o.kind, my_staff_id(p_org), left(trim(coalesce(p_note, '')), 4000), false, false, false, 'invite')
    returning id into hid;
  exception when unique_violation then
    raise exception 'already pending';
  end;
  perform call_edge('notify', jsonb_build_object('event', 'handoff_request', 'id', hid, 'internal', true));
  return hid;
end $$;

-- 16) A restore under another account (RevenueCat's TRANSFER) moved apple_user_id but left the plan on the old practice,
--     so a practice owner restoring on their new account never got it on their own practice. revenuecat-webhook decides
--     when the plan moves (the new account owns another practice, which isn't paid for longer) and this makes the move,
--     all or nothing: the old row is what a retry looks for, so a half-done move could never be finished. The old
--     practice's paid time ends (p_old_ends: now, or what Square was paid for), as the old account's family Plus does
--     on a transfer. The row left there says why.
-- When the purchase behind an App Store plan was made, so a late ending of an older one can be told apart from it.
alter table public.practice_billing add column if not exists purchased_at timestamptz;

create or replace function public.move_apple_plan(p_from_org uuid, p_to_org uuid, p_user uuid, p_old_ends timestamptz, p_square_stopped boolean, p_stale_notes text[])
returns boolean language plpgsql security definer set search_path = public as $$
declare
  b practice_billing;
  o organizations;
begin
  -- Not one already moved: a second delivery of the same transfer would copy the ended plan over the one that moved.
  select * into b from practice_billing where org_id = p_from_org and source = 'apple' and apple_user_id is not null and status <> 'canceled' for update;
  if b.org_id is null then return false; end if;
  select * into o from organizations where id = p_from_org for update;
  insert into practice_billing(org_id, source, apple_user_id, status, plan, period, last_payment_at, purchased_at, updated_at)
  values (p_to_org, 'apple', p_user, b.status, b.plan, b.period, b.last_payment_at, b.purchased_at, now())
  on conflict (org_id) do update set source = 'apple', apple_user_id = excluded.apple_user_id, status = excluded.status,
    plan = excluded.plan, period = excluded.period, last_payment_at = excluded.last_payment_at, purchased_at = excluded.purchased_at, updated_at = now(),
    square_subscription_id = case when p_square_stopped then null else practice_billing.square_subscription_id end,
    note = nullif(array_to_string(array(select l from unnest(string_to_array(practice_billing.note, E'\n')) l
                                        where not l = any (coalesce(p_stale_notes, '{}'))), E'\n'), '');
  update organizations set plan = o.plan, plan_until = o.plan_until, billing_period = o.billing_period where id = p_to_org;
  update organizations set plan_until = p_old_ends where id = p_from_org;
  update practice_billing set apple_user_id = null, status = 'canceled', updated_at = now(),
         note = concat_ws(E'\n', nullif(note, ''), 'The App Store plan moved to another account''s practice (Restore Purchases).')
   where org_id = p_from_org;
  return true;
end $$;
revoke all on function public.move_apple_plan(uuid, uuid, uuid, timestamptz, boolean, text[]) from public, anon, authenticated;
grant execute on function public.move_apple_plan(uuid, uuid, uuid, timestamptz, boolean, text[]) to service_role;

-- 17) A practice's caseload reads a family in one request instead of about 36. Runs as the caller, so row-level security
--     applies to each table as if the app read it: the rows are exactly what its reads return (none for someone with no
--     access). The tables of COLLECTIONS in src/store/sync.ts, which reads them with no order (so none here), plus
--     family_members, family_insights and lab_kits in the order and shape loadFamily reads them. pro_family,
--     family_plan_status, active_labs and alignment_map stay RPCs of their own.
create or replace function public.load_family_bundle(fid uuid)
returns jsonb language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'family_members', (select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at, t.id), '[]'::jsonb) from family_members t where t.family_id = fid),
    'family_insights', (select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc, t.id), '[]'::jsonb)
                          from (select i.id, i.created_at, i.trigger, i.data from family_insights i where i.family_id = fid order by i.created_at desc, i.id limit 5) t),
    'lab_kits', (select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc, t.id), '[]'::jsonb) from lab_kits t where t.family_id = fid),
    'finance_requests', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from finance_requests t where t.family_id = fid),
    'meeting_logs', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from meeting_logs t where t.family_id = fid),
    'appointments', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from appointments t where t.family_id = fid),
    'medications', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from medications t where t.family_id = fid),
    'dose_logs', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from dose_logs t where t.family_id = fid),
    'chat_messages', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from chat_messages t where t.family_id = fid),
    'boundaries', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from boundaries t where t.family_id = fid),
    'goals', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from goals t where t.family_id = fid),
    'agenda_items', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from agenda_items t where t.family_id = fid),
    'wins', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from wins t where t.family_id = fid),
    'check_ins', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from check_ins t where t.family_id = fid),
    'care_contacts', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from care_contacts t where t.family_id = fid),
    'drug_tests', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from drug_tests t where t.family_id = fid),
    'intervention_letters', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from intervention_letters t where t.family_id = fid),
    'conversation_logs', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from conversation_logs t where t.family_id = fid),
    'alignment_responses', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from alignment_responses t where t.family_id = fid),
    'asks', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from asks t where t.family_id = fid),
    'family_pacts', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from family_pacts t where t.family_id = fid),
    'pact_signatures', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from pact_signatures t where t.family_id = fid),
    'family_scripts', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from family_scripts t where t.family_id = fid),
    'treatment_plans', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from treatment_plans t where t.family_id = fid),
    'trust_steps', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from trust_steps t where t.family_id = fid),
    'program_progress', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from program_progress t where t.family_id = fid),
    'family_meetings', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from family_meetings t where t.family_id = fid),
    'family_moments', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from family_moments t where t.family_id = fid),
    'outreach_messages', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from outreach_messages t where t.family_id = fid),
    'warning_observations', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from warning_observations t where t.family_id = fid),
    'naloxone_kits', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from naloxone_kits t where t.family_id = fid),
    'safety_training', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from safety_training t where t.family_id = fid)
  );
$$;
revoke all on function public.load_family_bundle(uuid) from public, anon;
grant execute on function public.load_family_bundle(uuid) to authenticated;

-- 18) Family Insights: the hourly run (20261101000000) picks a family again 20 hours after its last read, so its read and
--     its push land about 4 hours earlier each day and reach every hour of the night. Runs in the US evening only, where
--     the app promises it, and every 10 minutes: Plus says "every day", and 7 hourly runs of 40 stop at 280 families a day,
--     with the rest falling days behind and nobody told. Now 1,680; a run with nobody due costs nothing, and each family is
--     still read once. The next read of a family read late in the window isn't due until the next window, so reads settle
--     at its start. (A plain replay without pg_cron has nothing to schedule.)
do $$
begin
  if to_regclass('cron.job') is null then return; end if;
  if exists (select 1 from cron.job where jobname = 'family-insights') then perform cron.unschedule('family-insights'); end if;
  perform cron.schedule('family-insights', '*/10 22-23,0-4 * * *', $cron$ select public.call_edge('insights', jsonb_build_object('familyId', family_id, 'trigger', 'daily')) from public.families_needing_insights(40) $cron$);
end $$;

-- 19) SOS and urgent messages were open to everyone in the family, and a practice's replies were pushed to all of them.
--     "He has a knife and I'm hiding in the bathroom" reached the person it was about. Each message now stores its own
--     audience when it's written, so it doesn't change later when other rows come and go:
--     - hidden_from_recovery: someone in recovery reads it only if they wrote it or it answers them (answers_member);
--     - an urgent message, anything written during a crisis session, and a helper's messages for 24 hours after a
--       helper's urgent one are hidden;
--     - a practice's message follows the last family message: in a session, whoever wrote last (with none yet, whoever
--       started it). Outside one, a hidden message's answers stay hidden for 24 hours, and until it's answered (up to 7 days).
--     - a practice can say otherwise when it writes: audience_choice ('everyone', not during a session, or 'helpers') or
--       answers_member, someone who started, joined or wrote in this thread. The 6.1 app sends neither and gets the rule.
--     Everything else stays as it was: an ordinary thread, a crisis line that became the family's ongoing practice.
--     Helpers and practices read everything. The practice's screen says who each message reaches and who the next will.
alter table public.care_messages add column if not exists hidden_from_recovery boolean not null default false;
alter table public.care_messages add column if not exists answers_member uuid references public.family_members(id) on delete set null;
alter table public.care_messages add column if not exists audience_choice text check (audience_choice in ('everyone', 'helpers'));
create index if not exists care_messages_answers_member_idx on public.care_messages (answers_member);

-- Someone in recovery who asks for help while a helper's session is open joins it (start_crisis_session): the crisis
-- line is paged, and from then on the link is theirs to see. Server-only.
create table if not exists public.crisis_participants (
  link_id uuid not null references public.family_links(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (link_id, member_id)
);
create index if not exists crisis_participants_member_id_idx on public.crisis_participants (member_id);
alter table public.crisis_participants enable row level security;
revoke all on public.crisis_participants from anon, authenticated;

create or replace function public.care_message_audience(fid uuid, oid uuid, p_sender uuid, p_urgent boolean, p_at timestamptz, p_choice text default null, p_answers uuid default null, out hidden boolean, out answers uuid)
language plpgsql stable security definer set search_path = public as $$
declare
  sess record;
  last_msg record;
begin
  hidden := false;
  select s.started_at, s.started_by into sess
    from crisis_sessions s join family_links l on l.id = s.link_id
   where s.family_id = fid and l.org_id = oid and s.started_at <= p_at and p_at < s.ends_at
   order by s.started_at desc limit 1;
  if p_sender is not null then
    hidden := coalesce(p_urgent, false) or sess.started_at is not null
      or (coalesce((select m.role from family_members m where m.id = p_sender), '') <> 'recovery'
          and exists (select 1 from care_messages c join family_members w on w.id = c.sender_member_id
                      where c.family_id = fid and c.org_id = oid and c.urgent and w.role <> 'recovery'
                        and c.at > p_at - interval '24 hours' and c.at <= p_at));
    return;
  end if;
  -- No sender, urgent: a family member's message whose member is gone.
  if coalesce(p_urgent, false) then
    hidden := true;
    return;
  end if;
  if p_choice = 'helpers' then
    hidden := true;
    return;
  end if;
  if p_choice = 'everyone' and sess.started_at is null then
    return;
  end if;
  if p_answers is not null and (
       p_answers = sess.started_by
       or exists (select 1 from crisis_participants p join family_links l on l.id = p.link_id
                  where p.member_id = p_answers and l.family_id = fid and l.org_id = oid and sess.started_at is not null and p.joined_at >= sess.started_at)
       or exists (select 1 from care_messages c where c.family_id = fid and c.org_id = oid and c.sender_member_id = p_answers
                  and c.at <= p_at and c.at >= coalesce(sess.started_at, p_at - interval '7 days'))) then
    hidden := true;
    answers := p_answers;
    return;
  end if;
  select c.hidden_from_recovery as h, c.sender_member_id as who, c.at as sent, c.urgent as urgent into last_msg
    from care_messages c
   where c.family_id = fid and c.org_id = oid and c.sender_member_id is not null
     and c.at >= coalesce(sess.started_at, p_at - interval '7 days') and c.at <= p_at
   order by c.at desc limit 1;
  if found then
    if last_msg.h and (sess.started_at is not null or last_msg.sent > p_at - interval '24 hours'
                       or not exists (select 1 from care_messages c where c.family_id = fid and c.org_id = oid and c.sender_member_id is null
                                      and c.at > last_msg.sent and c.at <= p_at)) then
      hidden := true;
      answers := last_msg.who;
      -- A helper's ordinary message doesn't cut off someone in recovery from the answers: not in a session they started,
      -- nor while they've asked for help (joining or writing) and haven't been answered. An urgent message is about
      -- something they shouldn't see, so it keeps the answer private. The practice's screen says who a reply reaches.
      if sess.started_at is not null and not coalesce(last_msg.urgent, false)
         and (select m.role from family_members m where m.id = last_msg.who) <> 'recovery' then
        if (select m.role from family_members m where m.id = sess.started_by) = 'recovery' then
          answers := sess.started_by;
        else
          answers := coalesce((select c.sender_member_id from care_messages c join family_members w on w.id = c.sender_member_id
                               where c.family_id = fid and c.org_id = oid and w.role = 'recovery' and c.at >= sess.started_at and c.at <= p_at
                                 and not exists (select 1 from care_messages r where r.family_id = fid and r.org_id = oid and r.sender_member_id is null
                                                 and r.at > c.at and r.at <= p_at)
                               order by c.at desc limit 1), answers);
        end if;
      end if;
    end if;
  elsif sess.started_at is not null then
    hidden := true;
    answers := sess.started_by;
  end if;
end $$;
revoke all on function public.care_message_audience(uuid, uuid, uuid, boolean, timestamptz, text, uuid) from public, anon, authenticated;

-- Runs after guard_care_message (triggers run by name), which sets the time. What a client sent counts only as a
-- practice's choice, checked above; the choice itself isn't kept.
create or replace function public.set_care_message_audience()
returns trigger language plpgsql security definer set search_path = public as $$
declare a record;
begin
  select * into a from care_message_audience(new.family_id, new.org_id, new.sender_member_id, new.urgent, coalesce(new.at, now()), new.audience_choice, new.answers_member);
  new.hidden_from_recovery := a.hidden;
  new.answers_member := a.answers;
  new.audience_choice := null;
  return new;
end $$;
drop trigger if exists zz_care_message_audience on public.care_messages;
create trigger zz_care_message_audience before insert on public.care_messages for each row execute function public.set_care_message_audience();

-- A session ends when its link stops being a live crisis link (the family became a client, or it was ended), so what's
-- written afterward is an ordinary thread.
create or replace function public.end_crisis_session_with_link()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update crisis_sessions set ends_at = now() where link_id = new.id and ends_at > now();
  return new;
end $$;
drop trigger if exists end_crisis_session_with_link on public.family_links;
create trigger end_crisis_session_with_link after update on public.family_links for each row
  when (old.kind = 'crisis' and old.status = 'active' and (new.kind <> 'crisis' or new.status <> 'active'))
  execute function public.end_crisis_session_with_link();

-- What's already there, oldest first, by the same rule.
do $$
declare r record; a record;
begin
  for r in select id, family_id, org_id, sender_member_id, urgent, at from public.care_messages order by at, id loop
    select * into a from public.care_message_audience(r.family_id, r.org_id, r.sender_member_id, r.urgent, r.at);
    if a.hidden or a.answers is not null then
      update public.care_messages set hidden_from_recovery = a.hidden, answers_member = a.answers where id = r.id;
    end if;
  end loop;
end $$;

drop policy if exists msgs_read on public.care_messages;
create policy msgs_read on public.care_messages for select using (
  (public.is_family_member(family_id)
   and (not hidden_from_recovery or not public.i_am_recovery(family_id)
        or sender_member_id = public.my_member_id(family_id) or answers_member = public.my_member_id(family_id)))
  or public.pro_linked(family_id, org_id));

-- A crisis link is this person's if they started its latest session or joined since then. An old session of theirs on
-- a link that a helper has reopened doesn't count.
create or replace function public.crisis_link_open_to_me(lid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from family_links l where l.id = lid and (
    l.kind <> 'crisis'
    or (select s.started_by from crisis_sessions s where s.link_id = l.id order by s.started_at desc limit 1) = my_member_id(l.family_id)
    or exists (select 1 from crisis_participants p where p.link_id = l.id and p.member_id = my_member_id(l.family_id)
               and p.joined_at >= coalesce((select max(s.started_at) from crisis_sessions s where s.link_id = l.id), 'epoch'::timestamptz))));
$$;
revoke all on function public.crisis_link_open_to_me(uuid) from public, anon;
grant execute on function public.crisis_link_open_to_me(uuid) to authenticated;

drop policy if exists links_read on public.family_links;
create policy links_read on public.family_links for select using (
  (public.is_family_member(family_id) and (kind <> 'crisis' or not public.i_am_recovery(family_id) or public.crisis_link_open_to_me(id)))
  or public.is_org_staff(org_id));

drop policy if exists sessions_read on public.crisis_sessions;
create policy sessions_read on public.crisis_sessions for select using (
  public.is_family_member(family_id) and (not public.i_am_recovery(family_id) or started_by = public.my_member_id(family_id)));

-- An invitation to become a client comes only from a crisis line: it says an SOS happened, and carries the practice's
-- note. For those who decide on it, before and after.
drop policy if exists handoffs_read on public.care_handoffs;
create policy handoffs_read on public.care_handoffs for select using (
  (public.is_family_member(family_id) and (not public.i_am_recovery(family_id) or public.is_family_approver(family_id) or kind <> 'invite'))
  or public.is_org_staff(from_org)
  or (status = 'accepted' and public.is_org_staff(to_org)));

-- Someone in recovery with a helper's session open is offered Start, not "used up" or a purchase: joining costs nothing.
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
      when i_am_recovery(p_family) and exists (select 1 from family_links l join organizations o on o.id = l.org_id
                                               where l.family_id = p_family and o.is_crisis_line and l.status = 'active' and l.kind = 'crisis' and l.expires_at > now()) then 1
      when not family_is_premium(p_family) then 0
      when exists (select 1 from crisis_sessions where family_id = p_family and source = 'included' and started_at >= cyc.cycle_start) then 0
      else 1 end,
    'credits', (select count(*) from crisis_credits where family_id = p_family and used_at is null and refunded_at is null),
    'cycle_ends_at', cyc.cycle_end);
end $$;

-- 20) Anyone in the family could change the recovery start date, the person in recovery included, with nobody told: it
--     drives the day count a practice sees and the trust ladder. Helpers set it (or whoever acts as approver in a family
--     with no helpers, who can also set its stage and plan now, as no one else could). The rest is as in 20261101000000.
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
       and not is_family_approver(old.id)
       and (new.stage is distinct from old.stage or new.program_started_at is distinct from old.program_started_at
            or new.outreach_rotation is distinct from old.outreach_rotation or new.risk_dates is distinct from old.risk_dates
            or new.came_home is distinct from old.came_home
            or new.focus is distinct from old.focus or new.first_step_done_at is distinct from old.first_step_done_at) then
      raise exception 'family helpers set the family''s stage, program and safety plan';
    end if;
    if not is_family_helper(old.id) and not is_family_approver(old.id) and new.recovery_start_day is distinct from old.recovery_start_day then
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

-- 21) A loved one added without a phone who later joins has two rows: the medication, tests and appointments a parent kept
--     on the first, and an account on the second. Removing the first would strand its data (nobody can act for someone who
--     has left, and a lab kit for them is refused). An approver can say they're the same person: everything that points
--     at the earlier row moves to the account's row, and the earlier row goes. Where the account's row already has that
--     (a check-in for the same day), its own stays. Every column that references family_members, so a new one is covered.
create or replace function public.guard_task_update()
returns trigger language plpgsql security definer set search_path = public as $$
declare reopened_unassigned boolean := false;
begin
  if pg_trigger_depth() > 1 then return new; end if;
  -- A merge (merge_placeholder_member) moving a task to the same person's own row, and nothing else. The family can't
  -- change a task otherwise, even one whose practice has gone, so without this the merge could never finish.
  if coalesce(current_setting('familybridge.merging', true), '') = 'on'
     and (to_jsonb(new) - 'assigned_member_id' - 'done_by_member_id') = (to_jsonb(old) - 'assigned_member_id' - 'done_by_member_id') then
    return new;
  end if;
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

create or replace function public.merge_placeholder_member(p_from uuid, p_to uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  f family_members;
  t family_members;
  c record;
  r record;
  still boolean;
begin
  select * into f from family_members where id = p_from for update;
  select * into t from family_members where id = p_to for update;
  if f.id is null or t.id is null or f.id = t.id or f.family_id <> t.family_id then raise exception 'those aren''t two people in one family'; end if;
  if not is_family_approver(f.family_id) then raise exception 'only a parent or partner can do this'; end if;
  if f.user_id is not null or f.left_at is not null or f.role <> 'recovery' then raise exception 'only an entry with no account can be merged'; end if;
  if t.user_id is null or t.left_at is not null or t.status <> 'active' or t.role <> 'recovery' then raise exception 'merge into someone in recovery with an account'; end if;
  perform set_config('familybridge.merging', 'on', true);
  for c in
    select con.conrelid::regclass as tbl, a.attname as col
      from pg_constraint con
      join pg_attribute a on a.attrelid = con.conrelid and a.attnum = con.conkey[1]
     where con.contype = 'f' and con.confrelid = 'public.family_members'::regclass and array_length(con.conkey, 1) = 1
  loop
    for r in execute format('select ctid as row_at from %s where %I = $1', c.tbl, c.col) using p_from loop
      begin
        execute format('update %s set %I = $1 where ctid = $2', c.tbl, c.col) using p_to, r.row_at;
      exception when unique_violation then
        execute format('delete from %s where ctid = $1', c.tbl) using r.row_at;
      end;
    end loop;
  end loop;
  perform set_config('familybridge.merging', 'off', true);
  -- Nothing may still point there: the delete below would take it along, or leave it pointing at nothing.
  for c in
    select con.conrelid::regclass as tbl, a.attname as col
      from pg_constraint con
      join pg_attribute a on a.attrelid = con.conrelid and a.attnum = con.conkey[1]
     where con.contype = 'f' and con.confrelid = 'public.family_members'::regclass and array_length(con.conkey, 1) = 1
  loop
    execute format('select exists (select 1 from %s where %I = $1)', c.tbl, c.col) into still using p_from;
    if still then raise exception 'could not move %.%', c.tbl, c.col; end if;
  end loop;
  -- What's on the entry itself: the account's own stays where it has one.
  update family_members set meeting_goal = case when coalesce(meeting_goal, 0) = 0 then f.meeting_goal else meeting_goal end,
                            relation = coalesce(nullif(trim(relation), ''), f.relation)
   where id = p_to;
  delete from family_members where id = p_from;
end $$;
revoke all on function public.merge_placeholder_member(uuid, uuid) from public, anon;
grant execute on function public.merge_placeholder_member(uuid, uuid) to authenticated;

-- 22) Someone in recovery can't see that an SOS session was used, or who bought it (section 19 keeps a helper's session
--     from them). What they can use is crisis_line_status's count.
drop policy if exists credits_read on public.crisis_credits;
create policy credits_read on public.crisis_credits for select using (is_family_member(family_id) and not i_am_recovery(family_id));

-- 23) Before connecting, a family sees the practice under the name it set for families, as it does everywhere after.
create or replace function public.preview_org(p_code text)
returns table(id uuid, name text, kind text) language sql stable security definer set search_path = public as $$
  select o.id, coalesce(nullif(trim(o.brand_name), ''), o.name), o.kind from organizations o where o.connect_code = upper(trim(p_code));
$$;

-- 24) Taking back a boundary log entry just made by mistake. merge_boundary_log only ever adds to the log (so two parents
--     logging at once both stay), so an app write can't shorten it: this removes the latest entry that matches. Entries
--     carry no author, and identical ones are the same either way.
create or replace function public.undo_boundary_log(p_boundary uuid, p_day text, p_held boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  b boundaries;
  last_at int;
begin
  select * into b from boundaries where id = p_boundary for update;
  if b.id is null or not is_family_member(b.family_id) then raise exception 'not a member of this family'; end if;
  select max(i) into last_at from jsonb_array_elements(b.log) with ordinality t(e, i) where e = jsonb_build_object('day', p_day, 'held', p_held);
  if last_at is null then return false; end if;
  update boundaries set log = log - (last_at - 1) where id = b.id;
  return true;
end $$;
revoke all on function public.undo_boundary_log(uuid, text, boolean) from public, anon;
grant execute on function public.undo_boundary_log(uuid, text, boolean) to authenticated;

-- 25) Respect filter: every line read English only, while the Spanish banner promises the same protection, so "drogadicto
--     de mierda" went straight into a chat its subject reads. Clear Spanish profanity now blocks, on the server as on the
--     client (src/lib/moderation.ts). What can also be ordinary description ("borracho", "drogadicto", "puta" in a quote)
--     only warns, on the client. Everything else is as in the last definition.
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
      or t ~ '\m(mierdas?|pendej[oa]s?|cabr[oó]n(es)?|cabronas?|hij[oa]s?\s+de\s+(puta|perra)|hijueputas?|chinga(s|n|r|d[oa]s?|der[oa]s?|dazos?|ste|te|ron|mos|ndo|tumadre|r(te|se|me|lo|la))?|chingue(s|n)?|maric[oó]n(es)?)\M'
      or t ~ '\m(junkie|crackhead|crack\s*head|tweaker|pillhead|druggie|drunkard|dope\s*fiend|retard|retarded)s?\M'
      or t ~ '^[^[:alnum:]]*((just|go|please|plz|pls|u|you|should|now|seriously|literally|so|then|ok|okay)[^[:alnum:]]+)*(kill\s+(yourself|urself)|kys)([^[:alnum:]]+(now|already|lol|then|please|pls|plz))*[^[:alnum:]]*$';
end $$;
