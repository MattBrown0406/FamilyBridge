-- Whole-app audit (20261101000000_whole_app_audit.sql). Runs in one transaction and rolls back.
-- Run against a local database only: psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/whole-app-audit/whole_app_audit.test.sql
begin;
-- Supabase's default table grants (a plain local replay has none); rolled back with everything else.
grant select, insert, update, delete on all tables in schema public to authenticated;

insert into auth.users(id) values
  ('00000000-0000-0000-0000-00000000aaa1'), ('00000000-0000-0000-0000-00000000aaa2'), ('00000000-0000-0000-0000-00000000aaa3'),
  ('00000000-0000-0000-0000-00000000aaa4'), ('00000000-0000-0000-0000-00000000aab1'), ('00000000-0000-0000-0000-00000000aab2'),
  ('00000000-0000-0000-0000-00000000aac1'), ('00000000-0000-0000-0000-00000000aae1'), ('00000000-0000-0000-0000-00000000aad1');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000aaaf1', 'Audit A'), ('00000000-0000-0000-0000-0000000aaaf2', 'Audit B');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000aaa01', '00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-00000000aaa1', 'P1', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000aaa02', '00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-00000000aaa2', 'P2', 'spouse', 'active'),
  ('00000000-0000-0000-0000-0000000aaa03', '00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-00000000aaa3', 'R', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000aaa04', '00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-00000000aaa4', 'Sib', 'sibling', 'active'),
  ('00000000-0000-0000-0000-0000000aab01', '00000000-0000-0000-0000-0000000aaaf2', '00000000-0000-0000-0000-00000000aab1', 'Q', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000aab02', '00000000-0000-0000-0000-0000000aaaf2', '00000000-0000-0000-0000-00000000aab2', 'New', 'sibling', 'pending');
insert into organizations(id, name, kind, connect_code) values
  ('00000000-0000-0000-0000-0000000aac00', 'Org C', 'therapist', 'AUDITCCC'), ('00000000-0000-0000-0000-0000000aae00', 'Org E', 'therapist', 'AUDITEEE');
insert into organizations(id, name, kind, is_crisis_line) values ('00000000-0000-0000-0000-0000000aad00', 'Crisis', 'interventionist', true);
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000aac01', '00000000-0000-0000-0000-0000000aac00', '00000000-0000-0000-0000-00000000aac1', 'C', 'owner', 'active'),
  ('00000000-0000-0000-0000-0000000aae01', '00000000-0000-0000-0000-0000000aae00', '00000000-0000-0000-0000-00000000aae1', 'E', 'owner', 'active'),
  ('00000000-0000-0000-0000-0000000aad01', '00000000-0000-0000-0000-0000000aad00', '00000000-0000-0000-0000-00000000aad1', 'D', 'owner', 'active');
insert into family_links(family_id, org_id, status, kind, scopes, expires_at) values
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aac00', 'active', 'ongoing',
   '{"money":false,"meetings":false,"appointments":false,"meds":false,"plan":false,"checkins":false,"tests":true,"chat":true}', null),
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aae00', 'active', 'ongoing',
   '{"money":false,"meetings":false,"appointments":false,"meds":false,"plan":false,"checkins":false,"tests":false,"chat":false}', null),
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aad00', 'active', 'crisis',
   '{"money":false,"meetings":false,"appointments":false,"meds":false,"plan":false,"checkins":false,"tests":false,"chat":false}', now() + interval '1 day');
-- E inherited C's history an hour ago; C wrote one note before that and one after.
insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, granted_at) values
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aae00', '00000000-0000-0000-0000-0000000aac00', 'Org C', true, now() - interval '1 hour');
insert into pro_notes(family_id, org_id, author_staff_id, body, created_at) values
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aac00', '00000000-0000-0000-0000-0000000aac01', 'before', now() - interval '2 hours'),
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aac00', '00000000-0000-0000-0000-0000000aac01', 'after', now());
insert into family_insights(family_id, data) values ('00000000-0000-0000-0000-0000000aaaf1', '{}');
insert into intervention_letters(family_id, author_id, recipient, body, share_pro) values
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa01', 'R', 'letter', true);
insert into drug_tests(id, family_id, member_id, day, kind, result, logged_by_staff) values
  ('00000000-0000-0000-0000-0000000aa701', '00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa03', '2026-10-01', 'urine', 'positive', '00000000-0000-0000-0000-0000000aac01');
insert into meeting_logs(id, family_id, member_id, type, name, date) values
  ('00000000-0000-0000-0000-0000000aa801', '00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa01', 'Al-Anon', 'Tue', '2026-10-20');
