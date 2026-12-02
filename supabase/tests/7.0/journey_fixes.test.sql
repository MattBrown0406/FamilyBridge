-- 20261202000600_journey_fixes.sql: a report authorization ends with the connection (and is not honored from before the
-- current one); the family's only parent or partner can unlock her own receipt (never accept it, never the person in
-- recovery, never while someone else can decide); money_file_sender answers who uploaded a bill or receipt.
-- Roles are played as PostgREST does. One transaction, rolled back. Local database only:
--   scripts/sql-tests.sh supabase/tests/7.0/journey_fixes.test.sql
begin;
create function pg_temp.ok(cond boolean, what text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', what; end if;
end $$;
create function pg_temp.be(uid uuid) returns void language plpgsql as $$
begin
  reset role;
  if uid is null then
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    return;
  end if;
  perform set_config('request.jwt.claim.sub', uid::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;
-- What a call answers: 'ok', or the error's message.
create function pg_temp.try(q text) returns text language plpgsql as $$
begin
  execute q;
  return 'ok';
exception when others then
  return sqlerrm;
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated;

\set fam '''00000000-0000-0000-0000-0000000870f1'''
\set solo '''00000000-0000-0000-0000-0000000870f2'''
\set mom '''00000000-0000-0000-0000-0000000871a1'''
\set dad '''00000000-0000-0000-0000-0000000871a2'''
\set ray '''00000000-0000-0000-0000-0000000871a3'''
\set sib '''00000000-0000-0000-0000-0000000871a4'''
\set lee '''00000000-0000-0000-0000-0000000871a5'''
\set umom '''00000000-0000-0000-0000-0000000870a1'''
\set udad '''00000000-0000-0000-0000-0000000870a2'''
\set uray '''00000000-0000-0000-0000-0000000870a3'''
\set usib '''00000000-0000-0000-0000-0000000870a4'''
\set ulee '''00000000-0000-0000-0000-0000000870a5'''
\set upro '''00000000-0000-0000-0000-0000000870b1'''
\set org '''00000000-0000-0000-0000-0000000872c1'''
\set staff '''00000000-0000-0000-0000-0000000873d1'''
\set link '''00000000-0000-0000-0000-0000000874e1'''
\set signed '''00000000-0000-0000-0000-0000000875e1'''
\set waiting '''00000000-0000-0000-0000-0000000875e2'''
\set rmom '''00000000-0000-0000-0000-0000000876e1'''
\set rray '''00000000-0000-0000-0000-0000000876e2'''
\set rlee '''00000000-0000-0000-0000-0000000876e3'''

insert into auth.users(id) values (:umom), (:udad), (:uray), (:usib), (:ulee), (:upro);
set local session_replication_role = replica;
insert into families(id, name, invite_code) values (:fam, 'Journeys', 'JOURN870'), (:solo, 'On his own', 'SOLO0870');
insert into family_members(id, family_id, user_id, name, role, status, created_at) values
  (:mom, :fam, :umom, 'May', 'parent', 'active', now() - interval '60 days'),
  (:dad, :fam, :udad, 'Dan', 'spouse', 'active', now() - interval '60 days'),
  (:ray, :fam, :uray, 'Ray', 'recovery', 'active', now() - interval '60 days'),
  (:sib, :fam, :usib, 'Sam', 'sibling', 'active', now() - interval '60 days'),
  (:lee, :solo, :ulee, 'Lee', 'recovery', 'active', now() - interval '60 days');
insert into organizations(id, name, kind, plan, plan_until, connect_code) values (:org, 'Journey practice', 'therapist', 'solo', now() + interval '20 days', 'JRNY0870');
insert into org_staff(id, org_id, user_id, name, role, status) values (:staff, :org, :upro, 'Cal', 'owner', 'active');
insert into family_links(id, family_id, org_id, status, kind, scopes, lead_staff_id, connected_at, created_at) values
  (:link, :fam, :org, 'active', 'ongoing', '{}', :staff, now() - interval '50 days', now() - interval '50 days');
-- Ray's two authorizations for the practice: one he signed an hour ago, one still waiting for his answer.
insert into report_authorizations(id, family_id, org_id, member_id, requested_by, recipient, sections, expires_on, status, signed_name, signed_at, answered_at, created_at) values
  (:signed, :fam, :org, :ray, :staff, 'Court', array['summary'], current_date + 200, 'signed', 'Ray R', now() - interval '1 hour', now() - interval '1 hour', now() - interval '2 hours'),
  (:waiting, :fam, :org, :ray, :staff, 'Probation officer', array['summary'], current_date + 200, 'requested', null, null, null, now() - interval '2 hours');
-- Approved requests with a receipt that needs a parent's look (a photo from the library): May's own, Ray's, and Lee's.
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to, status, decided_at, receipt_owed, receipt_path, receipt_source, logged_by) values
  (:rmom, :fam, :mom, 40, 'rent', 'rent', 'vendor', 'approved', now(), true, '00000000-0000-0000-0000-0000000870f1/00000000-0000-0000-0000-0000000876e1-1.jpg', 'library', :mom),
  (:rray, :fam, :ray, 20, 'bus', 'transport', 'vendor', 'approved', now(), true, null, null, :ray),
  (:rlee, :solo, :lee, 15, 'phone', 'phone', 'vendor', 'approved', now(), true, null, null, :lee);
set local session_replication_role = origin;

/* ---------- 1. A report authorization ends with the connection ---------- */

-- While connected, the practice makes a report under the signed authorization.
select pg_temp.be(:upro);
select pg_temp.ok(pg_temp.try(format('select log_report(%L, array[''summary''], current_date - 7, current_date)', :signed)) = 'ok',
  'connected: a report under the signed authorization');

-- A parent disconnects the practice: the signed authorization and the waiting request both end.
select pg_temp.be(:umom);
select revoke_link(:link);
select pg_temp.be(null);
select pg_temp.ok((select status = 'revoked' and answered_at is not null from report_authorizations where id = :signed), 'disconnecting takes back the signed authorization');
select pg_temp.ok((select status = 'revoked' from report_authorizations where id = :waiting), 'and closes the request that was waiting');
select pg_temp.ok((select count(*) = 1 from report_log where authorization_id = :signed), 'the report already made stays on record');
select pg_temp.be(:upro);
select pg_temp.ok(pg_temp.try(format('select log_report(%L, array[''summary''], current_date - 7, current_date)', :signed)) = 'not your family',
  'disconnected: no report');
-- Ray can't sign the closed request (it would have been live again on reconnecting).
select pg_temp.be(:uray);
select pg_temp.ok(pg_temp.try(format('select answer_report_authorization(%L, true, %L)', :waiting, 'Ray R')) = 'this was already answered', 'the closed request can''t be signed');

-- The parent connects the practice again: the old authorization is not live again.
select pg_temp.be(:umom);
select pg_temp.ok(pg_temp.try($q$select connect_org('00000000-0000-0000-0000-0000000870f1', 'JRNY0870', '{}'::jsonb)$q$) = 'ok', 'the parent connects the practice again');
select pg_temp.be(:upro);
select pg_temp.ok(pg_temp.try(format('select log_report(%L, array[''summary''], current_date - 7, current_date)', :signed)) = 'this authorization is not signed or has ended',
  'reconnected: the old authorization stays ended');
-- The practice asks again and Ray signs again: reports work under the new one.
select pg_temp.ok(pg_temp.try($q$select request_report_authorization('00000000-0000-0000-0000-0000000870f1', '00000000-0000-0000-0000-0000000871a3', 'Court', 'again', array['summary'], current_date + 100)$q$) = 'ok',
  'the practice can ask again for the same recipient');
select pg_temp.be(null);
create temp table asked_again as select id from report_authorizations where family_id = :fam and status = 'requested';
grant select on asked_again to authenticated;
select pg_temp.ok((select count(*) = 1 from asked_again), 'one new request');
select pg_temp.be(:uray);
select pg_temp.ok(pg_temp.try(format('select answer_report_authorization(%L, true, %L)', (select id from asked_again), 'Ray R')) = 'ok', 'Ray signs the new request');
select pg_temp.be(:upro);
select pg_temp.ok(pg_temp.try(format('select log_report(%L, array[''summary''], current_date - 7, current_date)', (select id from asked_again))) = 'ok',
  'a report under the new authorization');

-- One left signed from before the current connection (rows from before the trigger did this): not honored either.
select pg_temp.be(null);
set local session_replication_role = replica;
update report_authorizations set status = 'signed', signed_at = (select connected_at from family_links where id = :link) - interval '1 day' where id = :signed;
set local session_replication_role = origin;
select pg_temp.be(:upro);
select pg_temp.ok(pg_temp.try(format('select log_report(%L, array[''summary''], current_date - 7, current_date)', :signed)) = 'this authorization is not signed or has ended',
  'signed before the current connection: not honored');
-- And Ray can still take that one back himself.
select pg_temp.be(:uray);
select pg_temp.ok(pg_temp.try(format('select revoke_report_authorization(%L)', :signed)) = 'ok', 'Ray takes back a standing authorization');

-- The practice completing care ends them too.
select pg_temp.be(:upro);
select pg_temp.ok(pg_temp.try(format('select complete_care(%L, %L)', :link, 'done')) = 'ok', 'the practice completes care');
select pg_temp.be(null);
select pg_temp.ok((select count(*) = 0 from report_authorizations where family_id = :fam and status in ('signed', 'requested')), 'care completed: nothing left signed or waiting');

/* ---------- 2. The family's only parent or partner can unlock her own receipt ---------- */

-- With another approver in the family, May can't decide on her own receipt in any way.
select pg_temp.be(:umom);
select pg_temp.ok(pg_temp.try(format('select money_receipt_action(%L, ''unlock'', ''lost'', null)', :rmom)) = 'only the person who did not ask can decide on this receipt',
  'another approver is there: no unlocking yourself');
select pg_temp.ok((select count(*) = 1 from money_locks(:fam) where member_id = :mom), 'May is held by her own receipt');
-- She still decides on Ray's, as before.
select pg_temp.ok(pg_temp.try(format('select money_receipt_action(%L, ''accept'', null, null)', :rray)) = 'ok', 'a parent accepts someone else''s receipt as before');

-- Dan leaves the family: May is its only approver now.
select pg_temp.be(:udad);
select remove_member(:dad);
select pg_temp.be(:umom);
select pg_temp.ok(pg_temp.try(format('select money_receipt_action(%L, ''accept'', null, %L)', :rmom, '00000000-0000-0000-0000-0000000870f1/00000000-0000-0000-0000-0000000876e1-1.jpg'))
  = 'only the person who did not ask can decide on this receipt', 'the only approver still can''t accept her own receipt');
select pg_temp.ok(pg_temp.try(format('select money_receipt_action(%L, ''retake'', null, %L)', :rmom, '00000000-0000-0000-0000-0000000870f1/00000000-0000-0000-0000-0000000876e1-1.jpg'))
  = 'only the person who did not ask can decide on this receipt', 'nor ask herself for a new photo');
-- A sibling is no approver while a parent has an account: no deciding for her.
select pg_temp.be(:usib);
select pg_temp.ok(pg_temp.try(format('select money_receipt_action(%L, ''unlock'', null, null)', :rmom)) = 'only a parent or partner can decide on a receipt', 'a sibling can''t unlock her');
-- She unlocks herself: kept with who, when and the note; the lock is gone.
select pg_temp.be(:umom);
select pg_temp.ok(pg_temp.try(format('select money_receipt_action(%L, ''unlock'', ''nobody else can accept it'', null)', :rmom)) = 'ok', 'the only approver unlocks her own receipt');
select pg_temp.ok((select count(*) = 0 from money_locks(:fam) where member_id = :mom), 'she can ask again');
select pg_temp.be(null);
select pg_temp.ok((select receipt_waived_by = :mom and receipt_waived_at is not null and receipt_waive_note = 'nobody else can accept it' and receipt_accepted_at is null
                     from finance_requests where id = :rmom), 'the unlock is on record as hers');

-- The person in recovery standing in as the only approver (nobody else has an account) never unlocks himself.
select pg_temp.be(:ulee);
select pg_temp.ok(pg_temp.try(format('select money_receipt_action(%L, ''unlock'', null, null)', :rlee)) = 'only the person who did not ask can decide on this receipt',
  'the person in recovery can''t unlock himself');
select pg_temp.be(null);
select pg_temp.ok((select receipt_waived_at is null from finance_requests where id = :rlee), 'his receipt is still owed');

/* ---------- 3. Who sent a bill or receipt ---------- */

insert into storage.objects(bucket_id, name, owner) values ('receipts', '00000000-0000-0000-0000-0000000870f1/sent-by-may.jpg', :umom);
select pg_temp.ok(money_file_sender('00000000-0000-0000-0000-0000000870f1/sent-by-may.jpg') = '00000000-0000-0000-0000-0000000870a1', 'the file''s sender is the account that uploaded it');
select pg_temp.ok(money_file_sender('00000000-0000-0000-0000-0000000870f1/no-such-file.jpg') is null, 'no file: no sender');
select pg_temp.ok(not has_function_privilege('anon', 'public.money_file_sender(text)', 'execute')
              and not has_function_privilege('authenticated', 'public.money_file_sender(text)', 'execute')
              and has_function_privilege('service_role', 'public.money_file_sender(text)', 'execute'), 'money_file_sender is the server''s only');

rollback;
