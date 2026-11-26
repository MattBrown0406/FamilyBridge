-- Proof for money requests (November 27):
--   * The kind of help comes first. Kinds that come with a bill (utility, rent, phone, medical, legal) need the bill
--     (photo, screenshot or PDF) before the request can be sent, while the family's "Proof required for bills" rule is
--     on (the default).
--   * Once a request is approved, the person who asked owes a receipt, while "Receipt required" is on (the default).
--     For in-person purchases (fuel, food, transport, other) it must be a photo taken in the app; for a bill it may also
--     be a screenshot or file (the payment confirmation on the phone). The list of kinds lives in
--     supabase/functions/_shared/moneyTypes.ts; the two functions below mirror it (a test checks they agree).
--   * Every proof and receipt is read by the AI (the money-proof function) for things a parent may want to look at.
--     The AI only flags; parents decide. A check the AI couldn't make is "not checked by AI", never "looks OK".
--   * The lock: nobody can make a new request while a receipt they owe isn't accepted (the AI found nothing to look at,
--     or a parent accepted it by hand). Only a parent or partner (an approver, never on their own request) can accept a
--     receipt, ask for a new photo, or unlock new requests (a lost receipt), and who did it and when is kept.
--   * Requests approved before this migration owe nothing under the new lock (receipt_owed starts false for them).
--   * Security review (November 25): the lock also holds for whoever logs a request (a member who owes a receipt can't
--     log one for a no-account member), and who logged it is kept (logged_by). Once a receipt is sent, only a parent's
--     "Ask for a new photo" lets the person send another; every check is kept (receipt_checks), and a receipt the AI
--     ever flagged is only cleared by a parent. Only a live camera photo the AI found nothing in clears the lock by
--     itself (never a screenshot, a PDF, or one from an older app). A bill or receipt must be a file that is really in
--     storage. No yes vote on someone's request while they owe a receipt. "Receipt required" can't be turned off by a
--     parent who owes a receipt, and who last changed the money rules is kept.
-- Safe to run again.

/* ---------- The kinds of help ---------- */

-- What each kind takes (mirrors MONEY_TYPE_RULES in supabase/functions/_shared/moneyTypes.ts).
create or replace function public.money_bill_proof(p_category text)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(p_category, 'other') in ('utility', 'rent', 'phone', 'medical', 'legal');
$$;
create or replace function public.money_receipt_screenshot_ok(p_category text)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(p_category, 'other') in ('utility', 'rent', 'phone', 'medical', 'legal');
$$;
revoke all on function public.money_bill_proof(text) from public, anon;
revoke all on function public.money_receipt_screenshot_ok(text) from public, anon;
grant execute on function public.money_bill_proof(text) to authenticated, service_role;
grant execute on function public.money_receipt_screenshot_ok(text) to authenticated, service_role;

-- The app only ever saved these seven; anything else (none expected) is read as "other" before the check goes on. The
-- guard keeps a request's category as it was on any update, so it is switched off for this one rewrite only.
do $$
begin
  if exists (select 1 from public.finance_requests
              where category not in ('utility', 'rent', 'phone', 'medical', 'legal', 'fuel', 'food', 'transport', 'other')) then
    alter table public.finance_requests disable trigger guard_finance_request;
    update public.finance_requests set category = 'other'
     where category not in ('utility', 'rent', 'phone', 'medical', 'legal', 'fuel', 'food', 'transport', 'other');
    alter table public.finance_requests enable trigger guard_finance_request;
  end if;
end $$;
alter table public.finance_requests drop constraint if exists finance_requests_category_check;
alter table public.finance_requests add constraint finance_requests_category_check
  check (category in ('utility', 'rent', 'phone', 'medical', 'legal', 'fuel', 'food', 'transport', 'other'));

/* ---------- New columns ---------- */

-- Set by the app (and checked by the guard): the bill, the receipt's source.
alter table public.finance_requests add column if not exists proof_path text;
alter table public.finance_requests add column if not exists receipt_source text;
alter table public.finance_requests drop constraint if exists finance_requests_receipt_source_check;
alter table public.finance_requests add constraint finance_requests_receipt_source_check
  check (receipt_source is null or receipt_source in ('camera', 'library', 'file'));
