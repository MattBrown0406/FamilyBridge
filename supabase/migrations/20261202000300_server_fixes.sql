-- Server fixes from the 2026-12-02 server deep dive. Safe to run twice. Safe for the live builds 6.2 - 7.0: no table,
-- column, policy or grant changes; six functions keep their signatures and who may call them; two new triggers only
-- shorten an over-long name as it is saved; requests to join that no account stands behind are removed once; the
-- rest are indexes.
--
-- 1) MEDIUM. A report authorization request that ran out unanswered could never be asked again: the person in recovery
--    was told "this request has ended; the practice can ask again", the practice "a request for this recipient is
--    already waiting for an answer" (and the unique index report_authorizations_one_open allows one open request per
--    person and recipient). Asking again now renews the lapsed request in place (same row; new end date, parts and
--    purpose; the person hears again). One that can still be signed is still "already waiting".
-- 2) LOW. remove_member on someone still waiting to be approved (their own row, or by a parent) left a row with no
--    account, "pending" and "left", which could then be approved into a member who had already left. A pending request
--    is now simply withdrawn (the row is deleted), as cancel_pending_request and approve_member(false) do. The rows
--    left that way before (and any other request to join whose account is gone) are removed here, once.
-- 3) LOW-MEDIUM. Names had no length limit, and a name is what a "wants to join" push carries. A member's name and
--    relation and a family's name are kept to 80 characters as they are saved (cut, never refused: a build that sends a
--    longer one still saves). Rows from before are left as they are.
-- 4) LOW. The morning list's "releases not answered yet" came back every day for as long as anyone in a family hadn't
--    answered, which only the family can settle: now on the first morning it applies for a person, then every 7th day.
-- 5) LOW. A lab kit whose status hasn't moved for 30 days (never sent in, or the lab never finished it) no longer
--    counts toward a family's 5 kits waiting for a result. Nothing is deleted.
-- 6) F3 (docs/7.0/PERMISSIONS.md). Every foreign key in public gets an index that starts with its column.
-- 7) F4. Deleting a practice no longer recounts its families once per connection: note_practice_full does nothing for
--    a connection that goes because its practice is going.

