-- Money proof (20261127000000): the state before the migration. Run on a database with every earlier migration
-- applied (see tests/money-proof-sql.test.ts). A family with a request approved before the change: it must not lock.
\set ON_ERROR_STOP 1
delete from public.families where id = 'f0000000-0000-0000-0000-000000000001';
delete from auth.users where id::text like '00000000-0000-0000-0000-00000000000%';
insert into auth.users (id) values
  ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000003'), ('00000000-0000-0000-0000-000000000004');
insert into public.families (id, name, finance_rules)
  values ('f0000000-0000-0000-0000-000000000001', 'Proof test', '{"monthlyCap":600,"noCash":true,"requireReceipt":true,"approvalsNeeded":1}');
insert into public.family_members (id, family_id, user_id, name, role, status) values
  ('a0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'Dana', 'parent', 'active'),
  ('a0000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'Mike', 'parent', 'active'),
  ('a0000000-0000-0000-0000-000000000003', 'f0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'Jordan', 'recovery', 'active'),
  ('a0000000-0000-0000-0000-000000000004', 'f0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000004', 'Sam', 'sibling', 'active');
-- Jordan asks (old app: no proof), Dana approves: approved before the change, no receipt.
begin;
set local role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', true);
insert into public.finance_requests (id, family_id, requester_id, amount, purpose, category, pay_to)
  values ('b0000000-0000-0000-0000-000000000000', 'f0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000003', 350, 'Rent', 'rent', 'vendor');
commit;
begin;
set local role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
update public.finance_requests set votes = '{"a0000000-0000-0000-0000-000000000001":"yes"}' where id = 'b0000000-0000-0000-0000-000000000000';
commit;
select status from public.finance_requests where id = 'b0000000-0000-0000-0000-000000000000';