-- Set by the server only: the guard keeps them as they were on any write except money_receipt_action's and
-- record_money_check's.
alter table public.finance_requests add column if not exists receipt_owed boolean not null default false;
alter table public.finance_requests add column if not exists proof_check jsonb;
alter table public.finance_requests add column if not exists receipt_check jsonb;
alter table public.finance_requests add column if not exists receipt_accepted_by uuid references public.family_members(id) on delete set null;
alter table public.finance_requests add column if not exists receipt_accepted_at timestamptz;
alter table public.finance_requests add column if not exists receipt_retake_by uuid references public.family_members(id) on delete set null;
alter table public.finance_requests add column if not exists receipt_retake_at timestamptz;
alter table public.finance_requests add column if not exists receipt_waived_by uuid references public.family_members(id) on delete set null;
alter table public.finance_requests add column if not exists receipt_waived_at timestamptz;
alter table public.finance_requests add column if not exists receipt_waive_note text;
alter table public.finance_requests drop constraint if exists finance_requests_receipt_waive_note_check;
alter table public.finance_requests add constraint finance_requests_receipt_waive_note_check
  check (receipt_waive_note is null or char_length(receipt_waive_note) <= 300);
-- Who logged the request (set by the server: a parent, the person, or someone logging for a member with no account).
alter table public.finance_requests add column if not exists logged_by uuid references public.family_members(id) on delete set null;
-- Every AI check of the receipt, oldest first (server only): parents see what earlier photos showed.
alter table public.finance_requests add column if not exists receipt_checks jsonb not null default '[]'::jsonb;
-- Which receipt file the parents were told about (sent / needs them): each file pushes at most once for each (server only).
alter table public.finance_requests add column if not exists receipt_notified_path text;
alter table public.finance_requests add column if not exists receipt_review_notified_path text;
create index if not exists finance_requests_owed_idx on public.finance_requests (family_id, requester_id) where receipt_owed;

-- New families start with both rules on, as the app shows them. A family without the key has it on too.
alter table public.families alter column finance_rules
  set default '{"monthlyCap":600,"noCash":true,"requireReceipt":true,"approvalsNeeded":2,"proofForBills":true}';

/* ---------- Bills can be PDFs ---------- */
update storage.buckets
   set allowed_mime_types = array['image/jpeg', 'image/png', 'image/heic', 'image/webp', 'application/pdf']
 where id = 'receipts';

/* ---------- The lock ---------- */