/* ---------- 1. Report authorizations: asking again after a request lapsed ---------- */
create or replace function public.request_report_authorization(p_family uuid, p_member uuid, p_recipient text, p_purpose text, p_sections text[], p_expires_on date)
returns uuid language plpgsql security definer set search_path = public as $$
declare s org_staff; rid uuid; waiting report_authorizations;
begin
  select * into s from org_staff where user_id = auth.uid() and status = 'active' order by created_at limit 1;
  if s.id is null or not exists (select 1 from family_links where family_id = p_family and org_id = s.org_id and status = 'active'
                                   and coalesce(kind, 'ongoing') = 'ongoing' and (expires_at is null or expires_at > now())) then
    raise exception 'not your family';
  end if;
  -- One open request per person and recipient (each one is a notification on their phone). One that can no longer be
  -- signed (answer_report_authorization's cut-off: its last day was before yesterday) isn't waiting for an answer any
  -- more: it is renewed below.
  select * into waiting from report_authorizations
   where family_id = p_family and org_id = s.org_id and member_id = p_member
     and status = 'requested' and lower(btrim(recipient)) = lower(btrim(coalesce(p_recipient, '')))
   for update;
  if waiting.id is not null and waiting.expires_on >= current_date - 1 then
    raise exception 'a request for this recipient is already waiting for an answer';
  end if;
  if not exists (select 1 from family_members where id = p_member and family_id = p_family and role = 'recovery' and status = 'active'
                   and left_at is null and user_id is not null) then
    raise exception 'only the person in recovery, with their own account, can authorize a report';
  end if;
  -- current_date is UTC: a day of slack so "tomorrow" on a phone in the Americas isn't refused in the evening.
  if p_expires_on is null or p_expires_on < current_date or p_expires_on > current_date + 367 then
    raise exception 'an authorization lasts from tomorrow up to a year';
  end if;
  if chat_is_abusive(coalesce(p_recipient, '') || ' ' || coalesce(p_purpose, '')) then raise exception 'blocked by the family respect filter'; end if;
  if waiting.id is not null then
    -- The lapsed request, asked again: the same row (one open request per person and recipient), as a new request.
    update report_authorizations
       set requested_by = s.id, recipient = left(btrim(coalesce(p_recipient, '')), 160), purpose = left(btrim(coalesce(p_purpose, '')), 300),
           sections = p_sections, expires_on = p_expires_on, created_at = now()
     where id = waiting.id
    returning id into rid;
  else
    insert into report_authorizations (family_id, org_id, member_id, requested_by, recipient, purpose, sections, expires_on)
    values (p_family, s.org_id, p_member, s.id, left(btrim(coalesce(p_recipient, '')), 160), left(btrim(coalesce(p_purpose, '')), 300), p_sections, p_expires_on)
    returning id into rid;
  end if;
  perform call_edge('notify', jsonb_build_object('event', 'report_authorization', 'id', rid, 'internal', true));
  return rid;
end $$;
revoke all on function public.request_report_authorization(uuid, uuid, text, text, text[], date) from public, anon;
grant execute on function public.request_report_authorization(uuid, uuid, text, text, text[], date) to authenticated;

/* ---------- 2. remove_member: a pending request is withdrawn ---------- */
-- As in 20261101000000, plus the pending case.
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
  if target.status = 'pending' then
    -- Still waiting to be approved: never a member, so there is nobody to keep as "left". The request is withdrawn,
    -- as cancel_pending_request (their own) and approve_member(false) (a parent's "no") do.
    delete from family_members where id = p_member and status = 'pending';
    return;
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

-- One-off: requests to join with no account behind them. Nobody can be waiting on one: a request to join is always
-- made by a signed-in account (join_family), and a member a parent adds without a phone is saved 'active', never
-- 'pending' (the app's insert leaves status to its default). What matches is what the old remove_member left behind
-- ("pending" and "left"), or a request whose account was deleted outright (the foreign key's "set null"); approving
-- one would make a member out of somebody who is gone. Someone who never was a member has nothing that hangs on
-- their row; should a row be referenced all the same, it is kept and named rather than stopping this file.
do $$
declare r record;
begin
  for r in select id from family_members where status = 'pending' and user_id is null loop
    begin
      delete from family_members where id = r.id;
    exception when foreign_key_violation then
      raise notice 'request to join % has no account but is still referenced: kept', r.id;
    end;
  end loop;
end $$;

/* ---------- 3. Names: at most 80 characters as they are saved ---------- */
-- Run as the caller (no rights of their own are needed). Only a name that is new or has changed is cut, so a row from
-- before with a longer one can still be updated in every other way. After the guards (triggers run in name order:
-- guard_member_update / guard_family_update first), so a name a guard puts back is left as it was.
create or replace function public.limit_member_name()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.name is distinct from old.name then new.name := left(new.name, 80); end if;
  if tg_op = 'INSERT' or new.relation is distinct from old.relation then new.relation := left(new.relation, 80); end if;
  return new;
end $$;
revoke all on function public.limit_member_name() from public, anon, authenticated;
drop trigger if exists limit_member_name on public.family_members;
create trigger limit_member_name before insert or update of name, relation on public.family_members
  for each row execute function public.limit_member_name();

create or replace function public.limit_family_name()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.name is distinct from old.name then new.name := left(new.name, 80); end if;
  return new;
end $$;
revoke all on function public.limit_family_name() from public, anon, authenticated;
drop trigger if exists limit_family_name on public.families;
create trigger limit_family_name before insert or update of name on public.families
  for each row execute function public.limit_family_name();

/* ---------- 4. The morning list: "releases not answered yet" weekly, not daily ---------- */
-- As in 20261122000000, but for the release reason: it is given on the first morning list after it starts to apply for
-- a person (their practice connected, or they joined the family, whichever is later), and then every 7th day while
-- they still haven't answered. The list goes out at 15:00 UTC (pg_cron, and again at 15:30 for anyone the first run
-- had no time for), so a day here runs from one 15:00 UTC to the next.
create or replace function public.pro_digest_items()
returns table (staff_id uuid, user_id uuid, org_id uuid, family_id uuid, reasons text[])
language sql stable security definer set search_path = public as $$
  with live as (
    select l.*, (l.kind = 'ongoing' and org_plan_active(l.org_id)) as licensed
      from family_links l
     where l.status = 'active' and (l.expires_at is null or l.expires_at > now()) and org_plan_active(l.org_id)
  ),
  who as (
    -- The person responsible, or (nobody responsible, or they're no longer active) the practice's owner.
    select l.*, coalesce(
             (select s.id from org_staff s where s.id = l.lead_staff_id and s.org_id = l.org_id and s.status = 'active' and s.user_id is not null),
             (select s.id from org_staff s where s.org_id = l.org_id and s.role = 'owner' and s.status = 'active' and s.user_id is not null order by s.created_at limit 1)
           ) as responsible
      from live l
  ),
  items as (
    select w.responsible, w.org_id, w.family_id, array_remove(array[
      -- A family message to the practice in the last week with no reply from the practice after it.
      case when exists (select 1 from care_messages m where m.family_id = w.family_id and m.org_id = w.org_id and m.sender_member_id is not null
                          and m.at > now() - interval '7 days'
                          and not exists (select 1 from care_messages r where r.family_id = w.family_id and r.org_id = w.org_id
                                            and r.sender_staff_id is not null and r.at > m.at)) then 'reply' end,
      case when exists (select 1 from care_tasks t where t.family_id = w.family_id and t.org_id = w.org_id and t.done_at is null
                          and t.due_day < current_date) then 'task' end,
      case when exists (select 1 from care_sessions c where c.family_id = w.family_id and c.org_id = w.org_id and c.status = 'upcoming'
                          and c.at >= now() and c.at < now() + interval '24 hours') then 'session' end,
      case when (w.licensed or scope_on(w.scopes, 'tests'))
            and exists (select 1 from drug_tests d where d.family_id = w.family_id and d.result in ('positive', 'missed', 'refused', 'dilute')
                          and d.day >= current_date - 2) then 'test' end,
      case when (w.licensed or scope_on(w.scopes, 'appointments'))
            and exists (select 1 from appointments a where a.family_id = w.family_id and a.status = 'missed'
                          and a.at > now() - interval '2 days') then 'appointment' end,
      -- Someone with an account who hasn't answered the release (a "no" is an answer). Only the family can settle it,
      -- so it is a weekly reminder, not a daily one.
      case when w.licensed and exists (
             select 1 from family_members m
              where m.family_id = w.family_id and m.status = 'active' and m.left_at is null and m.user_id is not null
                and not exists (select 1 from chat_releases r where r.member_id = m.id and r.org_id = w.org_id and r.ended_at is null
                                  and r.answered_at >= coalesce(w.connected_at, w.created_at))
                -- This list's day (the 15:00 UTC it belongs to) less the day of the first list after it began to apply.
                and (((now() - interval '15 hours') at time zone 'UTC')::date
                     - ((greatest(coalesce(w.connected_at, w.created_at), m.created_at) + interval '9 hours') at time zone 'UTC')::date) % 7 = 0
           ) then 'release' end
    ], null) as reasons
      from who w
     where w.responsible is not null
  )
  select i.responsible, s.user_id, i.org_id, i.family_id, i.reasons
    from items i join org_staff s on s.id = i.responsible
   where cardinality(i.reasons) > 0 and s.digest and s.user_id is not null;
$$;
revoke all on function public.pro_digest_items() from public, anon, authenticated;
grant execute on function public.pro_digest_items() to service_role;

/* ---------- 5. Lab kits: one that has stopped moving doesn't hold a place ---------- */
-- As in 20261128000100, but a kit counts as "waiting for a result" only while its status has changed in the last 30
-- days (status_at: registered, collected or received then). A kit that was never sent in, or that the lab never
-- finished, would otherwise count forever (only a kit still "registered" can be deleted, and only by who registered
-- it). The kit itself stays, and a late result for it is still saved.
create or replace function public.register_lab_kit(p_family uuid, p_member uuid, p_lab uuid, p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  kid uuid;
  me uuid := my_member_id(p_family);
  code text := upper(btrim(coalesce(p_code, '')));
  open_kits int;
  today int;
begin
  if me is null then raise exception 'not a member of this family'; end if;
  if not exists (select 1 from family_members where id = p_member and family_id = p_family and status = 'active'
                 and left_at is null) then raise exception 'unknown member'; end if;
  if not exists (select 1 from lab_partners where id = p_lab and active) then raise exception 'lab not available'; end if;
  -- One code, exactly as printed: no lists, ranges or patterns (anything but letters, digits and dashes is refused).
  if code !~ '^[A-Z0-9-]{4,40}$' then raise exception 'kit not accepted'; end if;
  select k.id into kid from lab_kits k
   where k.lab_id = p_lab and k.kit_code = code and k.family_id = p_family and k.member_id = p_member;
  if kid is not null then return kid; end if;
  -- Serialised per family and per account, so parallel calls can't all pass the counts below.
  perform pg_advisory_xact_lock(hashtextextended('register_lab_kit:family:' || p_family::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('register_lab_kit:user:' || auth.uid()::text, 0));
  select count(*) into open_kits from lab_kits
   where family_id = p_family and status in ('registered', 'collected', 'received') and status_at > now() - interval '30 days';
  if open_kits >= 5 then raise exception 'kit_limit_open' using hint = 'At most 5 kits waiting for a result per family.'; end if;
  select count(*) into today from lab_kit_registrations where user_id = auth.uid() and at > now() - interval '24 hours';
  if today >= 5 then raise exception 'kit_limit_daily' using hint = 'At most 5 kits registered a day.'; end if;
  begin
    insert into lab_kits(family_id, member_id, lab_id, kit_code, registered_by)
    values (p_family, p_member, p_lab, code, me)
    returning id into kid;
  exception when unique_violation then
    -- Registered by another family (or for another member here): the same answer as a code that isn't valid.
    raise exception 'kit not accepted';
  end;
  insert into lab_kit_registrations(user_id, family_id) values (auth.uid(), p_family);
  return kid;
end $$;
revoke all on function public.register_lab_kit(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.register_lab_kit(uuid, uuid, uuid, text) to authenticated;

/* ---------- 6. F3: an index for every foreign key ---------- */
-- A delete of the row a foreign key points at looks up every row pointing at it; without an index starting with that
-- column it reads the whole table. One index per single-column foreign key in public that has none (the ones added
-- since 2026-11-15, and any an earlier migration of today's adds), named <table>_<column>_fk_idx. A second run finds
-- none missing. (Tables here are small: a plain CREATE INDEX holds its lock for milliseconds.)
do $$
declare r record;
begin
  for r in
    select c.conrelid::regclass as tbl, rel.relname as tname, a.attname as col
      from pg_constraint c
      join pg_class rel on rel.oid = c.conrelid
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f' and rel.relnamespace = 'public'::regnamespace and rel.relkind = 'r'
       and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1] and i.indexprs is null)
     group by c.conrelid, rel.relname, a.attname
     order by rel.relname, a.attname
  loop
    execute format('create index if not exists %I on %s (%I)', left(r.tname || '_' || r.col || '_fk_idx', 63), r.tbl, r.col);
  end loop;
end $$;

/* ---------- 7. F4: deleting a practice doesn't recount its families per connection ---------- */
-- As in 20261125000000, but a connection deleted along with its practice (the cascade from organizations) is skipped:
-- there is no practice left to be full, to notify, or to clear the "full" mark on. Deleting a practice with 5,000
-- connections recounted them 5,000 times before (about half of a 15-second delete).
create or replace function public.note_practice_full()
returns trigger language plpgsql security definer set search_path = public as $$
declare o uuid := coalesce(new.org_id, old.org_id); is_full boolean;
begin
  if tg_op = 'DELETE' and not exists (select 1 from organizations where id = o) then return null; end if;
  is_full := org_at_capacity(o);
  if is_full and (select full_notified_at from organizations where id = o) is null then
    update organizations set full_notified_at = now() where id = o;
    if org_plan_active(o) and exists (select 1 from pro_listings where org_id = o and status in ('approved', 'paused')) then
      perform call_edge('notify', jsonb_build_object('event', 'practice_full', 'id', o, 'internal', true));
    end if;
  elsif not is_full then
    update organizations set full_notified_at = null where id = o and full_notified_at is not null;
  end if;
  return null;
end $$;
revoke all on function public.note_practice_full() from public, anon, authenticated;
