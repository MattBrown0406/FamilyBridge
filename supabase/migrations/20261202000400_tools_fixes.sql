-- Family tools deep dive (2026-12-02). Safe to run twice. Additive only: one read-only function. No app in the store
-- calls it; a build that does reads it when it is there and goes on as before when it is not (an older server).
--
-- Money: the lock follows the person, the app's lock card followed the member row.
-- A receipt still owed keeps its person from asking again, and money_receipt_owing counts every row of that person
-- (money_person_rows: someone removed while owing a receipt who joins again still owes it). The app could only match
-- by member row: remove_member clears the account from the old row, so a phone can't tie the two together. The person
-- who joined again saw no lock, filled in a request (for a bill, uploaded the bill too) and was refused at Send; a parent
-- saw no lock card for them either. money_locks answers who is locked, exactly as the insert check in
-- guard_finance_request decides it:
--   money_receipt_owing(family, requester) is not null
--   or (the sender isn't a parent or partner and money_receipt_owing(family, sender, true) is not null)
-- Two locks, as the check has two halves, and the answer says which one holds a member (sender_only):
--   false: money_receipt_owing(family, member) — a receipt owed on a request of their own. Nobody can ask for them,
--          whoever sends it (a parent logging one for them is refused too).
--   true:  only money_receipt_owing(family, member, true), for someone who isn't a parent or partner — a receipt owed
--          on a request they logged for a member with no account. It stops them sending a request (their own, or for
--          someone else); a parent can still log one for them, and the app must not stop that.
-- The caller's own lock always; every current account holder's for a parent or partner (who decides on receipts).
-- Nothing here shows more than the family's money requests already do (finance_requests is readable by the family).
-- (Dropped first: a database that had this file's first version has it with two columns, which "or replace" can't change.)
drop function if exists public.money_locks(uuid);
create or replace function public.money_locks(p_family uuid)
returns table (member_id uuid, request_id uuid, sender_only boolean)
language sql stable security definer set search_path = public as $$
  select m.id, coalesce(o.own, o.sent), o.own is null
    from family_members m
   cross join lateral (
     select money_receipt_owing(p_family, m.id) as own,
            case when not exists (select 1 from family_approver_ids(p_family) a(id) where a.id = m.id)
                 then money_receipt_owing(p_family, m.id, true) end as sent) o
   where m.family_id = p_family and m.status = 'active' and m.user_id is not null and m.left_at is null
     and my_member_id(p_family) is not null
     and (m.id = my_member_id(p_family) or is_family_approver(p_family))
     and coalesce(o.own, o.sent) is not null;
$$;
revoke all on function public.money_locks(uuid) from public, anon;
grant execute on function public.money_locks(uuid) to authenticated;
