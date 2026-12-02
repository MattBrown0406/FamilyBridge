-- Deleting a member who appears on a money request (20261130000100_money_requests_member_delete.sql).
-- finance_requests.logged_by / receipt_accepted_by / receipt_retake_by / receipt_waived_by are ON DELETE SET NULL.
-- Runs in one transaction and rolls back. Local database only:
--   psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/money-rules-delete/money_requests_member_delete.test.sql
begin;
create function pg_temp.ok(cond boolean, what text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', what; end if;
end $$;
create function pg_temp.be(u text) returns void language plpgsql as $$
begin
  reset role;
  if u is null then
    perform set_config('request.jwt.claim.sub', '', true);
  else
    perform set_config('request.jwt.claim.sub', u, true);
    set local role authenticated;
  end if;
end $$;
grant execute on all functions in schema pg_temp to authenticated;

-- u1 parent (accepted / waived / asked to retake receipts), u2 spouse, u3 the person in recovery, u4 sibling (logged a
-- request for the person in recovery).
insert into auth.users(id) values
  ('00000000-0000-0000-0000-0000000830a1'), ('00000000-0000-0000-0000-0000000830a2'),
  ('00000000-0000-0000-0000-0000000830a3'), ('00000000-0000-0000-0000-0000000830a4');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000830f1', 'Money requests');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000831a1', '00000000-0000-0000-0000-0000000830f1', '00000000-0000-0000-0000-0000000830a1', 'Pat', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000831a2', '00000000-0000-0000-0000-0000000830f1', '00000000-0000-0000-0000-0000000830a2', 'Sid', 'spouse', 'active'),
  ('00000000-0000-0000-0000-0000000831a3', '00000000-0000-0000-0000-0000000830f1', '00000000-0000-0000-0000-0000000830a3', 'Ray', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000831a4', '00000000-0000-0000-0000-0000000830f1', '00000000-0000-0000-0000-0000000830a4', 'Sam', 'sibling', 'active');

-- Requests as the app and money_receipt_action leave them (seeded with triggers off):
--   r1 approved, receipt accepted by Pat; r2 approved, receipt waived by Pat; r3 approved, Pat asked for a new photo;
--   r4 pending, logged by Sam for Ray (recheck_pending_money looks at it when a member goes).
set local session_replication_role = replica;
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to, status, decided_at,
                             receipt_accepted_by, receipt_accepted_at, receipt_waived_by, receipt_waived_at,
                             receipt_retake_by, receipt_retake_at, logged_by) values
  ('00000000-0000-0000-0000-0000000832e1', '00000000-0000-0000-0000-0000000830f1', '00000000-0000-0000-0000-0000000831a3', 20, 'bus', 'transport', 'vendor', 'approved', now(),
   '00000000-0000-0000-0000-0000000831a1', now(), null, null, null, null, null),
  ('00000000-0000-0000-0000-0000000832e2', '00000000-0000-0000-0000-0000000830f1', '00000000-0000-0000-0000-0000000831a3', 30, 'food', 'food', 'vendor', 'approved', now(),
   null, null, '00000000-0000-0000-0000-0000000831a1', now(), null, null, null),
  ('00000000-0000-0000-0000-0000000832e3', '00000000-0000-0000-0000-0000000830f1', '00000000-0000-0000-0000-0000000831a3', 40, 'gas', 'fuel', 'vendor', 'approved', now(),
   null, null, null, null, '00000000-0000-0000-0000-0000000831a1', now(), null),
  ('00000000-0000-0000-0000-0000000832e4', '00000000-0000-0000-0000-0000000830f1', '00000000-0000-0000-0000-0000000831a3', 15, 'lunch', 'food', 'vendor', 'pending', null,
   null, null, null, null, null, null, '00000000-0000-0000-0000-0000000831a4');
set local session_replication_role = origin;

-- While those members exist, nobody signed in can set or clear the four columns (the spouse tries every way).
select pg_temp.be('00000000-0000-0000-0000-0000000830a2');
update finance_requests set receipt_accepted_by = null, receipt_waived_by = null, receipt_retake_by = null, logged_by = null
 where family_id = '00000000-0000-0000-0000-0000000830f1';
update finance_requests set receipt_accepted_by = '00000000-0000-0000-0000-0000000831a2', receipt_waived_by = '00000000-0000-0000-0000-0000000831a2',
       receipt_retake_by = '00000000-0000-0000-0000-0000000831a2', logged_by = '00000000-0000-0000-0000-0000000831a2'
 where family_id = '00000000-0000-0000-0000-0000000830f1';
update finance_requests set receipt_accepted_by = '00000000-0000-0000-0000-0000000831ff', logged_by = '00000000-0000-0000-0000-0000000831ff'
 where family_id = '00000000-0000-0000-0000-0000000830f1';
-- The person in recovery tries too.
select pg_temp.be('00000000-0000-0000-0000-0000000830a3');
update finance_requests set receipt_accepted_by = null, logged_by = null where family_id = '00000000-0000-0000-0000-0000000830f1';
select pg_temp.be(null);
select pg_temp.ok((select receipt_accepted_by = '00000000-0000-0000-0000-0000000831a1' from finance_requests where id = '00000000-0000-0000-0000-0000000832e1'), 'accepted_by kept');
select pg_temp.ok((select receipt_waived_by = '00000000-0000-0000-0000-0000000831a1' from finance_requests where id = '00000000-0000-0000-0000-0000000832e2'), 'waived_by kept');
select pg_temp.ok((select receipt_retake_by = '00000000-0000-0000-0000-0000000831a1' from finance_requests where id = '00000000-0000-0000-0000-0000000832e3'), 'retake_by kept');
select pg_temp.ok((select logged_by = '00000000-0000-0000-0000-0000000831a4' from finance_requests where id = '00000000-0000-0000-0000-0000000832e4'), 'logged_by kept');
select pg_temp.ok((select count(*) = 3 from finance_requests where family_id = '00000000-0000-0000-0000-0000000830f1' and logged_by is null), 'no logged_by forged onto the others');

-- The sibling who logged a request for Ray deletes their account (delete-account Edge Function, as the server).
select pg_temp.ok(delete_account_membership('00000000-0000-0000-0000-0000000831a4') is not null, 'the logger''s account deletion runs');
select pg_temp.ok((select logged_by is null from finance_requests where id = '00000000-0000-0000-0000-0000000832e4'), 'logged_by cleared');

-- The parent who accepted, waived and asked for a new photo deletes their account.
select pg_temp.ok(delete_account_membership('00000000-0000-0000-0000-0000000831a1') is not null, 'the parent''s account deletion runs');
select pg_temp.ok((select receipt_accepted_by is null and receipt_accepted_at is not null from finance_requests where id = '00000000-0000-0000-0000-0000000832e1'), 'accepted_by cleared, when kept');
select pg_temp.ok((select receipt_waived_by is null and receipt_waived_at is not null from finance_requests where id = '00000000-0000-0000-0000-0000000832e2'), 'waived_by cleared, when kept');
select pg_temp.ok((select receipt_retake_by is null and receipt_retake_at is not null from finance_requests where id = '00000000-0000-0000-0000-0000000832e3'), 'retake_by cleared, when kept');
select pg_temp.ok((select count(*) = 4 from finance_requests where family_id = '00000000-0000-0000-0000-0000000830f1'), 'Ray''s requests all stay');

-- A deleted member's empty column can't be pointed at someone else afterwards either.
select pg_temp.be('00000000-0000-0000-0000-0000000830a2');
update finance_requests set receipt_accepted_by = '00000000-0000-0000-0000-0000000831a2' where id = '00000000-0000-0000-0000-0000000832e1';
select pg_temp.be(null);
select pg_temp.ok((select receipt_accepted_by is null from finance_requests where id = '00000000-0000-0000-0000-0000000832e1'), 'still empty, not forged');

rollback;
