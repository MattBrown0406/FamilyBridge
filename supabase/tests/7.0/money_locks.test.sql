-- money_locks (20261202000400_tools_fixes.sql): who can't ask for money because of a receipt still owed, as the insert
-- check decides it. The lock follows the person across a remove-and-rejoin; the app's lock card reads it here.
-- Runs in one transaction and rolls back. Local database only:
--   psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/7.0/money_locks.test.sql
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

-- u1 parent, u3 the person in recovery, u4 a sibling; u9 someone in another family.
insert into auth.users(id) values
  ('00000000-0000-0000-0000-0000000840a1'), ('00000000-0000-0000-0000-0000000840a3'),
  ('00000000-0000-0000-0000-0000000840a4'), ('00000000-0000-0000-0000-0000000840a9');
insert into families(id, name) values
  ('00000000-0000-0000-0000-0000000840f1', 'Money locks'), ('00000000-0000-0000-0000-0000000840f9', 'Another family');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000841a1', '00000000-0000-0000-0000-0000000840f1', '00000000-0000-0000-0000-0000000840a1', 'Pat', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000841a3', '00000000-0000-0000-0000-0000000840f1', '00000000-0000-0000-0000-0000000840a3', 'Ray', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000841a4', '00000000-0000-0000-0000-0000000840f1', '00000000-0000-0000-0000-0000000840a4', 'Sam', 'sibling', 'active'),
  ('00000000-0000-0000-0000-0000000841a9', '00000000-0000-0000-0000-0000000840f9', '00000000-0000-0000-0000-0000000840a9', 'Kim', 'parent', 'active');

-- Ray's request, approved with a receipt owed (as guard_finance_request leaves it; seeded with triggers off).
set local session_replication_role = replica;
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to, status, decided_at, receipt_owed) values
  ('00000000-0000-0000-0000-0000000842e1', '00000000-0000-0000-0000-0000000840f1', '00000000-0000-0000-0000-0000000841a3', 20, 'bus', 'transport', 'vendor', 'approved', now(), true);
set local session_replication_role = origin;

-- Ray sees his own lock; the parent sees it too; a sibling (who doesn't decide on money) sees only their own: none.
select pg_temp.be('00000000-0000-0000-0000-0000000840a3');
select pg_temp.ok((select count(*) = 1 and bool_and(member_id = '00000000-0000-0000-0000-0000000841a3' and request_id = '00000000-0000-0000-0000-0000000842e1' and not sender_only)
                     from money_locks('00000000-0000-0000-0000-0000000840f1')), 'Ray is locked by his own receipt (nobody can ask for him)');
select pg_temp.be('00000000-0000-0000-0000-0000000840a1');
select pg_temp.ok((select count(*) = 1 and bool_and(member_id = '00000000-0000-0000-0000-0000000841a3')
                     from money_locks('00000000-0000-0000-0000-0000000840f1')), 'the parent sees who is locked (and isn''t locked herself)');
select pg_temp.be('00000000-0000-0000-0000-0000000840a4');
select pg_temp.ok((select count(*) = 0 from money_locks('00000000-0000-0000-0000-0000000840f1')), 'a sibling sees only their own lock: none');
-- Someone outside the family learns nothing.
select pg_temp.be('00000000-0000-0000-0000-0000000840a9');
select pg_temp.ok((select count(*) = 0 from money_locks('00000000-0000-0000-0000-0000000840f1')), 'nothing for another family''s member');

-- The parent removes Ray (his account is cleared from the row), and Ray joins again on a new row.
select pg_temp.be('00000000-0000-0000-0000-0000000840a1');
select remove_member('00000000-0000-0000-0000-0000000841a3');
select pg_temp.be(null);
select pg_temp.ok((select user_id is null and left_at is not null from family_members where id = '00000000-0000-0000-0000-0000000841a3'), 'Ray''s old row has left');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000841a5', '00000000-0000-0000-0000-0000000840f1', '00000000-0000-0000-0000-0000000840a3', 'Ray', 'recovery', 'active');

-- The lock followed him: his new row is locked by the request on his old row, and both he and the parent are told.
select pg_temp.be('00000000-0000-0000-0000-0000000840a3');
select pg_temp.ok((select count(*) = 1 and bool_and(member_id = '00000000-0000-0000-0000-0000000841a5' and request_id = '00000000-0000-0000-0000-0000000842e1' and not sender_only)
                     from money_locks('00000000-0000-0000-0000-0000000840f1')), 'Ray''s new row is locked by the receipt from before');
select pg_temp.be('00000000-0000-0000-0000-0000000840a1');
select pg_temp.ok((select count(*) = 1 and bool_and(member_id = '00000000-0000-0000-0000-0000000841a5')
                     from money_locks('00000000-0000-0000-0000-0000000840f1')), 'the parent sees the lock on his new row');

-- The parent unlocks new requests: nobody is locked.
select money_receipt_action('00000000-0000-0000-0000-0000000842e1', 'unlock', 'lost receipt', null);
select pg_temp.ok((select count(*) = 0 from money_locks('00000000-0000-0000-0000-0000000840f1')), 'unlocked: no lock left');
select pg_temp.be('00000000-0000-0000-0000-0000000840a3');
select pg_temp.ok((select count(*) = 0 from money_locks('00000000-0000-0000-0000-0000000840f1')), 'Ray can ask again');
select pg_temp.be(null);

-- A receipt owed on a request Ray logged for someone with no account (Grandpa) stops Ray sending a request, not a parent
-- logging one for Ray: the insert check holds it against its sender only, and the answer says so (sender_only), so the
-- app's Send button agrees with the check. (Found 2026-12-02: the answer named Ray as locked with no way to tell, and
-- the app refused the parent what the database takes.)
create function pg_temp.try(q text) returns text language plpgsql as $$
begin
  execute q;
  return 'ok';
