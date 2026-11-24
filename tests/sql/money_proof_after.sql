-- Money proof (20261127000000): run after money_proof_before.sql and the migration. Every check raises on failure
-- (ON_ERROR_STOP), so a clean run prints "money proof sql: ok" last.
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
-- Who is acting.
create or replace function t.who(u int) returns void language sql as $$
  select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000' || u, true) $$;
grant execute on function t.who(int) to authenticated;
create or replace function t.ins(id text, requester text, cat text, proof text default null) returns text language sql as $$
  select format('insert into public.finance_requests (id, family_id, requester_id, amount, purpose, category, pay_to, proof_path) values (%L, %L, %L, 60, %L, %L, %L, %L)',
                id, 'f0000000-0000-0000-0000-000000000001', requester, 'Test', cat, 'vendor', proof) $$;
grant execute on function t.ins(text, text, text, text) to authenticated;

-- 1) Grandfathered: the request approved before the change owes nothing, and Jordan can ask again.
select t.ok((select not receipt_owed from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000000'), 'old approved request owes no receipt');
begin; set local role authenticated; select t.who(3);
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000003', 'fuel'); end $$;
commit;
select t.ok(public.money_receipt_owing(:'F', :'JO') is null, 'nothing owed yet');

-- 2) The kinds: an unknown one is refused; a bill kind needs its bill, in this request's own folder.
begin; set local role authenticated; select t.who(3);
select t.expect_error(t.ins('b0000000-0000-0000-0000-000000000009', 'a0000000-0000-0000-0000-000000000003', 'casino'), 'finance_requests_category_check');
select t.expect_error(t.ins('b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000003', 'utility'), 'proof needed');
select t.expect_error(t.ins('b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000003', 'utility', 'f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000001-proof-1.pdf'), 'own receipts folder');
select t.expect_error(t.ins('b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000003', 'utility', 'https://example.com/bill.pdf'), 'own receipts folder');
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000003', 'utility', 'f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000002-proof-1700000000000.pdf'); end $$;
-- The bill is fixed once sent; the server-only columns can't be written by the app.
update public.finance_requests set proof_path = null, proof_check = '{"verdict":"looks_ok"}', receipt_owed = true where id = 'b0000000-0000-0000-0000-000000000002';
commit;
select t.ok((select proof_path is not null and proof_check is null and not receipt_owed from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000002'), 'proof fixed, server columns kept');

-- 3) Approved from now on: a receipt is owed, and Jordan (or a parent for him) can't ask again until it's accepted.
begin; set local role authenticated; select t.who(1);
update public.finance_requests set votes = jsonb_build_object('a0000000-0000-0000-0000-000000000001', 'yes') where id in ('b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002');
commit;
select t.ok((select bool_and(receipt_owed and status = 'approved') from public.finance_requests where id in ('b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002')), 'approved requests owe a receipt');
select t.ok(public.money_receipt_owing(:'F', :'JO') is not null, 'Jordan owes a receipt');
begin; set local role authenticated; select t.who(3);
select t.expect_error(t.ins('b0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000003', 'food'), 'receipt owed');
commit;
begin; set local role authenticated; select t.who(1);
select t.expect_error(t.ins('b0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000003', 'food'), 'receipt owed');
commit;

-- 4) Jordan can't let himself off: confirmed, accepted, unlocked, checked are all kept; the action is refused.
begin; set local role authenticated; select t.who(3);
update public.finance_requests set receipt_confirmed = true, receipt_accepted_at = now(), receipt_accepted_by = 'a0000000-0000-0000-0000-000000000003',
  receipt_waived_at = now(), receipt_check = '{"verdict":"looks_ok"}', receipt_owed = false where id = 'b0000000-0000-0000-0000-000000000001';
select t.expect_error($$select public.money_receipt_action('b0000000-0000-0000-0000-000000000001', 'accept')$$, 'only a parent or partner');
select t.expect_error($$select public.money_receipt_action('b0000000-0000-0000-0000-000000000001', 'unlock')$$, 'only a parent or partner');
select t.expect_error($$select public.record_money_check('b0000000-0000-0000-0000-000000000001', 'receipt', 'x', '{"verdict":"looks_ok"}')$$, 'permission denied');
select t.expect_error($$select public.take_money_check('f0000000-0000-0000-0000-000000000001', null, 99)$$, 'permission denied');
select t.expect_error($$select * from public.money_proof_files$$, 'permission denied');
commit;
select t.ok((select not receipt_confirmed and receipt_accepted_at is null and receipt_waived_at is null and receipt_check is null and receipt_owed
             from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000001'), 'Jordan''s self-release was kept out');
-- Sam (a sibling, not an approver) can't decide either, nor send Jordan's receipt.
begin; set local role authenticated; select t.who(4);
select t.expect_error($$select public.money_receipt_action('b0000000-0000-0000-0000-000000000001', 'unlock')$$, 'only a parent or partner');
select t.expect_error($$update public.finance_requests set receipt_path = 'f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000001-1.jpg', receipt_source = 'camera' where id = 'b0000000-0000-0000-0000-000000000001'$$, 'only the person who asked');
commit;

-- 5) Fuel is an in-person purchase: the receipt is a camera photo (.jpg, source camera), never from the library or a file.
begin; set local role authenticated; select t.who(3);
select t.expect_error($$update public.finance_requests set receipt_path = 'f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000001-1.jpg', receipt_source = 'library' where id = 'b0000000-0000-0000-0000-000000000001'$$, 'taken with the camera');
select t.expect_error($$update public.finance_requests set receipt_path = 'f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000001-1.png', receipt_source = 'camera' where id = 'b0000000-0000-0000-0000-000000000001'$$, 'own receipts folder');
update public.finance_requests set receipt_path = 'f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000001-1.jpg', receipt_source = 'camera' where id = 'b0000000-0000-0000-0000-000000000001';
-- The utility bill's receipt may be a screenshot or a PDF (paid from the phone).
update public.finance_requests set receipt_path = 'f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000002-2.png', receipt_source = 'library' where id = 'b0000000-0000-0000-0000-000000000002';
-- A receipt once sent isn't taken away.
update public.finance_requests set receipt_path = null where id = 'b0000000-0000-0000-0000-000000000001';
commit;
select t.ok((select receipt_path like '%-1.jpg' and receipt_source = 'camera' from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000001'), 'camera receipt saved and kept');
select t.ok((select receipt_source = 'library' from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000002'), 'bill receipt screenshot saved');
-- A receipt sent, but not checked yet: still owed.
select t.ok(public.money_receipt_owing(:'F', :'JO') is not null, 'an unchecked receipt still locks');

-- 6) The AI's verdict (service role only). Needs a look: still locked. Looks OK, for the file there now: unlocked.
begin; set local role service_role;
select t.ok(public.take_money_check(:'F', 'b0000000-0000-0000-0000-000000000001', 2), 'first check taken');
select t.ok(public.take_money_check(:'F', 'b0000000-0000-0000-0000-000000000001', 2), 'second check taken');
select t.ok(not public.take_money_check(:'F', 'b0000000-0000-0000-0000-000000000001', 2), 'the daily cap holds');
select t.ok(not public.record_money_check('b0000000-0000-0000-0000-000000000001', 'receipt', 'f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000001-0.jpg', '{"verdict":"looks_ok"}'), 'a stale file''s verdict is not saved');
select t.ok(public.record_money_check('b0000000-0000-0000-0000-000000000001', 'receipt', 'f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000001-1.jpg', '{"verdict":"needs_review","reasons":["amount_higher"]}'), 'verdict saved');
commit;
select t.ok(public.money_receipt_owing(:'F', :'JO') is not null, 'needs a look: still locked');
begin; set local role service_role;
select public.record_money_check('b0000000-0000-0000-0000-000000000001', 'receipt', 'f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000001-1.jpg', '{"verdict":"looks_ok","reasons":[]}');
select public.record_money_check('b0000000-0000-0000-0000-000000000002', 'receipt', 'f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000002-2.png', '{"verdict":"not_checked","reasons":["no_consent"]}');
commit;
-- The utility receipt is "not checked by AI": it still locks until a parent accepts it.
select t.ok(public.money_receipt_owing(:'F', :'JO') = 'b0000000-0000-0000-0000-000000000002', 'not checked by AI still locks');
begin; set local role authenticated; select t.who(2);
select public.money_receipt_action('b0000000-0000-0000-0000-000000000002', 'accept');
commit;
select t.ok((select receipt_accepted_by = 'a0000000-0000-0000-0000-000000000002' and receipt_accepted_at is not null and receipt_confirmed
             from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000002'), 'accepted by Mike, with when');
select t.ok(public.money_receipt_owing(:'F', :'JO') is null, 'looks OK + accepted: unlocked');

-- 7) A parent asks for a new photo: locked again until the new one is checked or accepted. The new photo clears the ask.
begin; set local role authenticated; select t.who(1);
select public.money_receipt_action('b0000000-0000-0000-0000-000000000001', 'retake');
commit;
select t.ok(public.money_receipt_owing(:'F', :'JO') = 'b0000000-0000-0000-0000-000000000001', 'asked for a new photo: locked');
begin; set local role authenticated; select t.who(3);
update public.finance_requests set receipt_path = 'f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000001-2.jpg', receipt_source = 'camera' where id = 'b0000000-0000-0000-0000-000000000001';
commit;
select t.ok((select receipt_retake_at is null and receipt_check is null from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000001'), 'new photo: ask cleared, check cleared');
select t.ok(public.money_receipt_owing(:'F', :'JO') is not null, 'new photo, not yet checked: still locked');

-- 8) Unlock (receipt lost): a parent, with a note; recorded with who and when. Jordan can ask again.
begin; set local role authenticated; select t.who(1);
select public.money_receipt_action('b0000000-0000-0000-0000-000000000001', 'unlock', 'Lost at the pump');
commit;
select t.ok((select receipt_waived_by = 'a0000000-0000-0000-0000-000000000001' and receipt_waive_note = 'Lost at the pump' from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000001'), 'unlock recorded');
select t.ok(public.money_receipt_owing(:'F', :'JO') is null, 'unlocked');
begin; set local role authenticated; select t.who(3);
-- An accepted / unlocked receipt isn't replaced afterwards.
select t.expect_error($$update public.finance_requests set receipt_path = 'f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000001-3.jpg', receipt_source = 'camera' where id = 'b0000000-0000-0000-0000-000000000001'$$, 'already accepted');
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000003', 'food'); end $$;
-- No receipt on a pending request.
select t.expect_error($$update public.finance_requests set receipt_path = 'f0000000-0000-0000-0000-000000000001/b0000000-0000-0000-0000-000000000003-1.jpg', receipt_source = 'camera' where id = 'b0000000-0000-0000-0000-000000000003'$$, 'once the request is approved');
commit;

-- 9) The family's switches: "Receipt required" off at approval owes nothing; turned off later, it lifts the lock.
--    "Proof required for bills" off: a bill kind goes without one.
update public.families set finance_rules = finance_rules || '{"requireReceipt":false,"proofForBills":false}' where id = :'F';
begin; set local role authenticated; select t.who(1);
update public.finance_requests set votes = jsonb_build_object('a0000000-0000-0000-0000-000000000001', 'yes') where id = 'b0000000-0000-0000-0000-000000000003';
commit;
select t.ok((select status = 'approved' and not receipt_owed from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000003'), 'rule off at approval: nothing owed');
begin; set local role authenticated; select t.who(3);
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000003', 'rent'); end $$;
commit;
update public.families set finance_rules = finance_rules || '{"requireReceipt":true,"proofForBills":true}' where id = :'F';
begin; set local role authenticated; select t.who(1);
update public.finance_requests set votes = jsonb_build_object('a0000000-0000-0000-0000-000000000001', 'yes') where id = 'b0000000-0000-0000-0000-000000000004';
commit;
select t.ok(public.money_receipt_owing(:'F', :'JO') = 'b0000000-0000-0000-0000-000000000004', 'rule on: owed');
update public.families set finance_rules = finance_rules || '{"requireReceipt":false}' where id = :'F';
select t.ok(public.money_receipt_owing(:'F', :'JO') is null, 'rule turned off: lock lifted');
update public.families set finance_rules = finance_rules || '{"requireReceipt":true}' where id = :'F';

-- 10) A parent's own request: the other parent approves; she can't accept her own receipt or unlock herself.
begin; set local role authenticated; select t.who(1);
do $$ begin execute t.ins('b0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'fuel'); end $$;
commit;
begin; set local role authenticated; select t.who(2);
update public.finance_requests set votes = jsonb_build_object('a0000000-0000-0000-0000-000000000002', 'yes') where id = 'b0000000-0000-0000-0000-000000000005';
commit;
begin; set local role authenticated; select t.who(1);
select t.expect_error($$select public.money_receipt_action('b0000000-0000-0000-0000-000000000005', 'accept')$$, 'did not ask');
select t.expect_error($$select public.money_receipt_action('b0000000-0000-0000-0000-000000000005', 'unlock')$$, 'did not ask');
select t.expect_error(t.ins('b0000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000001', 'food'), 'receipt owed');
commit;

-- 11) The kinds' list in SQL matches the app's (also checked from the TS list in tests/money-proof.test.ts).
select t.ok((select array_agg(c order by c) from unnest(array['utility','rent','phone','medical','legal','fuel','food','transport','other']) c where public.money_bill_proof(c))
            = array['legal','medical','phone','rent','utility'], 'bill kinds');

-- Clean up.
delete from public.families where id = :'F';
delete from auth.users where id::text like '00000000-0000-0000-0000-00000000000%';
drop schema t cascade;
select 'money proof sql: ok';
