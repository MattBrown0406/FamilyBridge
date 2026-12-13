-- Money proof (20261127000000 + 20261128000000): run after money_proof_before.sql and both migrations. Every check raises on failure
-- (ON_ERROR_STOP), so a clean run prints "money proof sql: ok" last. Sections marked ATTACK are the November 25
-- security review's ways around the rules; each failed on the first version of the migration.
\set ON_ERROR_STOP 1
\set F 'f0000000-0000-0000-0000-000000000001'
\set DANA 'a0000000-0000-0000-0000-000000000001'
\set MIKE 'a0000000-0000-0000-0000-000000000002'
\set JO 'a0000000-0000-0000-0000-000000000003'
\set SAM 'a0000000-0000-0000-0000-000000000004'
create schema if not exists t;
grant usage on schema t to authenticated, service_role;
create or replace function t.expect_error(stmt text, pattern text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    if sqlerrm !~* pattern then raise exception 'expected error ~ "%" but got "%" for: %', pattern, sqlerrm, stmt; end if;
    return;
  end;
  raise exception 'expected error ~ "%" but it worked: %', pattern, stmt;
end $$;
create or replace function t.ok(cond boolean, what text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'check failed: %', what; end if; end $$;
grant execute on all functions in schema t to authenticated, service_role;
create or replace function t.who(u int) returns void language sql as $$
  select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000' || u, true) $$;
grant execute on function t.who(int) to authenticated;
create or replace function t.ins(id text, requester text, cat text, proof text default null) returns text language sql as $$
  select format('insert into public.finance_requests (id, family_id, requester_id, amount, purpose, category, pay_to, proof_path) values (%L, %L, %L, 60, %L, %L, %L, %L)',
                id, 'f0000000-0000-0000-0000-000000000001', requester, 'Test', cat, 'vendor', proof) $$;
grant execute on function t.ins(text, text, text, text) to authenticated;
-- A file "uploaded" to the receipts bucket (as the app's upload would).
create or replace function t.file(p text) returns text language sql as $$
  insert into storage.objects (bucket_id, name) values ('receipts', p) returning name $$;
create or replace function t.receipt(req text, n int, ext text default 'jpg') returns text language sql as $$
  select 'f0000000-0000-0000-0000-000000000001/' || req || '-' || n || '.' || ext $$;
create or replace function t.set_receipt(req text, n int, src text, ext text default 'jpg') returns text language sql as $$
  select format('update public.finance_requests set receipt_path = %L, receipt_source = %L where id = %L', t.receipt(req, n, ext), src, req) $$;
grant execute on function t.receipt(text, int, text), t.set_receipt(text, int, text, text) to authenticated;
\set R1 'b0000000-0000-0000-0000-000000000001'
\set R2 'b0000000-0000-0000-0000-000000000002'
-- Files the tests upload first.
select t.file('f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000002-proof-1700000000000.pdf');
select t.file(t.receipt(r, n, e)) from (values
  ('b0000000-0000-0000-0000-000000000001', 1, 'jpg'), ('b0000000-0000-0000-0000-000000000001', 2, 'jpg'), ('b0000000-0000-0000-0000-000000000001', 4, 'jpg'),
  ('b0000000-0000-0000-0000-000000000002', 2, 'png'), ('b0000000-0000-0000-0000-000000000004', 1, 'png'), ('b0000000-0000-0000-0000-000000000005', 1, 'jpg'),
  ('b0000000-0000-0000-0000-000000000007', 1, 'jpg'), ('b0000000-0000-0000-0000-000000000008', 1, 'jpg')) v(r, n, e);

-- 1) Grandfathered: the request approved before the change owes nothing, and Jordan can ask again.
select t.ok((select not receipt_owed from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000000'), 'old approved request owes no receipt');
begin; set local role authenticated; select t.who(3);
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000003', 'fuel'); end $$;
commit;
select t.ok(public.money_receipt_owing(:'F', :'JO') is null, 'nothing owed yet');
select t.ok((select logged_by = :'JO' from public.finance_requests where id = :'R1'), 'logged_by set by the server');

-- 2) The kinds: an unknown one is refused; a bill kind needs its bill, in this request's own folder, really uploaded.
begin; set local role authenticated; select t.who(3);
select t.expect_error(t.ins('b0000000-0000-0000-0000-000000000009', 'a0000000-0000-0000-0000-000000000003', 'casino'), 'finance_requests_category_check');
select t.expect_error(t.ins('b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000003', 'utility'), 'proof needed');
select t.expect_error(t.ins('b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000003', 'utility', 'f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000001-proof-1.pdf'), 'own receipts folder');
select t.expect_error(t.ins('b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000003', 'utility', 'https://example.com/bill.pdf'), 'own receipts folder');
-- ATTACK (path without a file): a bill path that names no uploaded file.
select t.expect_error(t.ins('b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000003', 'utility', 'f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000002-proof-99.pdf'), 'proof needed');
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000003', 'utility', 'f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000002-proof-1700000000000.pdf'); end $$;
-- The bill is fixed once sent; the server-only columns can't be written by the app.
update public.finance_requests set proof_path = null, proof_check = '{"verdict":"looks_ok"}', receipt_owed = true, logged_by = null,
  receipt_checks = '[{"verdict":"looks_ok"}]' where id = :'R2';
commit;
select t.ok((select proof_path is not null and proof_check is null and not receipt_owed and logged_by = :'JO' and receipt_checks = '[]'::jsonb
             from public.finance_requests where id = :'R2'), 'proof fixed, server columns kept');

-- 3) Approved from now on: a receipt is owed, and Jordan (or a parent for him) can't ask again until it's accepted.
begin; set local role authenticated; select t.who(1);
update public.finance_requests set votes = jsonb_build_object('a0000000-0000-0000-0000-000000000001', 'yes') where id = :'R1';
-- While R1's receipt is owed, R2 can't be approved (section 5); for the tests below it was approved just before.
commit;
alter table public.finance_requests disable trigger guard_finance_request;
update public.finance_requests set status = 'approved', decided_at = now() + interval '1 minute', receipt_owed = true,
  votes = jsonb_build_object('a0000000-0000-0000-0000-000000000001', 'yes') where id = :'R2';
alter table public.finance_requests enable trigger guard_finance_request;
select t.ok((select bool_and(receipt_owed and status = 'approved') from public.finance_requests where id in (:'R1', :'R2')), 'approved requests owe a receipt');
begin; set local role authenticated; select t.who(3);
select t.expect_error(t.ins('b0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000003', 'food'), 'receipt owed');
-- ATTACK (lock bypass): Jordan adds a member with no account and logs a request in its name.
insert into public.family_members (id, family_id, user_id, name, role, status)
  values ('a0000000-0000-0000-0000-000000000009', 'f0000000-0000-0000-0000-000000000001', null, 'Grandpa', 'grandparent', 'active');
select t.expect_error(t.ins('b0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000009', 'food'), 'receipt owed');
commit;
begin; set local role authenticated; select t.who(1);
select t.expect_error(t.ins('b0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000003', 'food'), 'receipt owed');
commit;

-- 4) Jordan can't let himself off: confirmed, accepted, unlocked, checked, history are all kept; the action is refused.
begin; set local role authenticated; select t.who(3);
update public.finance_requests set receipt_confirmed = true, receipt_accepted_at = now(), receipt_accepted_by = 'a0000000-0000-0000-0000-000000000003',
  receipt_waived_at = now(), receipt_check = '{"verdict":"looks_ok"}', receipt_owed = false where id = :'R1';
select t.expect_error($$select public.money_receipt_action('b0000000-0000-0000-0000-000000000001', 'accept')$$, 'only a parent or partner');
select t.expect_error($$select public.money_receipt_action('b0000000-0000-0000-0000-000000000001', 'unlock')$$, 'only a parent or partner');
select t.expect_error($$select public.record_money_check('b0000000-0000-0000-0000-000000000001', 'receipt', 'x', '{"verdict":"looks_ok"}')$$, 'permission denied');
select t.expect_error($$select public.take_money_check('f0000000-0000-0000-0000-000000000001', null, 99)$$, 'permission denied');
select t.expect_error($$select * from public.money_proof_files$$, 'permission denied');
commit;
select t.ok((select not receipt_confirmed and receipt_accepted_at is null and receipt_waived_at is null and receipt_check is null and receipt_owed
             from public.finance_requests where id = :'R1'), 'Jordan''s self-release was kept out');
begin; set local role authenticated; select t.who(4);
select t.expect_error($$select public.money_receipt_action('b0000000-0000-0000-0000-000000000001', 'unlock')$$, 'only a parent or partner');
select t.expect_error(t.set_receipt('b0000000-0000-0000-0000-000000000001', 1, 'camera'), 'only the person who asked');
commit;

-- 5) ATTACK (approve past the lock): a yes vote on another request of someone who owes a receipt is refused; no is fine.
alter table public.finance_requests disable trigger guard_finance_request;
insert into public.finance_requests (id, family_id, requester_id, amount, purpose, category, pay_to, logged_by)
  values ('b0000000-0000-0000-0000-000000000006', :'F', :'JO', 80, 'Filed before the lock', 'food', 'vendor', :'JO');