insert into wins(id, family_id, member_id, text) values
  ('00000000-0000-0000-0000-0000000aa901', '00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa01', 'held a boundary');
insert into alignment_responses(family_id, member_id, round, answers) values
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa01', '2026-10', '{"q":"1"}'),
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa02', '2026-10', '{"q":"4"}');
insert into family_pacts(family_id, body, updated_by) values ('00000000-0000-0000-0000-0000000aaaf1', '{"goal":"x"}', '00000000-0000-0000-0000-0000000aaa04');

set local role authenticated;

-- 1) Inherited history stops at the handoff.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aae1';
do $$ begin
  assert (select string_agg(body, ',') from pro_notes) = 'before', 'E reads only the note written before the handoff';
end $$;

-- 2) Insights need every source scope; C shares only tests + chat.
-- 3) Shared letters are for ongoing practices, not a 24-hour SOS session.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aac1';
do $$ begin
  assert (select count(*) from family_insights) = 0, 'chat alone does not open Family Insights';
  assert (select count(*) from intervention_letters) = 1, 'ongoing practice reads the shared letter';
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aad1';
do $$ begin
  assert (select count(*) from intervention_letters) = 0, 'SOS session does not read letters';
end $$;

-- 4) Meetings and wins can't be moved or rewritten by someone else; cheers still work.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aaa3';
update meeting_logs set member_id = '00000000-0000-0000-0000-0000000aaa03', name = 'x' where id = '00000000-0000-0000-0000-0000000aa801';
update wins set member_id = '00000000-0000-0000-0000-0000000aaa03', text = 'x', cheers = array['00000000-0000-0000-0000-0000000aaa03'::uuid]
  where id = '00000000-0000-0000-0000-0000000aa901';
delete from meeting_logs; delete from wins;
do $$ begin
  assert (select member_id::text || name from meeting_logs) = '00000000-0000-0000-0000-0000000aaa01Tue', 'meeting kept';
  assert (select member_id::text || text from wins) = '00000000-0000-0000-0000-0000000aaa01held a boundary', 'win kept';
  assert (select cheers from wins) = array['00000000-0000-0000-0000-0000000aaa03'::uuid], 'cheer recorded';
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aaa1';
update wins set text = 'held a boundary twice';
do $$ begin
  assert (select text from wins) = 'held a boundary twice', 'owner edits own win';
end $$;

-- 5) Two answers show no counts.
do $$ begin
  assert alignment_map('00000000-0000-0000-0000-0000000aaaf1') -> 0 -> 'counts' = '{}'::jsonb, 'two respondents: no counts';
end $$;

reset role;
-- 6) The one-time repair and the cascade: removing the pact's last editor leaves updated_by null.
delete from family_members where id = '00000000-0000-0000-0000-0000000aaa04';
do $$ begin
  assert (select updated_by from family_pacts where family_id = '00000000-0000-0000-0000-0000000aaaf1') is null, 'no dangling updated_by';
end $$;

-- 9) A revoked professional can't blind-update or delete a result they logged.
update family_links set status = 'revoked', revoked_at = now() where org_id = '00000000-0000-0000-0000-0000000aac00';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aac1';
update drug_tests set note = 'tampered';
delete from drug_tests;
reset role;
do $$ begin
  assert (select note is null from drug_tests where id = '00000000-0000-0000-0000-0000000aa701'), 'result untouched after revoke';
end $$;

-- 7) A pending applicant deleting their account only withdraws; the last active account takes the family with it.
set local role service_role;
do $$ begin
  assert delete_account_membership('00000000-0000-0000-0000-0000000aab02') = 'member', 'pending applicant only leaves';
end $$;
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-00000000aab3');
insert into family_members(family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000aaaf2', '00000000-0000-0000-0000-00000000aab3', 'Later', 'sibling', 'pending');
set local role service_role;
do $$ begin
  assert delete_account_membership('00000000-0000-0000-0000-0000000aab01') = 'family', 'last active account deletes the family';
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from families where id = '00000000-0000-0000-0000-0000000aaaf2'), 'family gone';
  assert not exists (select 1 from family_members where family_id = '00000000-0000-0000-0000-0000000aaaf2'), 'pending request gone with it';
  -- 8) Capacity checks lock the practice row, so the helper can't be stable.
  assert (select provolatile from pg_proc where proname = 'assert_org_capacity') = 'v', 'assert_org_capacity is volatile';
end $$;
select 'whole_app_audit: ok';
rollback;