exception when others then
  return sqlerrm;
end $$;
grant execute on function pg_temp.try(text) to authenticated;
set local session_replication_role = replica;
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000841a7', '00000000-0000-0000-0000-0000000840f1', null, 'Grandpa', 'grandparent', 'active');
insert into finance_requests(id, family_id, requester_id, logged_by, amount, purpose, category, pay_to, status, decided_at, receipt_owed) values
  ('00000000-0000-0000-0000-0000000842e2', '00000000-0000-0000-0000-0000000840f1', '00000000-0000-0000-0000-0000000841a7', '00000000-0000-0000-0000-0000000841a5', 20, 'bus', 'transport', 'vendor', 'approved', now(), true);
set local session_replication_role = origin;
select pg_temp.be('00000000-0000-0000-0000-0000000840a3');
select pg_temp.ok((select count(*) = 1 and bool_and(member_id = '00000000-0000-0000-0000-0000000841a5' and request_id = '00000000-0000-0000-0000-0000000842e2' and sender_only)
                     from money_locks('00000000-0000-0000-0000-0000000840f1')), 'Ray is told he can''t send a request, by the one he logged for Grandpa');
select pg_temp.ok(pg_temp.try($q$insert into finance_requests(family_id, requester_id, amount, purpose, category, pay_to) values ('00000000-0000-0000-0000-0000000840f1', '00000000-0000-0000-0000-0000000841a5', 15, 'bus pass for the week', 'transport', 'vendor')$q$)
                  like 'receipt owed:%', 'and the insert check refuses Ray''s own request');
select pg_temp.be('00000000-0000-0000-0000-0000000840a1');
select pg_temp.ok((select count(*) = 1 and bool_and(member_id = '00000000-0000-0000-0000-0000000841a5' and sender_only)
                     from money_locks('00000000-0000-0000-0000-0000000840f1')), 'the parent sees Ray''s lock as one on what he sends (and none of her own: a parent''s logged requests don''t lock her)');
select pg_temp.ok(pg_temp.try($q$insert into finance_requests(family_id, requester_id, amount, purpose, category, pay_to) values ('00000000-0000-0000-0000-0000000840f1', '00000000-0000-0000-0000-0000000841a5', 15, 'bus pass for the week', 'transport', 'vendor')$q$)
                  = 'ok', 'the parent can log a request for Ray: the check takes it, and sender_only tells the app not to stop it');
select pg_temp.ok(pg_temp.try($q$insert into finance_requests(family_id, requester_id, amount, purpose, category, pay_to) values ('00000000-0000-0000-0000-0000000840f1', '00000000-0000-0000-0000-0000000841a7', 15, 'bus pass for the week', 'transport', 'vendor')$q$)
                  like 'receipt owed:%', 'nobody can ask for Grandpa, whose own request owes the receipt (a member with no account: the phone''s rules show that lock)');
-- A receipt of his own as well: the lock on his own requests is the one named (it stops more).
select pg_temp.be(null);
set local session_replication_role = replica;
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to, status, decided_at, receipt_owed) values
  ('00000000-0000-0000-0000-0000000842e3', '00000000-0000-0000-0000-0000000840f1', '00000000-0000-0000-0000-0000000841a5', 20, 'bus', 'transport', 'vendor', 'approved', now(), true);
set local session_replication_role = origin;
select pg_temp.be('00000000-0000-0000-0000-0000000840a1');
select pg_temp.ok((select count(*) = 1 and bool_and(member_id = '00000000-0000-0000-0000-0000000841a5' and request_id = '00000000-0000-0000-0000-0000000842e3' and not sender_only)
                     from money_locks('00000000-0000-0000-0000-0000000840f1')), 'with a receipt of his own owed too, that lock is the one named');
select pg_temp.ok(pg_temp.try($q$insert into finance_requests(family_id, requester_id, amount, purpose, category, pay_to) values ('00000000-0000-0000-0000-0000000840f1', '00000000-0000-0000-0000-0000000841a5', 15, 'bus pass for the week', 'transport', 'vendor')$q$)
                  like 'receipt owed:%', 'and now the parent can''t log one for Ray either');
select pg_temp.be(null);

-- Signed-in users only.
select pg_temp.ok(not has_function_privilege('anon', 'public.money_locks(uuid)', 'execute'), 'not for anon');
select pg_temp.ok(has_function_privilege('authenticated', 'public.money_locks(uuid)', 'execute'), 'for signed-in users');

rollback;