alter table public.finance_requests enable trigger guard_finance_request;
begin; set local role authenticated; select t.who(1);
select t.expect_error($$update public.finance_requests set votes = '{"a0000000-0000-0000-0000-000000000001":"yes"}' where id = 'b0000000-0000-0000-0000-000000000006'$$, 'receipt still owed');
update public.finance_requests set votes = '{"a0000000-0000-0000-0000-000000000001":"no"}' where id = 'b0000000-0000-0000-0000-000000000006';
commit;
select t.ok((select votes ->> 'a0000000-0000-0000-0000-000000000001' = 'no' from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000006'), 'a no still counts');

-- 6) Fuel is an in-person purchase: the receipt is a camera photo (.jpg, source camera), never from the library or a file.
begin; set local role authenticated; select t.who(3);
select t.expect_error(t.set_receipt('b0000000-0000-0000-0000-000000000001', 1, 'library'), 'taken with the camera');
select t.expect_error(t.set_receipt('b0000000-0000-0000-0000-000000000001', 1, 'camera', 'png'), 'own receipts folder');
-- ATTACK (path without a file): a receipt path that names no uploaded file.
select t.expect_error(t.set_receipt('b0000000-0000-0000-0000-000000000001', 9, 'camera'), 'own receipts folder');
do $$ begin execute t.set_receipt('b0000000-0000-0000-0000-000000000001', 1, 'camera'); end $$;
-- The utility bill's receipt may be a screenshot or a PDF (paid from the phone).
do $$ begin execute t.set_receipt('b0000000-0000-0000-0000-000000000002', 2, 'library', 'png'); end $$;
-- A receipt once sent isn't taken away.
update public.finance_requests set receipt_path = null where id = :'R1';
commit;
select t.ok((select receipt_path like '%-1.jpg' and receipt_source = 'camera' from public.finance_requests where id = :'R1'), 'camera receipt saved and kept');
select t.ok((select receipt_source = 'library' from public.finance_requests where id = :'R2'), 'bill receipt screenshot saved');
select t.ok(public.money_receipt_owing(:'F', :'JO') is not null, 'an unchecked receipt still locks');

-- 7) The AI's verdict (service role only). Needs a look: still locked.
begin; set local role service_role;
select t.ok(public.take_money_check(:'F', :'R1', 2), 'first check taken');
select t.ok(public.take_money_check(:'F', :'R1', 2), 'second check taken');
select t.ok(not public.take_money_check(:'F', :'R1', 2), 'the daily cap holds');
select t.ok(not public.record_money_check(:'R1', 'receipt', t.receipt('b0000000-0000-0000-0000-000000000001', 0), '{"verdict":"looks_ok"}'), 'a stale file''s verdict is not saved');
select t.ok(public.record_money_check(:'R1', 'receipt', t.receipt('b0000000-0000-0000-0000-000000000001', 1), '{"verdict":"needs_review","reasons":["amount_higher"]}'), 'verdict saved');
commit;
select t.ok(public.money_receipt_owing(:'F', :'JO') is not null, 'needs a look: still locked');
-- ATTACK (flag erasure): Jordan swaps in a new photo to clear the flag. Refused until a parent asks for a new one.
begin; set local role authenticated; select t.who(3);
select t.expect_error(t.set_receipt('b0000000-0000-0000-0000-000000000001', 2, 'camera'), 'already sent');
commit;
select t.ok((select receipt_check ->> 'verdict' = 'needs_review' from public.finance_requests where id = :'R1'), 'the flag stays');
-- A parent asks for a new photo; a path with no file doesn't clear that ask.
begin; set local role authenticated; select t.who(1);
select public.money_receipt_action(:'R1', 'retake', null, t.receipt('b0000000-0000-0000-0000-000000000001', 1));
commit;
begin; set local role authenticated; select t.who(3);
select t.expect_error(t.set_receipt('b0000000-0000-0000-0000-000000000001', 3, 'camera'), 'own receipts folder');
commit;
select t.ok((select receipt_retake_at is not null from public.finance_requests where id = :'R1'), 'ask for a new photo kept');
begin; set local role authenticated; select t.who(3);
do $$ begin execute t.set_receipt('b0000000-0000-0000-0000-000000000001', 2, 'camera'); end $$;
commit;
select t.ok((select receipt_retake_at is null and receipt_check is null from public.finance_requests where id = :'R1'), 'new photo: ask cleared, check cleared');
-- ATTACK (flag erasure, auto-accept after a flag): the new photo comes back clean, but a flagged receipt needs a parent.
begin; set local role service_role;
select public.record_money_check(:'R1', 'receipt', t.receipt('b0000000-0000-0000-0000-000000000001', 2), '{"verdict":"looks_ok","reasons":[]}');
commit;
select t.ok(public.money_receipt_owing(:'F', :'JO') = :'R1', 'ever flagged: only a parent clears it');
select t.ok((select jsonb_array_length(receipt_checks) = 2 and receipt_checks -> 0 ->> 'verdict' = 'needs_review' from public.finance_requests where id = :'R1'), 'check history kept');
begin; set local role authenticated; select t.who(2);
select public.money_receipt_action(:'R1', 'accept', null, t.receipt('b0000000-0000-0000-0000-000000000001', 2));
commit;
-- ATTACK (AI advice on a screenshot): looks OK to the AI, but a screenshot or PDF needs a parent; so does "not checked".
begin; set local role service_role;
select public.record_money_check(:'R2', 'receipt', t.receipt('b0000000-0000-0000-0000-000000000002', 2, 'png'), '{"verdict":"looks_ok","reasons":[]}');
commit;
select t.ok(public.money_receipt_owing(:'F', :'JO') = :'R2', 'a screenshot that looks OK still waits for a parent');
begin; set local role service_role;
select public.record_money_check(:'R2', 'receipt', t.receipt('b0000000-0000-0000-0000-000000000002', 2, 'png'), '{"verdict":"not_checked","reasons":["no_consent"]}');
commit;
begin; set local role authenticated; select t.who(2);
select public.money_receipt_action(:'R2', 'accept', null, t.receipt('b0000000-0000-0000-0000-000000000002', 2, 'png'));
commit;
select t.ok((select receipt_accepted_by = :'MIKE' and receipt_accepted_at is not null and receipt_confirmed from public.finance_requests where id = :'R2'), 'accepted by Mike, with when');
select t.ok(public.money_receipt_owing(:'F', :'JO') is null, 'accepted: unlocked');
-- A fresh live camera photo the AI finds nothing in clears the lock by itself; one from an older app (no source) doesn't.
begin; set local role authenticated; select t.who(3);
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000007', 'a0000000-0000-0000-0000-000000000003', 'food'); end $$;
select t.who(1);
update public.finance_requests set votes = jsonb_build_object('a0000000-0000-0000-0000-000000000001', 'yes') where id = 'b0000000-0000-0000-0000-000000000007';
select t.who(3);
do $$ begin execute t.set_receipt('b0000000-0000-0000-0000-000000000007', 1, null); end $$;
commit;
begin; set local role service_role;
select public.record_money_check('b0000000-0000-0000-0000-000000000007', 'receipt', t.receipt('b0000000-0000-0000-0000-000000000007', 1), '{"verdict":"looks_ok","reasons":[]}');
commit;
select t.ok(public.money_receipt_owing(:'F', :'JO') is not null, 'an older app''s receipt (no source) needs a parent');
begin; set local role authenticated; select t.who(1);
select public.money_receipt_action('b0000000-0000-0000-0000-000000000007', 'accept', null, t.receipt('b0000000-0000-0000-0000-000000000007', 1));
select t.who(3);
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000008', 'a0000000-0000-0000-0000-000000000003', 'food'); end $$;
select t.who(1);
update public.finance_requests set votes = jsonb_build_object('a0000000-0000-0000-0000-000000000001', 'yes') where id = 'b0000000-0000-0000-0000-000000000008';
select t.who(3);
do $$ begin execute t.set_receipt('b0000000-0000-0000-0000-000000000008', 1, 'camera'); end $$;
commit;
begin; set local role service_role;
select public.record_money_check('b0000000-0000-0000-0000-000000000008', 'receipt', t.receipt('b0000000-0000-0000-0000-000000000008', 1), '{"verdict":"looks_ok","reasons":[]}');
commit;
select t.ok(public.money_receipt_owing(:'F', :'JO') is null, 'a live camera photo that looks OK clears the lock');

