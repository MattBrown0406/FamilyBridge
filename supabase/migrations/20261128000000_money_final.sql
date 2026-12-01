-- Money: final audit fixes (November 26). Recreates guard_finance_request and money_receipt_owing from
-- 20261127000000_money_proof.sql with only the lines each finding needs; safe to run again.
--   * The web app (Android users have only that) could never send an in-person purchase's receipt (camera only). From a
--     browser a photo is now taken as receipt_source 'web_photo' (JPEG, PNG or WebP): it never clears the lock by itself,
--     a parent accepts it. The phone app's library and files stay refused for those kinds.
--   * A member who left (left_at set; remove_member clears their account) is not a member with no account: nobody else
--     but a parent sends their receipt, and a check alone never clears one they owe.

alter table public.finance_requests drop constraint if exists finance_requests_receipt_source_check;
alter table public.finance_requests add constraint finance_requests_receipt_source_check
  check (receipt_source is null or receipt_source in ('camera', 'library', 'file', 'web_photo'));

create or replace function public.money_receipt_owing(p_family uuid, p_member uuid, p_logged boolean default false)
returns uuid language sql stable security definer set search_path = public as $$
  select r.id
    from finance_requests r
    join families f on f.id = r.family_id
   where r.family_id = p_family
     and (r.requester_id in (select money_person_rows(p_family, p_member))
          or (p_logged and r.logged_by in (select money_person_rows(p_family, p_member))
              and exists (select 1 from family_members m where m.id = r.requester_id and m.user_id is null)))
     and r.status = 'approved' and r.receipt_owed
     and coalesce(f.finance_rules ->> 'requireReceipt', 'true') <> 'false'
     and r.receipt_waived_at is null and r.receipt_accepted_at is null
     -- (coalesce: an unknown, such as no source from an older app, never counts as cleared.)
     -- (Someone who has left: a parent clears it, never a check alone.)
     and not coalesce(r.receipt_path is not null and r.receipt_retake_at is null
              and r.receipt_source = 'camera'
              and not exists (select 1 from family_members m where m.id = r.requester_id and m.left_at is not null)
              and r.receipt_check ->> 'verdict' = 'looks_ok'
              and r.receipt_check ->> 'path' = r.receipt_path
              and not (r.receipt_checks @> '[{"verdict": "needs_review"}]'::jsonb), false)
   order by r.decided_at, r.id
   limit 1;
$$;
revoke all on function public.money_receipt_owing(uuid, uuid, boolean) from public, anon, authenticated;

create or replace function public.guard_finance_request()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  me uuid := my_member_id(new.family_id);
  approvers int;
  needed int;
  yes int;
  no int;
  rules jsonb;
  is_approver boolean;
  server_write boolean := coalesce(current_setting('familybridge.money_admin', true), '') = 'on';
  receipt_re text;
