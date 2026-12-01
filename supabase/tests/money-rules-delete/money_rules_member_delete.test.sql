-- Deleting a member or an account after the money rules changed (20261130000000_money_rules_member_delete.sql).
-- Runs in one transaction and rolls back. Local database only:
--   psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/money-rules-delete/money_rules_member_delete.test.sql
begin;
create function pg_temp.ok(cond boolean, what text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', what; end if;
end $$;
-- Act as a signed-in user (null: back to the test's own role, as the Edge Functions' service role would be).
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

-- u1 parent (changes the rules), u2 spouse, u3 the person in recovery.
insert into auth.users(id) values
  ('00000000-0000-0000-0000-0000000810a1'), ('00000000-0000-0000-0000-0000000810a2'), ('00000000-0000-0000-0000-0000000810a3');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000810f1', 'Money rules');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000811a1', '00000000-0000-0000-0000-0000000810f1', '00000000-0000-0000-0000-0000000810a1', 'Pat', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000811a2', '00000000-0000-0000-0000-0000000810f1', '00000000-0000-0000-0000-0000000810a2', 'Sid', 'spouse', 'active'),
  ('00000000-0000-0000-0000-0000000811a3', '00000000-0000-0000-0000-0000000810f1', '00000000-0000-0000-0000-0000000810a3', 'Ray', 'recovery', 'active');

-- The parent changes the money rules: the server records who.
select pg_temp.be('00000000-0000-0000-0000-0000000810a1');
update families set finance_rules = coalesce(finance_rules, '{}'::jsonb) || '{"proofForBills": false}' where id = '00000000-0000-0000-0000-0000000810f1';
select pg_temp.be(null);
select pg_temp.ok((select finance_rules_changed_by = '00000000-0000-0000-0000-0000000811a1' and finance_rules_changed_at is not null
                     from families where id = '00000000-0000-0000-0000-0000000810f1'), 'the parent is recorded as the one who changed the rules');

-- Nobody signed in can set or clear "who changed it" by hand while that member exists.
select pg_temp.be('00000000-0000-0000-0000-0000000810a2');
update families set finance_rules_changed_by = '00000000-0000-0000-0000-0000000811a2' where id = '00000000-0000-0000-0000-0000000810f1';
update families set finance_rules_changed_by = null, finance_rules_changed_at = null where id = '00000000-0000-0000-0000-0000000810f1';
select pg_temp.be(null);
select pg_temp.ok((select finance_rules_changed_by = '00000000-0000-0000-0000-0000000811a1' and finance_rules_changed_at is not null
                     from families where id = '00000000-0000-0000-0000-0000000810f1'), 'a spouse can''t forge or clear who changed the rules');
-- ... and pointing it at a member who doesn't exist is refused too (kept as it was, never accepted).
select pg_temp.be('00000000-0000-0000-0000-0000000810a2');
update families set finance_rules_changed_by = '00000000-0000-0000-0000-0000000811ff' where id = '00000000-0000-0000-0000-0000000810f1';
select pg_temp.be(null);
select pg_temp.ok((select finance_rules_changed_by = '00000000-0000-0000-0000-0000000811a1' from families where id = '00000000-0000-0000-0000-0000000810f1'),
                  'a made-up member id is not taken');

-- F2: the parent deletes their account (the delete-account Edge Function runs delete_account_membership as the server).
select pg_temp.ok(delete_account_membership('00000000-0000-0000-0000-0000000811a1') is not null, 'the account deletion runs');
select pg_temp.ok(not exists (select 1 from family_members where id = '00000000-0000-0000-0000-0000000811a1'), 'the member row is gone');
select pg_temp.ok((select finance_rules_changed_by is null and finance_rules_changed_at is not null
                     from families where id = '00000000-0000-0000-0000-0000000810f1'), 'who changed it is cleared, when is kept');

-- The spouse changes the rules, then their member row is deleted directly (as admin_remove_member / a cascade would).
select pg_temp.be('00000000-0000-0000-0000-0000000810a2');
update families set finance_rules = finance_rules || '{"proofForBills": true}' where id = '00000000-0000-0000-0000-0000000810f1';
select pg_temp.be(null);
select pg_temp.ok((select finance_rules_changed_by = '00000000-0000-0000-0000-0000000811a2' from families where id = '00000000-0000-0000-0000-0000000810f1'),
                  'the spouse is recorded now');

-- F1: deleting an auth user directly while a member row still points at it.
delete from auth.users where id = '00000000-0000-0000-0000-0000000810a3';
select pg_temp.ok((select user_id is null and name = 'Ray' from family_members where id = '00000000-0000-0000-0000-0000000811a3'),
                  'deleting a user directly clears the member''s account');
select pg_temp.ok(not exists (select 1 from money_former_accounts where user_id = '00000000-0000-0000-0000-0000000810a3'),
                  'nothing is kept for an account that no longer exists');

-- keep_former_account still remembers an account cleared while it exists (remove_member clears it this way).
set local familybridge.removing = 'on';
update family_members set user_id = null where id = '00000000-0000-0000-0000-0000000811a2';
reset familybridge.removing;
select pg_temp.ok(exists (select 1 from money_former_accounts where member_id = '00000000-0000-0000-0000-0000000811a2'
                            and user_id = '00000000-0000-0000-0000-0000000810a2'), 'a removed member''s account is still remembered');

-- Then that account is deleted too: its remembered row goes with it, and the rules' "who" stays the member row.
delete from auth.users where id = '00000000-0000-0000-0000-0000000810a2';
select pg_temp.ok(not exists (select 1 from money_former_accounts where user_id = '00000000-0000-0000-0000-0000000810a2'), 'cascade removes it');
select pg_temp.ok((select finance_rules_changed_by = '00000000-0000-0000-0000-0000000811a2' from families where id = '00000000-0000-0000-0000-0000000810f1'),
                  'the member row still exists, so who changed it stays');

rollback;