-- 8) Unlock (receipt lost): a parent, with a note; recorded with who and when. An accepted receipt isn't replaced.
begin; set local role authenticated; select t.who(3);
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000003', 'food'); end $$;
select t.who(1);
update public.finance_requests set votes = jsonb_build_object('a0000000-0000-0000-0000-000000000001', 'yes') where id = 'b0000000-0000-0000-0000-000000000003';
select public.money_receipt_action('b0000000-0000-0000-0000-000000000003', 'unlock', 'Lost at the store');
commit;
select t.ok((select receipt_waived_by = :'DANA' and receipt_waive_note = 'Lost at the store' from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000003'), 'unlock recorded');
select t.ok(public.money_receipt_owing(:'F', :'JO') is null, 'unlocked');
begin; set local role authenticated; select t.who(3);
select t.expect_error(t.set_receipt('b0000000-0000-0000-0000-000000000001', 4, 'camera'), 'already accepted');
-- No receipt on a pending request.
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000010', 'a0000000-0000-0000-0000-000000000003', 'food'); end $$;
select t.expect_error($$update public.finance_requests set receipt_path = 'f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000010-1.jpg', receipt_source = 'camera' where id = 'b0000000-0000-0000-0000-000000000010'$$, 'own receipts folder|once the request is approved');
commit;
-- A request Jordan logged for Grandpa (no account) while not locked shows who logged it; while it owes, Jordan is locked.
begin; set local role authenticated; select t.who(3);
delete from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000010';
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000011', 'a0000000-0000-0000-0000-000000000009', 'food'); end $$;
select t.who(1);
update public.finance_requests set votes = jsonb_build_object('a0000000-0000-0000-0000-000000000001', 'yes') where id = 'b0000000-0000-0000-0000-000000000011';
select t.who(3);
select t.expect_error(t.ins('b0000000-0000-0000-0000-000000000012', 'a0000000-0000-0000-0000-000000000003', 'food'), 'receipt owed');
commit;
select t.ok((select logged_by = :'JO' and requester_id = 'a0000000-0000-0000-0000-000000000009' from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000011'), 'logged by Jordan for Grandpa');
begin; set local role authenticated; select t.who(1);
select public.money_receipt_action('b0000000-0000-0000-0000-000000000011', 'unlock');
commit;

-- 9) The family's switches: "Receipt required" off at approval owes nothing; turned off later, it lifts the lock.
--    "Proof required for bills" off: a bill kind goes without one. Who changed the rules is kept.
begin; set local role authenticated; select t.who(2);
update public.families set finance_rules = finance_rules || '{"requireReceipt":false,"proofForBills":false}' where id = :'F';
commit;
select t.ok((select finance_rules_changed_by = :'MIKE' and finance_rules_changed_at is not null from public.families where id = :'F'), 'rules change recorded');
begin; set local role authenticated; select t.who(3);
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000003', 'rent'); end $$;
select t.who(1);
update public.finance_requests set votes = jsonb_build_object('a0000000-0000-0000-0000-000000000001', 'yes') where id = 'b0000000-0000-0000-0000-000000000004';
commit;
select t.ok((select status = 'approved' and not receipt_owed from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000004'), 'rule off at approval: nothing owed');
update public.families set finance_rules = finance_rules || '{"requireReceipt":true,"proofForBills":true}' where id = :'F';

-- 10) A parent's own request: the other parent approves; she can't accept her own receipt, unlock herself, or
--     (ATTACK) turn "Receipt required" off to lift her own lock.
begin; set local role authenticated; select t.who(1);
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'fuel'); end $$;
commit;
begin; set local role authenticated; select t.who(2);
update public.finance_requests set votes = jsonb_build_object('a0000000-0000-0000-0000-000000000002', 'yes') where id = 'b0000000-0000-0000-0000-000000000005';
commit;
begin; set local role authenticated; select t.who(1);
select t.expect_error($$select public.money_receipt_action('b0000000-0000-0000-0000-000000000005', 'accept')$$, 'did not ask');
select t.expect_error($$select public.money_receipt_action('b0000000-0000-0000-0000-000000000005', 'unlock')$$, 'did not ask');
select t.expect_error(t.ins('b0000000-0000-0000-0000-000000000013', 'a0000000-0000-0000-0000-000000000001', 'food'), 'receipt owed');
select t.expect_error($$update public.families set finance_rules = finance_rules || '{"requireReceipt":false}' where id = 'f0000000-0000-0000-0000-000000000001'$$, 'still owe a receipt');
-- She can send her receipt, but not swap it afterwards (no exemption for the one who asked, parent or not).
do $$ begin execute t.set_receipt('b0000000-0000-0000-0000-000000000005', 1, 'camera'); end $$;
select t.expect_error(format('update public.finance_requests set receipt_path = %L, receipt_source = %L where id = %L', t.file('f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000005-2.jpg'), 'camera', 'b0000000-0000-0000-0000-000000000005'), 'already sent');
commit;
-- Mike (who didn't ask) may turn it off; the lock lifts.
begin; set local role authenticated; select t.who(2);
update public.families set finance_rules = finance_rules || '{"requireReceipt":false}' where id = :'F';
commit;
select t.ok(public.money_receipt_owing(:'F', :'DANA') is null, 'rule turned off by another parent: lock lifted');

-- 11) The kinds' list in SQL matches the app's (also checked from the TS list in tests/money-proof.test.ts).
select t.ok((select array_agg(c order by c) from unnest(array['utility','rent','phone','medical','legal','fuel','food','transport','other']) c where public.money_bill_proof(c))
            = array['legal','medical','phone','rent','utility'], 'bill kinds');


-- 12) Second security review (November 25). Each ATTACK failed on the previous version of the migration.
update public.families set finance_rules = finance_rules || '{"requireReceipt":true,"approvalsNeeded":2}' where id = :'F';
-- ATTACK (T1): deleting an approved request whose receipt is owed lifts the lock with no record. Refused for everyone.
select t.ok(public.money_receipt_owing(:'F', :'DANA') = 'b0000000-0000-0000-0000-000000000005', 'Dana owes her fuel receipt again');
begin; set local role authenticated; select t.who(1);
select t.expect_error($$delete from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000005'$$, 'still owed on this request');
select t.who(2);
select t.expect_error($$delete from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000005'$$, 'still owed on this request');
commit;
-- ATTACK (T2, T4): requests filed while unlocked (one for Grandpa, logged by Jordan), with a yes already cast, then
-- Jordan owes: no new yes, and no approval by a recount either (fewer approvals needed).
begin; set local role authenticated; select t.who(3);
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000020', 'a0000000-0000-0000-0000-000000000009', 'food'); end $$;
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000021', 'a0000000-0000-0000-0000-000000000003', 'fuel'); end $$;
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000022', 'a0000000-0000-0000-0000-000000000003', 'food'); end $$;
select t.who(1);
update public.finance_requests set votes = jsonb_build_object('a0000000-0000-0000-0000-000000000001', 'yes')
 where id in ('b0000000-0000-0000-0000-000000000020', 'b0000000-0000-0000-0000-000000000021', 'b0000000-0000-0000-0000-000000000022');
select t.who(2);
update public.finance_requests set votes = jsonb_build_object('a0000000-0000-0000-0000-000000000002', 'yes') where id = 'b0000000-0000-0000-0000-000000000021';
commit;
select t.ok(public.money_receipt_owing(:'F', :'JO') = 'b0000000-0000-0000-0000-000000000021', 'Jordan owes the fuel receipt');
begin; set local role authenticated; select t.who(2);
select t.expect_error($$update public.finance_requests set votes = '{"a0000000-0000-0000-0000-000000000002":"yes"}' where id = 'b0000000-0000-0000-0000-000000000020'$$, 'receipt still owed');
select t.expect_error($$update public.finance_requests set votes = '{"a0000000-0000-0000-0000-000000000002":"yes"}' where id = 'b0000000-0000-0000-0000-000000000022'$$, 'receipt still owed');
update public.families set finance_rules = finance_rules || '{"approvalsNeeded":1}' where id = 'f0000000-0000-0000-0000-000000000001';
commit;
select t.ok((select bool_and(status = 'pending') from public.finance_requests where id in ('b0000000-0000-0000-0000-000000000020', 'b0000000-0000-0000-0000-000000000022')), 'a recount doesn''t approve past the lock');
-- (b) A parent accepts or asks for a new photo of the receipt they saw, not one that arrived meanwhile.
begin; set local role authenticated; select t.who(2);
select t.expect_error($$select public.money_receipt_action('b0000000-0000-0000-0000-000000000005', 'accept', null, 'f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000005-9.jpg')$$, 'new photo arrived');
select t.expect_error($$select public.money_receipt_action('b0000000-0000-0000-0000-000000000005', 'accept')$$, 'new photo arrived');
commit;
-- (c) notify's stamp: each receipt file pushes once, and once more when it needs a parent; a refusal's "not checked"
--     never overwrites a real check.
begin; set local role service_role;
select t.ok(public.claim_receipt_push('b0000000-0000-0000-0000-000000000005', t.receipt('b0000000-0000-0000-0000-000000000005', 1), false), 'first push');
select t.ok(not public.claim_receipt_push('b0000000-0000-0000-0000-000000000005', t.receipt('b0000000-0000-0000-0000-000000000005', 1), false), 'no second push');
select t.ok(public.claim_receipt_push('b0000000-0000-0000-0000-000000000005', t.receipt('b0000000-0000-0000-0000-000000000005', 1), true), 'one "needs you" push');
select t.ok(not public.claim_receipt_push('b0000000-0000-0000-0000-000000000005', t.receipt('b0000000-0000-0000-0000-000000000005', 1), true), 'only one');
select t.ok(not public.record_money_check('b0000000-0000-0000-0000-000000000008', 'receipt', t.receipt('b0000000-0000-0000-0000-000000000008', 1), '{"verdict":"not_checked","reasons":["ai_unavailable"]}', true), 'kept the real check');
commit;
select t.ok((select receipt_check ->> 'verdict' = 'looks_ok' from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000008'), 'real check still there');
begin; set local role authenticated; select t.who(1);
update public.finance_requests set receipt_notified_path = null, receipt_review_notified_path = null where id = 'b0000000-0000-0000-0000-000000000005';
commit;
select t.ok((select receipt_notified_path is not null and receipt_review_notified_path is not null from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000005'), 'the stamps are the server''s');
-- ATTACK (T5): Jordan leaves and joins again: a fresh member row, but the lock follows him.
update public.families set invite_code = 'MONEY1' where id = :'F';
begin; set local role authenticated; select t.who(3);
select public.remove_member(:'JO');
select public.join_family('MONEY1', 'Jordan', 'recovery', 'son');
commit;
begin; set local role authenticated; select t.who(1);
select t.ok((select count(*) = 1 and bool_and(request_id = 'b0000000-0000-0000-0000-000000000021') from public.money_owed_by_joining('f0000000-0000-0000-0000-000000000001')), 'the approval card shows what he still owes');
commit;
begin; set local role authenticated; select t.who(1);
select public.approve_member((select id from public.family_members where user_id = '00000000-0000-0000-0000-000000000003'), true);
select t.who(3);
select t.expect_error(format('insert into public.finance_requests (id, family_id, requester_id, amount, purpose, category, pay_to) values (%L, %L, %L, 50, %L, %L, %L)',
  'b0000000-0000-0000-0000-000000000023', 'f0000000-0000-0000-0000-000000000001', (select id from public.family_members where user_id = '00000000-0000-0000-0000-000000000003'), 'After rejoining', 'food', 'vendor'), 'receipt owed');
commit;
select t.ok((select count(*) = 0 from public.money_owed_by_joining('f0000000-0000-0000-0000-000000000001')), 'nothing pending now');


-- 13) Third security review (November 25). Each ATTACK failed on the previous version of the migration.
-- ATTACK (p3): Jordan's new member row owes; a request his old row filed before leaving can't be approved.
begin; set local role authenticated; select t.who(1);
select public.money_receipt_action('b0000000-0000-0000-0000-000000000021', 'unlock');
select t.who(3);
do $$ begin execute format('insert into public.finance_requests (id, family_id, requester_id, amount, purpose, category, pay_to) values (%L, %L, %L, 40, %L, %L, %L)',
  'b0000000-0000-0000-0000-000000000024', 'f0000000-0000-0000-0000-000000000001', (select id from public.family_members where user_id = '00000000-0000-0000-0000-000000000003'), 'Gas', 'fuel', 'vendor'); end $$;
select t.who(1);
update public.finance_requests set votes = jsonb_build_object('a0000000-0000-0000-0000-000000000001', 'yes') where id = 'b0000000-0000-0000-0000-000000000024';
select t.who(2);
select t.expect_error($$update public.finance_requests set votes = '{"a0000000-0000-0000-0000-000000000002":"yes"}' where id = 'b0000000-0000-0000-0000-000000000022'$$, 'receipt still owed');
commit;
-- ATTACK (p2 — a parent's own request held by a receipt she logged for Grandpa): not held.
begin; set local role authenticated; select t.who(2);
select public.money_receipt_action('b0000000-0000-0000-0000-000000000005', 'accept', null, t.receipt('b0000000-0000-0000-0000-000000000005', 1));
select t.who(1);
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000025', 'a0000000-0000-0000-0000-000000000009', 'food'); end $$;
select t.who(2);
update public.finance_requests set votes = jsonb_build_object('a0000000-0000-0000-0000-000000000002', 'yes') where id = 'b0000000-0000-0000-0000-000000000025';
select t.who(1);
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000026', 'a0000000-0000-0000-0000-000000000001', 'food'); end $$;
select t.who(2);
update public.finance_requests set votes = jsonb_build_object('a0000000-0000-0000-0000-000000000002', 'yes') where id = 'b0000000-0000-0000-0000-000000000026';
commit;
select t.ok((select status = 'approved' from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000026'), 'a parent''s own request isn''t held by what she logged for Grandpa');
-- ATTACK (p1): Sam leaves and joins again as a parent: still the same person. He can't vote on his own old request,
-- nor (once a receipt of his is owed) unlock or accept it himself.
begin; set local role authenticated; select t.who(4);
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000027', 'a0000000-0000-0000-0000-000000000004', 'fuel'); end $$;
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000028', 'a0000000-0000-0000-0000-000000000004', 'food'); end $$;
commit;
update public.families set invite_code = 'MONEY2' where id = :'F';
begin; set local role authenticated; select t.who(4);
select public.remove_member(:'SAM');
select public.join_family('MONEY2', 'Sam', 'parent', 'brother');
select t.who(1);
select public.approve_member((select id from public.family_members where user_id = '00000000-0000-0000-0000-000000000004'), true);
commit;
begin; set local role authenticated; select t.who(4);
select t.expect_error(format('update public.finance_requests set votes = %L where id = %L',
  jsonb_build_object((select id from public.family_members where user_id = '00000000-0000-0000-0000-000000000004'), 'yes'), 'b0000000-0000-0000-0000-000000000028'), 'your own request');
commit;
begin; set local role authenticated; select t.who(2);
update public.finance_requests set votes = jsonb_build_object('a0000000-0000-0000-0000-000000000002', 'yes') where id = 'b0000000-0000-0000-0000-000000000027';
commit;
select t.ok((select status = 'approved' and receipt_owed from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000027'), 'Sam''s old request owes a receipt');
begin; set local role authenticated; select t.who(4);
select t.expect_error($$select public.money_receipt_action('b0000000-0000-0000-0000-000000000027', 'unlock', 'lost it')$$, 'did not ask');
commit;
begin; set local role authenticated; select t.who(4);
select t.expect_error($$select public.money_receipt_action('b0000000-0000-0000-0000-000000000027', 'accept')$$, 'did not ask');
commit;
select t.ok((select receipt_waived_at is null and receipt_accepted_at is null from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000027'), 'Sam''s debt still stands');


-- 14) Final audit (November 26, 20261128000000_money_final.sql). Each failed before that migration.
select t.file(t.receipt(r, n, e)) from (values
  ('b0000000-0000-0000-0000-000000000024', 1, 'png'), ('b0000000-0000-0000-0000-000000000024', 2, 'jpg'),
  ('b0000000-0000-0000-0000-000000000027', 1, 'jpg'), ('b0000000-0000-0000-0000-000000000027', 2, 'jpg')) v(r, n, e);
-- From a browser, an in-person purchase's receipt is a 'web_photo' (a PNG too); it never clears the lock by itself.
begin; set local role authenticated; select t.who(3);
select t.expect_error(t.set_receipt('b0000000-0000-0000-0000-000000000024', 2, 'library'), 'taken with the camera');
do $$ begin execute t.set_receipt('b0000000-0000-0000-0000-000000000024', 1, 'web_photo', 'png'); end $$;
commit;
begin; set local role service_role;
select public.record_money_check('b0000000-0000-0000-0000-000000000024', 'receipt', t.receipt('b0000000-0000-0000-0000-000000000024', 1, 'png'), '{"verdict":"looks_ok","reasons":[]}');
commit;
select t.ok(public.money_receipt_owing(:'F', (select id from public.family_members where user_id = '00000000-0000-0000-0000-000000000003')) = 'b0000000-0000-0000-0000-000000000024', 'a browser photo that looks OK still needs a parent');
-- Someone who left is not a member with no account: Jordan can't send Sam's receipt, and a parent's clean camera photo
-- of it doesn't clear it without a parent accepting.
begin; set local role authenticated; select t.who(2);
do $$ begin execute t.set_receipt('b0000000-0000-0000-0000-000000000027', 1, 'camera'); end $$;
commit;
begin; set local role service_role;
select public.record_money_check('b0000000-0000-0000-0000-000000000027', 'receipt', t.receipt('b0000000-0000-0000-0000-000000000027', 1), '{"verdict":"looks_ok","reasons":[]}');
commit;
select t.ok(public.money_receipt_owing(:'F', :'SAM') = 'b0000000-0000-0000-0000-000000000027', 'a receipt owed on a left row needs a parent');
begin; set local role authenticated; select t.who(3);
select t.expect_error(t.set_receipt('b0000000-0000-0000-0000-000000000027', 2, 'camera'), 'only the person who asked');
commit;

-- This disposable database has only synthetic receipt metadata. Scope cleanup to this transaction.
begin;
set local storage.allow_delete_query = 'true';
delete from storage.objects where bucket_id = 'receipts' and name like 'f0000000-0000-0000-0000-000000000001/%';
delete from public.families where id = :'F';
delete from auth.users where id::text like '00000000-0000-0000-0000-00000000000%';
drop schema t cascade;
commit;
select 'money proof sql: ok';