begin
  -- merge_placeholder_member moving a request to the same person's other row: nothing else about it changes.
  if tg_op = 'UPDATE' and coalesce(current_setting('familybridge.merging', true), '') = 'on' then return new; end if;
  select f.finance_rules into rules from families f where f.id = coalesce(old.family_id, new.family_id);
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
      select 1 from family_members m where m.id = new.requester_id and (m.role = 'recovery' or (m.user_id is null and m.left_at is null))) then
      raise exception 'you can only log a money request for yourself, the person in recovery or someone with no account';
    end if;
    -- The lock: a receipt still owed (and not accepted) comes first. A parent can unlock it. It holds for whoever logs the
    -- request too (unless a parent or partner): someone who owes a receipt can't log one "for" a member with no account.
    if money_receipt_owing(new.family_id, new.requester_id) is not null
       or (me is not null and not exists (select 1 from family_approver_ids(new.family_id) a(id) where a.id = me)
           and money_receipt_owing(new.family_id, me, true) is not null) then
      raise exception 'receipt owed: send the receipt for an earlier request first, or ask a parent to unlock new requests';
    end if;
    -- A bill comes with its kinds: a photo, screenshot or PDF of it, uploaded for this request.
    if new.proof_path is not null and new.proof_path !~ ('^' || new.family_id::text || '/' || new.id::text || '-proof-[0-9]{1,15}\.(jpg|png|webp|pdf)$') then
      raise exception 'a bill is a file in this request''s own receipts folder';
    end if;
    if new.proof_path is null and money_bill_proof(new.category) and coalesce(rules ->> 'proofForBills', 'true') <> 'false' then
      raise exception 'proof needed: add a photo, screenshot or PDF of the bill';
    end if;
    if new.proof_path is not null and not money_file_exists(new.proof_path) then
      raise exception 'proof needed: the bill''s file was not uploaded';
    end if;
    new.logged_by := me;
    new.receipt_checks := '[]'::jsonb;
    -- A receipt comes after approval, never with the request.
    new.receipt_path := null;
    new.receipt_source := null;
    new.status := 'pending';
    new.votes := '{}';
    new.receipt_confirmed := false;
    new.decided_at := null;
    new.receipt_owed := false;
    new.proof_check := null;
    new.receipt_check := null;
    new.receipt_accepted_by := null; new.receipt_accepted_at := null;
    new.receipt_retake_by := null; new.receipt_retake_at := null;
    new.receipt_waived_by := null; new.receipt_waived_at := null; new.receipt_waive_note := null;
    new.receipt_notified_path := null; new.receipt_review_notified_path := null;
    return new;
  end if;

  -- A request stays in its family: who may vote, and how many yeses it needs, are that family's.
  if new.family_id is distinct from old.family_id then raise exception 'a money request stays in its family'; end if;
  me := my_member_id(old.family_id);
  is_approver := me is not null and exists (select 1 from family_approver_ids(old.family_id) a(id) where a.id = me);

  -- Only the server sets these (money_receipt_action for a parent's decision, record_money_check for the AI's).
  if not server_write then
    new.receipt_confirmed := old.receipt_confirmed;
    new.proof_check := old.proof_check;
    new.receipt_check := old.receipt_check;
    new.receipt_accepted_by := old.receipt_accepted_by; new.receipt_accepted_at := old.receipt_accepted_at;
    new.receipt_retake_by := old.receipt_retake_by; new.receipt_retake_at := old.receipt_retake_at;
    new.receipt_waived_by := old.receipt_waived_by; new.receipt_waived_at := old.receipt_waived_at;
    new.receipt_waive_note := old.receipt_waive_note;
    new.receipt_checks := old.receipt_checks;
    new.receipt_notified_path := old.receipt_notified_path;
    new.receipt_review_notified_path := old.receipt_review_notified_path;
  end if;
  new.receipt_owed := old.receipt_owed;
  new.logged_by := old.logged_by;
  -- The bill is the one sent with the request.
  new.proof_path := old.proof_path;

  -- A receipt is a file the app uploaded for this request (receipts.ts: <family id>/<request id>-<ms>.<ext>), never an
  -- outside address or another request's file. A receipt once sent stays (a new one replaces it; none takes it away).
  if new.receipt_path is null and old.receipt_path is not null then
    new.receipt_path := old.receipt_path;
    new.receipt_source := old.receipt_source;
  end if;
  if new.receipt_path is distinct from old.receipt_path then
    receipt_re := '^' || old.family_id::text || '/' || old.id::text || '-[0-9]{1,15}\.'
                  || case when money_receipt_screenshot_ok(old.category) then '(jpg|png|webp|pdf)'
                          when new.receipt_source = 'web_photo' then '(jpg|png|webp)' else 'jpg' end || '$';
    if new.receipt_path !~ receipt_re then
      raise exception 'a receipt is a photo in this request''s own receipts folder';
    end if;
    if old.status <> 'approved' then raise exception 'a receipt is sent once the request is approved'; end if;
    -- The file must really be in the bucket (a path alone would clear a parent's "Ask for a new photo").
    if not money_file_exists(new.receipt_path) then raise exception 'a receipt is a photo in this request''s own receipts folder'; end if;
    -- In-person purchases: a photo taken in the app. An app from before this sends no source: such a receipt never
    -- clears the lock by itself (money_receipt_owing), a parent accepts it.
    -- From a browser (no camera the app can promise) a photo is taken as 'web_photo': it never clears the lock by
    -- itself, a parent accepts it (money_receipt_owing). A photo from the phone's library or a file is still refused.
    if not money_receipt_screenshot_ok(old.category) and new.receipt_source in ('library', 'file') then
      raise exception 'this receipt must be a photo taken with the camera';
    end if;
    -- The person who asked sends it, or a parent or partner (who may have paid the bill), or anyone for a member with
    -- no account.
    if not server_write and (me is null or (me <> old.requester_id and not is_approver
        -- (Someone who left is not a member with no account: their receipt is sent by them, or a parent.)
        and not exists (select 1 from family_members m where m.id = old.requester_id and m.user_id is null and m.left_at is null))) then
      raise exception 'only the person who asked or a parent sends the receipt';
    end if;
    if old.receipt_accepted_at is not null or old.receipt_waived_at is not null then
      raise exception 'this receipt was already accepted';
    end if;
    -- A receipt once sent is replaced only after a parent asks for a new photo (or by a parent or partner who didn't
    -- ask): otherwise a flagged one could be swapped until a check comes back clean.
    if not server_write and old.receipt_owed and old.receipt_path is not null and old.receipt_retake_at is null
       and not (is_approver and me <> old.requester_id) then
      raise exception 'a receipt was already sent; a parent can ask for a new photo';
    end if;
    -- A new receipt is checked afresh, and answers a parent's ask for a new photo.
    new.receipt_check := null;
    new.receipt_retake_by := null; new.receipt_retake_at := null;
  else
    new.receipt_source := old.receipt_source;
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
    -- Any row of the same person (one who left and joined again, perhaps as a parent) is still them.
    if me in (select money_person_rows(old.family_id, old.requester_id)) then raise exception 'you cannot vote on your own request'; end if;
    if not is_approver then
      raise exception 'only parents or partners vote on money';
    end if;
    -- No yes while the person who asked still owes a receipt (it would hand them money past the lock).
    if new.votes ->> me::text = 'yes' and old.status = 'pending' and money_approval_blocked(old.family_id, old.requester_id, old.logged_by) then
      raise exception 'receipt still owed: this person still owes a receipt for an earlier request; accept it or unlock first';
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
    select greatest(1, least(case when jsonb_typeof(rules -> 'approvalsNeeded') = 'number'
                                       and (rules ->> 'approvalsNeeded') ~ '^[0-9]+$'
                                  then case when length(rules ->> 'approvalsNeeded') > 6 then 999999
                                            else (rules ->> 'approvalsNeeded')::int end
                                  else 2 end,
                             greatest(approvers, 1))) into needed;
    select count(*) filter (where v.value = 'yes'), count(*) filter (where v.value = 'no') into yes, no
      from jsonb_each_text(new.votes) v
      join family_approver_ids(old.family_id) a(id) on a.id::text = v.key and a.id <> new.requester_id;
    -- Declined only when a "no" was cast and the noes leave too few voters to reach the yeses needed. With no one
    -- eligible to vote (approvers = 0) a request stays pending, as it is saved, instead of being declined on its
    -- first update.
    new.status := case when yes >= needed then 'approved' when no > 0 and no > approvers - needed then 'declined' else 'pending' end;
    -- Enough yeses (one cast earlier, then fewer needed or an approver gone) still wait while a receipt is owed.
    if new.status = 'approved' and money_approval_blocked(old.family_id, old.requester_id, old.logged_by) then new.status := 'pending'; end if;
    new.decided_at := case when new.status <> 'pending' then now() else null end;
    -- Approved now: a receipt is owed while the family's "Receipt required" rule is on.
    new.receipt_owed := new.status = 'approved' and coalesce(rules ->> 'requireReceipt', 'true') <> 'false';
  else
    new.status := old.status;
    new.decided_at := old.decided_at;
    new.votes := old.votes;
  end if;
  return new;
end $$;
