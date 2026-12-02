-- Journey fixes (December 2, round 2: whole journeys across screens). Additive and safe to run again.
--   1. A report authorization ends with the connection it was given under, as a chat release does. Until now it outlived
--      a disconnect: the person in recovery couldn't take it back while the practice wasn't connected (the card was on
--      the practice's page), and when a parent connected the practice again the old consent was live again with no new
--      ask. Now disconnecting (or the practice completing care, or a handoff away) takes back that practice's signed and
--      waiting authorizations for the family, log_report refuses one signed before the current connection, and those
--      already left standing by an earlier disconnect are taken back here.
--   2. The family's only approver (a parent or partner, or a stand-in approver who is not the person in recovery), on
--      her own request (the other approver left after it was approved), could never clear a receipt that needs a
--      parent's look: nobody else may accept it or unlock her, she can't delete the request and can't turn "Receipt
--      required" off while it is owed. She may now unlock herself (kept with who, when and the note, like any unlock).
--      Never "accept", never the person in recovery, and never while anyone else in the family can decide.
--   3. money_file_sender: who uploaded a bill or receipt, for the money-proof function. A parent with AI features off
--      who sent a loved one's file left it at "the AI check isn't back yet"; the function now saves "not checked by AI"
--      when the caller is the one who sent it.

/* ---------- 1. Report authorizations end with the connection ---------- */

-- The same trigger as before (after a link stops being active; ongoing links only): the chat releases, and now the
-- report authorizations too. 'revoked' is the status the app already shows as taken back; a waiting request is closed
-- the same way, so reconnecting later asks again.
create or replace function public.end_releases_with_link()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update chat_releases set ended_at = now()
   where family_id = new.family_id and org_id = new.org_id and ended_at is null;
  update report_authorizations set status = 'revoked', answered_at = now()
   where family_id = new.family_id and org_id = new.org_id and status in ('signed', 'requested');
  return null;
end $$;
revoke all on function public.end_releases_with_link() from public, anon, authenticated;
drop trigger if exists end_releases_with_link on public.family_links;
create trigger end_releases_with_link after update of status on public.family_links
  for each row when (old.status = 'active' and new.status <> 'active' and coalesce(new.kind, 'ongoing') = 'ongoing')
  execute function public.end_releases_with_link();

-- Left standing by a disconnect from before this rule: signed or still waiting with no live ongoing connection now, or
-- from before the current one (the family disconnected and connected again since). Once only: a re-run finds none.
update public.report_authorizations a
   set status = 'revoked', answered_at = now()
 where a.status in ('signed', 'requested')
   and not exists (
     select 1 from public.family_links l
      where l.family_id = a.family_id and l.org_id = a.org_id and l.status = 'active'
        and coalesce(l.kind, 'ongoing') = 'ongoing' and (l.expires_at is null or l.expires_at > now())
        and coalesce(a.signed_at, a.created_at) >= coalesce(l.connected_at, l.created_at));

-- As in 20261124000000_intake_reports.sql, plus: the authorization was signed under the connection that is live now.
create or replace function public.log_report(p_authorization uuid, p_sections text[], p_from date, p_to date)
returns uuid language plpgsql security definer set search_path = public as $$
declare a report_authorizations; s org_staff; rid uuid; l family_links;
begin
  select * into a from report_authorizations where id = p_authorization;
  if a.id is null then raise exception 'no such authorization'; end if;
  select * into s from org_staff where user_id = auth.uid() and org_id = a.org_id and status = 'active';
  select * into l from family_links where family_id = a.family_id and org_id = a.org_id and status = 'active'
     and coalesce(kind, 'ongoing') = 'ongoing' and (expires_at is null or expires_at > now())
   order by coalesce(connected_at, created_at) desc limit 1;
  if s.id is null or l.id is null then
    raise exception 'not your family';
  end if;
  -- current_date is UTC: the last day still counts on a phone in the Americas that evening.
  if a.status <> 'signed' or a.expires_on < current_date - 1 then raise exception 'this authorization is not signed or has ended'; end if;
  -- One signed before the family disconnected and connected again ended with that connection.
  if a.signed_at is null or a.signed_at < coalesce(l.connected_at, l.created_at) then
    raise exception 'this authorization is not signed or has ended';
  end if;
  -- The person who signed it is still in the family with their account (someone who left can't revoke it any more).
  if not exists (select 1 from family_members where id = a.member_id and status = 'active' and left_at is null and user_id is not null) then
    raise exception 'this authorization is not signed or has ended';
  end if;
  if p_sections is null or cardinality(p_sections) = 0 or not (p_sections <@ a.sections) then
    raise exception 'the report may only include what the authorization allows';
  end if;
  -- And only what the practice can see of the family (sessions and its own summary are the practice's).
  if exists (select 1 from unnest(p_sections) x where x not in ('sessions', 'summary') and not pro_can_view(a.family_id, x)) then
    raise exception 'the report may only include what the authorization allows';
  end if;
  -- current_date is UTC: a day of slack for a phone east of UTC in the morning.
  if p_from is null or p_to is null or p_from > p_to or p_to > current_date + 1 then raise exception 'choose a date range that has already happened'; end if;
  insert into report_log (family_id, org_id, authorization_id, staff_id, recipient, sections, from_day, to_day)
  values (a.family_id, a.org_id, a.id, s.id, a.recipient, p_sections, p_from, p_to)
  returning id into rid;
  insert into access_log (family_id, org_id, staff_id, action) values (a.family_id, a.org_id, s.id, 'made_report');
  return rid;
end $$;
revoke all on function public.log_report(uuid, text[], date, date) from public, anon;
grant execute on function public.log_report(uuid, text[], date, date) to authenticated;

/* ---------- 2. The family's only approver can unlock her own receipt ---------- */

-- As in 20261127000000_money_proof.sql, with one way out: on her own request, a parent or partner (never the person
-- in recovery) may 'unlock' when no other approver is in the family. Accepting or asking for a new photo of one's own
-- receipt stays refused, and so does unlocking oneself while someone else can decide.
create or replace function public.money_receipt_action(p_request uuid, p_action text, p_note text default null, p_path text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  r finance_requests;
  me uuid;
  note text := nullif(left(btrim(coalesce(p_note, '')), 300), '');
begin
  select * into r from finance_requests where id = p_request for update;
  if not found or not is_family_member(r.family_id) then raise exception 'no such money request'; end if;
  me := my_member_id(r.family_id);
  if me is null or not exists (select 1 from family_approver_ids(r.family_id) a(id) where a.id = me) then
    raise exception 'only a parent or partner can decide on a receipt';
  end if;
  -- Any row of the same person (one who left and joined again, perhaps as a parent) is still them.
  if me in (select money_person_rows(r.family_id, r.requester_id)) then
    if p_action is distinct from 'unlock'
       or exists (select 1 from family_members m where m.id = me and m.role = 'recovery')
       or exists (select 1 from family_approver_ids(r.family_id) a(id)
                   where a.id not in (select money_person_rows(r.family_id, r.requester_id))) then
      raise exception 'only the person who did not ask can decide on this receipt';
    end if;
  end if;
  if r.status <> 'approved' then raise exception 'a receipt is for an approved request'; end if;
  if p_action not in ('accept', 'retake', 'unlock') then raise exception 'unknown receipt action'; end if;
  if p_action in ('accept', 'retake') and p_path is distinct from r.receipt_path then
    raise exception 'a new photo arrived; take a look first';
  end if;

  perform set_config('familybridge.money_admin', 'on', true);
  if p_action = 'accept' then
    update finance_requests set receipt_accepted_by = me, receipt_accepted_at = now(), receipt_confirmed = true,
                                receipt_retake_by = null, receipt_retake_at = null
     where id = r.id and receipt_accepted_at is null;
  elsif p_action = 'retake' then
    if r.receipt_path is null then raise exception 'there is no receipt yet to ask again for'; end if;
    if r.receipt_accepted_at is not null then raise exception 'this receipt was already accepted'; end if;
    update finance_requests set receipt_retake_by = me, receipt_retake_at = now() where id = r.id;
  else
    update finance_requests f set receipt_waived_by = me, receipt_waived_at = now(), receipt_waive_note = note
     where f.family_id = r.family_id and f.requester_id = r.requester_id and f.receipt_waived_at is null
       and f.id in (select x.id from finance_requests x where x.family_id = r.family_id and x.requester_id = r.requester_id
                     and x.status = 'approved' and x.receipt_owed and x.receipt_accepted_at is null);
    -- The request it was asked from is let go too, so the parent sees it decided.
    update finance_requests set receipt_waived_by = me, receipt_waived_at = now(), receipt_waive_note = note
     where id = r.id and receipt_waived_at is null and receipt_accepted_at is null;
  end if;
  perform set_config('familybridge.money_admin', 'off', true);
end $$;
revoke all on function public.money_receipt_action(uuid, text, text, text) from public, anon;
grant execute on function public.money_receipt_action(uuid, text, text, text) to authenticated;

/* ---------- 3. Who sent a bill or receipt ---------- */

-- The account that uploaded a file to the receipts bucket (the storage object's owner), or null. For the money-proof
-- function only (service role). Read through to_jsonb so it works whichever of storage's owner columns a project has.
create or replace function public.money_file_sender(p_path text)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(nullif(to_jsonb(o) ->> 'owner_id', ''), to_jsonb(o) ->> 'owner')
    from storage.objects o
   where o.bucket_id = 'receipts' and o.name = p_path
   limit 1;
$$;
revoke all on function public.money_file_sender(text) from public, anon, authenticated;
grant execute on function public.money_file_sender(text) to service_role;