-- The receipt a member still owes (the oldest), or null. Owed: approved after this change while "Receipt required" was
-- on, the rule still on, not unlocked by a parent, not accepted by a parent, and not a receipt the AI found nothing to
-- look at (for the receipt there now, with no parent asking for a new photo since).
-- Only a live camera photo clears it by itself (a screenshot, a PDF, or a receipt from an app that sends no source needs
-- a parent), and never one whose receipt the AI ever flagged. With p_logged, also a receipt owed on a request this
-- member logged for a member with no account.
-- The lock follows the person, not one member row: someone who left (remove_member clears their account from the row)
-- and joined again still owes what they owed (money_former_accounts keeps which account a row had).
create table if not exists public.money_former_accounts (
  member_id uuid primary key references public.family_members(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade
);
alter table public.money_former_accounts enable row level security;
revoke all on public.money_former_accounts from anon, authenticated;
grant all on public.money_former_accounts to service_role;
create or replace function public.keep_former_account()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into money_former_accounts (member_id, family_id, user_id) values (old.id, old.family_id, old.user_id)
  on conflict (member_id) do update set user_id = excluded.user_id;
  return new;
end $$;
revoke all on function public.keep_former_account() from public, anon, authenticated;
drop trigger if exists keep_former_account on public.family_members;
create trigger keep_former_account after update of user_id on public.family_members
  for each row when (old.user_id is not null and new.user_id is distinct from old.user_id)
  execute function public.keep_former_account();

-- Every member row of the same person in this family: the row itself, and rows with (or that had) the same account.
create or replace function public.money_person_rows(p_family uuid, p_member uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  -- The row's account, or the one it had before leaving (remove_member clears it from the row).
  with me as (select coalesce(m.user_id, (select a.user_id from money_former_accounts a where a.member_id = m.id)) as user_id
                from family_members m where m.id = p_member)
  select p_member
  union
  select m.id from family_members m, me
   where m.family_id = p_family and me.user_id is not null
     and (m.user_id = me.user_id
          or exists (select 1 from money_former_accounts a where a.member_id = m.id and a.user_id = me.user_id));
$$;
revoke all on function public.money_person_rows(uuid, uuid) from public, anon, authenticated;

drop function if exists public.money_receipt_owing(uuid, uuid);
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
     and not coalesce(r.receipt_path is not null and r.receipt_retake_at is null
              and r.receipt_source = 'camera'
              and r.receipt_check ->> 'verdict' = 'looks_ok'
              and r.receipt_check ->> 'path' = r.receipt_path
              and not (r.receipt_checks @> '[{"verdict": "needs_review"}]'::jsonb), false)
   order by r.decided_at, r.id
   limit 1;
$$;
revoke all on function public.money_receipt_owing(uuid, uuid, boolean) from public, anon, authenticated;

-- A request can't be approved while the person who asked owes a receipt, or while someone (not a parent or partner)
-- who logged it for them owes one: by a new yes, or by a recount (fewer approvals needed, an approver left).
create or replace function public.money_approval_blocked(p_family uuid, p_requester uuid, p_logged_by uuid)
returns boolean language sql stable security definer set search_path = public as $$
  -- (A parent or partner's own request isn't held by a receipt they logged for someone with no account: they're exempt
  -- from that part of the lock when they ask, too.)
  select money_receipt_owing(p_family, p_requester,
           not exists (select 1 from family_approver_ids(p_family) a(id) where a.id = p_requester)) is not null
      or (p_logged_by is not null and p_logged_by <> p_requester
          and not exists (select 1 from family_approver_ids(p_family) a(id) where a.id = p_logged_by)
          and money_receipt_owing(p_family, p_logged_by, true) is not null);
$$;
revoke all on function public.money_approval_blocked(uuid, uuid, uuid) from public, anon, authenticated;

-- A file the app really uploaded to the receipts bucket (a path with nothing behind it is no bill or receipt).
create or replace function public.money_file_exists(p_path text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from storage.objects o where o.bucket_id = 'receipts' and o.name = p_path);
$$;
revoke all on function public.money_file_exists(text) from public, anon, authenticated;

/* ---------- The guard ---------- */
-- As in 20261102000000 section 3, with the proof, the receipt rules, the lock and the server-only columns.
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
      select 1 from family_members m where m.id = new.requester_id and (m.role = 'recovery' or m.user_id is null)) then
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
                  || case when money_receipt_screenshot_ok(old.category) then '(jpg|png|webp|pdf)' else 'jpg' end || '$';
    if new.receipt_path !~ receipt_re then
      raise exception 'a receipt is a photo in this request''s own receipts folder';
    end if;
    if old.status <> 'approved' then raise exception 'a receipt is sent once the request is approved'; end if;
    -- The file must really be in the bucket (a path alone would clear a parent's "Ask for a new photo").
    if not money_file_exists(new.receipt_path) then raise exception 'a receipt is a photo in this request''s own receipts folder'; end if;
    -- In-person purchases: a photo taken in the app. An app from before this sends no source: such a receipt never
    -- clears the lock by itself (money_receipt_owing), a parent accepts it.
    if not money_receipt_screenshot_ok(old.category) and new.receipt_source in ('library', 'file') then
      raise exception 'this receipt must be a photo taken with the camera';
    end if;
    -- The person who asked sends it, or a parent or partner (who may have paid the bill), or anyone for a member with
    -- no account.
    if not server_write and (me is null or (me <> old.requester_id and not is_approver
        and not exists (select 1 from family_members m where m.id = old.requester_id and m.user_id is null))) then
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

/* ---------- A parent's decision on a receipt ---------- */

-- 'accept': the receipt is fine (or, with none, the payment is confirmed without one). 'retake': ask for a new photo.
-- 'unlock': let this person make new requests again (a lost receipt, say): every receipt they owe now is let go, each
-- with who and when (and the note). Only a parent or partner (an approver), never on their own request.
-- p_path: the receipt the parent is looking at (accept / ask for a new photo): a newer one that arrived meanwhile is
-- refused ("take a look first"), so a parent never accepts a photo they haven't seen.
drop function if exists public.money_receipt_action(uuid, text, text);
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
  if me in (select money_person_rows(r.family_id, r.requester_id)) then raise exception 'only the person who did not ask can decide on this receipt'; end if;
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

/* ---------- The AI's check (the money-proof function only) ---------- */

-- Each file the AI read, with its content hash (computed by the function): the same file sent again for another request
-- in this family is flagged (never against the same request's own files). Readable by the server only.
create table if not exists public.money_proof_files (
  path text primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  request_id uuid not null references public.finance_requests(id) on delete cascade,
  kind text not null check (kind in ('proof', 'receipt')),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
create index if not exists money_proof_files_hash_idx on public.money_proof_files (family_id, sha256);
alter table public.money_proof_files enable row level security;
revoke all on public.money_proof_files from anon, authenticated;
grant all on public.money_proof_files to service_role;

-- One row per AI check started, for the family's daily cap (these checks don't use the family's AI allowance).
create table if not exists public.money_proof_checks (
  id bigint generated always as identity primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  request_id uuid references public.finance_requests(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists money_proof_checks_family_idx on public.money_proof_checks (family_id, created_at);
alter table public.money_proof_checks enable row level security;
revoke all on public.money_proof_checks from anon, authenticated;
grant all on public.money_proof_checks to service_role;

-- Takes one of the family's checks for today, or answers false when the day's are used (p_cap a day, rolling).
create or replace function public.take_money_check(p_family uuid, p_request uuid, p_cap int)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('money_proof_checks:' || p_family::text, 0));
  if (select count(*) from money_proof_checks where family_id = p_family and created_at > now() - interval '24 hours') >= p_cap then
    return false;
  end if;
  insert into money_proof_checks (family_id, request_id) values (p_family, p_request);
  return true;
end $$;
revoke all on function public.take_money_check(uuid, uuid, int) from public, anon, authenticated;
grant execute on function public.take_money_check(uuid, uuid, int) to service_role;

-- The AI's verdict, saved only while the file it read is still the request's proof or receipt (a newer one waits for
-- its own check). With p_only_if_none, only when that file has no check yet (a refusal never overwrites a real one).
-- Answers whether it was saved.
drop function if exists public.record_money_check(uuid, text, text, jsonb);
create or replace function public.record_money_check(p_request uuid, p_kind text, p_path text, p_check jsonb, p_only_if_none boolean default false)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  n int;
  checked jsonb := coalesce(p_check, '{}'::jsonb) || jsonb_build_object('path', p_path, 'checked_at', now());
begin
  if p_kind not in ('proof', 'receipt') then raise exception 'unknown check kind'; end if;
  if coalesce(checked ->> 'verdict', '') not in ('looks_ok', 'needs_review', 'not_checked') then raise exception 'unknown verdict'; end if;
  perform set_config('familybridge.money_admin', 'on', true);
  if p_kind = 'proof' then
    update finance_requests set proof_check = checked where id = p_request and proof_path = p_path
       and not (p_only_if_none and proof_check ->> 'path' is not distinct from p_path);
  else
    update finance_requests set receipt_check = checked, receipt_checks = receipt_checks || jsonb_build_array(checked)
     where id = p_request and receipt_path = p_path
       and not (p_only_if_none and receipt_check ->> 'path' is not distinct from p_path);
  end if;
  get diagnostics n = row_count;
  perform set_config('familybridge.money_admin', 'off', true);
  return n > 0;
end $$;
revoke all on function public.record_money_check(uuid, text, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.record_money_check(uuid, text, text, jsonb, boolean) to service_role;

-- notify's once-per-file stamp: true for the first ask about this receipt file (and kind), false afterwards.
create or replace function public.claim_receipt_push(p_request uuid, p_path text, p_review boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  n int;
begin
  perform set_config('familybridge.money_admin', 'on', true);
  if p_review then
    update finance_requests set receipt_review_notified_path = p_path
     where id = p_request and receipt_path = p_path and receipt_review_notified_path is distinct from p_path;
  else
    update finance_requests set receipt_notified_path = p_path
     where id = p_request and receipt_path = p_path and receipt_notified_path is distinct from p_path;
  end if;
  get diagnostics n = row_count;
  perform set_config('familybridge.money_admin', 'off', true);
  return n > 0;
end $$;
revoke all on function public.claim_receipt_push(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.claim_receipt_push(uuid, text, boolean) to service_role;

/* ---------- No deleting a receipt that is owed ---------- */
-- As in 20261011000100, plus: an approved request whose receipt is still owed (not accepted, not unlocked) can't be
-- deleted by anyone, a parent included (that would lift a lock with no record). Unlock new requests instead.
create or replace function public.guard_finance_delete()
returns trigger language plpgsql set search_path = public as $$
begin
  if pg_trigger_depth() > 1 then return old; end if; -- cascades (family/account deletion)
  if current_user not in ('authenticated', 'anon') then return old; end if;
  if old.status = 'approved' and old.receipt_owed and old.receipt_accepted_at is null and old.receipt_waived_at is null then
    raise exception 'a receipt is still owed on this request; unlock it instead of deleting it';
  end if;
  if old.status = 'pending' and old.requester_id = my_member_id(old.family_id) then return old; end if;
  if is_family_approver(old.family_id) then return old; end if;
  raise exception 'only a parent or partner can delete a money request';
end $$;

/* ---------- Someone asking to join again who still owes a receipt ---------- */
-- For the parents' approval card: a joining member's receipt still owed from when they were in the family before.
create or replace function public.money_owed_by_joining(p_family uuid)
returns table (member_id uuid, request_id uuid, amount numeric, category text, decided_at timestamptz)
language sql stable security definer set search_path = public as $$
  select m.id, r.id, r.amount, r.category, r.decided_at
    from family_members m
    join finance_requests r on r.id = money_receipt_owing(p_family, m.id)
   where m.family_id = p_family and m.status = 'pending' and m.user_id is not null
     and is_family_approver(p_family);
$$;
revoke all on function public.money_owed_by_joining(uuid) from public, anon;
grant execute on function public.money_owed_by_joining(uuid) to authenticated;

/* ---------- Money rules: who changed them, and no turning off "Receipt required" to lift your own lock ---------- */
alter table public.families add column if not exists finance_rules_changed_by uuid references public.family_members(id) on delete set null;
alter table public.families add column if not exists finance_rules_changed_at timestamptz;

create or replace function public.guard_money_rules()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  me uuid := my_member_id(new.id);
begin
  if new.finance_rules is not distinct from old.finance_rules then
    new.finance_rules_changed_by := old.finance_rules_changed_by;
    new.finance_rules_changed_at := old.finance_rules_changed_at;
    return new;
  end if;
  if me is not null and coalesce(new.finance_rules ->> 'requireReceipt', 'true') = 'false'
     and coalesce(old.finance_rules ->> 'requireReceipt', 'true') <> 'false'
     and money_receipt_owing(new.id, me, true) is not null then
    raise exception 'receipt owed: you still owe a receipt, so you can''t turn off Receipt required';
  end if;
  new.finance_rules_changed_by := me;
  new.finance_rules_changed_at := now();
  return new;
end $$;
revoke all on function public.guard_money_rules() from public, anon, authenticated;
drop trigger if exists guard_money_rules on public.families;
create trigger guard_money_rules before update on public.families
  for each row execute function public.guard_money_rules();
