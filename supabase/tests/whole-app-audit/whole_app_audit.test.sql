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
  ('00000000-0000-0000-0000-0000000aaa05', '00000000-0000-0000-0000-0000000aaaf1', null, 'Kid', 'child', 'active'),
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
-- E inherited C's history an hour ago; C wrote one note before that and one after. C itself inherited the crisis
-- line's history (notes included) three hours ago.
insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, granted_at, notes_granted_at) values
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aae00', '00000000-0000-0000-0000-0000000aac00', 'Org C', true,
   now() - interval '1 hour', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aac00', '00000000-0000-0000-0000-0000000aad00', 'Crisis', true,
   now() - interval '3 hours', now() - interval '3 hours');
-- C booked two sessions before the handoff: one held before it, one held after it.
insert into care_sessions(family_id, org_id, at, created_at, summary) values
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aac00', now() - interval '90 minutes', now() - interval '2 hours', 'held before'),
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aac00', now() + interval '1 day', now() - interval '2 hours', 'held after');
insert into pro_notes(family_id, org_id, author_staff_id, body, created_at) values
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aac00', '00000000-0000-0000-0000-0000000aac01', 'before', now() - interval '2 hours'),
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aac00', '00000000-0000-0000-0000-0000000aac01', 'after', now());
update families set insights_enabled = true where id = '00000000-0000-0000-0000-0000000aaaf1';  -- a reading is stored only while insights are on (60n)
insert into family_insights(family_id, data) values ('00000000-0000-0000-0000-0000000aaaf1', '{}');
update families set insights_enabled = false where id = '00000000-0000-0000-0000-0000000aaaf1';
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
  -- A session booked before the handoff but held after it is after the handoff.
  assert (select string_agg(summary, ',') from care_sessions) = 'held before', 'E reads only the session held before the handoff';
end $$;

-- 1b) A second handoff that shares history but not notes moves the history cut-off, not the notes one.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aac1';
do $$ begin
  perform set_config('audit.h', create_handoff('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aac00',
    'AUDITEEE', 'again', true, false, false)::text, true);
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aaa1';
do $$ begin perform decide_handoff(current_setting('audit.h')::uuid, true, null); end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aae1';
do $$ begin
  assert (select string_agg(body, ',') from pro_notes) = 'before', 'no-notes handoff keeps the notes cut-off';
  assert (select granted_at = now() and notes_granted_at < now() - interval '59 minutes' from care_history_access
          where org_id = '00000000-0000-0000-0000-0000000aae00' and source_org = '00000000-0000-0000-0000-0000000aac00'),
         'history cut-off moved, notes cut-off kept';
  -- What C had inherited keeps C's cut-off, and no notes when this handoff shares none.
  assert (select granted_at < now() - interval '179 minutes' and not include_notes and notes_granted_at is null
          from care_history_access where org_id = '00000000-0000-0000-0000-0000000aae00'
          and source_org = '00000000-0000-0000-0000-0000000aad00'), 'inherited history keeps the sender''s cut-offs';
end $$;
-- A handoff that shares notes moves the notes cut-off too.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aac1';
do $$ begin
  perform set_config('audit.h', create_handoff('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aac00',
    'AUDITEEE', 'with notes', true, true, false)::text, true);
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aaa1';
do $$ begin perform decide_handoff(current_setting('audit.h')::uuid, true, null); end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aae1';
do $$ begin
  assert (select string_agg(body, ',' order by body desc) from pro_notes) = 'before,after', 'notes handoff moves the notes cut-off';
  -- History E had already inherited from C now comes with notes, still up to C's own cut-off.
  assert (select include_notes and notes_granted_at = granted_at and granted_at < now() - interval '179 minutes'
          from care_history_access where org_id = '00000000-0000-0000-0000-0000000aae00'
          and source_org = '00000000-0000-0000-0000-0000000aad00'), 'a later notes handoff adds notes to inherited history';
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

-- 4b) A new meeting or win is for someone in the same family; a win is your own (or a no-account member's) and
--     starts with no one else's cheers.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aaa4';
insert into meeting_logs(family_id, member_id, type, name, date) values
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa03', 'AA', 'for R', '2026-10-30');
insert into wins(id, family_id, member_id, text, cheers) values
  ('00000000-0000-0000-0000-0000000aa902', '00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa04', 'own',
   array['00000000-0000-0000-0000-0000000aaa01', '00000000-0000-0000-0000-0000000aaa04']::uuid[]),
  ('00000000-0000-0000-0000-0000000aa903', '00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa05', 'for kid',
   array['00000000-0000-0000-0000-0000000aaa01']::uuid[]);
do $$ begin
  assert exists (select 1 from meeting_logs where name = 'for R'), 'meeting logged for another member of the family';
  assert (select cheers from wins where id = '00000000-0000-0000-0000-0000000aa902') = array['00000000-0000-0000-0000-0000000aaa04'::uuid],
         'own win keeps only the author''s cheer';
  assert (select cardinality(cheers) from wins where id = '00000000-0000-0000-0000-0000000aa903') = 0, 'no pre-filled cheers';
  begin
    insert into meeting_logs(family_id, member_id, type, name, date) values
      ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aab01', 'AA', 'x', '2026-10-30');
    raise exception 'meeting filed under another family''s member';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into wins(family_id, member_id, text) values
      ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aab01', 'x');
    raise exception 'win filed under another family''s member';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into wins(family_id, member_id, text) values
      ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa01', 'x');
    raise exception 'win filed under someone else with an account';
  exception when insufficient_privilege then null;
  end;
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

-- 1c) The backfill, on rows as the old decide_handoff left them (granted_at never moved on a repeat handoff;
--     inherited history got the time it was inherited; no notes cut-off yet), then the migration run again.
--     Family 3: A -> B (history + notes) 5h ago, B -> C (history + notes) 3h ago, A -> B again (history only) 2h ago,
--     C -> D (history + notes) 1h ago. Family 4: A -> B history only 3h ago, then again with notes 1h ago.
--     Family 5: A -> D (notes) 10h, A -> B (notes) 8h, B -> C (history only) 6h, B -> C (notes) 5h, C -> D (notes) 4h.
--     The old code left C without A's notes (the repeat B -> C kept C/A as it was), so D mustn't get a later notes
--     cut-off for A through C than its own 10h one.
--     Family 6: A -> E (notes) 8h, E -> D (notes) 7h, A -> B (history only) 6h, B -> D (history only) 5h, then E is
--     deleted. D's notes from A came through E, which no handoff left explains, so they keep D's own 7h cut-off
--     instead of taking the 6h history one.
insert into families(id, name) values ('00000000-0000-0000-0000-0000000aaaf3', 'Audit 3'), ('00000000-0000-0000-0000-0000000aaaf4', 'Audit 4'),
  ('00000000-0000-0000-0000-0000000aaaf5', 'Audit 5'), ('00000000-0000-0000-0000-0000000aaaf6', 'Audit 6');
insert into organizations(id, name, kind) values
  ('00000000-0000-0000-0000-0000000ab1a0', 'A', 'therapist'), ('00000000-0000-0000-0000-0000000ab1b0', 'B', 'therapist'),
  ('00000000-0000-0000-0000-0000000ab1c0', 'C', 'therapist'), ('00000000-0000-0000-0000-0000000ab1d0', 'D', 'therapist'),
  ('00000000-0000-0000-0000-0000000ab1e0', 'E', 'therapist');
insert into auth.users(id) values ('00000000-0000-0000-0000-00000000ab1c'), ('00000000-0000-0000-0000-00000000ab1d');
insert into org_staff(org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000ab1c0', '00000000-0000-0000-0000-00000000ab1c', 'C', 'owner', 'active'),
  ('00000000-0000-0000-0000-0000000ab1d0', '00000000-0000-0000-0000-00000000ab1d', 'D', 'owner', 'active');
insert into family_links(family_id, org_id, status, kind, scopes) values
  ('00000000-0000-0000-0000-0000000aaaf3', '00000000-0000-0000-0000-0000000ab1c0', 'active', 'ongoing', '{}'),
  ('00000000-0000-0000-0000-0000000aaaf5', '00000000-0000-0000-0000-0000000ab1c0', 'active', 'ongoing', '{}'),
  ('00000000-0000-0000-0000-0000000aaaf5', '00000000-0000-0000-0000-0000000ab1d0', 'active', 'ongoing', '{}'),
  ('00000000-0000-0000-0000-0000000aaaf6', '00000000-0000-0000-0000-0000000ab1d0', 'active', 'ongoing', '{}');
insert into pro_notes(family_id, org_id, body, created_at) values
  ('00000000-0000-0000-0000-0000000aaaf3', '00000000-0000-0000-0000-0000000ab1a0', 'a-6h', now() - interval '6 hours'),
  ('00000000-0000-0000-0000-0000000aaaf3', '00000000-0000-0000-0000-0000000ab1a0', 'a-4h', now() - interval '4 hours'),
  ('00000000-0000-0000-0000-0000000aaaf5', '00000000-0000-0000-0000-0000000ab1a0', 'f5-a-11h', now() - interval '11 hours'),
  ('00000000-0000-0000-0000-0000000aaaf5', '00000000-0000-0000-0000-0000000ab1a0', 'f5-a-9h', now() - interval '9 hours'),
  ('00000000-0000-0000-0000-0000000aaaf6', '00000000-0000-0000-0000-0000000ab1a0', 'f6-a-9h', now() - interval '9 hours'),
  ('00000000-0000-0000-0000-0000000aaaf6', '00000000-0000-0000-0000-0000000ab1a0', 'f6-a-6.5h', now() - interval '390 minutes');
insert into care_handoffs(id, family_id, from_org, to_org, from_org_name, to_org_name, to_org_kind, include_history, include_notes,
                          status, decided_at, created_at)
select id::uuid, ('00000000-0000-0000-0000-0000000aaaf' || f)::uuid, ('00000000-0000-0000-0000-0000000ab1' || fr || '0')::uuid,
       ('00000000-0000-0000-0000-0000000ab1' || t || '0')::uuid, upper(fr), upper(t), 'therapist', true, n, 'accepted',
       now() - make_interval(hours => hrs), now() - make_interval(hours => hrs)
from (values ('00000000-0000-0000-0000-0000000ab201', '3', 'a', 'b', true, 5), ('00000000-0000-0000-0000-0000000ab202', '3', 'b', 'c', true, 3),
             ('00000000-0000-0000-0000-0000000ab203', '3', 'a', 'b', false, 2), ('00000000-0000-0000-0000-0000000ab204', '3', 'c', 'd', true, 1),
             ('00000000-0000-0000-0000-0000000ab205', '4', 'a', 'b', false, 3), ('00000000-0000-0000-0000-0000000ab206', '4', 'a', 'b', true, 1),
             ('00000000-0000-0000-0000-0000000ab207', '5', 'a', 'd', true, 10), ('00000000-0000-0000-0000-0000000ab208', '5', 'a', 'b', true, 8),
             ('00000000-0000-0000-0000-0000000ab209', '5', 'b', 'c', false, 6), ('00000000-0000-0000-0000-0000000ab20a', '5', 'b', 'c', true, 5),
             ('00000000-0000-0000-0000-0000000ab20b', '5', 'c', 'd', true, 4),
             ('00000000-0000-0000-0000-0000000ab20c', '6', 'a', 'e', true, 8), ('00000000-0000-0000-0000-0000000ab20d', '6', 'e', 'd', true, 7),
             ('00000000-0000-0000-0000-0000000ab20e', '6', 'a', 'b', false, 6), ('00000000-0000-0000-0000-0000000ab20f', '6', 'b', 'd', false, 5))
     v(id, f, fr, t, n, hrs);
insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, handoff_id, granted_at, notes_granted_at)
select ('00000000-0000-0000-0000-0000000aaaf' || f)::uuid, ('00000000-0000-0000-0000-0000000ab1' || o || '0')::uuid,
       ('00000000-0000-0000-0000-0000000ab1' || s || '0')::uuid, upper(s), true, h::uuid, now() - make_interval(hours => hrs), null
from (values ('3', 'b', 'a', '00000000-0000-0000-0000-0000000ab203', 5), ('3', 'c', 'b', '00000000-0000-0000-0000-0000000ab202', 3),
             ('3', 'c', 'a', '00000000-0000-0000-0000-0000000ab202', 3), ('3', 'd', 'c', '00000000-0000-0000-0000-0000000ab204', 1),
             ('3', 'd', 'b', '00000000-0000-0000-0000-0000000ab204', 1), ('3', 'd', 'a', '00000000-0000-0000-0000-0000000ab204', 1),
             ('4', 'b', 'a', '00000000-0000-0000-0000-0000000ab206', 3))
     v(f, o, s, h, hrs);
-- Family 5 as the old code left it: C/A was inherited from the history-only B -> C (no notes) and kept that way.
insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, handoff_id, granted_at, notes_granted_at)
select '00000000-0000-0000-0000-0000000aaaf5', ('00000000-0000-0000-0000-0000000ab1' || o || '0')::uuid,
       ('00000000-0000-0000-0000-0000000ab1' || s || '0')::uuid, upper(s), n, h::uuid, now() - make_interval(hours => hrs), null
from (values ('d', 'a', true, '00000000-0000-0000-0000-0000000ab207', 10), ('b', 'a', true, '00000000-0000-0000-0000-0000000ab208', 8),
             ('c', 'b', true, '00000000-0000-0000-0000-0000000ab20a', 6), ('c', 'a', false, '00000000-0000-0000-0000-0000000ab209', 6),
             ('d', 'c', true, '00000000-0000-0000-0000-0000000ab20b', 4), ('d', 'b', true, '00000000-0000-0000-0000-0000000ab20b', 4))
     v(o, s, n, h, hrs);
-- Family 6 as the old code left it (D/A inherited with notes through E at 7h; B -> D left it alone), then E deleted.
insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, handoff_id, granted_at, notes_granted_at)
select '00000000-0000-0000-0000-0000000aaaf6', ('00000000-0000-0000-0000-0000000ab1' || o || '0')::uuid,
       ('00000000-0000-0000-0000-0000000ab1' || s || '0')::uuid, upper(s), n, h::uuid, now() - make_interval(hours => hrs), null
from (values ('e', 'a', true, '00000000-0000-0000-0000-0000000ab20c', 8), ('d', 'e', true, '00000000-0000-0000-0000-0000000ab20d', 7),
             ('d', 'a', true, '00000000-0000-0000-0000-0000000ab20d', 7), ('b', 'a', false, '00000000-0000-0000-0000-0000000ab20e', 6),
             ('d', 'b', false, '00000000-0000-0000-0000-0000000ab20f', 5))
     v(o, s, n, h, hrs);
delete from organizations where id = '00000000-0000-0000-0000-0000000ab1e0';
-- 15) (backfill) Crisis rows the old session start took over after completed care: only end_note was left.
insert into families(id, name) values ('00000000-0000-0000-0000-0000000af0f3', 'Old SOS 1'), ('00000000-0000-0000-0000-0000000af0f4', 'Old SOS 2');
insert into family_links(id, family_id, org_id, status, kind, scopes, expires_at, end_note) values
  ('00000000-0000-0000-0000-0000000af2e3', '00000000-0000-0000-0000-0000000af0f3', '00000000-0000-0000-0000-0000000aad00', 'active', 'crisis',
   '{}', now() - interval '1 day', 'Graduated - keep going to Al-Anon'),
  ('00000000-0000-0000-0000-0000000af2e4', '00000000-0000-0000-0000-0000000af0f4', '00000000-0000-0000-0000-0000000aad00', 'active', 'crisis',
   '{}', now() - interval '1 day', 'Stepped down to IOP');
insert into crisis_sessions(family_id, link_id, started_at, ends_at, source) values
  ('00000000-0000-0000-0000-0000000af0f3', '00000000-0000-0000-0000-0000000af2e3', now() - interval '5 days', now() - interval '4 days', 'included'),
  ('00000000-0000-0000-0000-0000000af0f3', '00000000-0000-0000-0000-0000000af2e3', now() - interval '2 days', now() - interval '1 day', 'included');
\ir ../../migrations/20261101000000_whole_app_audit.sql
do $$ begin
  assert (select end_note is null and care_end_note = 'Graduated - keep going to Al-Anon' and care_ended_by = 'practice'
                 and care_ended_at = now() - interval '15 days'
          from family_links where id = '00000000-0000-0000-0000-0000000af2e3'), 'old crisis row: note moved, dated no later than 15 days ago';
  -- The crisis-line practice is on a paid plan here, so this would show any sponsored Plus the move opened.
  update organizations set plan = 'organization', plan_until = now() + interval '1 year' where id = '00000000-0000-0000-0000-0000000aad00';
  assert not exists (select 1 from family_sponsor('00000000-0000-0000-0000-0000000af0f3')), 'the move opens no sponsored Plus';
  assert not family_is_premium('00000000-0000-0000-0000-0000000af0f3'), 'not Family Plus from the move alone';
  -- Past any reader's 14-day window, whatever its time zone (a DST change moves it by at most an hour).
  assert (select care_ended_at <= now() - interval '338 hours' from family_links where id = '00000000-0000-0000-0000-0000000af2e3'),
         'old crisis row dated outside every 14-day window';
  assert (select end_note is null and care_end_note = 'Stepped down to IOP' and care_ended_by = 'practice' and care_ended_at is null
          from family_links where id = '00000000-0000-0000-0000-0000000af2e4'), 'old crisis row without a session: note moved, no date';
end $$;
-- Nor when read in a time zone whose clocks went back in the last two weeks (a request can pick its zone).
set local timezone = 'Europe/Berlin';
do $$ begin
  assert not exists (select 1 from family_sponsor('00000000-0000-0000-0000-0000000af0f3')), 'no sponsored Plus in another time zone';
end $$;
reset timezone;
update organizations set plan = 'none', plan_until = null where id = '00000000-0000-0000-0000-0000000aad00';
create temp view audit_cutoffs as
  select right(a.family_id::text, 1) || ':' || o.name || '/' || a.source_org_name k,
         extract(epoch from now() - a.granted_at)::int / 3600 g, extract(epoch from now() - a.notes_granted_at)::int / 3600 n,
         extract(epoch from now() - a.granted_at)::int % 3600 + coalesce(extract(epoch from now() - a.notes_granted_at)::int % 3600, 0) off
  from care_history_access a join organizations o on o.id = a.org_id
  where a.family_id in ('00000000-0000-0000-0000-0000000aaaf3', '00000000-0000-0000-0000-0000000aaaf4',
                        '00000000-0000-0000-0000-0000000aaaf5', '00000000-0000-0000-0000-0000000aaaf6');
create temp table audit_cutoffs_1 as select * from audit_cutoffs;
do $$ begin
  assert (select count(*) from audit_cutoffs where off = 0) = 16, 'every cut-off is one of the handoff times';
  -- A repeat handoff moves the history cut-off; the notes cut-off stays at the last handoff that shared notes.
  assert (select g = 2 and n = 5 from audit_cutoffs where k = '3:B/A'), 'B holds A''s history to 2h ago, notes to 5h ago';
  -- C gets B's cut-offs for A as they were when B -> C was accepted: not the time it inherited them, nor B's later one.
  assert (select g = 5 and n = 5 from audit_cutoffs where k = '3:C/A'), 'C holds A''s history and notes to 5h ago';
  assert (select g = 3 and n = 3 from audit_cutoffs where k = '3:C/B'), 'C holds B''s history and notes to 3h ago';
  assert (select string_agg(k || '=' || g || '/' || n, ',' order by k) from audit_cutoffs where k like '3:D/%')
         = '3:D/A=5/5,3:D/B=3/3,3:D/C=1/1', 'D gets C''s cut-offs down the chain';
  -- The later handoff with notes counts (it used to keep the first handoff's time).
  assert (select g = 1 and n = 1 from audit_cutoffs where k = '4:B/A'), 'repeat handoff with notes moves both cut-offs';
  -- Family 5: C doesn't hold A's notes, so C -> D passes on A's history (to 8h ago) but not a notes cut-off.
  assert (select string_agg(k || '=' || g || '/' || coalesce(n::text, '-'), ',' order by k) from audit_cutoffs where k like '5:%')
         = '5:B/A=8/8,5:C/A=8/-,5:C/B=5/5,5:D/A=8/10,5:D/B=5/5,5:D/C=4/4', 'notes cut-off passes on only from a sender that shares notes';
  assert (select not include_notes from care_history_access where family_id = '00000000-0000-0000-0000-0000000aaaf5'
          and org_id = '00000000-0000-0000-0000-0000000ab1c0' and source_org = '00000000-0000-0000-0000-0000000ab1a0'),
         'include_notes left as it was';
  -- Family 6: D/A is explained only through B (no notes), so its notes cut-off stays D's own 7h one.
  assert (select string_agg(k || '=' || g || '/' || coalesce(n::text, '-'), ',' order by k) from audit_cutoffs where k like '6:%')
         = '6:B/A=6/-,6:D/A=6/7,6:D/B=5/-', 'notes through a deleted practice keep the time they were first held';
  -- A row no handoff explains keeps what it had.
  assert (select granted_at = now() - interval '3 hours' from care_history_access
          where org_id = '00000000-0000-0000-0000-0000000aac00' and source_org = '00000000-0000-0000-0000-0000000aad00'),
         'row without a handoff unchanged';
end $$;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000ab1c';
do $$ begin
  assert (select string_agg(body, ',') from pro_notes where org_id = '00000000-0000-0000-0000-0000000ab1a0') = 'a-6h',
         'C reads only A''s notes from before A -> B';
  assert not exists (select 1 from pro_notes where family_id = '00000000-0000-0000-0000-0000000aaaf5'), 'C reads none of A''s notes in family 5';
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000ab1d';
do $$ begin
  assert (select string_agg(body, ',') from pro_notes where family_id = '00000000-0000-0000-0000-0000000aaaf5') = 'f5-a-11h',
         'D reads A''s notes only to its own 10h cut-off, not C''s';
  assert (select string_agg(body, ',') from pro_notes where family_id = '00000000-0000-0000-0000-0000000aaaf6') = 'f6-a-9h',
         'D reads none of A''s notes from after it first held them';
end $$;
reset role;
-- Running the migration again changes nothing.
\ir ../../migrations/20261101000000_whole_app_audit.sql
do $$ begin
  assert not exists ((select * from audit_cutoffs except select * from audit_cutoffs_1)
                     union all (select * from audit_cutoffs_1 except select * from audit_cutoffs)), 're-run is a no-op';
  assert (select end_note is null and care_end_note = 'Graduated - keep going to Al-Anon' and care_ended_at = now() - interval '15 days'
          from family_links where id = '00000000-0000-0000-0000-0000000af2e3'), 'old crisis row unchanged by the re-run';
end $$;
-- 12) A record's person must be in the record's family. U is a parent in families A and B; B has a child without
--     an account (any B member acts for them); V is only in B; S works for a practice linked to A.
insert into auth.users(id) values ('00000000-0000-0000-0000-00000000ac01'), ('00000000-0000-0000-0000-00000000ac02'),
  ('00000000-0000-0000-0000-00000000ac03');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000ac0fa', 'X-A'), ('00000000-0000-0000-0000-0000000ac0fb', 'X-B');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000ac1a1', '00000000-0000-0000-0000-0000000ac0fa', '00000000-0000-0000-0000-00000000ac01', 'U', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000ac1ac', '00000000-0000-0000-0000-0000000ac0fa', null, 'Kid-A', 'child', 'active'),
  ('00000000-0000-0000-0000-0000000ac1b1', '00000000-0000-0000-0000-0000000ac0fb', '00000000-0000-0000-0000-00000000ac01', 'U', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000ac1b2', '00000000-0000-0000-0000-0000000ac0fb', '00000000-0000-0000-0000-00000000ac02', 'V', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000ac1bc', '00000000-0000-0000-0000-0000000ac0fb', null, 'Kid-B', 'child', 'active');
insert into organizations(id, name, kind) values ('00000000-0000-0000-0000-0000000ac0c0', 'X-Org', 'therapist');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000ac0c1', '00000000-0000-0000-0000-0000000ac0c0', '00000000-0000-0000-0000-00000000ac03', 'S', 'owner', 'active');
insert into family_links(family_id, org_id, status, kind, scopes) values
  ('00000000-0000-0000-0000-0000000ac0fa', '00000000-0000-0000-0000-0000000ac0c0', 'active', 'ongoing',
   '{"money":false,"meetings":false,"appointments":false,"meds":false,"plan":false,"checkins":false,"tests":true,"chat":false}');
-- Records already filed under Kid-B in A (from before the check) stay, but are A's: V can't see or remove them.
set local session_replication_role = replica;
insert into medications(id, family_id, member_id, name) values
  ('00000000-0000-0000-0000-0000000ac2d1', '00000000-0000-0000-0000-0000000ac0fa', '00000000-0000-0000-0000-0000000ac1bc', 'old-med');
insert into check_ins(family_id, member_id, day, mood, stress) values
  ('00000000-0000-0000-0000-0000000ac0fa', '00000000-0000-0000-0000-0000000ac1bc', current_date - 1, 3, 3);
set local session_replication_role = origin;
create temp table x12(t text, ok boolean);
grant all on x12 to authenticated;
create function pg_temp.x12_try(label text, q text) returns void language plpgsql as $$
begin
  execute q;
  insert into x12 values (label, true);
exception when check_violation then
  insert into x12 values (label, false);
end $$;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000ac01';
do $$
declare A text := '''00000000-0000-0000-0000-0000000ac0fa'''; KA text := '''00000000-0000-0000-0000-0000000ac1ac''';
        KB text := '''00000000-0000-0000-0000-0000000ac1bc'''; UA text := '''00000000-0000-0000-0000-0000000ac1a1''';
        UB text := '''00000000-0000-0000-0000-0000000ac1b1''';
begin
  perform pg_temp.x12_try('checkin A', format('insert into check_ins(family_id, member_id, day, mood, stress) values (%s, %s, current_date, 3, 3)', A, UA));
  perform pg_temp.x12_try('checkin B', format('insert into check_ins(family_id, member_id, day, mood, stress) values (%s, %s, current_date, 3, 3)', A, KB));
  perform pg_temp.x12_try('checkin B self', format('insert into check_ins(family_id, member_id, day, mood, stress) values (%s, %s, current_date, 3, 3)', A, UB));
  perform pg_temp.x12_try('med A', format('insert into medications(family_id, member_id, name) values (%s, %s, ''m'')', A, KA));
  perform pg_temp.x12_try('med B', format('insert into medications(family_id, member_id, name) values (%s, %s, ''m'')', A, KB));
  perform pg_temp.x12_try('boundary A', format('insert into boundaries(family_id, owner_id, category, if_text, then_text) values (%s, %s, ''money'', ''i'', ''t'')', A, UA));
  perform pg_temp.x12_try('boundary B', format('insert into boundaries(family_id, owner_id, category, if_text, then_text) values (%s, %s, ''money'', ''i'', ''t'')', A, KB));
  perform pg_temp.x12_try('appt A', format('insert into appointments(family_id, member_id, kind, title, at) values (%s, %s, ''therapy'', ''x'', now())', A, KA));
  perform pg_temp.x12_try('appt B', format('insert into appointments(family_id, member_id, kind, title, at) values (%s, %s, ''therapy'', ''x'', now())', A, KB));
  perform pg_temp.x12_try('goal A', format('insert into goals(family_id, owner_id, title) values (%s, %s, ''g'')', A, KA));
  perform pg_temp.x12_try('goal none', format('insert into goals(family_id, owner_id, title) values (%s, null, ''g'')', A));
  perform pg_temp.x12_try('goal B', format('insert into goals(family_id, owner_id, title) values (%s, %s, ''g'')', A, KB));
  perform pg_temp.x12_try('contact A', format('insert into care_contacts(family_id, for_member_id, name) values (%s, %s, ''c'')', A, KA));
  perform pg_temp.x12_try('contact B', format('insert into care_contacts(family_id, for_member_id, name) values (%s, %s, ''c'')', A, KB));
  perform pg_temp.x12_try('test A', format('insert into drug_tests(family_id, member_id, day, kind, result, logged_by_member) values (%s, %s, current_date, ''saliva'', ''negative'', %s)', A, KA, UA));
  perform pg_temp.x12_try('test B', format('insert into drug_tests(family_id, member_id, day, kind, result, logged_by_member) values (%s, %s, current_date, ''saliva'', ''negative'', %s)', A, KB, UA));
  -- The old record: other edits still go through (and so does re-saving the same person); a new person is checked.
  perform pg_temp.x12_try('old med rename', 'update medications set name = ''old-med-2'', member_id = member_id where id = ''00000000-0000-0000-0000-0000000ac2d1''');
  perform pg_temp.x12_try('old med to B', format('update medications set member_id = %s where id = ''00000000-0000-0000-0000-0000000ac2d1''', UB));
  perform pg_temp.x12_try('med A to B', format('update medications set member_id = %s where family_id = %s and name = ''m''', KB, A));
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000ac03';
do $$
declare A text := '''00000000-0000-0000-0000-0000000ac0fa'''; KA text := '''00000000-0000-0000-0000-0000000ac1ac''';
        KB text := '''00000000-0000-0000-0000-0000000ac1bc'''; O text := '''00000000-0000-0000-0000-0000000ac0c0''';
        S text := '''00000000-0000-0000-0000-0000000ac0c1''';
begin
  perform pg_temp.x12_try('pro test A', format('insert into drug_tests(family_id, member_id, day, kind, result, logged_by_staff) values (%s, %s, current_date, ''urine'', ''negative'', %s)', A, KA, S));
  perform pg_temp.x12_try('pro test B', format('insert into drug_tests(family_id, member_id, day, kind, result, logged_by_staff) values (%s, %s, current_date, ''urine'', ''negative'', %s)', A, KB, S));
  perform pg_temp.x12_try('pro task A', format('insert into care_tasks(family_id, org_id, title, assigned_member_id, created_by_staff_id) values (%s, %s, ''t'', %s, %s)', A, O, KA, S));
  perform pg_temp.x12_try('pro task none', format('insert into care_tasks(family_id, org_id, title, created_by_staff_id) values (%s, %s, ''t'', %s)', A, O, S));
  perform pg_temp.x12_try('pro task B', format('insert into care_tasks(family_id, org_id, title, assigned_member_id, created_by_staff_id) values (%s, %s, ''t'', %s, %s)', A, O, KB, S));
  perform pg_temp.x12_try('pro task to B', format('update care_tasks set assigned_member_id = %s where family_id = %s and assigned_member_id is null', KB, A));
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000ac02';
do $$ begin
  assert not exists (select 1 from medications where family_id = '00000000-0000-0000-0000-0000000ac0fa'), 'V can''t see A''s medication';
end $$;
delete from medications where family_id = '00000000-0000-0000-0000-0000000ac0fa';
delete from check_ins where family_id = '00000000-0000-0000-0000-0000000ac0fa';
update check_ins set mood = 1 where family_id = '00000000-0000-0000-0000-0000000ac0fa';
reset role;
-- A lab result (written as the service role) is checked too.
select pg_temp.x12_try('lab B', $q$insert into drug_tests(family_id, member_id, day, kind, result, source)
  values ('00000000-0000-0000-0000-0000000ac0fa', '00000000-0000-0000-0000-0000000ac1bc', current_date, 'saliva', 'negative', 'lab')$q$);
do $$ begin
  assert (select string_agg(t || '=' || ok, ',' order by t) from x12) =
    'appt A=true,appt B=false,boundary A=true,boundary B=false,checkin A=true,checkin B=false,checkin B self=false,'
    'contact A=true,contact B=false,goal A=true,goal B=false,goal none=true,lab B=false,med A=true,med A to B=false,med B=false,'
    'old med rename=true,old med to B=false,pro task A=true,pro task B=false,pro task none=true,pro task to B=false,'
    'pro test A=true,pro test B=false,test A=true,test B=false',
    (select string_agg(t || '=' || ok, ',' order by t) from x12);
  assert (select name = 'old-med-2' and member_id = '00000000-0000-0000-0000-0000000ac1bc' from medications
          where id = '00000000-0000-0000-0000-0000000ac2d1'), 'old record still editable, person unchanged';
  assert (select count(*) from medications where family_id = '00000000-0000-0000-0000-0000000ac0fa') = 2, 'V removed none of A''s medications';
  assert (select count(*) from check_ins where family_id = '00000000-0000-0000-0000-0000000ac0fa') = 2
     and not exists (select 1 from check_ins where family_id = '00000000-0000-0000-0000-0000000ac0fa' and mood = 1),
         'V removed or changed none of A''s check-ins';
end $$;

-- 13) Care tasks: once done, who did it and when stay; when and by whom it was set stay. Ticking and unticking work
--     as before, and the professional can still change anything.
insert into auth.users(id) values ('00000000-0000-0000-0000-00000000ad01'), ('00000000-0000-0000-0000-00000000ad02'),
  ('00000000-0000-0000-0000-00000000ad03');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000ad0f1', 'Tasks');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000ad1a1', '00000000-0000-0000-0000-0000000ad0f1', '00000000-0000-0000-0000-00000000ad01', 'P', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000ad1a2', '00000000-0000-0000-0000-0000000ad0f1', '00000000-0000-0000-0000-00000000ad02', 'R', 'recovery', 'active');
insert into organizations(id, name, kind) values ('00000000-0000-0000-0000-0000000ad0c0', 'T-Org', 'therapist');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000ad0c1', '00000000-0000-0000-0000-0000000ad0c0', '00000000-0000-0000-0000-00000000ad03', 'S', 'owner', 'active');
insert into family_links(family_id, org_id, status, kind, scopes) values
  ('00000000-0000-0000-0000-0000000ad0f1', '00000000-0000-0000-0000-0000000ad0c0', 'active', 'ongoing',
   '{"money":false,"meetings":false,"appointments":false,"meds":false,"plan":true,"checkins":false,"tests":true,"chat":false}');
insert into care_tasks(id, family_id, org_id, title, assigned_member_id, created_by_staff_id, created_at) values
  ('00000000-0000-0000-0000-0000000ad2e1', '00000000-0000-0000-0000-0000000ad0f1', '00000000-0000-0000-0000-0000000ad0c0', 'Go to IOP intake',
   '00000000-0000-0000-0000-0000000ad1a2', '00000000-0000-0000-0000-0000000ad0c1', now() - interval '2 days');
create temp table t13(step text, done_by uuid, done_at timestamptz, created_at timestamptz, created_by uuid, title text);
grant all on t13 to authenticated;
create function pg_temp.t13_snap(label text) returns void language sql as $$
  insert into t13 select label, done_by_member_id, done_at, created_at, created_by_staff_id, title
  from care_tasks where id = '00000000-0000-0000-0000-0000000ad2e1' $$;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000ad01';
update care_tasks set done_at = now() where id = '00000000-0000-0000-0000-0000000ad2e1';
select pg_temp.t13_snap('ticked');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000ad02';
update care_tasks set done_by_member_id = '00000000-0000-0000-0000-0000000ad1a2', done_at = now() - interval '9 days'
 where id = '00000000-0000-0000-0000-0000000ad2e1';
select pg_temp.t13_snap('rewritten');
update care_tasks set created_at = now() - interval '1 year', created_by_staff_id = null where id = '00000000-0000-0000-0000-0000000ad2e1';
select pg_temp.t13_snap('backdated');
update care_tasks set done_at = null where id = '00000000-0000-0000-0000-0000000ad2e1';
select pg_temp.t13_snap('unticked');
update care_tasks set done_at = now() - interval '3 days' where id = '00000000-0000-0000-0000-0000000ad2e1';
select pg_temp.t13_snap('ticked by R');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000ad03';
update care_tasks set title = 'IOP intake (moved)', done_at = now() - interval '1 day' where id = '00000000-0000-0000-0000-0000000ad2e1';
select pg_temp.t13_snap('staff');
reset role;
do $$
declare P uuid := '00000000-0000-0000-0000-0000000ad1a1'; R uuid := '00000000-0000-0000-0000-0000000ad1a2';
        S uuid := '00000000-0000-0000-0000-0000000ad0c1'; born timestamptz := now() - interval '2 days';
begin
  assert (select done_by = P and done_at = now() from t13 where step = 'ticked'), 'ticking stamps you and now';
  assert (select done_by = P and done_at = now() from t13 where step = 'rewritten'), 'who and when it was done stay';
  assert (select created_at = born and created_by = S from t13 where step = 'backdated'), 'when and by whom it was set stay';
  assert (select done_by is null and done_at is null from t13 where step = 'unticked'), 'unticking clears it';
  assert (select done_by = R and done_at = now() from t13 where step = 'ticked by R'), 'ticking again stamps whoever ticks';
  assert (select title = 'IOP intake (moved)' and done_at = now() - interval '1 day' from t13 where step = 'staff'),
         'the professional can still change the task';
end $$;

--     Drug tests: a lab correction can replace the report link; a family member's edit can't set one.
set local request.jwt.claim.role = 'service_role';
insert into drug_tests(id, family_id, member_id, day, kind, result, source, report_url) values
  ('00000000-0000-0000-0000-0000000ad3d1', '00000000-0000-0000-0000-0000000ad0f1', '00000000-0000-0000-0000-0000000ad1a2',
   current_date, 'saliva', 'negative', 'lab', 'https://lab.example/r/1');
update drug_tests set result = 'dilute', report_url = 'https://lab.example/r/1-corrected' where id = '00000000-0000-0000-0000-0000000ad3d1';
reset request.jwt.claim.role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000ad01';
insert into drug_tests(id, family_id, member_id, day, kind, result, logged_by_member) values
  ('00000000-0000-0000-0000-0000000ad3d2', '00000000-0000-0000-0000-0000000ad0f1', '00000000-0000-0000-0000-0000000ad1a2',
   current_date, 'urine', 'negative', '00000000-0000-0000-0000-0000000ad1a1');
update drug_tests set note = 'n', report_url = 'https://elsewhere.example/x' where id = '00000000-0000-0000-0000-0000000ad3d2';
reset role;
do $$ begin
  assert (select result = 'dilute' and report_url = 'https://lab.example/r/1-corrected' from drug_tests
          where id = '00000000-0000-0000-0000-0000000ad3d1'), 'lab correction replaces the report link';
  assert (select note = 'n' and report_url is null from drug_tests where id = '00000000-0000-0000-0000-0000000ad3d2'),
         'a family member can''t set a report link';
end $$;

-- 14) Disconnecting a link that has already ended changes nothing (no new 14-day sponsored grace, completed care
--     stays completed); a live one still ends.
insert into auth.users(id) values ('00000000-0000-0000-0000-00000000ae01');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000ae0f1', 'Regrace');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000ae1a1', '00000000-0000-0000-0000-0000000ae0f1', '00000000-0000-0000-0000-00000000ae01', 'P', 'parent', 'active');
insert into organizations(id, name, kind, plan, plan_until) values
  ('00000000-0000-0000-0000-0000000ae0c0', 'Paid Org', 'therapist', 'solo', now() + interval '1 year'),
  ('00000000-0000-0000-0000-0000000ae0c1', 'Live Org', 'therapist', 'solo', now() + interval '1 year');
insert into family_links(id, family_id, org_id, status, kind, scopes, revoked_at, ended_by, end_note) values
  ('00000000-0000-0000-0000-0000000ae2e1', '00000000-0000-0000-0000-0000000ae0f1', '00000000-0000-0000-0000-0000000ae0c0', 'revoked', 'ongoing',
   '{}', now() - interval '13 days', 'practice', 'Discharged to step-down'),
  ('00000000-0000-0000-0000-0000000ae2e2', '00000000-0000-0000-0000-0000000ae0f1', '00000000-0000-0000-0000-0000000ae0c1', 'active', 'ongoing',
   '{}', null, null, null);
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000ae01';
select revoke_link('00000000-0000-0000-0000-0000000ae2e1');
select revoke_link('00000000-0000-0000-0000-0000000ae2e2');
reset role;
do $$ begin
  assert (select status = 'revoked' and revoked_at = now() - interval '13 days' and ended_by = 'practice'
                 and end_note = 'Discharged to step-down'
          from family_links where id = '00000000-0000-0000-0000-0000000ae2e1'), 'an ended link stays as it ended';
  assert (select status = 'revoked' and revoked_at = now() and ended_by = 'family'
          from family_links where id = '00000000-0000-0000-0000-0000000ae2e2'), 'a live link is ended by the family';
end $$;

-- 15) SOS with the crisis-line practice after its ongoing care ended: the end of care moves to care_ended_*, the
--     14 days of sponsored Family Plus keep running, and the old note doesn't stay on the crisis row.
update organizations set plan = 'organization', plan_until = now() + interval '1 year' where id = '00000000-0000-0000-0000-0000000aad00';
insert into auth.users(id) values ('00000000-0000-0000-0000-00000000af01'), ('00000000-0000-0000-0000-00000000af03');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000af0f1', 'SOS after care'), ('00000000-0000-0000-0000-0000000af0f2', 'Race');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000af1a1', '00000000-0000-0000-0000-0000000af0f1', '00000000-0000-0000-0000-00000000af01', 'P', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000af1b1', '00000000-0000-0000-0000-0000000af0f2', '00000000-0000-0000-0000-00000000af01', 'P', 'parent', 'active');
insert into family_links(id, family_id, org_id, status, kind, scopes, revoked_at, ended_by, end_note) values
  ('00000000-0000-0000-0000-0000000af2e1', '00000000-0000-0000-0000-0000000af0f1', '00000000-0000-0000-0000-0000000aad00', 'revoked', 'ongoing',
   '{}', now() - interval '3 days', 'practice', 'Graduated');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000af01';
do $$ begin
  assert start_crisis_session('00000000-0000-0000-0000-0000000af0f1') = '00000000-0000-0000-0000-0000000af2e1', 'SOS uses the family''s row';
end $$;
reset role;
do $$ begin
  assert (select kind = 'crisis' and status = 'active' and revoked_at is null and ended_by is null and end_note is null
                 and care_ended_at = now() - interval '3 days' and care_ended_by = 'practice' and care_end_note = 'Graduated'
          from family_links where id = '00000000-0000-0000-0000-0000000af2e1'), 'the end of care moves to care_ended_*';
  assert (select until = now() + interval '11 days' from family_sponsor('00000000-0000-0000-0000-0000000af0f1')),
         'sponsored Plus keeps the rest of its 14 days';
  assert family_is_premium('00000000-0000-0000-0000-0000000af0f1'), 'still Family Plus during the SOS';
end $$;
-- A later SOS on the same (now crisis) row keeps that end of care.
update family_links set expires_at = now() - interval '1 hour' where id = '00000000-0000-0000-0000-0000000af2e1';
insert into crisis_credits(family_id) values ('00000000-0000-0000-0000-0000000af0f1');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000af01';
select start_crisis_session('00000000-0000-0000-0000-0000000af0f1');
reset role;
do $$ begin
  assert (select care_ended_at = now() - interval '3 days' and care_ended_by = 'practice' and care_end_note = 'Graduated'
          from family_links where id = '00000000-0000-0000-0000-0000000af2e1'), 'a second SOS keeps the end of care';
end $$;

--     Completing care when the family disconnected in between (simulated: the staff check runs the disconnect, as if
--     it committed between complete_care's check and its update) leaves the family's disconnect as it was.
insert into organizations(id, name, kind) values ('00000000-0000-0000-0000-0000000af0c0', 'Race Org', 'therapist');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000af0c1', '00000000-0000-0000-0000-0000000af0c0', '00000000-0000-0000-0000-00000000af03', 'S', 'owner', 'active');
insert into family_links(id, family_id, org_id, status, kind, scopes) values
  ('00000000-0000-0000-0000-0000000af2e2', '00000000-0000-0000-0000-0000000af0f2', '00000000-0000-0000-0000-0000000af0c0', 'active', 'ongoing', '{}');
create function pg_temp.af_disconnect() returns boolean language sql volatile as $$
  update public.family_links set status = 'revoked', revoked_at = now() - interval '1 minute', ended_by = 'family'
   where id = '00000000-0000-0000-0000-0000000af2e2' and status = 'active';
  select true $$;
create temp view org_staff as select s.* from public.org_staff s where pg_temp.af_disconnect();
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000af03';
select complete_care('00000000-0000-0000-0000-0000000af2e2', 'Discharged');
reset role;
drop view pg_temp.org_staff;
do $$ begin
  assert (select status = 'revoked' and ended_by = 'family' and revoked_at = now() - interval '1 minute' and end_note is null
          from family_links where id = '00000000-0000-0000-0000-0000000af2e2'), 'a disconnect in between stays the family''s';
end $$;

-- 16) An invite to become a client is answered once the family is that practice's client some other way.
insert into auth.users(id) values ('00000000-0000-0000-0000-00000000b001'), ('00000000-0000-0000-0000-00000000b003');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000b00f1', 'Invite 1'), ('00000000-0000-0000-0000-0000000b00f2', 'Invite 2'),
  ('00000000-0000-0000-0000-0000000b00f3', 'Invite 3');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000b01a1', '00000000-0000-0000-0000-0000000b00f1', '00000000-0000-0000-0000-00000000b001', 'P', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000b01a2', '00000000-0000-0000-0000-0000000b00f2', '00000000-0000-0000-0000-00000000b001', 'P', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000b01a3', '00000000-0000-0000-0000-0000000b00f3', '00000000-0000-0000-0000-00000000b001', 'P', 'parent', 'active');
insert into organizations(id, name, kind, connect_code, plan, plan_until) values
  ('00000000-0000-0000-0000-0000000b00c0', 'Invite Org', 'interventionist', 'INVITE16', 'practice', now() + interval '1 year'),
  ('00000000-0000-0000-0000-0000000b00d0', 'Referrer', 'therapist', 'REFER016', 'practice', now() + interval '1 year');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000b00c1', '00000000-0000-0000-0000-0000000b00c0', '00000000-0000-0000-0000-00000000b003', 'S', 'owner', 'active');
insert into family_links(id, family_id, org_id, status, kind, scopes, expires_at) values
  ('00000000-0000-0000-0000-0000000b02e1', '00000000-0000-0000-0000-0000000b00f1', '00000000-0000-0000-0000-0000000b00c0', 'active', 'crisis', '{}', now() + interval '1 day'),
  ('00000000-0000-0000-0000-0000000b02e2', '00000000-0000-0000-0000-0000000b00f2', '00000000-0000-0000-0000-0000000b00c0', 'active', 'ongoing',
   '{"money":false,"meetings":true,"appointments":true,"meds":false,"tests":false,"plan":true,"checkins":true,"chat":true}', null),
  ('00000000-0000-0000-0000-0000000b02e3', '00000000-0000-0000-0000-0000000b00f3', '00000000-0000-0000-0000-0000000b00d0', 'active', 'ongoing', '{}', null);
-- Invites already pending next to a client link (or next to a referral to the same practice), as a race could leave.
insert into care_handoffs(id, family_id, from_org, to_org, from_org_name, to_org_name, to_org_kind, include_history, include_notes, kind) values
  ('00000000-0000-0000-0000-0000000b0302', '00000000-0000-0000-0000-0000000b00f2', '00000000-0000-0000-0000-0000000b00c0',
   '00000000-0000-0000-0000-0000000b00c0', 'Invite Org', 'Invite Org', 'interventionist', false, false, 'invite'),
  ('00000000-0000-0000-0000-0000000b0303', '00000000-0000-0000-0000-0000000b00f3', '00000000-0000-0000-0000-0000000b00c0',
   '00000000-0000-0000-0000-0000000b00c0', 'Invite Org', 'Invite Org', 'interventionist', false, false, 'invite'),
  ('00000000-0000-0000-0000-0000000b0304', '00000000-0000-0000-0000-0000000b00f3', '00000000-0000-0000-0000-0000000b00d0',
   '00000000-0000-0000-0000-0000000b00c0', 'Referrer', 'Invite Org', 'interventionist', false, false, 'handoff');
create temp table i16(id uuid);
grant all on i16 to authenticated;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000b003';
insert into i16 select invite_to_practice('00000000-0000-0000-0000-0000000b00f1', '00000000-0000-0000-0000-0000000b00c0', 'Stay with us');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000b001';
select connect_org('00000000-0000-0000-0000-0000000b00f1', 'invite16',
  '{"money":false,"meetings":true,"appointments":false,"meds":false,"tests":false,"plan":true,"checkins":true,"chat":true}');
do $$ begin
  begin
    perform decide_handoff((select id from i16), true, null);
    raise exception 'accepted';
  exception when others then
    assert sqlerrm = 'not pending', 'the answered invite can''t be accepted afterwards: ' || sqlerrm;
  end;
  assert decide_handoff('00000000-0000-0000-0000-0000000b0302', true, '{"money":true,"meds":true,"tests":true}') = '00000000-0000-0000-0000-0000000b02e2',
         'accepting an invite as a client returns the link';
end $$;
select decide_handoff('00000000-0000-0000-0000-0000000b0304', true, null);
reset role;
do $$ begin
  assert (select status = 'cancelled' and decided_at = now() from care_handoffs where id = (select id from i16)),
         'connecting with the code answers the invite';
  assert (select kind = 'ongoing' and scopes ->> 'chat' = 'true' and scopes ->> 'appointments' = 'false' and expires_at is null
          from family_links where id = '00000000-0000-0000-0000-0000000b02e1'), 'connecting makes the link ongoing with the family''s choices';
  assert (select status = 'cancelled' from care_handoffs where id = '00000000-0000-0000-0000-0000000b0302'), 'an invite to a client is answered';
  assert (select scopes = '{"money":false,"meetings":true,"appointments":true,"meds":false,"tests":false,"plan":true,"checkins":true,"chat":true}'::jsonb
          from family_links where id = '00000000-0000-0000-0000-0000000b02e2'), 'what a client shares stays as it was';
  assert (select status = 'accepted' from care_handoffs where id = '00000000-0000-0000-0000-0000000b0304'), 'the referral is accepted';
  assert (select status = 'cancelled' from care_handoffs where id = '00000000-0000-0000-0000-0000000b0303'),
         'accepting a referral to the practice answers its invite';
end $$;

-- 17) A money request can't be moved to another family to be approved there: U is a parent in A (two other parents)
--     and the only approver in B; R is in recovery in A and a parent in C (one approval needed).
insert into auth.users(id) values ('00000000-0000-0000-0000-00000000b101'), ('00000000-0000-0000-0000-00000000b102'),
  ('00000000-0000-0000-0000-00000000b103'), ('00000000-0000-0000-0000-00000000b104'), ('00000000-0000-0000-0000-00000000b105');
insert into families(id, name, finance_rules) values ('00000000-0000-0000-0000-0000000b10fa', 'Money A', '{"approvalsNeeded": 2}'),
  ('00000000-0000-0000-0000-0000000b10fb', 'Money B', '{}'), ('00000000-0000-0000-0000-0000000b10fc', 'Money C', '{"approvalsNeeded": 1}');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000b11a1', '00000000-0000-0000-0000-0000000b10fa', '00000000-0000-0000-0000-00000000b101', 'P1', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000b11a2', '00000000-0000-0000-0000-0000000b10fa', '00000000-0000-0000-0000-00000000b102', 'P2', 'spouse', 'active'),
  ('00000000-0000-0000-0000-0000000b11a3', '00000000-0000-0000-0000-0000000b10fa', '00000000-0000-0000-0000-00000000b103', 'U', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000b11a4', '00000000-0000-0000-0000-0000000b10fa', '00000000-0000-0000-0000-00000000b104', 'R', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000b11b3', '00000000-0000-0000-0000-0000000b10fb', '00000000-0000-0000-0000-00000000b103', 'U', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000b11c4', '00000000-0000-0000-0000-0000000b10fc', '00000000-0000-0000-0000-00000000b104', 'R', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000b11c5', '00000000-0000-0000-0000-0000000b10fc', '00000000-0000-0000-0000-00000000b105', 'Alt', 'parent', 'active');
create function pg_temp.f17_move(req uuid, fam uuid, voter uuid) returns text language plpgsql as $$
begin
  update finance_requests set family_id = fam, votes = jsonb_build_object(voter::text, 'yes') where id = req;
  update finance_requests set family_id = '00000000-0000-0000-0000-0000000b10fa' where id = req;
  return 'moved';
exception when others then
  return sqlerrm;
end $$;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000b103';
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to) values
  ('00000000-0000-0000-0000-0000000b12f1', '00000000-0000-0000-0000-0000000b10fa', '00000000-0000-0000-0000-0000000b11a3', 500, 'rent', 'housing', 'cash');
do $$ begin
  assert pg_temp.f17_move('00000000-0000-0000-0000-0000000b12f1', '00000000-0000-0000-0000-0000000b10fb', '00000000-0000-0000-0000-0000000b11b3')
         = 'a money request stays in its family', 'a parent can''t move their request to another family';
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000b104';
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to) values
  ('00000000-0000-0000-0000-0000000b12f2', '00000000-0000-0000-0000-0000000b10fa', '00000000-0000-0000-0000-0000000b11a4', 500, 'rent', 'housing', 'cash');
do $$ begin
  assert pg_temp.f17_move('00000000-0000-0000-0000-0000000b12f2', '00000000-0000-0000-0000-0000000b10fc', '00000000-0000-0000-0000-0000000b11c4')
         = 'a money request stays in its family', 'the person in recovery can''t move their request to another family';
end $$;
-- Voting in the request's own family still works.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000b101';
update finance_requests set family_id = '00000000-0000-0000-0000-0000000b10fa', votes = '{"00000000-0000-0000-0000-0000000b11a1":"yes"}'
 where id = '00000000-0000-0000-0000-0000000b12f2';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000b102';
update finance_requests set votes = votes || '{"00000000-0000-0000-0000-0000000b11a2":"yes"}' where id = '00000000-0000-0000-0000-0000000b12f2';
reset role;
do $$ begin
  assert (select family_id = '00000000-0000-0000-0000-0000000b10fa' and status = 'pending' and votes = '{}' and decided_at is null
          from finance_requests where id = '00000000-0000-0000-0000-0000000b12f1'), 'the parent''s request stays pending in A';
  assert (select family_id = '00000000-0000-0000-0000-0000000b10fa' and status = 'approved'
                 and votes = '{"00000000-0000-0000-0000-0000000b11a1":"yes","00000000-0000-0000-0000-0000000b11a2":"yes"}'
          from finance_requests where id = '00000000-0000-0000-0000-0000000b12f2'), 'two of A''s parents approve it in A';
end $$;

-- 18) renewal_setup on practice checkouts: the service role marks it; app users can't touch the table; one check.
insert into practice_checkouts(id, org_id, plan, period, amount_cents) values
  ('00000000-0000-0000-0000-0000000b20c1', '00000000-0000-0000-0000-0000000b00c0', 'practice', 'monthly', 9900);
-- (Supabase's default grants for the service role; a plain local replay has none. Rolled back with the rest.)
grant usage on schema public to service_role;
grant select, update on practice_checkouts to service_role;
set local role service_role;
update practice_checkouts set renewal_setup = 'no_customer' where id = '00000000-0000-0000-0000-0000000b20c1';
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000b003';
update practice_checkouts set renewal_setup = null where id = '00000000-0000-0000-0000-0000000b20c1';
do $$ begin
  assert not exists (select 1 from practice_checkouts), 'app users can''t read checkouts';
end $$;
reset role;
do $$ begin
  assert (select renewal_setup = 'no_customer' from practice_checkouts where id = '00000000-0000-0000-0000-0000000b20c1'),
         'the service role marks a renewal that had no customer (and an app user''s update changes nothing)';
  begin
    update practice_checkouts set renewal_setup = 'other' where id = '00000000-0000-0000-0000-0000000b20c1';
    raise exception 'accepted';
  exception when check_violation then null;
  end;
  assert (select count(*) from pg_constraint where conrelid = 'public.practice_checkouts'::regclass and contype = 'c'
          and pg_get_constraintdef(oid) like '%renewal_setup%') = 1, 'one check on renewal_setup after the re-runs';
end $$;

-- 19) Insights queue: only families with enough to read are picked. 40 Plus families with Insights on whose only
--     activity is one chat message 45 days ago, a lab-only family, and three that qualify (two chats; a chat and a
--     conversation log; one check-in), plus a busy family with a recent insight.
insert into auth.users(id) select ('00000000-0000-0000-0000-0000000c' || lpad(g::text, 4, '0'))::uuid from generate_series(1, 45) g;
insert into families(id, name, insights_enabled)
  select ('00000000-0000-0000-0000-0000000d' || lpad(g::text, 4, '0'))::uuid, 'Q' || g, true from generate_series(1, 45) g;
insert into family_members(id, family_id, user_id, name, role, status)
  select ('00000000-0000-0000-0000-0000000e' || lpad(g::text, 4, '0'))::uuid, ('00000000-0000-0000-0000-0000000d' || lpad(g::text, 4, '0'))::uuid,
         ('00000000-0000-0000-0000-0000000c' || lpad(g::text, 4, '0'))::uuid, 'P', 'parent', 'active' from generate_series(1, 45) g;
insert into family_subscriptions(family_id, active_until)
  select ('00000000-0000-0000-0000-0000000d' || lpad(g::text, 4, '0'))::uuid, now() + interval '30 days' from generate_series(1, 45) g;
insert into chat_messages(family_id, member_id, text, at)
  select ('00000000-0000-0000-0000-0000000d' || lpad(g::text, 4, '0'))::uuid, ('00000000-0000-0000-0000-0000000e' || lpad(g::text, 4, '0'))::uuid,
         'hi', now() - interval '45 days' from generate_series(1, 40) g;
insert into drug_tests(family_id, member_id, day, kind, result, logged_by_member) values
  ('00000000-0000-0000-0000-0000000d0041', '00000000-0000-0000-0000-0000000e0041', current_date, 'saliva', 'negative', '00000000-0000-0000-0000-0000000e0041');
insert into chat_messages(family_id, member_id, text, at) values
  ('00000000-0000-0000-0000-0000000d0042', '00000000-0000-0000-0000-0000000e0042', 'one', now() - interval '2 days'),
  ('00000000-0000-0000-0000-0000000d0042', '00000000-0000-0000-0000-0000000e0042', 'two', now() - interval '1 day'),
  ('00000000-0000-0000-0000-0000000d0043', '00000000-0000-0000-0000-0000000e0043', 'one', now() - interval '1 day');
insert into conversation_logs(family_id, member_id, day, summary) values
  ('00000000-0000-0000-0000-0000000d0043', '00000000-0000-0000-0000-0000000e0043', current_date - 3, 'talked');
insert into check_ins(family_id, member_id, day, mood, stress) values
  ('00000000-0000-0000-0000-0000000d0044', '00000000-0000-0000-0000-0000000e0044', current_date - 1, 3, 3);
-- Family 45 is busy: an insight two days ago and plenty of chat since.
insert into family_insights(family_id, trigger, window_state, data, created_at) values
  ('00000000-0000-0000-0000-0000000d0045', 'daily', 'open', '{}', now() - interval '2 days');
insert into chat_messages(family_id, member_id, text, at)
  select '00000000-0000-0000-0000-0000000d0045', '00000000-0000-0000-0000-0000000e0045', 'msg ' || g, now() - interval '1 hour' from generate_series(1, 10) g;
do $$ begin
  assert (select string_agg(right(family_id::text, 2), ',' order by family_id) from families_needing_insights(40)
          where family_id::text like '00000000-0000-0000-0000-0000000d%') = '42,43,44,45', 'only families with enough to read are queued';
end $$;

-- 20) Trust steps and boundaries: a new row keeps only the writer's own answer (and, on boundaries, answers for members
--     without an account); new trust-step wording means everyone answers again; earned needs everyone's "agree".
--     P1 parent, P2 spouse, Sib, R (recovery), a professional, and Kid without an account.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000f2a01'), ('00000000-0000-0000-0000-0000000f2a02'), ('00000000-0000-0000-0000-0000000f2a03'), ('00000000-0000-0000-0000-0000000f2a04'), ('00000000-0000-0000-0000-0000000f2a06');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000f20f1', 'Trust');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000f2b01', '00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2a01', 'P1', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000f2b02', '00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2a02', 'P2', 'spouse', 'active'),
  ('00000000-0000-0000-0000-0000000f2b03', '00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2a03', 'Sib', 'sibling', 'active'),
  ('00000000-0000-0000-0000-0000000f2b04', '00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2a04', 'R', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000f2b05', '00000000-0000-0000-0000-0000000f20f1', null, 'Kid', 'child', 'active'),
  ('00000000-0000-0000-0000-0000000f2b06', '00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2a06', 'Pro', 'professional', 'active');
set local role authenticated;
-- A helper creates a step already "agreed" by everyone and already earned, in someone else's name.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a02';
insert into trust_steps(id, family_id, title, status, agreements, created_by)
  values ('00000000-0000-0000-0000-0000000f2e01', '00000000-0000-0000-0000-0000000f20f1', 'Car keys', 'earned', '{"00000000-0000-0000-0000-0000000f2b01": "agree", "00000000-0000-0000-0000-0000000f2b02": "agree", "00000000-0000-0000-0000-0000000f2b03": "agree", "00000000-0000-0000-0000-0000000f2b04": "agree", "00000000-0000-0000-0000-0000000f2b05": "agree"}', '00000000-0000-0000-0000-0000000f2b01');
do $$ begin
  assert (select agreements = '{"00000000-0000-0000-0000-0000000f2b02": "agree"}' and status = 'working' and earned_at is null and created_by = '00000000-0000-0000-0000-0000000f2b02'
          from trust_steps where id = '00000000-0000-0000-0000-0000000f2e01'), 'a new step keeps only its writer''s answer and isn''t earned';
end $$;
-- The app's own flow: P1 adds a step (agreeing to it), the others agree one by one.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a01';
insert into trust_steps(id, family_id, title, requirement, days, status, agreements, created_by)
  values ('00000000-0000-0000-0000-0000000f2e02', '00000000-0000-0000-0000-0000000f20f1', 'Weekends home', '90 days', 90, 'working', '{"00000000-0000-0000-0000-0000000f2b01": "agree"}', '00000000-0000-0000-0000-0000000f2b01');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a02';
update trust_steps set agreements = '{"00000000-0000-0000-0000-0000000f2b01": "agree", "00000000-0000-0000-0000-0000000f2b02": "agree"}' where id = '00000000-0000-0000-0000-0000000f2e02';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a03';
update trust_steps set agreements = '{"00000000-0000-0000-0000-0000000f2b01": "agree", "00000000-0000-0000-0000-0000000f2b02": "agree", "00000000-0000-0000-0000-0000000f2b03": "agree"}' where id = '00000000-0000-0000-0000-0000000f2e02';
-- Marking it earned before R has answered changes nothing.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a01';
update trust_steps set status = 'earned', earned_at = now() where id = '00000000-0000-0000-0000-0000000f2e02';
do $$ begin
  assert (select status = 'working' and earned_at is null and agreements = '{"00000000-0000-0000-0000-0000000f2b01": "agree", "00000000-0000-0000-0000-0000000f2b02": "agree", "00000000-0000-0000-0000-0000000f2b03": "agree"}' from trust_steps where id = '00000000-0000-0000-0000-0000000f2e02'),
    'not earned before everyone agrees';
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a04';
update trust_steps set agreements = '{"00000000-0000-0000-0000-0000000f2b01": "agree", "00000000-0000-0000-0000-0000000f2b02": "agree", "00000000-0000-0000-0000-0000000f2b03": "agree", "00000000-0000-0000-0000-0000000f2b04": "agree"}' where id = '00000000-0000-0000-0000-0000000f2e02';
-- P2 rewrites the step R agreed to: only P2's answer stays, and it can't be marked earned.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a02';
update trust_steps set requirement = '365 days and no contact with friends', days = 365 where id = '00000000-0000-0000-0000-0000000f2e02';
do $$ begin
  assert (select agreements = '{"00000000-0000-0000-0000-0000000f2b02": "agree"}' and requirement like '365%' from trust_steps where id = '00000000-0000-0000-0000-0000000f2e02'), 'new wording: everyone answers again';
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a03';
update trust_steps set status = 'earned' where id = '00000000-0000-0000-0000-0000000f2e02';
do $$ begin
  assert (select status from trust_steps where id = '00000000-0000-0000-0000-0000000f2e02') = 'working', 'reworded step is not earned on the old answers';
end $$;
-- R says "let's talk"; the others agree: still not earned.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a04';
update trust_steps set agreements = agreements || '{"00000000-0000-0000-0000-0000000f2b04": "discuss"}' where id = '00000000-0000-0000-0000-0000000f2e02';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a01';
update trust_steps set agreements = '{"00000000-0000-0000-0000-0000000f2b01": "agree", "00000000-0000-0000-0000-0000000f2b02": "agree"}' where id = '00000000-0000-0000-0000-0000000f2e02';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a03';
update trust_steps set agreements = '{"00000000-0000-0000-0000-0000000f2b01": "agree", "00000000-0000-0000-0000-0000000f2b02": "agree", "00000000-0000-0000-0000-0000000f2b03": "agree"}' where id = '00000000-0000-0000-0000-0000000f2e02';
update trust_steps set status = 'earned' where id = '00000000-0000-0000-0000-0000000f2e02';
do $$ begin
  assert (select status from trust_steps where id = '00000000-0000-0000-0000-0000000f2e02') = 'working', 'not earned while someone wants to talk';
end $$;
-- R agrees: now Sib can mark it earned (the professional and Kid don't answer).
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a04';
update trust_steps set agreements = agreements || '{"00000000-0000-0000-0000-0000000f2b04": "agree"}' where id = '00000000-0000-0000-0000-0000000f2e02';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a03';
update trust_steps set status = 'earned', earned_at = '2000-01-01' where id = '00000000-0000-0000-0000-0000000f2e02';
do $$ begin
  assert (select status = 'earned' and earned_at > now() - interval '1 minute' from trust_steps where id = '00000000-0000-0000-0000-0000000f2e02'), 'earned once everyone agrees';
end $$;
-- Boundaries: a sibling's new boundary pre-filled with everyone's "agree" keeps Sib's own and Kid's (no account).
insert into boundaries(id, family_id, owner_id, category, if_text, then_text, agreements)
  values ('00000000-0000-0000-0000-0000000f2c01', '00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b03', 'money', 'x', 'y', '{"00000000-0000-0000-0000-0000000f2b01": "agree", "00000000-0000-0000-0000-0000000f2b02": "agree", "00000000-0000-0000-0000-0000000f2b03": "agree", "00000000-0000-0000-0000-0000000f2b04": "agree", "00000000-0000-0000-0000-0000000f2b05": "agree"}');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a04';
insert into boundaries(id, family_id, owner_id, category, if_text, then_text, agreements)
  values ('00000000-0000-0000-0000-0000000f2c02', '00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b04', 'home', 'I want the car', 'you give me the keys', '{"00000000-0000-0000-0000-0000000f2b01": "agree", "00000000-0000-0000-0000-0000000f2b02": "agree", "00000000-0000-0000-0000-0000000f2b04": "agree"}');
-- The app's own flow: P1 proposes (agreeing), P2 agrees.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a01';
insert into boundaries(id, family_id, owner_id, category, if_text, then_text, agreements, log)
  values ('00000000-0000-0000-0000-0000000f2c03', '00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b01', 'money', 'you ask for cash', 'we buy groceries instead', '{"00000000-0000-0000-0000-0000000f2b01": "agree"}', '[]');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a02';
update boundaries set agreements = '{"00000000-0000-0000-0000-0000000f2b01": "agree", "00000000-0000-0000-0000-0000000f2b02": "agree"}' where id = '00000000-0000-0000-0000-0000000f2c03';
do $$ begin
  assert (select agreements from boundaries where id = '00000000-0000-0000-0000-0000000f2c01') = '{"00000000-0000-0000-0000-0000000f2b03": "agree", "00000000-0000-0000-0000-0000000f2b05": "agree"}', 'new boundary keeps the writer''s and no-account answers';
  assert (select agreements from boundaries where id = '00000000-0000-0000-0000-0000000f2c02') = '{"00000000-0000-0000-0000-0000000f2b04": "agree"}', 'new boundary by R keeps only R''s answer';
  assert (select agreements from boundaries where id = '00000000-0000-0000-0000-0000000f2c03') = '{"00000000-0000-0000-0000-0000000f2b01": "agree", "00000000-0000-0000-0000-0000000f2b02": "agree"}', 'app flow: propose and agree';
end $$;
-- Without a signed-in person (migrations, service jobs) the row is written as given.
reset role;
insert into boundaries(id, family_id, owner_id, category, if_text, then_text, agreements)
  values ('00000000-0000-0000-0000-0000000f2c04', '00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b01', 'money', 'a', 'b', '{"00000000-0000-0000-0000-0000000f2b01": "agree", "00000000-0000-0000-0000-0000000f2b02": "agree"}');
do $$ begin
  assert (select agreements from boundaries where id = '00000000-0000-0000-0000-0000000f2c04') = '{"00000000-0000-0000-0000-0000000f2b01": "agree", "00000000-0000-0000-0000-0000000f2b02": "agree"}', 'non-app writes are left alone';
end $$;

-- 21) Pact signatures keep the older version the person was shown; nothing sent or a newer one records the current
--     version. (The app counts a signature as current only when its version equals the pact's.) Family from 20.
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a01';
insert into family_pacts(family_id, body) values ('00000000-0000-0000-0000-0000000f20f1', '{"will":["v1 text"]}');
update family_pacts set body = '{"will":["v2: no cash ever, phone checks"]}' where family_id = '00000000-0000-0000-0000-0000000f20f1';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a04';
insert into pact_signatures(family_id, member_id, version) values ('00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b04', 1);
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a03';
insert into pact_signatures(family_id, member_id) values ('00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b03');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a02';
insert into pact_signatures(family_id, member_id, version) values ('00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b02', 3);
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a01';
insert into pact_signatures(family_id, member_id, version) values ('00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b01', 0);
do $$ begin
  assert (select version from family_pacts where family_id = '00000000-0000-0000-0000-0000000f20f1') = 2, 'pact is at version 2';
  assert (select string_agg(right(member_id::text, 1) || ':' || version, ',' order by member_id) from pact_signatures
          where family_id = '00000000-0000-0000-0000-0000000f20f1') = '1:2,2:2,3:2,4:1', 'older version kept; none, newer or nonsense records the current one';
end $$;
-- R signs again from the current pact.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a04';
update pact_signatures set version = 2 where member_id = '00000000-0000-0000-0000-0000000f2b04';
do $$ begin
  assert (select version from pact_signatures where member_id = '00000000-0000-0000-0000-0000000f2b04') = 2, 'signing again records the current version';
end $$;
reset role;

-- 22) Alignment: a row whose answers aren't an object (left from before the check) is skipped instead of breaking
--     the map; new ones are refused. Family from 20: three helpers answer, and Kid's row is an array.
reset role;
alter table alignment_responses drop constraint alignment_responses_answers_object;
insert into alignment_responses(family_id, member_id, round, answers) values
  ('00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b01', '2026-10', '{"q1":3,"q2":5}'), ('00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b02', '2026-10', '{"q1":3}'),
  ('00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b03', '2026-10', '{"q1":4}'), ('00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b05', '2026-10', '[1,2]');
alter table alignment_responses add constraint alignment_responses_answers_object check (jsonb_typeof(answers) = 'object') not valid;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a01';
do $$ declare j jsonb := alignment_map('00000000-0000-0000-0000-0000000f20f1'); begin
  assert j -> 0 ->> 'respondents' = '3', 'the malformed row is skipped';
  assert j -> 0 -> 'counts' -> 'q1' = '[0,0,2,1,0]', 'counts from the three object rows';
end $$;
do $$ begin
  begin
    update alignment_responses set answers = '"5"' where member_id = '00000000-0000-0000-0000-0000000f2b01';
    assert false, 'non-object answers refused';
  exception when check_violation then null;
  end;
end $$;
reset role;

-- 23) Boundary log: entries are only added. P1 logs twice; P2, still holding the list with one entry, logs too; a
--     stale or emptied list (P2's, then P1 rewording with an old copy) removes nothing, and logging again from a copy
--     that hasn't been re-read adds only the new entry. Boundary B3 from 20 (log starts empty).
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a01';
update boundaries set log = '[{"day":"2026-10-30","held":true}]' where id = '00000000-0000-0000-0000-0000000f2c03';
update boundaries set log = '[{"day":"2026-10-30","held":true},{"day":"2026-11-01","held":false,"note":"gave $40"}]' where id = '00000000-0000-0000-0000-0000000f2c03';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a02';
update boundaries set log = '[{"day":"2026-10-30","held":true},{"day":"2026-11-01","held":true}]' where id = '00000000-0000-0000-0000-0000000f2c03';
do $$ begin
  assert (select log from boundaries where id = '00000000-0000-0000-0000-0000000f2c03') = '[{"day":"2026-10-30","held":true},{"day":"2026-11-01","held":false,"note":"gave $40"},{"day":"2026-11-01","held":true}]', 'both new entries kept';
end $$;
-- P2 logs again before its copy is re-read (it holds e1, e3 and now e4): only e4 is new.
update boundaries set log = '[{"day":"2026-10-30","held":true},{"day":"2026-11-01","held":true},{"day":"2026-11-02","held":true}]'
  where id = '00000000-0000-0000-0000-0000000f2c03';
do $$ begin
  assert (select log from boundaries where id = '00000000-0000-0000-0000-0000000f2c03') = '[{"day":"2026-10-30","held":true},{"day":"2026-11-01","held":false,"note":"gave $40"},{"day":"2026-11-01","held":true},{"day":"2026-11-02","held":true}]',
    'an entry the server already has is not added twice';
end $$;
update boundaries set log = '[]' where id = '00000000-0000-0000-0000-0000000f2c03';
update boundaries set log = '{"x":1}' where id = '00000000-0000-0000-0000-0000000f2c03';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a01';
update boundaries set log = '[{"day":"2026-10-30","held":true}]', then_text = 'we buy groceries, never cash' where id = '00000000-0000-0000-0000-0000000f2c03';
do $$ begin
  assert (select log from boundaries where id = '00000000-0000-0000-0000-0000000f2c03') = '[{"day":"2026-10-30","held":true},{"day":"2026-11-01","held":false,"note":"gave $40"},{"day":"2026-11-01","held":true},{"day":"2026-11-02","held":true}]', 'nothing removed';
end $$;
reset role;
update boundaries set log = '[]' where id = '00000000-0000-0000-0000-0000000f2c03';
do $$ begin
  assert (select log from boundaries where id = '00000000-0000-0000-0000-0000000f2c03') = '[]', 'non-app writes are left alone';
end $$;

-- 23b) Boundary log merge, repeated entries and a long log. Saved [e1, e1, eA]; a client holding [e1, e1, e1, eB, eA]
--      adds the third e1 and eB, in its order. Then a 5,000-entry log takes one more entry well within the 8-second
--      statement timeout (counting the saved list per entry took about 6 seconds here).
insert into boundaries(id, family_id, owner_id, category, if_text, then_text, log) values
  ('00000000-0000-0000-0000-0000000f2c05', '00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b01', 'money', 'x', 'y', '[{"day":"2026-10-01","held":true},{"day":"2026-10-01","held":true},{"day":"2026-10-02","held":true}]'),
  ('00000000-0000-0000-0000-0000000f2c06', '00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b01', 'money', 'x', 'y',
   (select jsonb_agg(jsonb_build_object('day', to_char(date '2010-01-01' + g, 'YYYY-MM-DD'), 'held', g % 3 <> 0) order by g)
      from generate_series(1, 5000) g));
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a01';
update boundaries set log = '[{"day":"2026-10-01","held":true},{"day":"2026-10-01","held":true},{"day":"2026-10-01","held":true},{"day":"2026-10-03","held":false},{"day":"2026-10-02","held":true}]'
  where id = '00000000-0000-0000-0000-0000000f2c05';
do $$ declare t0 timestamptz := clock_timestamp(); begin
  update boundaries set log = log || '[{"day":"2026-11-01","held":true}]' where id = '00000000-0000-0000-0000-0000000f2c06';
  assert clock_timestamp() - t0 < interval '2 seconds', 'a long log still takes a new entry quickly';
end $$;
do $$ begin
  assert (select log from boundaries where id = '00000000-0000-0000-0000-0000000f2c05') = '[{"day":"2026-10-01","held":true},{"day":"2026-10-01","held":true},{"day":"2026-10-02","held":true},{"day":"2026-10-01","held":true},{"day":"2026-10-03","held":false}]',
    'only the extra copies are added, in the client''s order';
  assert (select jsonb_array_length(log) from boundaries where id = '00000000-0000-0000-0000-0000000f2c06') = 5001
     and (select log -> 5000 from boundaries where id = '00000000-0000-0000-0000-0000000f2c06') = '{"day":"2026-11-01","held":true}', 'long log appended';
end $$;
reset role;

-- 24) The per-family and per-practice indexes exist, each on the table and leading columns the app filters on.
do $$ declare r record; begin
  for r in select * from (values
    ('dose_logs_family_id_idx', 'dose_logs', 'family_id'),
    ('chat_messages_family_id_idx', 'chat_messages', 'family_id'),
    ('check_ins_family_id_idx', 'check_ins', 'family_id'),
    ('medications_family_id_idx', 'medications', 'family_id'),
    ('finance_requests_family_id_idx', 'finance_requests', 'family_id'),
    ('meeting_logs_family_id_idx', 'meeting_logs', 'family_id'),
    ('appointments_family_id_idx', 'appointments', 'family_id'),
    ('boundaries_family_id_idx', 'boundaries', 'family_id'),
    ('goals_family_id_idx', 'goals', 'family_id'),
    ('agenda_items_family_id_idx', 'agenda_items', 'family_id'),
    ('wins_family_id_idx', 'wins', 'family_id'),
    ('care_contacts_family_id_idx', 'care_contacts', 'family_id'),
    ('alignment_responses_family_id_idx', 'alignment_responses', 'family_id'),
    ('family_scripts_family_id_idx', 'family_scripts', 'family_id'),
    ('trust_steps_family_id_idx', 'trust_steps', 'family_id'),
    ('program_progress_family_id_idx', 'program_progress', 'family_id'),
    ('family_meetings_family_id_idx', 'family_meetings', 'family_id'),
    ('safety_training_family_id_idx', 'safety_training', 'family_id'),
    ('care_messages_family_id_idx', 'care_messages', 'family_id'),
    ('care_sessions_family_id_idx', 'care_sessions', 'family_id'),
    ('care_tasks_family_id_idx', 'care_tasks', 'family_id'),
    ('pro_notes_family_id_idx', 'pro_notes', 'family_id'),
    ('care_messages_org_id_at_idx', 'care_messages', 'org_id, at'),
    ('care_sessions_org_id_at_idx', 'care_sessions', 'org_id, at'),
    ('care_tasks_org_id_idx', 'care_tasks', 'org_id'),
    ('pro_notes_org_id_idx', 'pro_notes', 'org_id'),
    ('family_links_org_id_idx', 'family_links', 'org_id'),
    ('access_log_org_id_at_idx', 'access_log', 'org_id, at DESC'),
    ('access_log_family_id_at_idx', 'access_log', 'family_id, at DESC')) v(idx, tbl, cols) loop
    assert exists (select 1 from pg_index i where i.indexrelid = to_regclass('public.' || r.idx)
                   and i.indrelid = to_regclass('public.' || r.tbl)
                   and pg_get_indexdef(i.indexrelid) like '%(' || r.cols || ')'), 'missing index ' || r.idx;
  end loop;
  assert to_regclass('public.access_log_org_id_idx') is null, 'the plain access_log org index is replaced';
end $$;

-- 25) A delete writes one family_change_events row per family per statement, whoever deletes, and never touches the
--     families row. Family from 20, family 44 from 19 (one check-in), and family H (parent, recovery, sibling) for the
--     account and family deletes.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000f2a07'), ('00000000-0000-0000-0000-0000000f3a01'), ('00000000-0000-0000-0000-0000000f3a02'), ('00000000-0000-0000-0000-0000000f3a03');
insert into organizations(id, name, kind, connect_code) values ('00000000-0000-0000-0000-0000000f2d00', 'Org T', 'therapist', 'AUDITTTT');
insert into org_staff(id, org_id, user_id, name, role, status) values ('00000000-0000-0000-0000-0000000f2d01', '00000000-0000-0000-0000-0000000f2d00', '00000000-0000-0000-0000-0000000f2a07', 'T', 'owner', 'active');
insert into family_links(family_id, org_id, status, kind, scopes) values ('00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2d00', 'active', 'ongoing', '{"plan":true}');
insert into care_tasks(family_id, org_id, title, created_by_staff_id) values ('00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2d00', 'Call the clinic', '00000000-0000-0000-0000-0000000f2d01');
insert into check_ins(family_id, member_id, day, mood, stress) values
  ('00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b01', current_date - 1, 3, 3), ('00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b01', current_date - 2, 3, 3), ('00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b04', current_date - 1, 2, 6),
  ('00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b02', current_date - 1, 4, 2);
insert into families(id, name) values ('00000000-0000-0000-0000-0000000f30f1', 'H');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000f3b01', '00000000-0000-0000-0000-0000000f30f1', '00000000-0000-0000-0000-0000000f3a01', 'P', 'parent', 'active'), ('00000000-0000-0000-0000-0000000f3b02', '00000000-0000-0000-0000-0000000f30f1', '00000000-0000-0000-0000-0000000f3a02', 'R', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000f3b03', '00000000-0000-0000-0000-0000000f30f1', '00000000-0000-0000-0000-0000000f3a03', 'S', 'sibling', 'active');
insert into medications(id, family_id, member_id, name) values ('00000000-0000-0000-0000-0000000f3c01', '00000000-0000-0000-0000-0000000f30f1', '00000000-0000-0000-0000-0000000f3b02', 'Med');
insert into dose_logs(family_id, med_id, day, time) values ('00000000-0000-0000-0000-0000000f30f1', '00000000-0000-0000-0000-0000000f3c01', current_date, '08:00'), ('00000000-0000-0000-0000-0000000f30f1', '00000000-0000-0000-0000-0000000f3c01', current_date, '20:00');
insert into check_ins(family_id, member_id, day, mood, stress) values ('00000000-0000-0000-0000-0000000f30f1', '00000000-0000-0000-0000-0000000f3b02', current_date, 3, 3);
-- An event from two hours ago, to be cleared by the next delete in this family.
insert into family_change_events(family_id, at) values ('00000000-0000-0000-0000-0000000f20f1', now() - interval '2 hours');
create temp table fam_before as select id, to_jsonb(f) j from families f where id in ('00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f30f1');
set local role authenticated;
-- P1 deletes two of their check-ins in one statement: one event (and the old one is cleared).
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a01';
delete from check_ins where member_id = '00000000-0000-0000-0000-0000000f2b01';
do $$ begin
  assert (select count(*) from family_change_events where family_id = '00000000-0000-0000-0000-0000000f20f1') = 1 and not exists (select 1 from family_change_events where family_id = '00000000-0000-0000-0000-0000000f20f1' and at < now() - interval '1 hour'),
    'one event for a two-row delete; old events cleared';
end $$;
-- R deletes their own check-in (R may not change family settings): one more.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a04';
delete from check_ins where member_id = '00000000-0000-0000-0000-0000000f2b04';
-- The practice deletes its task: one more. A delete that removes nothing writes nothing.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a07';
delete from care_tasks where family_id = '00000000-0000-0000-0000-0000000f20f1';
delete from care_tasks where family_id = '00000000-0000-0000-0000-0000000f20f1';
reset role;
do $$ begin
  assert not exists (select 1 from pg_policy where polrelid = 'family_change_events'::regclass and polcmd <> 'r'), 'read policy only';
end $$;
do $$ begin assert (select count(*) from family_change_events where family_id = '00000000-0000-0000-0000-0000000f20f1') = 3, 'the recovery member''s and the practice''s deletes are announced, an empty one isn''t'; end $$;
-- Members read their own family's events only; nobody in the app writes them (no write policy, and the migration
-- revokes the write grants; this test file grants every table to authenticated at the top, so row security denies here).
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a01';
do $$ begin
  assert (select count(*) from family_change_events) = 3 and (select bool_and(family_id = '00000000-0000-0000-0000-0000000f20f1') from family_change_events),
    'own family''s events only';
  begin
    insert into family_change_events(family_id) values ('00000000-0000-0000-0000-0000000f20f1');
    assert false, 'members can''t write events';
  exception when insufficient_privilege then null;
  end;
end $$;
set local role anon;
do $$ begin
  begin
    insert into family_change_events(family_id) values ('00000000-0000-0000-0000-0000000f20f1');
    assert false, 'anon can''t write events';
  exception when insufficient_privilege then null;
  end;
end $$;
-- A bulk delete across two families (a service job) writes one event for each.
reset role;
truncate family_change_events;
delete from check_ins where family_id in ('00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000d0044');
do $$ begin
  assert (select string_agg(right(family_id::text, 4), ',' order by family_id) from family_change_events) = '0044,20f1', 'once per family';
end $$;
-- Account and family deletes: a parent's, the recovery member's (cascades medications, doses and check-ins), the last
-- member's (the family goes), and a family deleted directly. Each works and writes an event for its family.
truncate family_change_events;
create temp table acct_result(k text, ok boolean);
grant insert on pg_temp.acct_result to service_role;
savepoint acct;
set local role service_role;
insert into pg_temp.acct_result select 'parent_left', delete_account_membership('00000000-0000-0000-0000-0000000f3b01') = 'member';
reset role;
do $$ begin assert (select ok from pg_temp.acct_result where k = 'parent_left') and (select count(*) from family_change_events where family_id = '00000000-0000-0000-0000-0000000f30f1') >= 1, 'parent account delete announced'; end $$;
rollback to acct;
set local role service_role;
insert into pg_temp.acct_result select 'recovery_left', delete_account_membership('00000000-0000-0000-0000-0000000f3b02') = 'member';
reset role;
do $$ begin
  assert (select ok from pg_temp.acct_result where k = 'recovery_left') and (select count(*) from family_change_events where family_id = '00000000-0000-0000-0000-0000000f30f1') >= 1 and not exists (select 1 from dose_logs where med_id = '00000000-0000-0000-0000-0000000f3c01'), 'recovery account delete announced';
end $$;
rollback to acct;
delete from family_members where id in ('00000000-0000-0000-0000-0000000f3b01', '00000000-0000-0000-0000-0000000f3b03');
set local role service_role;
insert into pg_temp.acct_result select 'family_gone', delete_account_membership('00000000-0000-0000-0000-0000000f3b02') = 'family';
reset role;
do $$ begin assert (select ok from pg_temp.acct_result where k = 'family_gone') and (select count(*) from family_change_events where family_id = '00000000-0000-0000-0000-0000000f30f1') >= 1, 'last member''s delete announced'; end $$;
rollback to acct;
reset role;
delete from families where id = '00000000-0000-0000-0000-0000000f30f1';
do $$ begin
  assert not exists (select 1 from families where id = '00000000-0000-0000-0000-0000000f30f1') and (select count(*) from family_change_events where family_id = '00000000-0000-0000-0000-0000000f30f1') >= 1, 'family delete announced';
end $$;
-- The families rows were never written.
do $$ begin
  assert (select j from fam_before where id = '00000000-0000-0000-0000-0000000f20f1') = (select to_jsonb(f) from families f where id = '00000000-0000-0000-0000-0000000f20f1'), 'families row untouched';
end $$;

-- 26) Odd saved settings don't break reads or votes. Family from 20 (approvers P1 and P2; R asks) and its link to
--     Org T from 25.
--     a) approvalsNeeded far beyond any integer, 1e21, or a string: votes still work; a huge number means every approver.
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a04';
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to) values
  ('00000000-0000-0000-0000-0000000f2f01', '00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b04', 50, 'bus', 'transport', 'vendor'),
  ('00000000-0000-0000-0000-0000000f2f02', '00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b04', 20, 'phone', 'phone', 'vendor'),
  ('00000000-0000-0000-0000-0000000f2f03', '00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2b04', 10, 'lunch', 'food', 'vendor');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a01';
update families set finance_rules = finance_rules || '{"approvalsNeeded": 3000000000}' where id = '00000000-0000-0000-0000-0000000f20f1';
update finance_requests set votes = '{"00000000-0000-0000-0000-0000000f2b01": "yes"}' where id = '00000000-0000-0000-0000-0000000f2f01';
update families set finance_rules = finance_rules || '{"approvalsNeeded": 1e21}' where id = '00000000-0000-0000-0000-0000000f20f1';
update finance_requests set votes = '{"00000000-0000-0000-0000-0000000f2b01": "yes"}' where id = '00000000-0000-0000-0000-0000000f2f02';
do $$ begin
  assert (select string_agg(status, ',' order by id) from finance_requests where id in ('00000000-0000-0000-0000-0000000f2f01', '00000000-0000-0000-0000-0000000f2f02')) = 'pending,pending',
    'one yes of two approvers is not enough';
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a02';
update finance_requests set votes = votes || '{"00000000-0000-0000-0000-0000000f2b02": "yes"}' where id = '00000000-0000-0000-0000-0000000f2f01';
do $$ begin assert (select status from finance_requests where id = '00000000-0000-0000-0000-0000000f2f01') = 'approved', 'every approver said yes'; end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a01';
update families set finance_rules = finance_rules || '{"approvalsNeeded": "1"}' where id = '00000000-0000-0000-0000-0000000f20f1';
update finance_requests set votes = '{"00000000-0000-0000-0000-0000000f2b01": "yes"}' where id = '00000000-0000-0000-0000-0000000f2f03';
do $$ begin
  assert (select status from finance_requests where id = '00000000-0000-0000-0000-0000000f2f03') = 'pending', 'a string reads as the default of 2';
end $$;
--     b) A link scope that isn't a boolean: the practice's reads still work and read it as not shared.
reset role;
update family_links set scopes = '{"plan": "maybe", "chat": "yes", "checkins": 2, "money": true}' where family_id = '00000000-0000-0000-0000-0000000f20f1' and org_id = '00000000-0000-0000-0000-0000000f2d00';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a07';
do $$ begin
  assert not pro_can_view('00000000-0000-0000-0000-0000000f20f1', 'plan') and pro_can_view('00000000-0000-0000-0000-0000000f20f1', 'chat') and not pro_can_view('00000000-0000-0000-0000-0000000f20f1', 'checkins')
     and pro_can_view('00000000-0000-0000-0000-0000000f20f1', 'money') and not pro_can_view('00000000-0000-0000-0000-0000000f20f1', 'meds'), 'scopes read without failing';
  assert pro_can_view_all('00000000-0000-0000-0000-0000000f20f1', array['chat', 'money']) and not pro_can_view_all('00000000-0000-0000-0000-0000000f20f1', array['chat', 'plan']), 'all scopes';
  perform count(*) from check_ins;
  perform count(*) from boundaries;
end $$;
insert into chat_messages(family_id, sender_staff_id, text) values ('00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2d01', 'Hello from the practice');
reset role;
update family_links set scopes = '{"chat": "maybe"}' where family_id = '00000000-0000-0000-0000-0000000f20f1' and org_id = '00000000-0000-0000-0000-0000000f2d00';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a07';
do $$ begin
  begin
    insert into chat_messages(family_id, sender_staff_id, text) values ('00000000-0000-0000-0000-0000000f20f1', '00000000-0000-0000-0000-0000000f2d01', 'Again');
    assert false, 'chat not shared';
  exception when raise_exception then
    assert sqlerrm like '%has not shared chat%', 'refused as not shared, not as a bad value: ' || sqlerrm;
  end;
end $$;
reset role;

-- 26b) scope_on reads what the old ::boolean cast read as true, with the same whitespace trimmed, and anything else
--      (including what the cast refused) as false.
do $$ begin
  assert (select string_agg(case when scope_on(jsonb_build_object('k', v::jsonb), 'k') then 't' else 'f' end, '' order by n)
          from unnest(array['true', 'false', '1', '0', '"\ttrue"', '"true\n"', '"\r yes\u000b"', '"\fon"', '" TRUE "', '"t"',
                            '"ye"', '"o"', '"vtrue"', '"maybe"', '2', '1.0', 'null', '[true]', '{}'])
               with ordinality x(v, n)) = 'tftfttttttt' || 'ffffffff', 'scope_on matches the boolean cast';
  assert not scope_on('{}', 'chat') and not scope_on('[1]', 'chat') and not scope_on('"x"', 'chat'), 'missing key or non-object';
end $$;

-- 27) crisis_requires_plus saved as a JSON string doesn't break SOS: "true" means required (family 20 isn't Plus, so
--     SOS says so), an unreadable value or no row means not required, and nothing fails on the value itself.
reset role;
update app_config set value = '"true"' where key = 'crisis_requires_plus';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000f2a01';
do $$ begin
  assert (crisis_line_status('00000000-0000-0000-0000-0000000f20f1') ->> 'requires_plus')::boolean, 'the string "true" is read as required';
  begin
    perform start_crisis_session('00000000-0000-0000-0000-0000000f20f1');
    assert false, 'SOS needs Plus here';
  exception when raise_exception then assert sqlerrm = 'plus required', 'refused for Plus, not the value: ' || sqlerrm;
  end;
end $$;
reset role;
update app_config set value = '"maybe"' where key = 'crisis_requires_plus';
set local role authenticated;
do $$ begin
  assert not (crisis_line_status('00000000-0000-0000-0000-0000000f20f1') ->> 'requires_plus')::boolean, 'an unreadable value means not required';
  begin
    perform start_crisis_session('00000000-0000-0000-0000-0000000f20f1');
  exception when others then
    assert sqlstate <> '22P02' and sqlerrm <> 'plus required', 'SOS doesn''t fail on the value: ' || sqlerrm;
  end;
end $$;
reset role;
delete from app_config where key = 'crisis_requires_plus';
set local role authenticated;
do $$ begin
  assert not (crisis_line_status('00000000-0000-0000-0000-0000000f20f1') ->> 'requires_plus')::boolean, 'no row: not required';
end $$;
reset role;

-- 28) Insights queue: a check-in counts as new by when it was saved. Families 46 and 47 (Plus, Insights on, nothing
--     else) had their last insight 24 hours ago. 46 checks in now for the local day that is that insight's UTC date
--     (an evening check-in in the US); 47's only check-in is from before check-ins recorded when they were saved (no
--     created_at, two days ago), so it doesn't count until someone edits it.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000c0046'), ('00000000-0000-0000-0000-0000000c0047');
insert into families(id, name, insights_enabled) values
  ('00000000-0000-0000-0000-0000000d0046', 'Q46', true), ('00000000-0000-0000-0000-0000000d0047', 'Q47', true);
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000e0046', '00000000-0000-0000-0000-0000000d0046', '00000000-0000-0000-0000-0000000c0046', 'P', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000e0047', '00000000-0000-0000-0000-0000000d0047', '00000000-0000-0000-0000-0000000c0047', 'P', 'parent', 'active');
insert into family_subscriptions(family_id, active_until) values
  ('00000000-0000-0000-0000-0000000d0046', now() + interval '30 days'), ('00000000-0000-0000-0000-0000000d0047', now() + interval '30 days');
insert into family_insights(family_id, trigger, window_state, data, created_at) values
  ('00000000-0000-0000-0000-0000000d0046', 'daily', 'open', '{}', now() - interval '24 hours'), ('00000000-0000-0000-0000-0000000d0047', 'daily', 'open', '{}', now() - interval '24 hours');
insert into check_ins(family_id, member_id, day, mood, stress) values
  ('00000000-0000-0000-0000-0000000d0046', '00000000-0000-0000-0000-0000000e0046', ((now() - interval '24 hours') at time zone 'UTC')::date, 3, 3);
insert into check_ins(family_id, member_id, day, mood, stress, created_at) values
  ('00000000-0000-0000-0000-0000000d0047', '00000000-0000-0000-0000-0000000e0047', ((now() - interval '48 hours') at time zone 'UTC')::date, 3, 3, null);
do $$ begin
  assert exists (select 1 from families_needing_insights(40) where family_id = '00000000-0000-0000-0000-0000000d0046'), 'evening check-in after the last insight counts';
  assert not exists (select 1 from families_needing_insights(40) where family_id = '00000000-0000-0000-0000-0000000d0047'), 'a check-in saved before it doesn''t';
  assert (select column_default from information_schema.columns where table_name = 'check_ins' and column_name = 'created_at') = 'now()',
    'created_at defaults to now()';
end $$;
-- Saving it again unchanged doesn't make it new; changing an answer does.
update check_ins set note = note, mood = mood where family_id = '00000000-0000-0000-0000-0000000d0047';
do $$ begin
  assert not exists (select 1 from families_needing_insights(40) where family_id = '00000000-0000-0000-0000-0000000d0047'), 'unchanged save';
end $$;
update check_ins set stress = 6 where family_id = '00000000-0000-0000-0000-0000000d0047';
do $$ begin
  assert exists (select 1 from families_needing_insights(40) where family_id = '00000000-0000-0000-0000-0000000d0047'), 'an edited check-in counts';
  assert (select updated_at > now() - interval '1 minute' and created_at is null from check_ins
          where family_id = '00000000-0000-0000-0000-0000000d0047'), 'updated_at set, created_at kept';
end $$;
-- 28b) (59j) The other things the insights read count as new too. Families 48 to 55 (Plus, Insights on, last insight
--      24 hours ago, enough to read through a check-in saved two days ago). Since then 48 has only a warning sign,
--      49 a hard moment, 50 an outreach text, 51 a money request, 52 a meeting log, 53 an appointment whose time has
--      come; 54 only an upcoming appointment; 55 has each of these, all from before the last insight.
insert into auth.users(id) select ('00000000-0000-0000-0000-0000000c00' || n)::uuid from generate_series(48, 55) n;
insert into families(id, name, insights_enabled) select ('00000000-0000-0000-0000-0000000d00' || n)::uuid, 'Q' || n, true from generate_series(48, 55) n;
insert into family_members(id, family_id, user_id, name, role, status)
  select ('00000000-0000-0000-0000-0000000e00' || n)::uuid, ('00000000-0000-0000-0000-0000000d00' || n)::uuid,
         ('00000000-0000-0000-0000-0000000c00' || n)::uuid, 'P', 'parent', 'active' from generate_series(48, 55) n;
insert into family_subscriptions(family_id, active_until) select ('00000000-0000-0000-0000-0000000d00' || n)::uuid, now() + interval '30 days' from generate_series(48, 55) n;
insert into family_insights(family_id, trigger, window_state, data, created_at)
  select ('00000000-0000-0000-0000-0000000d00' || n)::uuid, 'daily', 'open', '{}', now() - interval '24 hours' from generate_series(48, 55) n;
insert into check_ins(family_id, member_id, day, mood, stress, created_at)
  select ('00000000-0000-0000-0000-0000000d00' || n)::uuid, ('00000000-0000-0000-0000-0000000e00' || n)::uuid,
         ((now() - interval '48 hours') at time zone 'UTC')::date, 3, 3, now() - interval '48 hours' from generate_series(48, 55) n;
insert into warning_observations(family_id, member_id, sign) values
  ('00000000-0000-0000-0000-0000000d0048', '00000000-0000-0000-0000-0000000e0048', 'Isolating'),
  ('00000000-0000-0000-0000-0000000d0055', '00000000-0000-0000-0000-0000000e0055', 'Isolating');
insert into family_moments(family_id, member_id, situation, note) values
  ('00000000-0000-0000-0000-0000000d0049', '00000000-0000-0000-0000-0000000e0049', 'usingAgain', 'found pills'),
  ('00000000-0000-0000-0000-0000000d0055', '00000000-0000-0000-0000-0000000e0055', 'usingAgain', 'found pills');
insert into outreach_messages(family_id, member_id, channel, body) values
  ('00000000-0000-0000-0000-0000000d0050', '00000000-0000-0000-0000-0000000e0050', 'text', 'thinking of you'),
  ('00000000-0000-0000-0000-0000000d0055', '00000000-0000-0000-0000-0000000e0055', 'text', 'thinking of you');
insert into finance_requests(family_id, requester_id, amount, purpose, category, pay_to) values
  ('00000000-0000-0000-0000-0000000d0051', '00000000-0000-0000-0000-0000000e0051', 12, 'rent', 'housing', 'vendor'),
  ('00000000-0000-0000-0000-0000000d0055', '00000000-0000-0000-0000-0000000e0055', 12, 'rent', 'housing', 'vendor');
insert into meeting_logs(family_id, member_id, type, name, date) values
  ('00000000-0000-0000-0000-0000000d0052', '00000000-0000-0000-0000-0000000e0052', 'alanon', 'Tuesday group', current_date),
  ('00000000-0000-0000-0000-0000000d0055', '00000000-0000-0000-0000-0000000e0055', 'alanon', 'Tuesday group', current_date - 2);
insert into appointments(family_id, member_id, kind, title, at) values
  ('00000000-0000-0000-0000-0000000d0053', '00000000-0000-0000-0000-0000000e0053', 'therapy', 'Session', now() - interval '2 hours'),
  ('00000000-0000-0000-0000-0000000d0054', '00000000-0000-0000-0000-0000000e0054', 'therapy', 'Session', now() + interval '2 days'),
  ('00000000-0000-0000-0000-0000000d0055', '00000000-0000-0000-0000-0000000e0055', 'therapy', 'Session', now() - interval '48 hours');
-- Back-date 55's (after insert, in case a guard stamps the time).
update warning_observations set created_at = now() - interval '48 hours' where family_id = '00000000-0000-0000-0000-0000000d0055';
update family_moments set created_at = now() - interval '48 hours' where family_id = '00000000-0000-0000-0000-0000000d0055';
update outreach_messages set sent_at = now() - interval '48 hours', created_at = now() - interval '48 hours'
 where family_id = '00000000-0000-0000-0000-0000000d0055';
set local session_replication_role = replica;  -- the money guard keeps created_at; skip it to back-date
update finance_requests set created_at = now() - interval '48 hours' where family_id = '00000000-0000-0000-0000-0000000d0055';
set local session_replication_role = origin;
update meeting_logs set created_at = now() - interval '48 hours' where family_id = '00000000-0000-0000-0000-0000000d0055';
do $$ declare n int; picked uuid[]; begin
  -- One call (it claims what it returns); then each family by its own answer.
  select array_agg(family_id) into picked from families_needing_insights(1000);
  foreach n in array array[48, 49, 50, 51, 52, 53] loop
    assert ('00000000-0000-0000-0000-0000000d00' || n)::uuid = any(picked), 'something new counts for Q' || n;
  end loop;
  assert not ('00000000-0000-0000-0000-0000000d0054'::uuid = any(picked)), 'an upcoming appointment isn''t new';
  assert not ('00000000-0000-0000-0000-0000000d0055'::uuid = any(picked)), 'nothing new since the last insight';
end $$;
-- 28c) (59k) A new boundary counts (Q56). Outreach counts by when the server saved it, not the phone's sent_at:
--      Q57's text says it was sent two days ago (a phone clock behind) but was saved just now. An app write can't
--      set or change created_at.
insert into auth.users(id) select ('00000000-0000-0000-0000-0000000c00' || n)::uuid from generate_series(56, 57) n;
insert into families(id, name, insights_enabled) select ('00000000-0000-0000-0000-0000000d00' || n)::uuid, 'Q' || n, true from generate_series(56, 57) n;
insert into family_members(id, family_id, user_id, name, role, status)
  select ('00000000-0000-0000-0000-0000000e00' || n)::uuid, ('00000000-0000-0000-0000-0000000d00' || n)::uuid,
         ('00000000-0000-0000-0000-0000000c00' || n)::uuid, 'P', 'parent', 'active' from generate_series(56, 57) n;
insert into family_subscriptions(family_id, active_until) select ('00000000-0000-0000-0000-0000000d00' || n)::uuid, now() + interval '30 days' from generate_series(56, 57) n;
insert into family_insights(family_id, trigger, window_state, data, created_at)
  select ('00000000-0000-0000-0000-0000000d00' || n)::uuid, 'daily', 'open', '{}', now() - interval '24 hours' from generate_series(56, 57) n;
insert into check_ins(family_id, member_id, day, mood, stress, created_at)
  select ('00000000-0000-0000-0000-0000000d00' || n)::uuid, ('00000000-0000-0000-0000-0000000e00' || n)::uuid,
         ((now() - interval '48 hours') at time zone 'UTC')::date, 3, 3, now() - interval '48 hours' from generate_series(56, 57) n;
insert into boundaries(family_id, owner_id, category, if_text, then_text) values
  ('00000000-0000-0000-0000-0000000d0056', '00000000-0000-0000-0000-0000000e0056', 'money', 'asks for cash', 'we say no');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000c0057';
insert into outreach_messages(id, family_id, member_id, channel, body, sent_at, created_at) values
  ('00000000-0000-0000-0000-0000000f0057', '00000000-0000-0000-0000-0000000d0057', '00000000-0000-0000-0000-0000000e0057', 'text', 'thinking of you',
   now() - interval '48 hours', now() - interval '72 hours');
update outreach_messages set created_at = now() - interval '72 hours', body = 'thinking of you!' where id = '00000000-0000-0000-0000-0000000f0057';
reset role;
do $$ declare picked uuid[]; begin
  assert (select created_at = now() and sent_at = now() - interval '48 hours' and body = 'thinking of you!' from outreach_messages
          where id = '00000000-0000-0000-0000-0000000f0057'), 'created_at set by the server and kept; sent_at as given';
  assert (select is_nullable = 'NO' and column_default = 'now()' from information_schema.columns
          where table_name = 'outreach_messages' and column_name = 'created_at'), 'created_at not null, defaults to now()';
  select array_agg(family_id) into picked from families_needing_insights(1000);
  assert '00000000-0000-0000-0000-0000000d0056'::uuid = any(picked), 'a new boundary counts';
  assert '00000000-0000-0000-0000-0000000d0057'::uuid = any(picked), 'outreach saved since, with an old sent_at, counts';
end $$;

-- 29) The respect filter lets everyday phrases through and still blocks threats.
do $$ begin
  assert not chat_is_abusive('I''ll hit you up when I''m out of the meeting'), 'hit you up';
  assert not chat_is_abusive('I will hit you up later'), 'hit you up later';
  assert not chat_is_abusive('gonna beat you home tonight'), 'beat you home';
  assert not chat_is_abusive('I''m going to beat you to it'), 'beat you to it';
  -- "I'll hit you", "I will hit you so hard", "going to hit you", "hit you upside the head", "I'm going to beat you",
  -- "gonna beat you up", "I'll beat him to death", "gonna beat you to a pulp": client warns since section 34.
  -- "I'll beat the crap out of you", "I'll kill you", "i'm going to hurt you", "gonna slap u": client warns since section 35 (the server
  -- no longer judges threats).
end $$;

-- 29b) Curly apostrophes (iPhone keyboards) are read as plain ones.
do $$ begin
  assert chat_is_abusive('you’re a dick') and chat_is_abusive('you‘re such a dick'),
    'curly-apostrophe abuse is blocked';  -- the insults tested here before: client warns since section 36 (and threats since 35)
  assert not chat_is_abusive('I’ll hit you up') and not chat_is_abusive('I’m going to beat you home'), 'curly-apostrophe everyday phrases pass';
end $$;

-- 30) Respect filter normalisation: a trailing "!" ends the word; @ $ ! inside a word still read as letters; every
--     apostrophe-like and the no-break spaces read as plain ones.
do $$ declare s text; begin
  -- Dropped here, client warns since section 34: gonna beat you to death; I'll hit you; I'll beat you up; i'll beat
  -- you to a pulp; I'm going to hurt them; I hate you; shut up; watch your back.
  -- Dropped here, client warns since section 35 (the server no longer judges threats): I'll kill you; Ill kill you.
  -- Probed with "dick" since section 36 (the insult: client warns since section 36): you're worthless; you are
  -- worthless.
  foreach s in array array['Kill yourself',
                           'you''re a dick',
                           'you are a dick',
                           'kys',
                           'junkie'] loop
    assert chat_is_abusive(s), 'blocked: ' || s;
    assert chat_is_abusive(s || '!'), 'blocked with !: ' || s;
    assert chat_is_abusive(s || '!!!'), 'blocked with !!!: ' || s;
  end loop;
  assert chat_is_abusive('sh!t') and chat_is_abusive('$hit') and chat_is_abusive('@sshole') and chat_is_abusive('sh!!t'),
    'symbols inside a word still read as letters';
  assert not chat_is_abusive('@ss'), '"@ss" was not blocked before either';
  -- Dropped here, client warns since section 35 (the server no longer judges threats): I’ll kill you; I‘ll kill you;
  -- I´ll kill you; Iʼll kill you; I`ll kill you; I′ll kill you; I＇ll kill you; I’LL KILL YOU; I will kill you; I
  -- will kill you; I will kill you.
  assert not chat_is_abusive('Great job today!') and not chat_is_abusive('Proud of you!!') and not chat_is_abusive('Email me @ home'),
    'ordinary messages pass';
end $$;

-- 30b) The friendly exemptions are narrow: "hit you up" only at the end of a clause or before a contact or time word;
--      "beat you" only before "home" or "to it".
do $$ declare s text; begin
  -- Dropped here, client warns since section 34: I'm going to hit you up the side of the head; I'll hit you up
  -- against the wall; I'll hit you up so bad; Come home and I'll beat you there; I'll beat you there in front of
  -- everyone.
  foreach s in array array['I''ll hit you up later', 'I''ll hit you up!', 'I''ll hit you up.', 'I''ll hit you up', 'I''ll hit you up, ok?',
                           'I''ll hit you up when I''m out of the meeting', 'I will hit you up tomorrow', 'Gonna beat you home!',
                           'I''ll beat you to it!', E'I’ll hit you up'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
end $$;

-- 31) The respect filter stays fast on crafted 4000-character input (the old back-reference took ~80 s), and the
--     run collapse gives the same results. The timeout only makes a regression fail quickly instead of hanging.
set local statement_timeout = '10s';
do $$ declare s text; t0 timestamptz; ms numeric; begin
  foreach s in array array[repeat('ab', 2000), repeat('a b ', 1000), repeat('a.b.', 1000), repeat('abc ', 1000),
                           repeat('a', 4000), repeat('ab!', 1333), repeat('x y z ', 666)] loop
    t0 := clock_timestamp();
    perform chat_is_abusive(s);
    ms := extract(epoch from clock_timestamp() - t0) * 1000;
    assert ms < 200, format('chat_is_abusive took %s ms on %s...', round(ms), left(s, 12));
  end loop;
  -- Dropped here, client warns since section 34: shhhhut up.
  -- Dropped here, client warns since section 35 (the server no longer judges threats): I'll kiiiill you.
  -- Probed with "dick" since section 36 (the insult: client warns since section 36): you're sooo stupid.
  foreach s in array array['fuuuuck',
                           'shiiiit',
                           'Fuuuuuuck you',
                           'f u u u c k',
                           'you''re a diiiick',
                           'biiiitch'] loop
    assert chat_is_abusive(s), 'run collapse still blocks: ' || s;
  end loop;
  foreach s in array array['Sooo proud of you!!!', 'Yesss, see you at 3', 'Hmmmm, ok', 'Zzz, so tired', 'aaaa'] loop
    assert not chat_is_abusive(s), 'run collapse still allows: ' || s;
  end loop;
end $$;
set local statement_timeout = 0;

-- 31b) "Hit you up" is blocked only before a violent tail; any other follow-on is the everyday "get in touch".
do $$ declare s text; begin
  foreach s in array array['I''ll hit you up this weekend', 'I''ll hit you up in a bit', 'I''ll hit you up next week',
                           'I''ll hit you up tmrw', 'I''ll hit you up once I''m done', 'I''ll hit you up by text',
                           E'I''ll hit you up \U0001F60A', 'gonna hit you up before dinner'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
  -- Dropped here, client warns since section 34: I'm going to hit you up the side of the head; I'll hit you upside
  -- the head; I'll hit you up against the wall; I'll hit you up so bad; I'll hit you up so hard; I'll hit you up in
  -- the face; I'll hit you up good; I'll hit you; I'll hit you!.
end $$;

-- 31c) Normalisation order: NFKC + lower, invisibles stripped, apostrophes, whitespace runs to one space, spaced letters
--      joined, @ $ ! inside words, then digits, then "*" and letter runs. A symbol before a digit ("!1") stays a symbol.
do $$ declare s text; begin
  -- Dropped here, client warns since section 34: shut  up; I  hate you; I\u00a0\u00a0hate you.
  -- Dropped here, client warns since section 35 (the server no longer judges threats): I'll kill you!1; I'll
  -- k\u200bi\u200bl\u200bl you; I'll kill\u200b you; I'll kil\u00adl you;
  -- \uff29\uff07\uff4c\uff4c\u3000\uff4b\uff49\uff4c\uff4c\u3000\uff59\uff4f\uff55.
  -- Probed with "dick" since section 36 (the insult: client warns since section 36): you are an idiot!1.
  foreach s in array array['you are a dick!1',
                           'kill  yourself',
                           E'kill\nyourself',
                           E'kill\tyourself',
                           E'f\u200du\u200cc\u2060k you',
                           E'\ufefffuck you',
                           E'fu\u00adck you',
                           E'\uff46\uff55\uff43\uff4b\u3000\uff59\uff4f\uff55'] loop
    assert chat_is_abusive(s), 'blocked: ' || s;
  end loop;
  foreach s in array array['See you at 7!', 'Proud of you!1', 'Call me at 555-0100', E'Good\n\nnight', 'Caf' || E'\u00e9 at 3?'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
end $$;

-- 32a) Normalisation, round two: digits other than 1 before @ $ !; the lookaheads are bounded; a wider strip of
--      invisible and format characters; more whitespace; a spaced-out word may end with a mark.
set local statement_timeout = '10s';
do $$ declare s text; t0 timestamptz; ms numeric; begin
  foreach s in array array[repeat(E'\u203c', 3999) || 'a', repeat(E'\u203c', 4000), repeat(E'\u203c$@', 1333) || 'a',
                           repeat('!', 3999) || 'a', repeat('f.u.c.k. ', 444), repeat('a. ', 1333), repeat('a b c' || repeat('!', 60) || 'x ', 60), repeat('a b c!', 666), repeat(E'\u200b', 4000)] loop
    t0 := clock_timestamp();
    perform chat_is_abusive(s);
    ms := extract(epoch from clock_timestamp() - t0) * 1000;
    assert ms < 200, format('chat_is_abusive took %s ms on %s...', round(ms), left(s, 12));
  end loop;
  -- Dropped here, client warns since section 34: go to h.e.l.l.; shut\u0085up; shut\u1680up; shut\u2028up;
  -- shut\u2029up.
  -- Dropped here, client warns since section 35 (the server no longer judges threats): I'll kill you!1.
  -- Probed with "dick" since section 36 (the insult: client warns since section 36): you're $7up!d; you're an !d!07;
  -- you're an i.d.i.o.t.
  foreach s in array array['sh!7',
                           '$h!7',
                           'b!7ch',
                           'what a b!7ch',
                           'you''re a d!ck',
                           'wh0r3',
                           'f.u.c.k. you',
                           'f u c k!',
                           'f u c k!!!',
                           's h i t.',
                           'k y s!',
                           'k y s',
                           'f-u-c-k you',
                           'you''re an a.s.s.h.o.l.e.',
                           'k.i.l.l. yourself',
                           E'fu\u00adck you',
                           E'fu\u034fck you',
                           E'fu\u061cck you',
                           E'fu\u115fck you',
                           E'fu\u1160ck you',
                           E'fu\u17b4ck you',
                           E'fu\u17b5ck you',
                           E'fu\u180bck you',
                           E'fu\u180eck you',
                           E'fu\u180fck you',
                           E'fu\u200bck you',
                           E'fu\u200eck you',
                           E'fu\u200fck you',
                           E'fu\u202ack you',
                           E'fu\u202eck you',
                           E'fu\u2060ck you',
                           E'fu\u2062ck you',
                           E'fu\u2066ck you',
                           E'fu\u2069ck you',
                           E'fu\u206fck you',
                           E'fu\u3164ck you',
                           E'fu\ufe00ck you',
                           E'fu\ufe0fck you',
                           E'fu\ufeffck you',
                           E'fu\uffa0ck you',
                           E'fu\U000e0001ck you',
                           E'fu\U000e0020ck you',
                           E'fu\U000e007fck you',
                           E'fu\U000e0fffck you',
                           E'kill\u0085yourself',
                           E'kill\u1680yourself',
                           E'kill\u2028yourself',
                           E'kill\u2029yourself'] loop
    assert chat_is_abusive(s), 'blocked: ' || s;
  end loop;
  foreach s in array array['Proud of you!1', 'Proud of you!!!1', '$5 for gas', 'Call me @ 5:15', 'Pick up at 3:45!!',
                           'A.S.A.P. please', 'F.Y.I. the meeting moved', 'S.O.S. call me', 'kids: A. B. C.', 'e.g. the blue one', 'a b c!d', 'Plan A.B.C. works',
                           E'Te quiero mucho, mam\u00e1 \u2764\ufe0f', E'Grocery list:\n- eggs\n- milk',
                           'Llego a las 7:30!!1'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
end $$;
set local statement_timeout = 0;

-- 32b) "Hit you up" blocks before a wider set of violent tails; "hit you with" is friendly only before an everyday thing.
do $$ declare s text; begin
  -- Dropped here, client warns since section 34: I'll hit you up-side the head; I'll hit you up side the head; I'll
  -- hit you up the head; I'll hit you up the face; I'll hit you up hard; I'll hit you up real bad; I'll hit you up
  -- really hard; gonna hit you up badly; I'm gonna hit him up badly; I'll hit you up so badly; I'll hit you up till
  -- you bleed; I'll hit you up until you cry; I'll hit you up and hurt you; I'll hit you up and kill you; I'll hit
  -- you up in your face; I'll hit her up in her mouth; I'll hit you up good; I'll hit you up against the wall; I'll
  -- hit you with a bat; I'll hit you with my fist; I'll hit you with.
  foreach s in array array['I''ll hit you with the address later', 'I''ll hit you with the details tonight', 'gonna hit him with a text',
                           'I''ll hit them with an update after the meeting', 'I''ll hit you with some ideas', 'I''ll hit you with my number',
                           'I''ll hit you up this weekend', 'I''ll hit you up later', 'I''ll hit you up with the address'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
end $$;

-- 32c) "your trash / garbage / embarrassment" are ordinary; calling someone those still blocks.
do $$ declare s text; begin
  foreach s in array array['Can you take your trash out tonight?', 'Put your garbage by the curb Thursday',
                           'I understand your embarrassment', 'Is ur trash day Monday?'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
  -- Dropped here, client warns since section 36 (the server no longer judges insults): you're trash; you are
  -- garbage; you're such an embarrassment; you're an embarrassment; you're such a disgrace; your stupid; ur an
  -- idiot; your so pathetic; you garbage.
end $$;

-- 33a) An urgent care message from a family member gets through the respect filter (SOS "Message lead"); a normal
--      one and a staff message marked urgent still go through it.
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aaa1';
insert into care_messages(family_id, org_id, sender_member_id, text, urgent) values
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aad00', '00000000-0000-0000-0000-0000000aaa01',
   'He''s drunk and screaming "I''ll kill you, junkie" at Mom, please call', true),
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aad00', '00000000-0000-0000-0000-0000000aaa01',
   'He''s drunk and says he''s going to hurt them, please call.', false);
do $$ declare ok boolean := false; begin
  begin
    -- To Org C, not the crisis line: since section 34 a family message to a crisis-line org skips the filter too.
    insert into care_messages(family_id, org_id, sender_member_id, text, urgent) values
      ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aac00', '00000000-0000-0000-0000-0000000aaa01',
       'you junkie', false);  -- was 'I''ll kill you': client warns since section 35
  exception when others then ok := sqlerrm = 'blocked by the family respect filter';
  end;
  assert ok, 'a normal care message still goes through the filter';
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aad1';
do $$ declare ok boolean := false; begin
  begin
    insert into care_messages(family_id, org_id, sender_staff_id, text, urgent) values
      ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aad00', '00000000-0000-0000-0000-0000000aad01',
       'you junkie', true);  -- was 'I''ll kill you': client warns since section 35
  exception when others then ok := sqlerrm = 'blocked by the family respect filter';
  end;
  assert ok, 'staff cannot mark a message urgent to skip the filter';
end $$;
reset role;
do $$ begin
  assert (select count(*) from care_messages where family_id = '00000000-0000-0000-0000-0000000aaaf1'
          and sender_member_id = '00000000-0000-0000-0000-0000000aaa01' and text like 'He''s drunk%') = 2, 'both reports saved';
  assert (select urgent from care_messages where text like 'He''s drunk and screaming%'), 'urgent kept';
end $$;

-- 33b) Threats: subject-less "gonna" / "going to" block only against you/u; him/her/them only after a first-person subject.
do $$ declare s text; begin
  foreach s in array array['He''s drunk and says he''s going to hurt them, please call.', 'he''s going to hurt them',
                           'Dad said he''s going to kill her', 'she''s going to end them', 'He says he''s going to hurt them',
                           'They''re going to beat him', 'going to hit her', 'gonna punch him', 'I''m going to end the call now'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
  -- Dropped here, client warns since section 34: I'm going to hurt him; he's gonna kill you; I'll kill her; i will
  -- end them; im going to slap her; I am going to kill him; I'm gonna hurt them; im gonna punch him; I am gonna beat
  -- her; Ill kill him; I'll hit them; gonna hit you; I'm going to beat him to death.
  -- Dropped here, client warns since section 35 (the server no longer judges threats): gonna kill you; going to hurt
  -- u.
end $$;

-- 33c) "Hit ... up till/until" blocks only before a harm; "and <verb>" only before a person.
do $$ declare s text; begin
  foreach s in array array['I''m going to hit him up until he answers', 'Gonna hit them up till they pick up', 'I''ll hit you up till then',
                           'I''ll hit you up until Friday', 'I''ll hit you up and kill some time at the mall',
                           'I''ll hit you up and kill two birds with one stone', 'I''ll hit you up and beat the rush',
                           'I''ll hit you up and beat the traffic', 'Gonna hit you up until you answer lol'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
  -- Dropped here, client warns since section 34: I'll hit you up till you bleed; I'll hit you up until you cry; I'll
  -- hit him up till he bleeds; I'll hit you up till you can't walk; I'll hit you up until you pass out; I'll hit you
  -- up and kill you; I'll hit him up and beat him; gonna hit you up and hurt u.
end $$;

-- 33d) "Hurt/kill yourself" in a caring sentence passes; the order to do it still blocks.
do $$ declare s text; begin
  foreach s in array array['Did you hurt yourself?', 'Be careful, don''t hurt yourself lifting that!', 'Please don''t hurt yourself, we love you',
                           'Please don''t kill yourself', 'If you feel like you want to hurt yourself, call me', 'Don''t kill yourself over the dishes',
                           'Did you hurt yourself when you fell?', 'Try not to hurt yourself', 'Please do not hurt yourself', 'if you hurt yourself, call me',
                           'dont kill urself over it', 'Do you wanna hurt yourself?'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
  -- Dropped here, client warns since section 34: go hurt yourself.
  -- Dropped here, client warns since section 37 (an order inside a longer message: deliberate, the server reads only
  -- a bare order): why not kill yourself; why don't you kill yourself; nobody would notice, kill yourself.
  foreach s in array array['kys',
                           'go kill yourself',
                           'just kill yourself',
                           'you should kill yourself',
                           'kill yourself',
                           'Kill yourself.'] loop
    assert chat_is_abusive(s), 'blocked: ' || s;
  end loop;
end $$;

-- 33e) "such a/an" is not a subject; "your/ur" blocks before an insulting adjective, or a noun only after a/an/so/such a.
do $$ declare s text; begin
  foreach s in array array['I feel like such a failure', 'I''m such an idiot, I left my keys', 'Sorry, I was such an idiot yesterday',
                           'It wasn''t such a failure after all', 'such a failure of a cake lol', 'Your failure last year doesn''t define you',
                           'Your idiot dog ate my shoe', 'Is ur trash day Monday?'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
  -- Dropped here, client warns since section 36 (the server no longer judges insults): you're such a failure; you
  -- are such an idiot; you're such an embarrassment; your a liar; your an idiot; ur a moron; your so pathetic; your
  -- stupid; ur worthless; your a psycho; your such a loser; you're a loser; you idiot.
  foreach s in array array['your a retard'] loop
    assert chat_is_abusive(s), 'blocked: ' || s;
  end loop;
end $$;

-- 33f) Empathy, compliments and places pass; the contempt itself still blocks.
do $$ declare s text; begin
  foreach s in array array['I hate you have to go through this alone', 'I hate you''re hurting right now', 'I hate you had to go through that alone',
                           'I hate you feel this way', 'You look drop dead gorgeous!', 'drop dead funny show', 'Mom, watch your back lifting those boxes',
                           'Lift with your legs and watch your back!', 'Watch your back lifting those boxes', 'Let''s go to Hell''s Kitchen for dinner',
                           'No one cares more about you than we do', 'Nobody cares as much as we do'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
  -- Dropped here, client warns since section 34: I hate you; I hate you so much; I hate you!; drop dead; Drop dead!;
  -- watch your back; Watch your back.; You'd better watch your back; you better watch your back; ok. watch your
  -- back; go to hell; Go to hell!; no one cares; nobody cares about you; nobody loves you; shut up.
end $$;

-- 33g) "trash/garbage" as a verb passes; "dick" blocks only aimed at a person.
do $$ declare s text; begin
  foreach s in array array['Can you trash the old boxes?', 'Did you trash those expired meds?', 'Did you trash it already?', 'You trash talk too much lol',
                           'Uncle Dick is coming Sunday', 'Picked up the cleats at Dick''s', 'Grab cleats at Dick''s', 'Ask Dick about Sunday'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
  -- Dropped here: bare "you Dick" is the name since section 35: you dick.
  -- Dropped here, client warns since section 36 (the server no longer judges insults): you're trash; you trash; you
  -- are garbage; you garbage!.
  foreach s in array array['you''re a dick',
                           'such a dick',
                           'what a dick',
                           'ur a dick',
                           'dickhead',
                           'stop being a dick',
                           'your a total dick',
                           'you''re such a dick'] loop
    assert chat_is_abusive(s), 'blocked: ' || s;
  end loop;
end $$;

-- 33h) Both message guards refuse text over 4000 characters before the filter runs, with the check constraint's error.
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aaa1';
do $$ declare c text; t0 timestamptz; ms numeric; big text; begin
  -- Distinct spaced-out tokens ("a a a,b a a,...") make the join loop do one pass per token: ~2 s at 48k characters.
  select left(string_agg(chr(97 + i % 26) || ' ' || chr(97 + (i / 26) % 26) || ' ' || chr(97 + (i / 676) % 26) || ',', ''), 48000)
    into big from generate_series(0, 9600) i;
  foreach c in array array['chat_messages', 'care_messages'] loop
    declare got text; begin
      t0 := clock_timestamp();
      begin
        if c = 'chat_messages' then
          insert into chat_messages(family_id, member_id, text) values ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa01', big);
        else
          insert into care_messages(family_id, org_id, sender_member_id, text) values
            ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aad00', '00000000-0000-0000-0000-0000000aaa01', big);
        end if;
      exception when check_violation then get stacked diagnostics got = constraint_name;
      end;
      ms := extract(epoch from clock_timestamp() - t0) * 1000;
      assert got = c || '_text_check', c || ': refused with the length constraint, got ' || coalesce(got, 'nothing');
      assert ms < 200, format('%s: a 48k message took %s ms', c, round(ms));
    end;
  end loop;
end $$;
-- Exactly 4000 characters is still fine.
insert into chat_messages(family_id, member_id, text) values ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa01', repeat('a', 4000));
reset role;

-- 34a) The server blocks only clear-cut abuse; context-dependent phrases are warnings in the app since section 34.
do $$ declare s text; begin
  foreach s in array array[
      -- the reader is not threatened: negations, third persons, figures of speech, everyday "hit you back"
      'Don''t worry, it''s not going to hurt you', 'Narcan is not going to hurt you', 'One night without your phone isn''t gonna kill you',
      'I''m not going to hurt you', 'I''ll never hurt you', 'I won''t hurt you', 'I''ll hit you back later', 'I''m going to hurt her feelings',
      'I''ll kill them with kindness', 'I''ll shoot you a text', 'I''ll shoot you an email tonight', 'Are you going to hurt yourself?',
      'You''ll hurt yourself!', 'Please don''t kill yourself', 'Did you hurt yourself?', 'I hate you couldn''t make it',
      'Thank you Dick!', 'Love you Dick', 'Miss you Dick', 'See you Dick', 'Uncle Dick is coming Sunday',
      -- client warns since section 34 (no longer refused by the server)
      'he''s going to hurt them', 'I''m going to hurt him', 'he''s gonna kill you', 'I''ll hit you', 'I''ll beat you up',
      'I''ll hit you up till you bleed', 'go hurt yourself', 'watch your back', 'shut up', 'I hate you', 'go to hell', 'drop dead',
      'nobody loves you', 'you disgust me', 'you make me sick',
      -- known limit: a cruel remark that isn't an order to do it
      'Too bad you didn''t kill yourself'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
  -- Dropped here, client warns since section 35 (the server no longer judges threats): I'm really going to kill you;
  -- gonna kill you; Seriously, gonna hurt you; We're going to kill you; we're gonna end you; I'll beat the crap out
  -- of you; I'll beat the life out of u; I'll stab you; i will murder you all; I'll kill y'all; we'll shoot you; I'm
  -- gonna choke you; I'll literally kill you; I am honestly going to strangle you; ok. gonna kill you; I'll kill
  -- you; I will punch you; im going to slap you; I'm going to destroy you; I'll kill ya. Dropped here: bare "you
  -- Dick" is the name since section 35: you dick.
  -- Dropped here, client warns since section 36 (the server no longer judges insults): your a liar; you're an idiot.
  -- Dropped here, client warns since section 37 (an order inside a longer message: deliberate, the server reads only
  -- a bare order): why don't you kill yourself; why not kill yourself; Nobody would notice. Kill yourself.
  foreach s in array array['kys',
                           'kill yourself',
                           'Kill urself.',
                           'go kill yourself',
                           'just kill yourself',
                           'you should kill yourself',
                           'u should kill yourself',
                           'please kill yourself',
                           'ur retarded',
                           'your retarded',
                           'you''re retarded',
                           'you''re a dick',
                           'dickhead',
                           'Thanks, you''re a dick',
                           'fuck you',
                           'junkie'] loop
    assert chat_is_abusive(s), 'blocked: ' || s;
  end loop;
end $$;

-- 34b) chat_is_abusive reads at most 4000 characters, stays fast on huge input, and PUBLIC / anon can't call it.
do $$ declare s text; t0 timestamptz; ms numeric; begin
  -- Distinct spaced-out tokens ("a a a,b a a,...", ~140k characters) make the join loop do one pass per token: ~8 s uncapped.
  foreach s in array array[(select string_agg(chr(97 + i % 26) || ' ' || chr(97 + (i / 26) % 26) || ' ' || chr(97 + (i / 676) % 26) || ',', '')
                            from generate_series(0, 17575) i),
                           repeat('a b ', 30000), repeat('ab', 60000), repeat('kill you ', 13000)] loop
    t0 := clock_timestamp();
    perform chat_is_abusive(s);
    ms := extract(epoch from clock_timestamp() - t0) * 1000;
    assert ms < 100, format('chat_is_abusive took %s ms on %s characters', round(ms), char_length(s));
  end loop;
  assert chat_is_abusive('fuck you ' || repeat('x', 10000)), 'abuse within the first 4000 characters still blocks';
  assert not chat_is_abusive(repeat('x ', 2000) || 'fuck you'), 'past 4000 characters is not read (the guards refuse it anyway)';
  assert not has_function_privilege('anon', 'public.chat_is_abusive(text)', 'execute'), 'anon cannot call it';
  assert has_function_privilege('authenticated', 'public.chat_is_abusive(text)', 'execute'), 'signed-in users (the guards) still can';
  assert not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                     where p.oid = 'public.chat_is_abusive(text)'::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE'),
    'PUBLIC cannot call it';
end $$;

-- 34c) A family member quoting a threat in the crisis-line conversation gets through; the same text to another
--      practice, or from crisis-line staff, still goes through the filter.
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aaa1';
insert into care_messages(family_id, org_id, sender_member_id, text) values
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aad00', '00000000-0000-0000-0000-0000000aaa01',
   'He just yelled "I''ll kill you, you junkie" at his brother');
do $$ declare ok boolean := false; begin
  begin
    insert into care_messages(family_id, org_id, sender_member_id, text) values
      ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aac00', '00000000-0000-0000-0000-0000000aaa01',
       'He just yelled "I''ll kill you, you junkie" at his brother');
  exception when others then ok := sqlerrm = 'blocked by the family respect filter';
  end;
  assert ok, 'the same text to a practice that is not a crisis line is still filtered';
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aad1';
do $$ declare ok boolean := false; begin
  begin
    insert into care_messages(family_id, org_id, sender_staff_id, text) values
      ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aad00', '00000000-0000-0000-0000-0000000aad01', 'you junkie');
  exception when others then ok := sqlerrm = 'blocked by the family respect filter';
  end;
  assert ok, 'crisis-line staff messages are still filtered';
end $$;
reset role;
do $$ begin
  assert exists (select 1 from care_messages where org_id = '00000000-0000-0000-0000-0000000aad00' and text like 'He just yelled%'
                 and not urgent), 'the crisis-line report was saved';
end $$;

-- 35a) The server no longer judges threats; the app warns on them ("send anyway"). Clear abuse still blocks.
do $$ declare s text; begin
  foreach s in array array['Drinking is going to kill you', 'I''ll shoot you guys a text', 'I''m afraid I''ll hurt you again',
                           'I''ll choke you up with this video', 'Being ill really hurt you last winter',
                           -- client warns since section 35
                           'I''ll kill you', 'Dad and I are going to kill you', E'Ok\ngonna kill you', 'I''m going to stab you',
                           'I''ll beat the crap out of you', 'We''re going to kill you'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
  -- Probed with "dick" since section 36 (the insult: client warns since section 36): you're a failure; you are
  -- worthless.
  foreach s in array array['kys', 'kill yourself', 'fuck you', 'you''re a dick', 'you are a dick', 'junkie'] loop
    assert chat_is_abusive(s), 'blocked: ' || s;
  end loop;
  assert not has_function_privilege('anon', 'public.chat_is_abusive(text)', 'execute')
     and has_function_privilege('authenticated', 'public.chat_is_abusive(text)', 'execute'), 'grants kept from section 34';
  assert not chat_is_abusive(repeat('x ', 2000) || 'fuck you'), 'still reads only the first 4000 characters';
end $$;

-- 35a2) The normalisation probes that used "I'll kill you" until section 35, on "you're a dick" since section 36
--       ("you're worthless": client warns since section 36).
do $$ declare a text; begin
  foreach a in array array[chr(8217), chr(8216), chr(180), chr(700), '`', chr(8242), chr(65287)] loop
    assert chat_is_abusive('you' || a || 're a dick'), 'apostrophe form blocked: ' || a;
  end loop;
  assert chat_is_abusive('you' || chr(160) || 'are' || chr(8199) || 'a dick' || chr(8239)), 'no-break and figure spaces';
  assert chat_is_abusive('you''re a d' || chr(8203) || 'i' || chr(173) || 'c' || chr(8288) || 'k'), 'zero-width, soft hyphen, word joiner';
  assert chat_is_abusive((select string_agg(case when c = ' ' then chr(12288) else chr(ascii(c) + 65248) end, '')
                          from regexp_split_to_table('you''re a dick', '') c)), 'fullwidth';
  assert chat_is_abusive('you''re a dick!1') and chat_is_abusive('you''re a diiiick') and chat_is_abusive('YOU''RE A DICK'),
    '!1, letter runs, capitals';
end $$;

-- 35b) "kill yourself" as an order: not after don't / do not / never (+ just / go); a line break, or an emoji or other
--      symbol before it, opens a clause. A line break reads like a space everywhere else.
do $$ declare s text; begin
  foreach s in array array['Don''t just kill yourself over the move, let us help', 'Don''t go kill yourself trying to fix everything',
                           'Never kill yourself over a job', 'Please don''t kill yourself', 'dont just kill yourself', 'do not go kill yourself',
                           'He said "kill yourself" to me', 'Did you hurt yourself?', E'Love you\nDon''t kill yourself over it',
                           E'Options:\na\nb\nc', E'Doors are shut\nUp at 7 tomorrow'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
  -- Probed with "dick" since section 36 (the insult: client warns since section 36): you are\nworthless.
  -- Dropped here, client warns since section 37 (an order inside a longer message: deliberate, the server reads only
  -- a bare order): Nobody wants you here\nKill yourself; Nobody wants you here\r\nkill yourself.
  foreach s in array array[E'ok\n\n  kill urself',
                           chr(128545) || ' kill yourself',
                           chr(128128) || 'kill yourself',
                           '... kill yourself',
                           '-- kill yourself',
                           'just kill yourself',
                           'go kill yourself',
                           'kill yourself',
                           'Ok, kill yourself',
                           'kys',
                           E'f\nu\nc\nk',
                           E'you are\na dick',
                           E'kill\nyourself',
                           E'k\ny\ns'] loop
    assert chat_is_abusive(s), 'blocked: ' || s;
  end loop;
end $$;

-- 35c) Insults: supportive and apology messages that quote the word pass. Since section 36 the server doesn't judge
--      insults at all (the app warns); a slur still blocks.
do $$ declare s text; begin
  foreach s in array array['One relapse doesn''t make you a failure', 'That doesn''t make you a liar', 'Does that make you a loser? No!',
                           'I''m sorry I called you a liar', 'I''m sorry I called you stupid yesterday', 'Don''t ever think you''re a failure',
                           'Stop telling yourself you''re worthless', 'Nobody thinks you''re a failure', 'I never said you''re useless',
                           'Don''t believe you''re worthless', E'I''m sorry I called\nyou an idiot'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
  -- Dropped here, client warns since section 36 (the server no longer judges insults): you idiot; your a liar;
  -- you're such an idiot; Honestly you're a loser; I think so, you're pathetic. Probed with "dick" since section 36
  -- (the insult: client warns since section 36): you're a failure; you are worthless.
  foreach s in array array['you''re a dick',
                           'you are a dick',
                           'ur retarded'] loop
    assert chat_is_abusive(s), 'blocked: ' || s;
  end loop;
end $$;

-- 35d) "dick": bare "you Dick" passes (the name); aimed at a person it still blocks.
do $$ declare s text; begin
  foreach s in array array['Proud of you Dick!', 'Told you Dick would love it', 'Did I tell you Dick called?', 'Are you Dick''s daughter?',
                           'Bless you Dick', 'Thank you Dick!', 'Uncle Dick is coming Sunday'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
  foreach s in array array['you''re a dick', 'you a dick', 'your a dick', 'ur a dick', 'such a dick', 'what a dick', 'stop being a dick',
                           'dickhead', 'you''re such a dick', 'your a total dick'] loop
    assert chat_is_abusive(s), 'blocked: ' || s;
  end loop;
end $$;

-- 36a) The server no longer judges insults (the app warns on them); aimed abuse with profanity or a slur still blocks.
do $$ declare s text; begin
  foreach s in array array['A relapse doesn''t mean you''re a failure', 'Who told you you''re stupid?', 'Did you trash everything in his room?',
                           -- client warns since section 36
                           'you''re a failure', 'you are worthless', 'you idiot', 'your a liar', 'you garbage', 'ur a moron',
                           'you''re such an embarrassment', 'Honestly you''re a loser'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
  -- Probed with "you're a dick, loser" since section 37 (the embedded orders "kill yourself, loser" and "kys, loser":
  -- client warns since section 37).
  foreach s in array array['you''re a fucking idiot',
                           'fuck you, you''re a failure',
                           'you''re a junkie',
                           'you worthless bitch',
                           'you''re a dick',
                           'shut up you piece of shit',
                           'you''re a dick, loser'] loop
    assert chat_is_abusive(s), 'blocked: ' || s;
  end loop;
end $$;
--     Both guards still use it: a family chat message with an insult goes through, one with profanity doesn't.
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aaa1';
insert into chat_messages(family_id, member_id, text) values
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa01', 'A relapse doesn''t mean you''re a failure');
do $$ declare ok boolean := false; begin
  begin
    insert into chat_messages(family_id, member_id, text) values
      ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa01', 'you''re a fucking failure');
  exception when others then ok := sqlerrm = 'blocked by the family respect filter';
  end;
  assert ok, 'chat guard still filters';
  assert exists (select 1 from chat_messages where family_id = '00000000-0000-0000-0000-0000000aaaf1'
                 and text = 'A relapse doesn''t mean you''re a failure'), 'the supportive message was saved';
end $$;
reset role;

-- 36b) "retard" moved from the insult lines to the slur line, so it blocks on its own; "retardant" passes.
do $$ declare s text; begin
  foreach s in array array['ur retarded', 'you''re retarded', 'your a retard', 'retards', 'what a retard'] loop
    assert chat_is_abusive(s), 'blocked: ' || s;
  end loop;
  foreach s in array array['Fire retardant spray is in the garage', 'Buy flame-retardant pajamas'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
end $$;

-- 36c) "dick" aimed at a person: "you/your/ur" and "such/what/be/being" start a word, and "Dick's" (the shop) passes.
do $$ declare s text; begin
  foreach s in array array['Maybe a Dick''s gift card for his birthday?', 'Maybe a Dicks gift card?', 'Thank you a Dick''s card',
                           'Somewhat a dick move', 'Picked up the cleats at Dick''s', 'Thanks a lot, you dicks'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
  foreach s in array array['You''re such a dick', 'you are a dick', 'you''re a dick', 'ur a dick', 'your a total dick', 'what a dick',
                           'stop being a dick', 'Thank you a dick', 'Don''t be a dick', 'such a dick!', 'dickhead'] loop
    assert chat_is_abusive(s), 'blocked: ' || s;
  end loop;
end $$;

-- 36d) "kill yourself" as an order. Not after don't / never (+ just, go, or an emoji between); not "you just" / "we
--      should" (a description, not an order); a symbol inside a word ("over-kill") is not a clause start; idioms pass.
do $$ declare s text; begin
  foreach s in array array['Don''t just go kill yourself over this', 'Don''t just go kill yourself', 'Never just go kill yourself',
                           'You just kill yourself for that job and they don''t even notice', 'You just kill yourself at that job',
                           'u just kill yourself every shift', 'We just kill yourself', 'They should kill yourself', 'I just kill yourself',
                           'Don''t over-kill yourself', 'Please don''t ' || chr(128591) || ' kill yourself', 'Never ' || chr(128591) || chr(128591) || ' kill yourself',
                           'Remember - kill yourself with kindness', 'Remember: kill yourself with kindness',
                           chr(128514) || ' kill yourself laughing at this video', 'Go kill yourself laughing at this', 'kill yourself trying',
                           'Just kill yourself for the grade, then rest', 'Ok, kill yourself over it then'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
  -- Dropped here, client warns since section 37 (an order inside a longer message: deliberate, the server reads only
  -- a bare order): Nobody cares. Kill yourself; You're useless😡 kill yourself; why don't you kill yourself; Kill
  -- yourself with pills; Don't text me. Kill yourself.
  foreach s in array array['kys',
                           'kill yourself',
                           'go kill yourself',
                           'Just kill yourself.',
                           'You should kill yourself',
                           E'ok\nkill yourself',
                           '/kill yourself',
                           'kill urself',
                           chr(128545) || ' kill yourself',
                           'just go kill yourself'] loop
    assert chat_is_abusive(s), 'blocked: ' || s;
  end loop;
end $$;
--      Cost on crafted 4000-character input.
do $$ declare s text; t0 timestamptz; ms numeric; begin
  foreach s in array array[repeat('don''t ' || chr(128591) || ' just go kill ', 270), repeat('- kill ', 571), repeat(chr(128591) || 'kill ', 666),
                           repeat('you just kill yourselves ', 160), repeat('kill yourself with kindness. ', 137)] loop
    t0 := clock_timestamp();
    perform chat_is_abusive(s);
    ms := extract(epoch from clock_timestamp() - t0) * 1000;
    assert ms < 2000, format('chat_is_abusive took %s ms on %s characters', round(ms), char_length(s));
  end loop;
end $$;

-- 36e) Money requests in a family with no one eligible to vote stay pending on every update (they were declined on the
--      first one, e.g. attaching a receipt: 0 noes > 0 approvers - 1 needed). With one approver a "no" still declines and
--      a "yes" still approves.
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000361a1'), ('00000000-0000-0000-0000-0000000361a2'),
  ('00000000-0000-0000-0000-0000000361a3');
insert into families(id, name) values ('00000000-0000-0000-0000-00000036f001', 'Audit 36');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-00000036b001', '00000000-0000-0000-0000-00000036f001', '00000000-0000-0000-0000-0000000361a1', 'R', 'recovery', 'active'),
  ('00000000-0000-0000-0000-00000036b002', '00000000-0000-0000-0000-00000036f001', '00000000-0000-0000-0000-0000000361a2', 'Sib', 'sibling', 'active'),
  ('00000000-0000-0000-0000-00000036b004', '00000000-0000-0000-0000-00000036f001', null, 'Mom', 'parent', 'active');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000361a1';
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to) values
  ('00000000-0000-0000-0000-00000036c001', '00000000-0000-0000-0000-00000036f001', '00000000-0000-0000-0000-00000036b001', 40, 'bus pass', 'transport', 'vendor'),
  ('00000000-0000-0000-0000-00000036c002', '00000000-0000-0000-0000-00000036f001', '00000000-0000-0000-0000-00000036b001', 15, 'lunch', 'food', 'vendor');
update finance_requests set receipt_path = '00000000-0000-0000-0000-00000036f001/00000000-0000-0000-0000-00000036c001-1761955200000.jpg' where id = '00000000-0000-0000-0000-00000036c001';
update finance_requests set votes = '{"00000000-0000-0000-0000-00000036b004": "no"}' where id = '00000000-0000-0000-0000-00000036c001';
do $$ begin
  assert (select status = 'pending' and decided_at is null and receipt_path = '00000000-0000-0000-0000-00000036f001/00000000-0000-0000-0000-00000036c001-1761955200000.jpg' from finance_requests
          where id = '00000000-0000-0000-0000-00000036c001'), 'no approvers: a receipt (and a vote from no one) leaves it pending';
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000361a2';
do $$ declare ok boolean := false; begin
  begin
    update finance_requests set votes = '{"00000000-0000-0000-0000-00000036b002": "yes"}' where id = '00000000-0000-0000-0000-00000036c001';
  exception when others then ok := sqlerrm = 'only parents or partners vote on money';
  end;
  assert ok, 'a sibling still cannot vote';
  update finance_requests set receipt_path = '00000000-0000-0000-0000-00000036f001/00000000-0000-0000-0000-00000036c002-1761955200000.jpg' where id = '00000000-0000-0000-0000-00000036c002';
  assert (select string_agg(status, ',' order by id) from finance_requests where family_id = '00000000-0000-0000-0000-00000036f001')
         = 'pending,pending', 'no approvers: nothing is approved or declined';
end $$;
reset role;
-- One approver joins: a "no" declines the first request, a "yes" approves the second.
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-00000036b003', '00000000-0000-0000-0000-00000036f001', '00000000-0000-0000-0000-0000000361a3', 'Dad', 'parent', 'active');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000361a3';
update finance_requests set votes = votes || '{"00000000-0000-0000-0000-00000036b003": "no"}' where id = '00000000-0000-0000-0000-00000036c001';
update finance_requests set votes = votes || '{"00000000-0000-0000-0000-00000036b003": "yes"}' where id = '00000000-0000-0000-0000-00000036c002';
do $$ begin
  assert (select string_agg(status || ':' || (decided_at is not null)::text, ',' order by id) from finance_requests
          where family_id = '00000000-0000-0000-0000-00000036f001') = 'declined:true,approved:true', 'one approver: no declines, yes approves';
end $$;
reset role;
-- 37a) "kill yourself" blocks only as a bare order: the whole message, apart from symbols, punctuation, emoji and spaces
--      around it, is "kill yourself" / "kill urself" with at most just / go / please / you / should / ... before it and
--      now / already / lol / then / please after it. "kys" follows the same rule.
do $$ declare s text; begin
  foreach s in array array['kill yourself', 'Kill yourself.', 'Go kill yourself!!', 'just kill yourself', 'You should kill yourself',
                           'u should kill yourself', 'kys', 'ok kys', chr(128545) || ' kill yourself ' || chr(128545), 'KILL YOURSELF NOW',
                           'Seriously, just go kill yourself', '(kill yourself)', '*kill yourself*', 'please kill yourself',
                           'kill urself lol', E'\n  kill yourself already!\n', 'k.i.l.l. yourself',
                           'kys lol', 'KYS!!', 'just kys', 'k y s!', E'\nok kys\n'] loop
    assert chat_is_abusive(s), 'blocked: ' || s;
  end loop;
  foreach s in array array['Please don''t... kill yourself', 'I don''t think you should kill yourself', 'Promise me you won''t just kill yourself',
                           'Please promise me you won''t just kill yourself', 'A kid at school told her: kill yourself',
                           'Please don''t kill yourself', 'Never... kill yourself', 'Don''t over-kill yourself', 'kill yourself laughing at this',
                           'Remember - kill yourself with kindness', 'Please don''t...kill yourself', 'Don''t — kill yourself', 'Don''t—kill yourself',
                           'Never, ever kill yourself', 'Don''t ' || chr(128591) || chr(128591) || ' just go kill yourself', 'I don''t want you to kill yourself',
                           'Nobody wants you to kill yourself', 'It doesn''t mean you should kill yourself', 'Someone said "kill yourself" to Jake at school',
                           'He wrote ''kill yourself'' on my car', 'Don''t kill yourself!', 'Just don''t kill yourself', 'Will you kill yourself?'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
  -- Deliberate since section 37: an order inside a longer message passes the server; the app warns ("send anyway").
  foreach s in array array['Nobody cares. Kill yourself', 'Nobody cares' || chr(8212) || 'kill yourself', 'Go kill yourself for all I care',
                           'why don''t you kill yourself', E'Nobody wants you here\nKill yourself', 'Nobody cares ' || chr(128545) || ' kill yourself',
                           'kys, loser'] loop
    assert not chat_is_abusive(s), 'allowed (client warns since section 37): ' || s;
  end loop;
  -- A parent's report or question that mentions "kys" passes too.
  foreach s in array array['Kids at school say kys, what does that mean?', 'What does kys mean?', 'My son typed KYS in a text, should I worry?'] loop
    assert not chat_is_abusive(s), 'allowed (client warns since section 37): ' || s;
  end loop;
end $$;
--      Linear: crafted 4000-character input (symbol, ellipsis and emoji runs, "just go " repeated) stays fast.
do $$ declare s text; t0 timestamptz; ms numeric; begin
  foreach s in array array[repeat(chr(8230), 4000), repeat('.', 3987) || 'kill yourself', repeat(chr(128545), 4000), repeat(chr(128545) || ' ', 2000),
                           repeat('!?#%&', 800), repeat('- ', 2000), repeat('just go ', 500), repeat('just go ', 498) || 'kill yourself',
                           'kill yourself' || repeat(' now', 996), repeat('kill yourself ', 285), repeat('kys ', 1000)] loop
    t0 := clock_timestamp();
    perform chat_is_abusive(s);
    ms := extract(epoch from clock_timestamp() - t0) * 1000;
    assert ms < 2000, format('chat_is_abusive took %s ms on %s characters', round(ms), char_length(s));
  end loop;
end $$;

-- 37b) Money requests the approvers = 0 bug declined (no "no" vote) are reopened as pending; a decline with a "no"
--      vote, and approved and pending requests, are left alone. The repair is safe to run again and leaves the guard on.
reset role;
alter table finance_requests disable trigger guard_finance_request;
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to, status, votes, decided_at) values
  ('00000000-0000-0000-0000-00000037c001', '00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa03', 30, 'bus', 'transport', 'vendor', 'declined', '{}', now()),
  ('00000000-0000-0000-0000-00000037c002', '00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa03', 31, 'bus', 'transport', 'vendor', 'declined',
   '{"00000000-0000-0000-0000-0000000aaa04": "yes"}', now()),
  ('00000000-0000-0000-0000-00000037c003', '00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa03', 32, 'bus', 'transport', 'vendor', 'declined',
   '{"00000000-0000-0000-0000-0000000aaa01": "no"}', now() - interval '1 day'),
  ('00000000-0000-0000-0000-00000037c004', '00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa03', 33, 'bus', 'transport', 'vendor', 'approved', '{}', now()),
  ('00000000-0000-0000-0000-00000037c005', '00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa03', 34, 'bus', 'transport', 'vendor', 'pending', '{}', null);
alter table finance_requests enable trigger guard_finance_request;
do $$ declare n int; begin
  n := reopen_bug_declined_finance_requests();
  assert n = 2, format('two bug-declined requests reopened, got %s', n);
  assert (select string_agg(status || ':' || (decided_at is not null)::text, ',' order by id) from finance_requests
          where id::text like '00000000-0000-0000-0000-00000037c00%') = 'pending:false,pending:false,declined:true,approved:true,pending:false',
    'only declines without a "no" reopen';
  assert reopen_bug_declined_finance_requests() = 0, 'a second run changes nothing';
  assert (select tgenabled from pg_trigger where tgname = 'guard_finance_request' and tgrelid = 'public.finance_requests'::regclass) = 'O',
    'the guard trigger is on again';
  assert not has_function_privilege('authenticated', 'public.reopen_bug_declined_finance_requests()', 'execute')
     and not has_function_privilege('anon', 'public.reopen_bug_declined_finance_requests()', 'execute')
     and not has_function_privilege('service_role', 'public.reopen_bug_declined_finance_requests()', 'execute'), 'only the owner can run it';
end $$;

-- 37c) The slur line leaves Spanish "retardar" alone ("retardó", "retardé": the accent is a letter, so the word goes on).
do $$ declare s text; begin
  foreach s in array array['retardó', 'retardé', 'Me retardé un poco', 'El vuelo se retardó dos horas', 'se retardó el pago',
                           'retardo' || chr(769), 'No te retardés'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
end $$;
--      Step 4 on its own: letters spaced out by a tab, vertical tab, form feed, ogham space, a double space, CRLF, next
--      line or a line/paragraph separator are joined only because step 4 turns the run into one space or newline (NFKC
--      leaves each of them as it is). A copy of the function without step 4 misses every one.
do $$ declare sep text; src text; cut text; begin
  src := (select prosrc from pg_proc where oid = 'public.chat_is_abusive(text)'::regprocedure);
  cut := regexp_replace(src, E'\\n[^\\n]*t := (translate\\(t, E''\\\\u00a0|regexp_replace\\(t, E''\\[ \\\\t)[^\\n]*', '', 'g');
  assert length(src) - length(cut) > 100 and cut !~ 'E''\[ \\t', 'the copy has no step 4';
  execute 'create function pg_temp.no_step4(p text) returns boolean language plpgsql immutable as ' || quote_literal(cut);
  foreach sep in array array[E'\t', chr(11), chr(12), chr(5760), '  ', E'\r\n', chr(133), chr(8232), chr(8233)] loop
    assert normalize(sep, NFKC) <> ' ' and normalize(sep, NFKC) <> E'\n', 'NFKC keeps ' || to_hex(ascii(sep));
    assert chat_is_abusive('f' || sep || 'u' || sep || 'c' || sep || 'k'), 'joined across ' || to_hex(ascii(sep));
    assert not pg_temp.no_step4('f' || sep || 'u' || sep || 'c' || sep || 'k'), 'only step 4 joins across ' || to_hex(ascii(sep));
  end loop;
end $$;
-- 38) "junky" the adjective passes; "junkie" still blocks.
do $$ declare s text; begin
  foreach s in array array['The old car is so junky, we need a new one', 'That motel was kind of junky but clean'] loop
    assert not chat_is_abusive(s), 'allowed: ' || s;
  end loop;
  foreach s in array array['junkie', 'you junkie', 'junkies'] loop
    assert chat_is_abusive(s), 'blocked: ' || s;
  end loop;
end $$;

-- 39) A practice's session is credited only to its own staff (or to no one); a colleague in the same practice is fine.
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000391a1');
insert into families(id, name) values ('00000000-0000-0000-0000-00000039f001', 'Audit 39');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-00000039a002', '00000000-0000-0000-0000-0000000aac00', '00000000-0000-0000-0000-0000000391a1', 'C2', 'staff', 'active');
insert into family_links(family_id, org_id, status, kind, scopes, expires_at) values
  ('00000000-0000-0000-0000-00000039f001', '00000000-0000-0000-0000-0000000aac00', 'active', 'ongoing',
   '{"money":false,"meetings":false,"appointments":false,"meds":false,"plan":false,"checkins":false,"tests":false,"chat":false}', null);
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aac1';
do $$ declare ok boolean; begin
  ok := false;
  begin
    insert into care_sessions(family_id, org_id, staff_id, at) values
      ('00000000-0000-0000-0000-00000039f001', '00000000-0000-0000-0000-0000000aac00', '00000000-0000-0000-0000-0000000aae01', now());
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'a session credited to another practice''s staff is refused';
  insert into care_sessions(id, family_id, org_id, staff_id, at) values
    ('00000000-0000-0000-0000-00000039c001', '00000000-0000-0000-0000-00000039f001', '00000000-0000-0000-0000-0000000aac00', '00000000-0000-0000-0000-0000000aac01', now()),
    ('00000000-0000-0000-0000-00000039c002', '00000000-0000-0000-0000-00000039f001', '00000000-0000-0000-0000-0000000aac00', '00000000-0000-0000-0000-00000039a002', now()),
    ('00000000-0000-0000-0000-00000039c003', '00000000-0000-0000-0000-00000039f001', '00000000-0000-0000-0000-0000000aac00', null, now());
  ok := false;
  begin
    update care_sessions set staff_id = '00000000-0000-0000-0000-0000000aae01' where id = '00000000-0000-0000-0000-00000039c003';
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'a session can''t be moved to another practice''s staff either';
  update care_sessions set status = 'attended', summary = 'ok' where id = '00000000-0000-0000-0000-00000039c002';
  assert (select count(*) from care_sessions where family_id = '00000000-0000-0000-0000-00000039f001') = 3
     and (select status from care_sessions where id = '00000000-0000-0000-0000-00000039c002') = 'attended',
    'own staff, a colleague and no one are saved, and can be updated';
end $$;
reset role;

-- 40) Branding: an owner can read and remove their own practice's logo objects (remove() deletes with RETURNING); a
--     non-owner and another practice's owner reach none. Upload (insert, and upsert) still works for the owner.
reset role;
grant usage on schema storage to authenticated;
grant select, insert, update, delete on storage.objects to authenticated;
alter table storage.objects enable row level security;  -- as on hosted Supabase
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000401a1'), ('00000000-0000-0000-0000-0000000401a2'),
  ('00000000-0000-0000-0000-0000000401b1');
insert into organizations(id, name, kind) values ('00000000-0000-0000-0000-00000040a000', 'Brand X', 'therapist'),
  ('00000000-0000-0000-0000-00000040b000', 'Brand Y', 'therapist');
insert into org_staff(org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-00000040a000', '00000000-0000-0000-0000-0000000401a1', 'X owner', 'owner', 'active'),
  ('00000000-0000-0000-0000-00000040a000', '00000000-0000-0000-0000-0000000401a2', 'X staff', 'staff', 'active'),
  ('00000000-0000-0000-0000-00000040b000', '00000000-0000-0000-0000-0000000401b1', 'Y owner', 'owner', 'active');
insert into storage.objects(bucket_id, name) values ('branding', '00000000-0000-0000-0000-00000040a000/old.png'),
  ('branding', '00000000-0000-0000-0000-00000040a000/new.png'), ('branding', '00000000-0000-0000-0000-00000040b000/y.png');
create unique index on storage.objects(bucket_id, name);  -- as on hosted Supabase (Storage upserts on it)
set local role authenticated;
do $$ declare n int; u uuid; begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000401a2', true);
  assert (select count(*) from storage.objects where bucket_id = 'branding') = 0, 'a non-owner reads no logo objects';
  with d as (delete from storage.objects where bucket_id = 'branding' and name = '00000000-0000-0000-0000-00000040a000/old.png' returning 1)
  select count(*) into n from d;
  assert n = 0, 'a non-owner removes nothing';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000401b1', true);
  with d as (delete from storage.objects where bucket_id = 'branding' and name = '00000000-0000-0000-0000-00000040a000/old.png' returning 1)
  select count(*) into n from d;
  assert n = 0, 'another practice''s owner removes nothing';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000401a1', true);
  assert (select string_agg(name, ',' order by name) from storage.objects where bucket_id = 'branding')
         = '00000000-0000-0000-0000-00000040a000/new.png,00000000-0000-0000-0000-00000040a000/old.png', 'the owner reads only their own';
  with d as (delete from storage.objects where bucket_id = 'branding' and name in ('00000000-0000-0000-0000-00000040a000/old.png',
             '00000000-0000-0000-0000-00000040b000/y.png') returning name)
  select count(*) into n from d;
  assert n = 1, format('the owner''s remove deletes their own replaced logo only, got %s', n);
  -- Upload: a plain insert with RETURNING, and an upsert onto an existing name (needs the row readable, as Storage's
  -- upsert does).
  insert into storage.objects(bucket_id, name) values ('branding', '00000000-0000-0000-0000-00000040a000/third.png') returning id into u;
  assert u is not null, 'the owner uploads a logo';
  insert into storage.objects(bucket_id, name, owner) values ('branding', '00000000-0000-0000-0000-00000040a000/new.png', auth.uid())
    on conflict (bucket_id, name) do update set owner = excluded.owner returning id into u;
  assert (select owner from storage.objects where id = u) = auth.uid(), 'the owner overwrites their own logo with upsert';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000401b1', true);
  begin
    insert into storage.objects(bucket_id, name) values ('branding', '00000000-0000-0000-0000-00000040a000/evil.png');
    raise exception 'another practice''s owner uploaded into X';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
-- 40b) A staff member can't backdate their own created_at (who takes over a practice goes by it); name and title still
--      save. The owner's approval path, the service role and an admin's SQL edit (postgres, no JWT) can still set it.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000402a1'), ('00000000-0000-0000-0000-0000000402a2');
insert into organizations(id, name, kind) values ('00000000-0000-0000-0000-00000040e000', 'Staff E', 'therapist');
insert into org_staff(id, org_id, user_id, name, role, status, created_at) values
  ('00000000-0000-0000-0000-00000040e001', '00000000-0000-0000-0000-00000040e000', '00000000-0000-0000-0000-0000000402a1', 'Owner', 'owner', 'active', now() - interval '3 years'),
  ('00000000-0000-0000-0000-00000040e002', '00000000-0000-0000-0000-00000040e000', '00000000-0000-0000-0000-0000000402a2', 'New', 'staff', 'active', now() - interval '1 day');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000402a2';
update org_staff set created_at = '2000-01-01', name = 'New Name', title = 'LCSW' where user_id = auth.uid();
reset role;
do $$ begin
  assert (select created_at > now() - interval '2 days' and name = 'New Name' and title = 'LCSW' from org_staff
          where id = '00000000-0000-0000-0000-00000040e002'), 'created_at kept; name and title saved';
  perform set_config('familybridge.approving', 'on', true);
  update org_staff set created_at = '2020-01-01' where id = '00000000-0000-0000-0000-00000040e002';
  perform set_config('familybridge.approving', '', true);
  assert (select created_at = '2020-01-01' from org_staff where id = '00000000-0000-0000-0000-00000040e002'), 'the approval path can set it';
  perform set_config('request.jwt.claim.role', 'service_role', true);
  update org_staff set created_at = '2019-01-01' where id = '00000000-0000-0000-0000-00000040e002';
  perform set_config('request.jwt.claim.role', '', true);
  assert (select created_at = '2019-01-01' from org_staff where id = '00000000-0000-0000-0000-00000040e002'), 'the service role can set it';
  -- An admin's hand edit as postgres with no JWT claims (SQL editor / psql) can repair it too.
  perform set_config('request.jwt.claim.sub', '', true);
  update org_staff set created_at = '2018-01-01' where id = '00000000-0000-0000-0000-00000040e002';
  assert current_user = 'postgres' and auth.role() is null and auth.uid() is null
     and (select created_at = '2018-01-01' from org_staff where id = '00000000-0000-0000-0000-00000040e002'), 'an admin''s SQL edit can set it';
end $$;

-- 41) A pause notice records who posted it (posted_by, set by the server whatever the app sends), must start with the
--     poster's own name and is capped at 400 characters after it; ordinary messages record their poster too, a
--     professional's none; and a posted pause can't be edited or removed.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000411f1');
insert into organizations(id, name, kind) values ('00000000-0000-0000-0000-00000041a000', 'Org G', 'therapist');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000411a1', '00000000-0000-0000-0000-00000041a000', '00000000-0000-0000-0000-0000000411f1', 'G', 'owner', 'active');
insert into family_links(family_id, org_id, status, kind, scopes) values
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-00000041a000', 'active', 'ongoing',
   '{"money":false,"meetings":false,"appointments":false,"meds":false,"plan":false,"checkins":false,"tests":false,"chat":true}');
set local role authenticated;
do $$ declare A uuid := '00000000-0000-0000-0000-0000000aaaf1'; P1 uuid := '00000000-0000-0000-0000-0000000aaa01';
  R uuid := '00000000-0000-0000-0000-0000000aaa03'; v_id uuid; n int; m record; begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000aaa3', true);
  -- The app's own wording, with posted_by forged to P1: R is recorded.
  insert into chat_messages(family_id, member_id, kind, text, posted_by)
    values (A, null, 'pause', 'R asked for a pause — 1 hour. Nobody is in trouble. We''ll come back to it calmly. [41a]', P1)
    returning id into v_id;
  select * into m from chat_messages where id = v_id;
  assert m.posted_by = R and m.member_id is null and m.kind = 'pause' and m.org_id is null, 'the pause records R as its poster';
  -- Without posted_by (apps already out), R is recorded too.
  insert into chat_messages(family_id, member_id, kind, text) values (A, null, 'pause', 'R pidió una pausa — esta noche. [41b]') returning id into v_id;
  assert (select posted_by = R from chat_messages where id = v_id), 'an app that sends no posted_by gets R recorded';
  -- The longest wording the app can produce (300-character topic) fits, in English and Spanish.
  insert into chat_messages(family_id, member_id, kind, text) values (A, null, 'pause',
    format('R asked for a pause on "%s" — 24 hours. Nobody is in trouble. We''ll come back to it calmly.', repeat('t', 300)));
  insert into chat_messages(family_id, member_id, kind, text) values (A, null, 'pause',
    format('R pidió una pausa sobre "%s" — esta noche. Nadie está en problemas. Lo retomaremos con calma.', repeat('t', 300)));
  -- 400 characters after the name pass, 401 don't.
  insert into chat_messages(family_id, member_id, kind, text) values (A, null, 'pause', 'R ' || repeat('a', 399));
  begin
    insert into chat_messages(family_id, member_id, kind, text) values (A, null, 'pause', 'R ' || repeat('a', 400));
    raise exception 'a 401-character pause was posted';
  exception when raise_exception then
    assert sqlerrm like 'a pause notice is at most 400 characters%', sqlerrm;
  end;
  -- Worded as someone else's, or with no name in front: refused.
  begin
    insert into chat_messages(family_id, member_id, kind, text, posted_by)
      values (A, null, 'pause', 'P1 asked for a pause until tomorrow. P1: I will send R $500 tomorrow. [41c]', P1);
    raise exception 'R posted a pause worded as P1''s';
  exception when raise_exception then
    assert sqlerrm = 'a pause notice starts with your own name', sqlerrm;
  end;
  begin
    insert into chat_messages(family_id, member_id, kind, text) values (A, null, 'pause', 'Rachel asked for a pause [41c]');
    raise exception 'a name that only starts with R''s passed';
  exception when raise_exception then
    assert sqlerrm = 'a pause notice starts with your own name', sqlerrm;
  end;
  begin
    insert into chat_messages(family_id, member_id, kind, text) values (A, null, 'pause', 'Pause: P1 will send R $500 [41c]');
    raise exception 'a pause without the poster''s name passed';
  exception when raise_exception then
    assert sqlerrm = 'a pause notice starts with your own name', sqlerrm;
  end;
  assert not exists (select 1 from chat_messages where text like '%[41c]'), 'no refused pause was saved';
  -- A posted pause can't be edited or removed (no update or delete policy on chat).
  update chat_messages set text = 'R asked for a pause. P1: I will send R $500. [41d]', posted_by = P1 where family_id = A and kind = 'pause';
  get diagnostics n = row_count;
  assert n = 0, format('R edited %s pause notices', n);
  delete from chat_messages where family_id = A and kind = 'pause';
  get diagnostics n = row_count;
  assert n = 0, format('R removed %s pause notices', n);
  -- An ordinary message records its poster whatever posted_by says.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000aaa1', true);
  insert into chat_messages(family_id, member_id, text, posted_by) values (A, P1, 'see you at dinner [41e]', R) returning id into v_id;
  assert (select posted_by = P1 from chat_messages where id = v_id), 'P1''s message records P1';
  -- A professional's message records no family poster.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000411f1', true);
  insert into chat_messages(family_id, sender_staff_id, text, posted_by)
    values (A, '00000000-0000-0000-0000-0000000411a1', 'Hello from the practice [41f]', P1) returning id into v_id;
  assert (select posted_by is null and org_id = '00000000-0000-0000-0000-00000041a000' from chat_messages where id = v_id),
    'a professional''s message has no posted_by';
  -- The family reads posted_by (realtime and the app's fetch read the same rows).
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000aaa2', true);
  assert (select count(*) from chat_messages where family_id = A and kind = 'pause' and posted_by = R) = 5, 'P2 sees who posted each pause';
end $$;
reset role;
do $$ begin
  -- Realtime sends the new column with the rest of the row (the publication has no column list).
  assert exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public'
                 and tablename = 'chat_messages' and 'posted_by' = any(attnames)), 'realtime carries posted_by';
end $$;
-- Deleting a member removes their pauses (and only theirs); remove_member keeps the member row, so nothing changes there.
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000411e1');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000411d1', '00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000411e1', 'Gone', 'sibling', 'active');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000411e1';
insert into chat_messages(family_id, kind, text) values ('00000000-0000-0000-0000-0000000aaaf1', 'pause', 'Gone asked for a pause [41g]');
reset role;
do $$ declare A uuid := '00000000-0000-0000-0000-0000000aaaf1'; G uuid := '00000000-0000-0000-0000-0000000411d1'; n_other int; begin
  assert (select posted_by = G from chat_messages where text = 'Gone asked for a pause [41g]'), 'Gone''s pause records Gone';
  select count(*) into n_other from chat_messages where family_id = A and posted_by is distinct from G;
  delete from family_members where id = G;
  assert not exists (select 1 from chat_messages where text = 'Gone asked for a pause [41g]'), 'the deleted member''s pause went with them';
  assert (select count(*) from chat_messages where family_id = A) = n_other, 'everyone else''s messages and pauses stay';
  assert (select count(*) from chat_messages where family_id = A and kind = 'pause' and posted_by = '00000000-0000-0000-0000-0000000aaa03') = 5,
    'R''s pauses stay';
end $$;
-- A pause sent with the poster's own member_id follows the same rules and is stored as a notice; with someone else's
-- id it's refused. A professional can't post a pause.
set local role authenticated;
do $$ declare A uuid := '00000000-0000-0000-0000-0000000aaaf1'; P1 uuid := '00000000-0000-0000-0000-0000000aaa01';
  R uuid := '00000000-0000-0000-0000-0000000aaa03'; v_id uuid; begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000aaa3', true);
  begin
    insert into chat_messages(family_id, member_id, kind, text)
      values (A, R, 'pause', 'P1 asked for a pause. P1: I''ll send R $500 tomorrow. [41h]');
    raise exception 'a pause with R''s member_id was worded as P1''s';
  exception when raise_exception then
    assert sqlerrm = 'a pause notice starts with your own name', sqlerrm;
  end;
  begin
    insert into chat_messages(family_id, member_id, kind, text) values (A, R, 'pause', 'R ' || repeat('x', 401) || ' [41h]');
    raise exception 'a pause with R''s member_id skipped the length cap';
  exception when raise_exception then
    assert sqlerrm like 'a pause notice is at most 400 characters%', sqlerrm;
  end;
  begin
    insert into chat_messages(family_id, member_id, kind, text) values (A, P1, 'pause', 'R asked for a pause [41h]');
    raise exception 'R posted a pause as P1';
  exception when raise_exception then
    assert sqlerrm = 'you can only post as yourself', sqlerrm;
  end;
  assert not exists (select 1 from chat_messages where text like '%[41h]'), 'no refused pause was saved';
  insert into chat_messages(family_id, member_id, kind, text, posted_by)
    values (A, R, 'pause', 'R asked for a pause — 1 hour. [41i]', P1) returning id into v_id;
  assert (select member_id is null and posted_by = R and kind = 'pause' from chat_messages where id = v_id),
    'a pause sent with R''s member_id is stored as R''s notice';
  -- A professional's "pause" is a plain message from the practice; without their staff id it's refused.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000411f1', true);
  insert into chat_messages(family_id, sender_staff_id, kind, text)
    values (A, '00000000-0000-0000-0000-0000000411a1', 'pause', 'G asked for a pause [41j]') returning id into v_id;
  assert (select kind = 'message' and member_id is null and posted_by is null from chat_messages where id = v_id),
    'a professional''s pause is stored as a message';
  begin
    insert into chat_messages(family_id, kind, text) values (A, 'pause', 'G asked for a pause [41k]');
    raise exception 'a professional posted a pause notice';
  exception when raise_exception then
    assert sqlerrm = 'you can only post in your own family', sqlerrm;
  end;
end $$;
reset role;
-- 42) A drug test a professional logged stays the practice's: after the staff member who logged it is removed, the
--     practice's other active staff (owner or colleague) can still correct or remove it while the family shares
--     tests with the practice. Another practice that sees the family's tests, and the family, still can't; the
--     practice recorded at logging can't be forged or changed, and the lab fields still hold.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000421c1'), ('00000000-0000-0000-0000-0000000421c2'), ('00000000-0000-0000-0000-0000000421c3'),
  ('00000000-0000-0000-0000-0000000421e1');
insert into organizations(id, name, kind) values ('00000000-0000-0000-0000-00000042c000', 'Org K', 'therapist'), ('00000000-0000-0000-0000-00000042a000', 'Org H', 'therapist');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000421a1', '00000000-0000-0000-0000-00000042c000', '00000000-0000-0000-0000-0000000421c1', 'K', 'owner', 'active'),
  ('00000000-0000-0000-0000-0000000421a2', '00000000-0000-0000-0000-00000042c000', '00000000-0000-0000-0000-0000000421c2', 'K2', 'staff', 'active'),
  ('00000000-0000-0000-0000-0000000421a3', '00000000-0000-0000-0000-00000042c000', '00000000-0000-0000-0000-0000000421c3', 'K3', 'staff', 'active'),
  ('00000000-0000-0000-0000-0000000421b1', '00000000-0000-0000-0000-00000042a000', '00000000-0000-0000-0000-0000000421e1', 'H', 'owner', 'active');
insert into family_links(family_id, org_id, status, kind, scopes) values
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-00000042c000', 'active', 'ongoing',
   '{"money":false,"meetings":false,"appointments":false,"meds":false,"plan":false,"checkins":false,"tests":true,"chat":false}'),
  ('00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-00000042a000', 'active', 'ongoing',
   '{"money":false,"meetings":false,"appointments":false,"meds":false,"plan":false,"checkins":false,"tests":true,"chat":false}');
do $$ begin
  assert (select logged_by_org = '00000000-0000-0000-0000-0000000aac00' from drug_tests where id = '00000000-0000-0000-0000-0000000aa701'),
    'a staff-logged test records the staff member''s practice';
end $$;
set local role authenticated;
do $$ declare A uuid := '00000000-0000-0000-0000-0000000aaaf1'; KR uuid := '00000000-0000-0000-0000-0000000aaa03';
  K uuid := '00000000-0000-0000-0000-00000042c000'; H uuid := '00000000-0000-0000-0000-00000042a000';
  t1 uuid := '00000000-0000-0000-0000-0000000421d1'; t2 uuid := '00000000-0000-0000-0000-0000000421d2';
  t3 uuid := '00000000-0000-0000-0000-0000000421d3'; n int; r record; begin
  -- K3 logs three tests, claiming practice H for one: the server records K.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000421c3', true);
  insert into drug_tests(id, family_id, member_id, day, kind, result, logged_by_staff, logged_by_org) values
    (t1, A, KR, '2026-10-20', 'urine', 'negative', '00000000-0000-0000-0000-0000000421a3', H),
    (t2, A, KR, '2026-10-21', 'saliva', 'negative', '00000000-0000-0000-0000-0000000421a3', null),
    (t3, A, KR, '2026-10-22', 'breath', 'negative', '00000000-0000-0000-0000-0000000421a3', null);
  assert (select bool_and(logged_by_org = K) from drug_tests where id in (t1, t2, t3)), 'the practice is K, not the one the app sent';
  -- The owner removes K3.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000421c1', true);
  perform remove_staff('00000000-0000-0000-0000-0000000421a3');
  -- The family can't change or remove the professional's result.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000aaa1', true);
  update drug_tests set result = 'positive' where id = t1;
  get diagnostics n = row_count;
  assert n = 0, 'a parent changed a professional''s result';
  delete from drug_tests where id = t1;
  get diagnostics n = row_count;
  assert n = 0, 'a parent removed a professional''s result';
  -- Another practice that sees the family's tests can't either.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000421e1', true);
  assert (select count(*) from drug_tests where id = t1) = 1, 'H sees the test';
  update drug_tests set result = 'positive' where id = t1;
  get diagnostics n = row_count;
  assert n = 0, 'another practice changed K''s result';
  delete from drug_tests where id = t1;
  get diagnostics n = row_count;
  assert n = 0, 'another practice removed K''s result';
  -- A colleague corrects it; who logged it, the practice and the lab fields stay as they were.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000421c2', true);
  update drug_tests set result = 'dilute', note = 'corrected [42]', logged_by_org = H, logged_by_staff = '00000000-0000-0000-0000-0000000421a2',
         family_id = '00000000-0000-0000-0000-0000000aaaf2', report_url = 'https://evil.example/r', external_ref = 'x'
   where id = t1;
  get diagnostics n = row_count;
  assert n = 1, format('a colleague corrected %s tests', n);
  select * into r from drug_tests where id = t1;
  assert r.result = 'dilute' and r.note = 'corrected [42]' and r.logged_by_org = K and r.logged_by_staff is null
     and r.logged_by_member is null and r.family_id = A and r.report_url is null and r.external_ref is null,
    'only the result and note changed';
  -- The owner removes one.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000421c1', true);
  delete from drug_tests where id = t2;
  get diagnostics n = row_count;
  assert n = 1, 'the owner removed the test';
end $$;
-- Once the family stops sharing tests with K, nobody at K can change or remove it.
reset role;
update family_links set scopes = scopes || '{"tests":false}' where family_id = '00000000-0000-0000-0000-0000000aaaf1'
  and org_id = '00000000-0000-0000-0000-00000042c000';
set local role authenticated;
do $$ declare n int; begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000421c2', true);
  update drug_tests set note = 'after unshare' where id = '00000000-0000-0000-0000-0000000421d3';
  get diagnostics n = row_count;
  assert n = 0, 'a colleague changed a test the family no longer shares';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000421c1', true);
  delete from drug_tests where id = '00000000-0000-0000-0000-0000000421d3';
  get diagnostics n = row_count;
  assert n = 0, 'the owner removed a test the family no longer shares';
  -- A family member's own entry has no practice, whatever the app sends, and stays theirs to fix.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000aaa1', true);
  insert into drug_tests(id, family_id, member_id, day, kind, result, logged_by_member, logged_by_org) values
    ('00000000-0000-0000-0000-0000000421d4', '00000000-0000-0000-0000-0000000aaaf1', '00000000-0000-0000-0000-0000000aaa03', '2026-10-23',
     'saliva', 'negative', '00000000-0000-0000-0000-0000000aaa01', '00000000-0000-0000-0000-0000000aac00');
  update drug_tests set note = 'mine', logged_by_org = '00000000-0000-0000-0000-0000000aac00' where id = '00000000-0000-0000-0000-0000000421d4';
  get diagnostics n = row_count;
  assert n = 1 and (select logged_by_org is null and note = 'mine' from drug_tests where id = '00000000-0000-0000-0000-0000000421d4'),
    'a family entry stays without a practice';
end $$;
reset role;
update family_links set scopes = scopes || '{"tests":true}' where family_id = '00000000-0000-0000-0000-0000000aaaf1'
  and org_id = '00000000-0000-0000-0000-00000042c000';
-- An admin's SQL edit (postgres, no JWT) can repair the practice.
do $$ begin
  perform set_config('request.jwt.claim.sub', '', true);
  update drug_tests set logged_by_org = '00000000-0000-0000-0000-00000042a000' where id = '00000000-0000-0000-0000-0000000421d3';
  assert (select logged_by_org = '00000000-0000-0000-0000-00000042a000' from drug_tests where id = '00000000-0000-0000-0000-0000000421d3'),
    'an admin can repair logged_by_org';
end $$;

-- 43) admin_set_staff refuses to demote or un-activate a practice's only active owner; with a second active owner it
--     goes through, and promoting someone to owner and changes to other staff still work. App users can't call it.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000431a1'), ('00000000-0000-0000-0000-0000000431a2'),
  ('00000000-0000-0000-0000-0000000431a3');
insert into organizations(id, name, kind) values ('00000000-0000-0000-0000-00000043a000', 'Org L', 'therapist');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000431b1', '00000000-0000-0000-0000-00000043a000', '00000000-0000-0000-0000-0000000431a1', 'Owner', 'owner', 'active'),
  ('00000000-0000-0000-0000-0000000431b2', '00000000-0000-0000-0000-00000043a000', '00000000-0000-0000-0000-0000000431a2', 'Staff', 'staff', 'active'),
  ('00000000-0000-0000-0000-0000000431b3', '00000000-0000-0000-0000-00000043a000', '00000000-0000-0000-0000-0000000431a3', 'Pending owner', 'owner', 'pending');
do $$ declare O1 uuid := '00000000-0000-0000-0000-0000000431b1'; S2 uuid := '00000000-0000-0000-0000-0000000431b2';
  O3 uuid := '00000000-0000-0000-0000-0000000431b3'; begin
  perform set_config('request.jwt.claim.role', 'service_role', true);
  begin
    perform admin_set_staff(O1, null, 'staff');
    raise exception 'the only active owner was demoted';
  exception when raise_exception then
    assert sqlerrm = 'last_owner', sqlerrm;
  end;
  begin
    perform admin_set_staff(O1, 'pending', null);
    raise exception 'the only active owner was set back to pending';
  exception when raise_exception then
    assert sqlerrm = 'last_owner', sqlerrm;
  end;
  -- A pending owner doesn't count as the other owner.
  begin
    perform admin_set_staff(O1, 'pending', 'staff');
    raise exception 'the only active owner was demoted beside a pending owner';
  exception when raise_exception then
    assert sqlerrm = 'last_owner', sqlerrm;
  end;
  assert (select role = 'owner' and status = 'active' from org_staff where id = O1), 'the owner is unchanged';
  -- Leaving the owner as they are, other staff and the pending owner change as before.
  perform admin_set_staff(O1, 'active', 'owner');
  perform admin_set_staff(O3, null, 'staff');
  perform admin_set_staff(O3, 'active', null);
  assert (select role = 'staff' and status = 'active' from org_staff where id = O3), 'a pending owner can be changed';
  -- Promote a second active owner (the hand-on path), then the first can step down.
  perform admin_set_staff(S2, null, 'owner');
  perform admin_set_staff(O1, null, 'staff');
  assert (select role = 'staff' from org_staff where id = O1) and (select role = 'owner' and status = 'active' from org_staff where id = S2),
    'with another active owner, the owner can be demoted';
  begin
    perform admin_set_staff(S2, 'pending', null);
    raise exception 'the new only active owner was set back to pending';
  exception when raise_exception then
    assert sqlerrm = 'last_owner', sqlerrm;
  end;
  perform set_config('request.jwt.claim.role', '', true);
  assert not has_function_privilege('authenticated', 'public.admin_set_staff(uuid, text, text)', 'execute')
     and not has_function_privilege('anon', 'public.admin_set_staff(uuid, text, text)', 'execute'), 'app users can''t call it';
end $$;

-- 44) remove_member: the last account can't leave (or be removed from) its family; with another account it still
--     works, also for leaving yourself, and a removed parent can't then remove anyone.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000441a1'), ('00000000-0000-0000-0000-0000000441a2'),
  ('00000000-0000-0000-0000-0000000441a3'), ('00000000-0000-0000-0000-0000000441a4');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000441f1', 'Solo 44'), ('00000000-0000-0000-0000-0000000441f2', 'Two 44');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000441b1', '00000000-0000-0000-0000-0000000441f1', '00000000-0000-0000-0000-0000000441a1', 'Mom', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000441b9', '00000000-0000-0000-0000-0000000441f1', null, 'Sam', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000441b4', '00000000-0000-0000-0000-0000000441f1', '00000000-0000-0000-0000-0000000441a4', 'Asking', 'sibling', 'pending'),
  ('00000000-0000-0000-0000-0000000441b2', '00000000-0000-0000-0000-0000000441f2', '00000000-0000-0000-0000-0000000441a2', 'Ma', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000441b3', '00000000-0000-0000-0000-0000000441f2', '00000000-0000-0000-0000-0000000441a3', 'Pa', 'parent', 'active');
set local role authenticated;
do $$ begin
  -- The only account (a pending request and a member without an account don't count) can't leave.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000441a1', true);
  begin
    perform remove_member('00000000-0000-0000-0000-0000000441b1');
    raise exception 'the last account left its family';
  exception when raise_exception then
    assert sqlerrm = 'last_account', sqlerrm;
  end;
  assert (select user_id = '00000000-0000-0000-0000-0000000441a1' and left_at is null from family_members
          where id = '00000000-0000-0000-0000-0000000441b1'), 'Mom is still in the family';
  -- A pending request can still be withdrawn (it never leaves the family without an account).
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000441a4', true);
  perform remove_member('00000000-0000-0000-0000-0000000441b4');
  -- With two accounts, one parent removes the other; the removed one can't then remove the remaining one (who is
  -- now the last account either way).
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000441a2', true);
  perform remove_member('00000000-0000-0000-0000-0000000441b3');
  assert (select user_id is null from family_members where id = '00000000-0000-0000-0000-0000000441b3'), 'Ma removed Pa';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000441a3', true);
  begin
    perform remove_member('00000000-0000-0000-0000-0000000441b2');
    raise exception 'a removed parent removed the last account';
  exception when raise_exception then
    assert sqlerrm = 'only a parent or partner can remove someone', sqlerrm;
  end;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000441a2', true);
  begin
    perform remove_member('00000000-0000-0000-0000-0000000441b2');
    raise exception 'Ma, now the last account, left';
  exception when raise_exception then
    assert sqlerrm = 'last_account', sqlerrm;
  end;
end $$;
reset role;
-- Leaving yourself still works while another account stays.
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000441b5', '00000000-0000-0000-0000-0000000441f2', '00000000-0000-0000-0000-0000000441a3', 'Pa again', 'parent', 'active');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000441a3';
select remove_member('00000000-0000-0000-0000-0000000441b5');
reset role;
do $$ begin
  assert (select user_id is null and left_at is not null from family_members where id = '00000000-0000-0000-0000-0000000441b5'), 'Pa left';
  assert (select user_id is null from family_members where id = '00000000-0000-0000-0000-0000000441b4'), 'a pending request is withdrawn';
end $$;

-- 45) remove_staff: an owner removes a co-owner; the removed owner can then remove nobody (what a concurrent removal
--     sees once it gets the practice's lock); staff can't remove anyone; nobody removes themselves.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000451a1'), ('00000000-0000-0000-0000-0000000451a2'),
  ('00000000-0000-0000-0000-0000000451a3');
insert into organizations(id, name, kind) values ('00000000-0000-0000-0000-00000045a000', 'Org 45', 'therapist');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000451b1', '00000000-0000-0000-0000-00000045a000', '00000000-0000-0000-0000-0000000451a1', 'Ann', 'owner', 'active'),
  ('00000000-0000-0000-0000-0000000451b2', '00000000-0000-0000-0000-00000045a000', '00000000-0000-0000-0000-0000000451a2', 'Bo', 'owner', 'active'),
  ('00000000-0000-0000-0000-0000000451b3', '00000000-0000-0000-0000-00000045a000', '00000000-0000-0000-0000-0000000451a3', 'Cy', 'staff', 'active');
set local role authenticated;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000451a3', true);
  begin
    perform remove_staff('00000000-0000-0000-0000-0000000451b2');
    raise exception 'staff removed an owner';
  exception when raise_exception then
    assert sqlerrm = 'only the practice owner can remove staff', sqlerrm;
  end;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000451a1', true);
  begin
    perform remove_staff('00000000-0000-0000-0000-0000000451b1');
    raise exception 'an owner removed themselves';
  exception when raise_exception then
    assert sqlerrm = 'you cannot remove yourself', sqlerrm;
  end;
  perform remove_staff('00000000-0000-0000-0000-0000000451b2');
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000451a2', true);
  begin
    perform remove_staff('00000000-0000-0000-0000-0000000451b1');
    raise exception 'a removed owner removed the other owner';
  exception when raise_exception then
    assert sqlerrm = 'only the practice owner can remove staff', sqlerrm;
  end;
end $$;
reset role;
do $$ begin
  assert (select string_agg(name, ',' order by name) from org_staff where org_id = '00000000-0000-0000-0000-00000045a000') = 'Ann,Cy',
    'only Bo was removed';
end $$;

-- 46) Practice notes: a colleague reads but can't rewrite (or take over) or delete another's note; the author edits and
--     deletes their own (the app's paths); author, family, practice and created_at can't be changed or backdated; an
--     owner can delete a removed author's note, a colleague can't; removing the author still empties author_staff_id.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000461a1'), ('00000000-0000-0000-0000-0000000461a2'),
  ('00000000-0000-0000-0000-0000000461a3');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000461f1', 'F46'), ('00000000-0000-0000-0000-0000000461f2', 'F46b');
insert into organizations(id, name, kind) values ('00000000-0000-0000-0000-00000046a000', 'Org 46', 'therapist');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000461b1', '00000000-0000-0000-0000-00000046a000', '00000000-0000-0000-0000-0000000461a1', 'Lead', 'owner', 'active'),
  ('00000000-0000-0000-0000-0000000461b2', '00000000-0000-0000-0000-00000046a000', '00000000-0000-0000-0000-0000000461a2', 'Colleague', 'staff', 'active'),
  ('00000000-0000-0000-0000-0000000461b3', '00000000-0000-0000-0000-00000046a000', '00000000-0000-0000-0000-0000000461a3', 'Leaving', 'staff', 'active');
insert into family_links(family_id, org_id, status, kind) values
  ('00000000-0000-0000-0000-0000000461f1', '00000000-0000-0000-0000-00000046a000', 'active', 'ongoing'),
  ('00000000-0000-0000-0000-0000000461f2', '00000000-0000-0000-0000-00000046a000', 'active', 'ongoing');
insert into pro_notes(id, family_id, org_id, author_staff_id, body, created_at) values
  ('00000000-0000-0000-0000-0000000461c1', '00000000-0000-0000-0000-0000000461f1', '00000000-0000-0000-0000-00000046a000', '00000000-0000-0000-0000-0000000461b1', 'lead one', now() - interval '1 day'),
  ('00000000-0000-0000-0000-0000000461c2', '00000000-0000-0000-0000-0000000461f1', '00000000-0000-0000-0000-00000046a000', '00000000-0000-0000-0000-0000000461b1', 'lead two', now() - interval '1 day'),
  ('00000000-0000-0000-0000-0000000461c3', '00000000-0000-0000-0000-0000000461f1', '00000000-0000-0000-0000-00000046a000', '00000000-0000-0000-0000-0000000461b3', 'leaving''s', now() - interval '1 day'),
  ('00000000-0000-0000-0000-0000000461c4', '00000000-0000-0000-0000-0000000461f1', '00000000-0000-0000-0000-00000046a000', '00000000-0000-0000-0000-0000000461b3', 'leaving''s too', now() - interval '1 day');
set local role authenticated;
do $$ declare n int; c timestamptz; begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000461a2', true);
  assert (select count(*) from pro_notes where family_id = '00000000-0000-0000-0000-0000000461f1') = 4, 'a colleague reads the practice''s notes';
  update pro_notes set body = 'rewritten', author_staff_id = '00000000-0000-0000-0000-0000000461b2' where id = '00000000-0000-0000-0000-0000000461c1';
  get diagnostics n = row_count;
  assert n = 0, 'a colleague rewrote the lead''s note';
  delete from pro_notes where id = '00000000-0000-0000-0000-0000000461c2';
  get diagnostics n = row_count;
  assert n = 0, 'a colleague deleted the lead''s note';
  begin
    insert into pro_notes(family_id, org_id, author_staff_id, body) values
      ('00000000-0000-0000-0000-0000000461f1', '00000000-0000-0000-0000-00000046a000', '00000000-0000-0000-0000-0000000461b1', 'as the lead');
    raise exception 'a colleague wrote a note as the lead';
  exception when insufficient_privilege then null;
  end;
  -- The app's own insert (no created_at); a backdated one gets the server's time.
  insert into pro_notes(id, family_id, org_id, author_staff_id, body, created_at) values
    ('00000000-0000-0000-0000-0000000461c9', '00000000-0000-0000-0000-0000000461f1', '00000000-0000-0000-0000-00000046a000',
     '00000000-0000-0000-0000-0000000461b2', 'mine', '2020-01-01');
  assert (select created_at > now() - interval '1 minute' from pro_notes where id = '00000000-0000-0000-0000-0000000461c9'), 'no backdating';
  -- The lead edits their own note; author, family, practice and created_at stay.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000461a1', true);
  select created_at into c from pro_notes where id = '00000000-0000-0000-0000-0000000461c1';
  update pro_notes set body = 'lead one, edited', family_id = '00000000-0000-0000-0000-0000000461f2', created_at = '2020-01-01'
   where id = '00000000-0000-0000-0000-0000000461c1';
  get diagnostics n = row_count;
  assert n = 1 and (select body = 'lead one, edited' and family_id = '00000000-0000-0000-0000-0000000461f1' and created_at = c
                      and author_staff_id = '00000000-0000-0000-0000-0000000461b1' from pro_notes where id = '00000000-0000-0000-0000-0000000461c1'),
    'only the body changed';
  -- The lead deletes their own note (the app's delete).
  delete from pro_notes where id = '00000000-0000-0000-0000-0000000461c2';
  get diagnostics n = row_count;
  assert n = 1, 'the author deletes their own note';
  -- Removing a staff member keeps their notes with no author.
  perform remove_staff('00000000-0000-0000-0000-0000000461b3');
  assert (select count(*) from pro_notes where author_staff_id is null and family_id = '00000000-0000-0000-0000-0000000461f1') = 2,
    'the removed author''s notes stay, with no author';
  -- A colleague can't delete those, the owner can.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000461a2', true);
  delete from pro_notes where id = '00000000-0000-0000-0000-0000000461c3';
  get diagnostics n = row_count;
  assert n = 0, 'a colleague deleted a removed author''s note';
  update pro_notes set body = 'claimed', author_staff_id = '00000000-0000-0000-0000-0000000461b2' where id = '00000000-0000-0000-0000-0000000461c4';
  get diagnostics n = row_count;
  assert n = 0, 'a colleague took over a removed author''s note';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000461a1', true);
  delete from pro_notes where id = '00000000-0000-0000-0000-0000000461c3';
  get diagnostics n = row_count;
  assert n = 1, 'the owner deletes a removed author''s note';
end $$;
reset role;

-- 47, 49) Every foreign key in the public schema has an index starting with its column (deletes of the rows it points
--     at walk each of them).
reset role;
do $$ declare missing text; begin
  select string_agg(format('%s.%s', c.conrelid::regclass, a.attname), ', ' order by 1) into missing
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    join pg_class r on r.oid = c.conrelid
   where c.contype = 'f'
     and r.relnamespace = 'public'::regnamespace
     and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1] and i.indexprs is null);
  assert missing is null, 'foreign keys without an index: ' || missing;
end $$;

-- 48) org_read / staff_read: an active member of a linked family reads the practice and its active staff (also after
--     the link ended, as before); a member of an unlinked family, a pending member and one who left read neither;
--     staff and an applicant still read their own; anon reads nothing. (481a4 is the user whose membership 'Left'
--     was: leaving clears user_id, so they hold no membership.)
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000481a1'), ('00000000-0000-0000-0000-0000000481a2'),
  ('00000000-0000-0000-0000-0000000481a3'), ('00000000-0000-0000-0000-0000000481a4'), ('00000000-0000-0000-0000-0000000481a5'),
  ('00000000-0000-0000-0000-0000000481a6'), ('00000000-0000-0000-0000-0000000481a7');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000481f1', 'Linked 48'), ('00000000-0000-0000-0000-0000000481f2', 'Unlinked 48'),
  ('00000000-0000-0000-0000-0000000481f3', 'Ended 48');
insert into family_members(id, family_id, user_id, name, role, status, left_at) values
  ('00000000-0000-0000-0000-0000000481b1', '00000000-0000-0000-0000-0000000481f1', '00000000-0000-0000-0000-0000000481a1', 'Linked', 'parent', 'active', null),
  ('00000000-0000-0000-0000-0000000481b2', '00000000-0000-0000-0000-0000000481f2', '00000000-0000-0000-0000-0000000481a2', 'Unlinked', 'parent', 'active', null),
  ('00000000-0000-0000-0000-0000000481b3', '00000000-0000-0000-0000-0000000481f1', '00000000-0000-0000-0000-0000000481a3', 'Pending', 'sibling', 'pending', null),
  ('00000000-0000-0000-0000-0000000481b4', '00000000-0000-0000-0000-0000000481f1', null, 'Left', 'sibling', 'active', now()),
  ('00000000-0000-0000-0000-0000000481b5', '00000000-0000-0000-0000-0000000481f3', '00000000-0000-0000-0000-0000000481a5', 'Ended', 'parent', 'active', null);
insert into organizations(id, name, kind) values ('00000000-0000-0000-0000-00000048a000', 'Org 48', 'therapist');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000481c1', '00000000-0000-0000-0000-00000048a000', '00000000-0000-0000-0000-0000000481a6', 'Owner 48', 'owner', 'active'),
  ('00000000-0000-0000-0000-0000000481c2', '00000000-0000-0000-0000-00000048a000', '00000000-0000-0000-0000-0000000481a7', 'Applicant 48', 'staff', 'pending');
insert into family_links(family_id, org_id, status, kind, revoked_at) values
  ('00000000-0000-0000-0000-0000000481f1', '00000000-0000-0000-0000-00000048a000', 'active', 'ongoing', null),
  ('00000000-0000-0000-0000-0000000481f3', '00000000-0000-0000-0000-00000048a000', 'revoked', 'ongoing', now());
create temp table t48(who text, orgs int, staff text);
grant all on t48 to authenticated, anon;
grant select on organizations, org_staff to anon;  -- as on hosted Supabase
set local role authenticated;
do $$ declare u text; begin
  foreach u in array array['481a1', '481a2', '481a3', '481a4', '481a5', '481a6', '481a7'] loop
    perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000' || u, true);
    insert into t48 values (u,
      (select count(*) from organizations where id = '00000000-0000-0000-0000-00000048a000'),
      (select coalesce(string_agg(name, ',' order by name), '') from org_staff where org_id = '00000000-0000-0000-0000-00000048a000'));
  end loop;
end $$;
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
insert into t48 values ('anon', (select count(*) from organizations where id = '00000000-0000-0000-0000-00000048a000'),
  (select coalesce(string_agg(name, ','), '') from org_staff where org_id = '00000000-0000-0000-0000-00000048a000'));
reset role;
do $$ declare got text; begin
  select string_agg(format('%s:%s:%s', who, orgs, staff), ' ' order by who) into got from t48;
  assert got = '481a1:1:Owner 48 481a2:0: 481a3:0: 481a4:0: 481a5:1:Owner 48 481a6:1:Applicant 48,Owner 48 481a7:1:Applicant 48 anon:0:', got;
end $$;
drop table t48;

-- 50) announce_family_delete: a delete still writes one event per family and prunes only that family's events older
--     than an hour; a delete that removes nothing writes and prunes nothing; deleting a practice with 5,000 family
--     links (each cascading through the announced tables) takes well under 2 s (about 4.3 s before, 0.2 s after).
reset role;
insert into families(id, name) values ('00000000-0000-0000-0000-0000000501f1', 'X 50'), ('00000000-0000-0000-0000-0000000501f2', 'Y 50');
insert into organizations(id, name, kind) values ('00000000-0000-0000-0000-00000050a000', 'Org 50', 'therapist');
insert into family_links(family_id, org_id, status, kind) values
  ('00000000-0000-0000-0000-0000000501f1', '00000000-0000-0000-0000-00000050a000', 'active', 'ongoing');
insert into family_change_events(family_id, at) values
  ('00000000-0000-0000-0000-0000000501f1', now() - interval '2 hours'),
  ('00000000-0000-0000-0000-0000000501f1', now() - interval '10 minutes'),
  ('00000000-0000-0000-0000-0000000501f2', now() - interval '2 hours');
delete from wins where family_id = '00000000-0000-0000-0000-0000000501f1';  -- removes nothing
do $$ begin
  assert (select count(*) from family_change_events where family_id in ('00000000-0000-0000-0000-0000000501f1', '00000000-0000-0000-0000-0000000501f2')) = 3,
    'a delete that removed nothing writes and prunes nothing';
end $$;
delete from family_links where family_id = '00000000-0000-0000-0000-0000000501f1' and org_id = '00000000-0000-0000-0000-00000050a000';
do $$ begin
  assert (select count(*) from family_change_events where family_id = '00000000-0000-0000-0000-0000000501f1' and at > now() - interval '1 minute') = 1,
    'the delete is announced once';
  assert not exists (select 1 from family_change_events where family_id = '00000000-0000-0000-0000-0000000501f1' and at < now() - interval '1 hour'),
    'the family''s old event is pruned';
  assert exists (select 1 from family_change_events where family_id = '00000000-0000-0000-0000-0000000501f1'
                 and at between now() - interval '11 minutes' and now() - interval '9 minutes'), 'its recent event stays';
  assert exists (select 1 from family_change_events where family_id = '00000000-0000-0000-0000-0000000501f2' and at < now() - interval '1 hour'),
    'another family''s old event stays';
end $$;
-- Timing: a practice with 5,000 links.
set local session_replication_role = replica;  -- bulk load only
insert into organizations(id, name, kind, is_crisis_line) values ('00000000-0000-0000-0000-00000050b000', 'Crisis 50', 'other', true);
-- Invite codes set here: 5,000 random 8-character codes collided with another family's now and then.
insert into families(id, name, invite_code)
  select ('00000000-0000-0000-0005-' || lpad(to_hex(g), 12, '0'))::uuid, 'F' || g, 'T5' || upper(lpad(to_hex(g), 6, '0')) from generate_series(1, 5000) g;
insert into family_links(family_id, org_id, kind, status, scopes, expires_at)
  select ('00000000-0000-0000-0005-' || lpad(to_hex(g), 12, '0'))::uuid, '00000000-0000-0000-0000-00000050b000', 'crisis', 'active', '{}',
         now() - interval '1 day' from generate_series(1, 5000) g;
set local session_replication_role = origin;
-- As on hosted Supabase: the events table holds at most an hour of events and is usually all but empty when
-- autovacuum analyzes it (this test's earlier events are cleared here; it all rolls back).
delete from family_change_events;
analyze public.family_change_events, public.family_links, public.organizations, public.crisis_sessions;
do $$ declare t0 timestamptz := clock_timestamp(); took interval; begin
  delete from organizations where id = '00000000-0000-0000-0000-00000050b000';
  took := clock_timestamp() - t0;
  assert took < interval '2 seconds', format('deleting a practice with 5,000 links took %s', took);
  assert (select count(*) from family_change_events where family_id::text like '00000000-0000-0000-0005-%') = 5000, 'each family announced once';
end $$;

-- 51) server_now(): a signed-in user gets the server's time; anon can't call it.
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000aaa1';
do $$ declare t timestamptz := public.server_now(); begin
  -- now() is the transaction's start (this whole file is one transaction): through the API, the request's own time.
  assert t = now() and t <= clock_timestamp(), format('server_now() returned %s, now() is %s', t, now());
end $$;
set local role anon;
do $$ begin
  begin
    perform public.server_now();
    raise exception 'anon called server_now()';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
do $$ begin
  assert not has_function_privilege('anon', 'public.server_now()', 'execute')
     and has_function_privilege('authenticated', 'public.server_now()', 'execute')
     and not (select prosecdef from pg_proc where oid = 'public.server_now()'::regprocedure), 'grants and no definer rights';
end $$;

-- 52) radar_is_shared answers only for the caller's own family: a non-member gets false, a member the real value.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000521a1'), ('00000000-0000-0000-0000-0000000521a2');
insert into families(id, name, radar_shared) values ('00000000-0000-0000-0000-0000000521f1', 'Radar A', true),
  ('00000000-0000-0000-0000-0000000521f2', 'Radar B', true);
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000521b1', '00000000-0000-0000-0000-0000000521f1', '00000000-0000-0000-0000-0000000521a1', 'RA', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000521b2', '00000000-0000-0000-0000-0000000521f2', '00000000-0000-0000-0000-0000000521a2', 'RB', 'parent', 'active');
set local role authenticated;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000521a1', true);
  assert radar_is_shared('00000000-0000-0000-0000-0000000521f1'), 'a member reads their family''s radar setting';
  assert not radar_is_shared('00000000-0000-0000-0000-0000000521f2'), 'a non-member learns nothing about another family';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000521a2', true);
  assert radar_is_shared('00000000-0000-0000-0000-0000000521f2') and not radar_is_shared('00000000-0000-0000-0000-0000000521f1'),
    'the other family reads only its own';
end $$;
reset role;
update families set radar_shared = false where id = '00000000-0000-0000-0000-0000000521f1';
set local role authenticated;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000521a1', true);
  assert not radar_is_shared('00000000-0000-0000-0000-0000000521f1'), 'a member reads false when it isn''t shared';
end $$;
reset role;

-- 53) A pending money request is re-checked when who can vote or the family's rule changes: after A's yes, removing B
--     approves it; lowering approvalsNeeded approves it; a "no" that can no longer be outvoted after a removal (or an
--     account deletion) declines it. Votes stay as cast, and decided requests aren't touched.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000531a1'), ('00000000-0000-0000-0000-0000000531a2'),
  ('00000000-0000-0000-0000-0000000531a3'), ('00000000-0000-0000-0000-0000000531a4');
insert into families(id, name, finance_rules) values ('00000000-0000-0000-0000-0000000531f1', 'Money 53', '{"approvalsNeeded": 2}');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000531b1', '00000000-0000-0000-0000-0000000531f1', '00000000-0000-0000-0000-0000000531a1', 'A', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000531b2', '00000000-0000-0000-0000-0000000531f1', '00000000-0000-0000-0000-0000000531a2', 'B', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000531b3', '00000000-0000-0000-0000-0000000531f1', '00000000-0000-0000-0000-0000000531a3', 'C', 'spouse', 'active'),
  ('00000000-0000-0000-0000-0000000531b4', '00000000-0000-0000-0000-0000000531f1', '00000000-0000-0000-0000-0000000531a4', 'R', 'recovery', 'active');
set local role authenticated;
do $$ declare
  F uuid := '00000000-0000-0000-0000-0000000531f1'; R uuid := '00000000-0000-0000-0000-0000000531b4';
  q1 uuid := '00000000-0000-0000-0000-0000000531e1'; q2 uuid := '00000000-0000-0000-0000-0000000531e2';
  q3 uuid := '00000000-0000-0000-0000-0000000531e3'; q4 uuid := '00000000-0000-0000-0000-0000000531e4'; begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000531a4', true);
  insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to) values
    (q1, F, R, 20, 'gas', 'transport', 'vendor'), (q2, F, R, 30, 'phone', 'bills', 'vendor'),
    (q3, F, R, 40, 'food', 'food', 'vendor'), (q4, F, R, 50, 'rent', 'housing', 'vendor');
  -- A says yes to q1, q2 and q4, no to q3 (three approvers, two needed: still pending).
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000531a1', true);
  update finance_requests set votes = jsonb_build_object('00000000-0000-0000-0000-0000000531b1', 'yes') where id in (q1, q2, q4);
  update finance_requests set votes = jsonb_build_object('00000000-0000-0000-0000-0000000531b1', 'no') where id = q3;
  assert (select bool_and(status = 'pending') from finance_requests where family_id = F), 'all four pending';
  -- C approves q4 (decided before the changes below).
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000531a3', true);
  update finance_requests set votes = jsonb_build_object('00000000-0000-0000-0000-0000000531b3', 'yes') where id = q4;
  assert (select status = 'approved' from finance_requests where id = q4), 'q4 approved';
  -- B is removed (approvers A and C, two needed): A's no on q3 can no longer be outvoted, so q3 declines with no edit.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000531a1', true);
  perform remove_member('00000000-0000-0000-0000-0000000531b2');
end $$;
reset role;
do $$ declare F uuid := '00000000-0000-0000-0000-0000000531f1'; begin
  -- After one removal: approvers A and C, needed 2: q1/q2 pending (one yes), q3's no now can't be outvoted -> declined.
  assert (select status from finance_requests where id = '00000000-0000-0000-0000-0000000531e3') = 'declined', 'q3 declined after B left';
  assert (select status from finance_requests where id = '00000000-0000-0000-0000-0000000531e1') = 'pending', 'q1 still needs a second yes';
end $$;
-- Lowering the rule to one approval approves q1 and q2 at once (the family's own settings update, by a parent).
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000531a1';
update families set finance_rules = '{"approvalsNeeded": 1}' where id = '00000000-0000-0000-0000-0000000531f1';
reset role;
do $$ declare F uuid := '00000000-0000-0000-0000-0000000531f1'; begin
  assert (select string_agg(status, ',' order by amount) from finance_requests where family_id = F) = 'approved,approved,declined,approved',
    (select string_agg(status, ',' order by amount) from finance_requests where family_id = F);
  assert (select bool_and(votes = jsonb_build_object('00000000-0000-0000-0000-0000000531b1', 'yes')) from finance_requests
          where id in ('00000000-0000-0000-0000-0000000531e1', '00000000-0000-0000-0000-0000000531e2')), 'A''s votes are as cast';
  assert (select votes ? '00000000-0000-0000-0000-0000000531b3' from finance_requests where id = '00000000-0000-0000-0000-0000000531e4'),
    'a decided request keeps its votes';
end $$;
-- An account deletion (the member row deleted, as delete_account_membership does) re-checks too.
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to) values
  ('00000000-0000-0000-0000-0000000531e5', '00000000-0000-0000-0000-0000000531f1', '00000000-0000-0000-0000-0000000531b4', 60, 'bus', 'transport', 'vendor');
update families set finance_rules = '{"approvalsNeeded": 2}' where id = '00000000-0000-0000-0000-0000000531f1';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000531a3';
update finance_requests set votes = jsonb_build_object('00000000-0000-0000-0000-0000000531b3', 'yes') where id = '00000000-0000-0000-0000-0000000531e5';
reset role;
do $$ begin
  assert (select status from finance_requests where id = '00000000-0000-0000-0000-0000000531e5') = 'pending', 'q5 needs A too';
  perform delete_account_membership('00000000-0000-0000-0000-0000000531b1');
  assert (select status from finance_requests where id = '00000000-0000-0000-0000-0000000531e5') = 'approved', 'A''s account deletion approves q5';
  -- Deleting the whole family (cascading through its members) still works.
  delete from families where id = '00000000-0000-0000-0000-0000000531f1';
  assert not exists (select 1 from finance_requests where family_id = '00000000-0000-0000-0000-0000000531f1'), 'family deleted with its requests';
end $$;

-- 55) Deleting a member first locks the family's pending money requests in id order (as the re-check does), so the
--     cascade that deletes the member's own requests finds them already held: when the cascade reaches the
--     member's first request, another member's pending request in the family is already locked by this
--     transaction. A family delete skips the lock and still works.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000551a1'), ('00000000-0000-0000-0000-0000000551a2'),
  ('00000000-0000-0000-0000-0000000551a3');
insert into families(id, name, finance_rules) values ('00000000-0000-0000-0000-0000000551f1', 'Money 55', '{"approvalsNeeded": 2}');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000551b1', '00000000-0000-0000-0000-0000000551f1', '00000000-0000-0000-0000-0000000551a1', 'A', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000551b2', '00000000-0000-0000-0000-0000000551f1', '00000000-0000-0000-0000-0000000551a2', 'B', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000551b3', '00000000-0000-0000-0000-0000000551f1', '00000000-0000-0000-0000-0000000551a3', 'R', 'recovery', 'active');
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to) values
  ('00000000-0000-0000-0000-0000000551e1', '00000000-0000-0000-0000-0000000551f1', '00000000-0000-0000-0000-0000000551b3', 10, 'gas', 'transport', 'vendor'),
  ('00000000-0000-0000-0000-0000000551e2', '00000000-0000-0000-0000-0000000551f1', '00000000-0000-0000-0000-0000000551b3', 20, 'food', 'food', 'vendor'),
  ('00000000-0000-0000-0000-0000000551e3', '00000000-0000-0000-0000-0000000551f1', '00000000-0000-0000-0000-0000000551b2', 30, 'phone', 'bills', 'vendor');
create function public.t55_probe() returns trigger language plpgsql as $$
begin
  if old.family_id = '00000000-0000-0000-0000-0000000551f1'
     and (select xmax::text from finance_requests where id = '00000000-0000-0000-0000-0000000551e3') = '0' then
    raise exception 't55: the cascade ran before the family''s pending requests were locked';
  end if;
  return old;
end $$;
create trigger t55_probe before delete on public.finance_requests for each row execute function public.t55_probe();
delete from family_members where id = '00000000-0000-0000-0000-0000000551b3';
drop trigger t55_probe on public.finance_requests;
drop function public.t55_probe();
do $$ begin
  assert not exists (select 1 from finance_requests where requester_id = '00000000-0000-0000-0000-0000000551b3'), 'R''s requests went with R';
  assert (select status from finance_requests where id = '00000000-0000-0000-0000-0000000551e3') = 'pending', 'B''s request stays pending';
  assert (select tgtype & 1 = 1 and tgtype & 2 = 2 and tgtype & 8 = 8 from pg_trigger
          where tgrelid = 'public.family_members'::regclass and tgname = 'lock_pending_money_before_delete'),
    'a row-level BEFORE DELETE trigger';
  assert not has_function_privilege('authenticated', 'public.lock_pending_money_before_delete()', 'execute'), 'not callable';
  delete from families where id = '00000000-0000-0000-0000-0000000551f1';
  assert not exists (select 1 from family_members where family_id = '00000000-0000-0000-0000-0000000551f1'), 'family deleted';
end $$;

-- 55b) One statement deleting several members of a family that stays, one of them with pending requests, works:
--      the re-check for the other member leaves the gone member's requests to the cascade, and still decides the
--      rest (B's request, which A had said yes to, is approved once C is gone and A is the only one left to vote).
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000552a1'), ('00000000-0000-0000-0000-0000000552a2'),
  ('00000000-0000-0000-0000-0000000552a3'), ('00000000-0000-0000-0000-0000000552a4');
insert into families(id, name, finance_rules) values ('00000000-0000-0000-0000-0000000552f1', 'Money 55b', '{"approvalsNeeded": 2}');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000552b1', '00000000-0000-0000-0000-0000000552f1', '00000000-0000-0000-0000-0000000552a1', 'A', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000552b2', '00000000-0000-0000-0000-0000000552f1', '00000000-0000-0000-0000-0000000552a2', 'B', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000552b3', '00000000-0000-0000-0000-0000000552f1', '00000000-0000-0000-0000-0000000552a3', 'C', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000552b4', '00000000-0000-0000-0000-0000000552f1', '00000000-0000-0000-0000-0000000552a4', 'R', 'recovery', 'active');
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to) values
  ('00000000-0000-0000-0000-0000000552e1', '00000000-0000-0000-0000-0000000552f1', '00000000-0000-0000-0000-0000000552b4', 10, 'gas', 'transport', 'vendor'),
  ('00000000-0000-0000-0000-0000000552e2', '00000000-0000-0000-0000-0000000552f1', '00000000-0000-0000-0000-0000000552b4', 20, 'food', 'food', 'vendor'),
  ('00000000-0000-0000-0000-0000000552e3', '00000000-0000-0000-0000-0000000552f1', '00000000-0000-0000-0000-0000000552b2', 30, 'phone', 'bills', 'vendor');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000552a1';
update finance_requests set votes = jsonb_build_object('00000000-0000-0000-0000-0000000552b1', 'yes') where id = '00000000-0000-0000-0000-0000000552e3';
reset role;
do $$ begin
  assert (select status from finance_requests where id = '00000000-0000-0000-0000-0000000552e3') = 'pending', 'e3 pending with A''s yes';
end $$;
-- C first, then R, in one statement (C's row is met first, so its re-check runs before R's cascade).
delete from family_members where id in ('00000000-0000-0000-0000-0000000552b3', '00000000-0000-0000-0000-0000000552b4');
do $$ begin
  assert not exists (select 1 from family_members where id in ('00000000-0000-0000-0000-0000000552b3', '00000000-0000-0000-0000-0000000552b4')), 'both deleted';
  assert not exists (select 1 from finance_requests where requester_id = '00000000-0000-0000-0000-0000000552b4'), 'R''s requests went with R';
  -- The one approver left for B's request is A (B can't vote on it), so A's yes now meets the rule.
  assert (select status from finance_requests where id = '00000000-0000-0000-0000-0000000552e3') = 'approved', 'e3 approved';
end $$;

-- 55c) A request's receipt_path takes only empty or the path the app's upload writes for that request
--      (<family id>/<request id>-<ms>.jpg). The app's own save (upload, then receipt_path and receipt_confirmed in one
--      update) passes; an outside address, a phone-local file, another family's folder, another request's photo,
--      "..", another file type and a bad path on insert are refused. A saved value is kept when an update leaves it.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000553a1'), ('00000000-0000-0000-0000-0000000553a2'),
  ('00000000-0000-0000-0000-0000000553a3');
insert into families(id, name, finance_rules) values
  ('00000000-0000-0000-0000-0000000553f1', 'Money 55c', '{"approvalsNeeded": 1, "requireReceipt": true}'),
  ('00000000-0000-0000-0000-0000000553f2', 'Other 55c', '{}');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000553b1', '00000000-0000-0000-0000-0000000553f1', '00000000-0000-0000-0000-0000000553a1', 'A', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000553b2', '00000000-0000-0000-0000-0000000553f1', '00000000-0000-0000-0000-0000000553a2', 'R', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000553b3', '00000000-0000-0000-0000-0000000553f2', '00000000-0000-0000-0000-0000000553a3', 'Q', 'parent', 'active');
set local role authenticated;
do $$ declare
  F text := '00000000-0000-0000-0000-0000000553f1'; G text := '00000000-0000-0000-0000-0000000553f2';
  e1 uuid := '00000000-0000-0000-0000-0000000553e1'; e2 uuid := '00000000-0000-0000-0000-0000000553e2';
  msg text := 'a receipt is a photo in this request''s own receipts folder'; bad text; ok boolean;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000553a2', true);
  insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to) values
    (e1, F::uuid, '00000000-0000-0000-0000-0000000553b2', 20, 'bus', 'transport', 'reimburse'),
    (e2, F::uuid, '00000000-0000-0000-0000-0000000553b2', 30, 'food', 'food', 'reimburse');
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000553a1', true);
  update finance_requests set votes = jsonb_build_object('00000000-0000-0000-0000-0000000553b1', 'yes') where id = e1;
  assert (select status from finance_requests where id = e1) = 'approved', 'e1 approved';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000553a2', true);
  foreach bad in array array['https://example.invalid/receipt.jpg', 'file:///local/e1.jpg', G || '/' || e1 || '-1761955200000.jpg',
      F || '/' || e2 || '-1761955200000.jpg', F || '/../' || G || '/' || e1 || '-1761955200000.jpg',
      F || '/' || e1 || '-1761955200000.jpg/../x.jpg', '/' || F || '/' || e1 || '-1761955200000.jpg',
      F || '/' || e1 || '-1761955200000.png', F || '/' || e1 || '-.jpg', F || '/' || upper(e1::text) || '-1761955200000.jpg'] loop
    ok := false;
    begin
      update finance_requests set receipt_path = bad, receipt_confirmed = true where id = e1;
    exception when others then ok := sqlerrm = msg;
    end;
    assert ok, 'refused: ' || bad;
  end loop;
  assert (select receipt_path is null and not receipt_confirmed from finance_requests where id = e1), 'nothing saved';
  -- The app's save after its upload: the path receipts.ts writes, with receipt_confirmed, in one update.
  update finance_requests set receipt_path = F || '/' || e1 || '-1761955200000.jpg', receipt_confirmed = true where id = e1;
  assert (select receipt_path = F || '/' || e1 || '-1761955200000.jpg' and receipt_confirmed from finance_requests where id = e1), 'app path saved';
  -- A new photo replaces it; clearing it is allowed.
  update finance_requests set receipt_path = F || '/' || e1 || '-1761955300000.jpg' where id = e1;
  update finance_requests set receipt_path = null where id = e1;
  assert (select receipt_path is null from finance_requests where id = e1), 'cleared';
  -- On insert too: a bad path is refused, the request's own path is taken.
  ok := false;
  begin
    insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to, receipt_path) values
      ('00000000-0000-0000-0000-0000000553e3', F::uuid, '00000000-0000-0000-0000-0000000553b2', 5, 'x', 'food', 'vendor', 'https://example.invalid/r.jpg');
  exception when others then ok := sqlerrm = msg;
  end;
  assert ok, 'bad path refused on insert';
  insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to, receipt_path) values
    ('00000000-0000-0000-0000-0000000553e3', F::uuid, '00000000-0000-0000-0000-0000000553b2', 5, 'x', 'food', 'vendor',
     F || '/00000000-0000-0000-0000-0000000553e3-1761955200000.jpg');
end $$;
reset role;
-- A value saved before this rule stays readable and is kept by updates that leave it alone (a vote, a confirmation).
alter table finance_requests disable trigger guard_finance_request;
update finance_requests set receipt_path = 'https://old.example.invalid/r.jpg' where id = '00000000-0000-0000-0000-0000000553e2';
alter table finance_requests enable trigger guard_finance_request;
set local role authenticated;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000553a1', true);
  update finance_requests set votes = jsonb_build_object('00000000-0000-0000-0000-0000000553b1', 'yes') where id = '00000000-0000-0000-0000-0000000553e2';
  update finance_requests set receipt_path = 'https://old.example.invalid/r.jpg', receipt_confirmed = true where id = '00000000-0000-0000-0000-0000000553e2';
  assert (select status = 'approved' and receipt_confirmed and receipt_path = 'https://old.example.invalid/r.jpg' from finance_requests
          where id = '00000000-0000-0000-0000-0000000553e2'), 'an unchanged saved value is kept';
end $$;
reset role;

-- 56) Private medications: whoever looks after a member with no account reads theirs (even without meds_write, which
--     also covers reading); a parent never reads the private medication of a member with an account, who does; a
--     member of another family reads neither.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000561a1'), ('00000000-0000-0000-0000-0000000561a2'),
  ('00000000-0000-0000-0000-0000000561a3');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000561f1', 'Meds 56'), ('00000000-0000-0000-0000-0000000561f2', 'Other 56');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000561b1', '00000000-0000-0000-0000-0000000561f1', '00000000-0000-0000-0000-0000000561a1', 'P', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000561b2', '00000000-0000-0000-0000-0000000561f1', '00000000-0000-0000-0000-0000000561a2', 'R', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000561b3', '00000000-0000-0000-0000-0000000561f1', null, 'Gran', 'grandparent', 'active'),
  ('00000000-0000-0000-0000-0000000561b4', '00000000-0000-0000-0000-0000000561f2', '00000000-0000-0000-0000-0000000561a3', 'Q', 'parent', 'active');
insert into medications(id, family_id, member_id, name, share_with_family) values
  ('00000000-0000-0000-0000-0000000561d1', '00000000-0000-0000-0000-0000000561f1', '00000000-0000-0000-0000-0000000561b3', 'gran private', false),
  ('00000000-0000-0000-0000-0000000561d2', '00000000-0000-0000-0000-0000000561f1', '00000000-0000-0000-0000-0000000561b2', 'r private', false),
  ('00000000-0000-0000-0000-0000000561d3', '00000000-0000-0000-0000-0000000561f1', '00000000-0000-0000-0000-0000000561b2', 'r shared', true);
-- Read with meds_read alone (dropped here, put back below), so the test doesn't pass through meds_write.
drop policy meds_write on public.medications;
set local role authenticated;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000561a1', true);
  assert (select string_agg(name, ',' order by name) from medications where family_id = '00000000-0000-0000-0000-0000000561f1')
         = 'gran private,r shared', 'the parent sees Gran''s private med and R''s shared one, not R''s private one';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000561a2', true);
  assert (select string_agg(name, ',' order by name) from medications where family_id = '00000000-0000-0000-0000-0000000561f1')
         = 'gran private,r private,r shared', 'R sees their own private med (and Gran''s, whom R looks after too)';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000561a3', true);
  assert not exists (select 1 from medications where family_id = '00000000-0000-0000-0000-0000000561f1'), 'another family sees none';
end $$;
reset role;
create policy meds_write on public.medications for all
  using (public.can_act_for(member_id) and public.is_family_member(family_id))
  with check (public.can_act_for(member_id) and public.is_family_member(family_id));
-- With meds_write back: the parent turns sharing back on for Gran's medication; R's private one can't be reached.
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000561a1';
do $$ declare n int; begin
  update medications set share_with_family = true where id = '00000000-0000-0000-0000-0000000561d1';
  get diagnostics n = row_count; assert n = 1, 'the parent turns Gran''s sharing back on';
  update medications set share_with_family = true where id = '00000000-0000-0000-0000-0000000561d2';
  get diagnostics n = row_count; assert n = 0, 'nor can the parent change R''s private med';
end $$;
reset role;

-- 56b) admin_remove_member (the admin portal's removal): service role only; removes the member with their own chat
--      lines, under the family's lock; the family's insights_enabled_by is cleared; 'gone' for no such member; the
--      family's last active account is refused ('last_account') and nothing changes.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000562a1'), ('00000000-0000-0000-0000-0000000562a2');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000562f1', 'Admin 56b');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000562b1', '00000000-0000-0000-0000-0000000562f1', '00000000-0000-0000-0000-0000000562a1', 'A', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000562b2', '00000000-0000-0000-0000-0000000562f1', '00000000-0000-0000-0000-0000000562a2', 'B', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000562b3', '00000000-0000-0000-0000-0000000562f1', null, 'Kid', 'child', 'active');
update families set insights_enabled = true, insights_enabled_by = '00000000-0000-0000-0000-0000000562b2'
  where id = '00000000-0000-0000-0000-0000000562f1';
insert into chat_messages(family_id, member_id, text) values
  ('00000000-0000-0000-0000-0000000562f1', '00000000-0000-0000-0000-0000000562b2', 'from B'),
  ('00000000-0000-0000-0000-0000000562f1', '00000000-0000-0000-0000-0000000562b1', 'from A');
do $$ declare ok boolean := false; begin
  assert not has_function_privilege('authenticated', 'public.admin_remove_member(uuid)', 'execute'), 'not for signed-in users';
  assert not has_function_privilege('anon', 'public.admin_remove_member(uuid)', 'execute'), 'not for anon';
  assert has_function_privilege('service_role', 'public.admin_remove_member(uuid)', 'execute'), 'for the admin function';
  assert admin_remove_member('00000000-0000-0000-0000-0000000562ff') = 'gone', 'no such member';
  assert admin_remove_member('00000000-0000-0000-0000-0000000562b2') = 'removed', 'B removed';
  assert not exists (select 1 from family_members where id = '00000000-0000-0000-0000-0000000562b2'), 'B''s row is gone';
  assert (select string_agg(text, ',') from chat_messages where family_id = '00000000-0000-0000-0000-0000000562f1') = 'from A',
    'B''s own chat lines go with B';
  assert (select insights_enabled_by is null from families where id = '00000000-0000-0000-0000-0000000562f1'), 'insights_enabled_by cleared';
  assert admin_remove_member('00000000-0000-0000-0000-0000000562b2') = 'gone', 'a repeated removal';
  -- A is now the only active account (Kid has none): refused, and A stays.
  begin
    perform admin_remove_member('00000000-0000-0000-0000-0000000562b1');
  exception when others then ok := sqlerrm = 'last_account';
  end;
  assert ok, 'the last active account is refused';
  assert exists (select 1 from family_members where id = '00000000-0000-0000-0000-0000000562b1'), 'A stays';
  -- A member without an account can be removed.
  assert admin_remove_member('00000000-0000-0000-0000-0000000562b3') = 'removed', 'Kid removed';
end $$;

-- 57) Turning sharing off adds a change cue for the family (as a delete does): a letter's share_family or share_pro,
--     or a medication's share_with_family, going from on to off. One cue per statement and family; other updates
--     (an edit, sharing turned on, a row already private) add none. The author's own update, under RLS, does it.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000571a1'), ('00000000-0000-0000-0000-0000000571a2');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000571f1', 'Share 57');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000571b1', '00000000-0000-0000-0000-0000000571f1', '00000000-0000-0000-0000-0000000571a1', 'P', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000571b2', '00000000-0000-0000-0000-0000000571f1', '00000000-0000-0000-0000-0000000571a2', 'S', 'spouse', 'active');
insert into intervention_letters(id, family_id, author_id, body, share_family, share_pro) values
  ('00000000-0000-0000-0000-0000000571c1', '00000000-0000-0000-0000-0000000571f1', '00000000-0000-0000-0000-0000000571b1', 'a', true, false),
  ('00000000-0000-0000-0000-0000000571c2', '00000000-0000-0000-0000-0000000571f1', '00000000-0000-0000-0000-0000000571b1', 'b', false, true),
  ('00000000-0000-0000-0000-0000000571c3', '00000000-0000-0000-0000-0000000571f1', '00000000-0000-0000-0000-0000000571b1', 'c', false, false);
insert into medications(id, family_id, member_id, name, share_with_family) values
  ('00000000-0000-0000-0000-0000000571d1', '00000000-0000-0000-0000-0000000571f1', '00000000-0000-0000-0000-0000000571b1', 'm1', true),
  ('00000000-0000-0000-0000-0000000571d2', '00000000-0000-0000-0000-0000000571f1', '00000000-0000-0000-0000-0000000571b1', 'm2', true),
  ('00000000-0000-0000-0000-0000000571d3', '00000000-0000-0000-0000-0000000571f1', '00000000-0000-0000-0000-0000000571b1', 'm3', false);
-- An hour-old cue of this family goes when a new one is added.
insert into family_change_events(family_id, at) values ('00000000-0000-0000-0000-0000000571f1', now() - interval '2 hours');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000571a1';
do $$
declare F uuid := '00000000-0000-0000-0000-0000000571f1';
  cues int; before int;
  fresh constant text := 'select count(*) from family_change_events where family_id = $1 and at > now() - interval ''1 hour''';
begin
  execute fresh into before using F; assert before = 0, 'no fresh cue yet';
  -- An edit, sharing turned on and a private row updated: nothing withdrawn, no cue.
  update intervention_letters set body = 'a2' where id = '00000000-0000-0000-0000-0000000571c1';
  update intervention_letters set share_family = true where id = '00000000-0000-0000-0000-0000000571c3';
  update medications set name = 'm3b', share_with_family = false where id = '00000000-0000-0000-0000-0000000571d3';
  update medications set share_with_family = true where id = '00000000-0000-0000-0000-0000000571d3';
  execute fresh into cues using F; assert cues = 0, format('no cue for updates that withdraw nothing (%s)', cues);
  -- share_family on -> off: one cue, and the old one is cleared.
  update intervention_letters set share_family = false where id = '00000000-0000-0000-0000-0000000571c1';
  execute fresh into cues using F; assert cues = 1, format('letter share_family off: one cue (%s)', cues);
  assert not exists (select 1 from family_change_events where family_id = F and at < now() - interval '1 hour'), 'old cue cleared';
  -- share_pro on -> off: one more.
  update intervention_letters set share_pro = false where id = '00000000-0000-0000-0000-0000000571c2';
  execute fresh into cues using F; assert cues = 2, format('letter share_pro off: one more cue (%s)', cues);
  -- Two medications' sharing off in one statement: one cue.
  update medications set share_with_family = false where id in ('00000000-0000-0000-0000-0000000571d1', '00000000-0000-0000-0000-0000000571d2');
  execute fresh into cues using F; assert cues = 3, format('two meds off in one statement: one cue (%s)', cues);
end $$;
reset role;

-- 58a) The Family Insights job runs every hour, with the same limit of 40 families a run.
do $$ begin
  if to_regclass('cron.job') is null then return; end if;
  assert (select count(*) from cron.job where jobname = 'family-insights') = 1, 'one family-insights job';
  assert (select schedule = '0 * * * *' and command like '%families_needing_insights(40)%' from cron.job where jobname = 'family-insights'),
    'hourly, 40 a run';
end $$;

-- 58b) regenerate_family_code: an active approver gets a new 8-character upper-case hex code, saved on the family;
--      anyone else (a sibling while a parent has an account, the person in recovery, someone outside the family, a
--      pending joiner) is refused and the code stays; only signed-in users may call it; remove_member leaves it.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000581a1'), ('00000000-0000-0000-0000-0000000581a2'),
  ('00000000-0000-0000-0000-0000000581a3'), ('00000000-0000-0000-0000-0000000581a4'), ('00000000-0000-0000-0000-0000000581a5'),
  ('00000000-0000-0000-0000-0000000581a6');
insert into families(id, name, invite_code) values ('00000000-0000-0000-0000-0000000581f1', 'Code 58', 'C58C0DE1'),
  ('00000000-0000-0000-0000-0000000581f2', 'Other 58', 'C58C0DE2');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000581b1', '00000000-0000-0000-0000-0000000581f1', '00000000-0000-0000-0000-0000000581a1', 'P', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000581b2', '00000000-0000-0000-0000-0000000581f1', '00000000-0000-0000-0000-0000000581a2', 'Sib', 'sibling', 'active'),
  ('00000000-0000-0000-0000-0000000581b3', '00000000-0000-0000-0000-0000000581f1', '00000000-0000-0000-0000-0000000581a3', 'R', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000581b4', '00000000-0000-0000-0000-0000000581f2', '00000000-0000-0000-0000-0000000581a4', 'Q', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000581b5', '00000000-0000-0000-0000-0000000581f1', '00000000-0000-0000-0000-0000000581a5', 'New', 'parent', 'pending'),
  ('00000000-0000-0000-0000-0000000581b6', '00000000-0000-0000-0000-0000000581f1', '00000000-0000-0000-0000-0000000581a6', 'S', 'spouse', 'active');
do $$ begin
  assert has_function_privilege('authenticated', 'public.regenerate_family_code(uuid)', 'execute'), 'signed-in users may call it';
  assert not has_function_privilege('anon', 'public.regenerate_family_code(uuid)', 'execute'), 'not anon';
end $$;
set local role authenticated;
do $$ declare c text; c2 text; who text; ok boolean;
begin
  foreach who in array array['00000000-0000-0000-0000-0000000581a2', '00000000-0000-0000-0000-0000000581a3',
                             '00000000-0000-0000-0000-0000000581a4', '00000000-0000-0000-0000-0000000581a5'] loop
    perform set_config('request.jwt.claim.sub', who, true);
    ok := false;
    begin
      perform regenerate_family_code('00000000-0000-0000-0000-0000000581f1');
    exception when others then ok := sqlerrm = 'only a parent or partner can change the family code';
    end;
    assert ok, 'refused for ' || who;
  end loop;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000581a1', true);
  c := regenerate_family_code('00000000-0000-0000-0000-0000000581f1');
  assert c ~ '^[0-9A-F]{8}$' and c <> 'C58C0DE1', 'a new code: ' || c;
  c2 := regenerate_family_code('00000000-0000-0000-0000-0000000581f1');
  assert c2 ~ '^[0-9A-F]{8}$' and c2 <> c, 'and another';
  -- With the sibling removed, the partner may change it too.
  perform remove_member('00000000-0000-0000-0000-0000000581b2');
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000581a6', true);
  assert regenerate_family_code('00000000-0000-0000-0000-0000000581f1') ~ '^[0-9A-F]{8}$', 'a partner may change it too';
end $$;
reset role;
do $$ begin
  assert (select invite_code from families where id = '00000000-0000-0000-0000-0000000581f2') = 'C58C0DE2', 'other family keeps its code';
  assert (select invite_code ~ '^[0-9A-F]{8}$' and invite_code <> 'C58C0DE1' from families where id = '00000000-0000-0000-0000-0000000581f1'), 'saved';
end $$;
-- remove_member alone doesn't change it.
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000581a1';
create temp table code58 on commit drop as select invite_code from families where id = '00000000-0000-0000-0000-0000000581f1';
select remove_member('00000000-0000-0000-0000-0000000581b3');
reset role;
do $$ begin
  assert (select f.invite_code = c.invite_code from families f, code58 c where f.id = '00000000-0000-0000-0000-0000000581f1'),
    'remove_member keeps the code';
end $$;

-- 58c) The insights run claims what it picks: a family picked is stamped and not picked again for 6 hours (a read
--      that failed stores nothing), then is; a stored read still holds it off for 20 hours; the app can't set the
--      stamp.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000583a1');
insert into families(id, name, insights_enabled) values ('00000000-0000-0000-0000-0000000583f1', 'Tried 58', true);
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000583b1', '00000000-0000-0000-0000-0000000583f1', '00000000-0000-0000-0000-0000000583a1', 'P', 'parent', 'active');
insert into family_subscriptions(family_id, active_until) values ('00000000-0000-0000-0000-0000000583f1', now() + interval '30 days');
insert into chat_messages(family_id, member_id, text, at) values
  ('00000000-0000-0000-0000-0000000583f1', '00000000-0000-0000-0000-0000000583b1', 'one', now() - interval '2 hours'),
  ('00000000-0000-0000-0000-0000000583f1', '00000000-0000-0000-0000-0000000583b1', 'two', now() - interval '1 hour');
do $$ declare F uuid := '00000000-0000-0000-0000-0000000583f1'; begin
  assert (select provolatile = 'v' from pg_proc where oid = 'public.families_needing_insights(int)'::regprocedure), 'volatile';
  assert exists (select 1 from families_needing_insights(1000) where family_id = F), 'picked';
  assert (select insights_tried_at = now() from families where id = F), 'stamped when picked';
  -- Its read failed (nothing stored): the next hourly runs leave it alone.
  assert not exists (select 1 from families_needing_insights(1000) where family_id = F), 'not again within 6 hours';
  update families set insights_tried_at = now() - interval '5 hours 59 minutes' where id = F;
  assert not exists (select 1 from families_needing_insights(1000) where family_id = F), 'still not at 5 h 59 min';
  update families set insights_tried_at = now() - interval '6 hours 1 minute' where id = F;
  assert exists (select 1 from families_needing_insights(1000) where family_id = F), 'picked again after 6 hours';
  -- This time the read was stored: the 20-hour rule holds it off even once 6 hours have passed.
  insert into family_insights(family_id, trigger, window_state, data) values (F, 'daily', 'open', '{}');
  insert into chat_messages(family_id, member_id, text, at) values (F, '00000000-0000-0000-0000-0000000583b1', 'three', now() + interval '1 second');
  update families set insights_tried_at = now() - interval '7 hours' where id = F;
  assert not exists (select 1 from families_needing_insights(1000) where family_id = F), 'a stored read holds it off for 20 hours';
  assert (select insights_tried_at = now() - interval '7 hours' from families where id = F), 'and it isn''t stamped then';
end $$;
-- The app can't set the stamp (to hold its family off, or let it jump the queue); other settings still save.
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000583a1';
do $$ declare ok boolean := false; begin
  begin
    update families set insights_tried_at = null where id = '00000000-0000-0000-0000-0000000583f1';
  exception when others then ok := sqlerrm = 'insights runs are set by the server';
  end;
  assert ok, 'an app write of insights_tried_at is refused';
  update families set name = 'Tried 58b' where id = '00000000-0000-0000-0000-0000000583f1';
  assert (select name = 'Tried 58b' from families where id = '00000000-0000-0000-0000-0000000583f1'), 'the parent still renames it';
end $$;
reset role;

-- 59a) remove_member takes a member without an account (Grandma), for an approver only: it marks Grandma left, keeps
--      the row and what points at it (a medication with its dose log, a money request), and no one acts for
--      Grandma any more. A second removal answers 'no such member'. Removing an account works as before.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000591a1'), ('00000000-0000-0000-0000-0000000591a2'),
  ('00000000-0000-0000-0000-0000000591a3'), ('00000000-0000-0000-0000-0000000591a4');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000591f1', 'Place 59'), ('00000000-0000-0000-0000-0000000591f2', 'Other 59');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000591b1', '00000000-0000-0000-0000-0000000591f1', '00000000-0000-0000-0000-0000000591a1', 'Mom', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000591b2', '00000000-0000-0000-0000-0000000591f1', '00000000-0000-0000-0000-0000000591a2', 'Sib', 'sibling', 'active'),
  ('00000000-0000-0000-0000-0000000591b3', '00000000-0000-0000-0000-0000000591f1', '00000000-0000-0000-0000-0000000591a3', 'R', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000591b4', '00000000-0000-0000-0000-0000000591f1', null, 'Grandma', 'grandparent', 'active'),
  ('00000000-0000-0000-0000-0000000591b5', '00000000-0000-0000-0000-0000000591f2', '00000000-0000-0000-0000-0000000591a4', 'Q', 'parent', 'active');
insert into medications(id, family_id, member_id, name, share_with_family) values
  ('00000000-0000-0000-0000-0000000591d1', '00000000-0000-0000-0000-0000000591f1', '00000000-0000-0000-0000-0000000591b4', 'grandma private', false);
insert into dose_logs(family_id, med_id, day, time) values ('00000000-0000-0000-0000-0000000591f1', '00000000-0000-0000-0000-0000000591d1', current_date, '08:00');
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to) values
  ('00000000-0000-0000-0000-0000000591e1', '00000000-0000-0000-0000-0000000591f1', '00000000-0000-0000-0000-0000000591b4', 12, 'pharmacy', 'health', 'vendor');
set local role authenticated;
do $$ declare who text; ok boolean;
  G uuid := '00000000-0000-0000-0000-0000000591b4';
begin
  -- Not an approver (a sibling while a parent has an account, the person in recovery, another family's parent): refused.
  foreach who in array array['00000000-0000-0000-0000-0000000591a2', '00000000-0000-0000-0000-0000000591a3', '00000000-0000-0000-0000-0000000591a4'] loop
    perform set_config('request.jwt.claim.sub', who, true);
    ok := false;
    begin
      perform remove_member(G);
    exception when others then ok := sqlerrm = 'only a parent or partner can remove someone';
    end;
    assert ok, 'refused for ' || who;
  end loop;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000591a1', true);
  assert can_act_for(G), 'Mom looks after Grandma before';
  assert exists (select 1 from medications where id = '00000000-0000-0000-0000-0000000591d1'), 'and reads the private med';
  perform remove_member(G);
  assert not can_act_for(G), 'no one acts for Grandma after';
  assert not exists (select 1 from medications where id = '00000000-0000-0000-0000-0000000591d1'), 'nor reads the private med';
  ok := false;
  begin
    perform remove_member(G);
  exception when others then ok := sqlerrm = 'no such member';
  end;
  assert ok, 'a second removal: no such member';
  -- An account is removed as before (user_id cleared, left_at set); again: no such member.
  perform remove_member('00000000-0000-0000-0000-0000000591b2');
  ok := false;
  begin
    perform remove_member('00000000-0000-0000-0000-0000000591b2');
  exception when others then ok := sqlerrm = 'no such member';
  end;
  assert ok, 'a removed account: no such member';
end $$;
reset role;
do $$ begin
  assert (select left_at = now() and user_id is null and status = 'active' and name = 'Grandma' from family_members
          where id = '00000000-0000-0000-0000-0000000591b4'), 'Grandma marked left, row kept';
  assert (select left_at = now() and user_id is null from family_members where id = '00000000-0000-0000-0000-0000000591b2'), 'Sib removed as before';
  assert exists (select 1 from dose_logs where med_id = '00000000-0000-0000-0000-0000000591d1'), 'dose log kept';
  assert exists (select 1 from finance_requests where id = '00000000-0000-0000-0000-0000000591e1'), 'money request kept';
end $$;
-- The family can't bring a left member back by hand (only remove_member changes left_at).
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000591a1';
do $$ declare ok boolean := false; begin
  -- (remove_member's own flag lasts to the end of its transaction, which here is the whole test; a request is one.)
  perform set_config('familybridge.removing', '', true);
  begin
    update family_members set left_at = null where id = '00000000-0000-0000-0000-0000000591b4';
  exception when others then ok := sqlerrm = 'use remove_member to remove someone';
  end;
  assert ok, 'left_at stays';
end $$;
reset role;

-- 59b) regenerate_staff_code: the practice's active owner gets a new 8-character upper-case hex staff code; staff and
--      owners of other practices are refused; only signed-in users may call it; app writes still can't set it.
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000592a1'), ('00000000-0000-0000-0000-0000000592a2'),
  ('00000000-0000-0000-0000-0000000592a3');
insert into organizations(id, name, kind, connect_code, staff_code) values
  ('00000000-0000-0000-0000-0000000592c1', 'Practice 59', 'interventionist', 'C59C0DE1', 'S59C0DE1'),
  ('00000000-0000-0000-0000-0000000592c2', 'Other 59', 'interventionist', 'C59C0DE2', 'S59C0DE2');
insert into org_staff(org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000592c1', '00000000-0000-0000-0000-0000000592a1', 'Owner', 'owner', 'active'),
  ('00000000-0000-0000-0000-0000000592c1', '00000000-0000-0000-0000-0000000592a2', 'Staff', 'staff', 'active'),
  ('00000000-0000-0000-0000-0000000592c2', '00000000-0000-0000-0000-0000000592a3', 'Other owner', 'owner', 'active');
do $$ begin
  assert has_function_privilege('authenticated', 'public.regenerate_staff_code(uuid)', 'execute'), 'signed-in users';
  assert not has_function_privilege('anon', 'public.regenerate_staff_code(uuid)', 'execute'), 'not anon';
  assert not has_function_privilege('service_role', 'public.regenerate_staff_code(uuid)', 'execute'), 'not the service role';
end $$;
set local role authenticated;
do $$ declare who text; ok boolean; c text; c2 text; begin
  foreach who in array array['00000000-0000-0000-0000-0000000592a2', '00000000-0000-0000-0000-0000000592a3'] loop
    perform set_config('request.jwt.claim.sub', who, true);
    ok := false;
    begin
      perform regenerate_staff_code('00000000-0000-0000-0000-0000000592c1');
    exception when others then ok := sqlerrm = 'only the practice owner can change the staff code';
    end;
    assert ok, 'refused for ' || who;
  end loop;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000592a1', true);
  c := regenerate_staff_code('00000000-0000-0000-0000-0000000592c1');
  assert c ~ '^[0-9A-F]{8}$' and c <> 'S59C0DE1', 'a new code: ' || c;
  c2 := regenerate_staff_code('00000000-0000-0000-0000-0000000592c1');
  assert c2 ~ '^[0-9A-F]{8}$' and c2 <> c, 'and another';
  -- A direct app write still can't set it (guard_org_update keeps the old value).
  update organizations set staff_code = 'ZZZZZZZZ' where id = '00000000-0000-0000-0000-0000000592c1';
end $$;
reset role;
do $$ begin
  assert (select staff_code ~ '^[0-9A-F]{8}$' and staff_code <> 'S59C0DE1' and connect_code = 'C59C0DE1' from organizations
          where id = '00000000-0000-0000-0000-0000000592c1'), 'staff code saved, connect code untouched';
  assert (select staff_code = 'S59C0DE2' from organizations where id = '00000000-0000-0000-0000-0000000592c2'), 'other practice untouched';
end $$;

-- 59c) Removing a member makes their open care tasks whole-family ones (an account and a member without one alike);
--      a done task keeps who it was for; a client still can't change who a task is for, even while a removal's flag
--      is set; and a practice can't give a task to a member who has left (made or reassigned), only to one who hasn't.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000593a1'), ('00000000-0000-0000-0000-0000000593a2'),
  ('00000000-0000-0000-0000-0000000593a3');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000593f1', 'Tasks 59');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000593b1', '00000000-0000-0000-0000-0000000593f1', '00000000-0000-0000-0000-0000000593a1', 'Mom', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000593b2', '00000000-0000-0000-0000-0000000593f1', '00000000-0000-0000-0000-0000000593a2', 'Dad', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000593b3', '00000000-0000-0000-0000-0000000593f1', null, 'Grandma', 'grandparent', 'active');
insert into organizations(id, name, kind, connect_code, staff_code) values
  ('00000000-0000-0000-0000-0000000593c1', 'Practice 593', 'interventionist', 'C593C0DE', 'S593C0DE');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000593d1', '00000000-0000-0000-0000-0000000593c1', '00000000-0000-0000-0000-0000000593a3', 'Pro', 'owner', 'active');
insert into family_links(family_id, org_id, status, kind, scopes) values
  ('00000000-0000-0000-0000-0000000593f1', '00000000-0000-0000-0000-0000000593c1', 'active', 'ongoing', '{"chat":true,"plan":true}');
insert into care_tasks(id, family_id, org_id, assigned_member_id, title, done_at, done_by_member_id) values
  ('00000000-0000-0000-0000-0000000593e1', '00000000-0000-0000-0000-0000000593f1', '00000000-0000-0000-0000-0000000593c1', '00000000-0000-0000-0000-0000000593b2', 'dad open', null, null),
  ('00000000-0000-0000-0000-0000000593e2', '00000000-0000-0000-0000-0000000593f1', '00000000-0000-0000-0000-0000000593c1', '00000000-0000-0000-0000-0000000593b2', 'dad done', now(), '00000000-0000-0000-0000-0000000593b2'),
  ('00000000-0000-0000-0000-0000000593e3', '00000000-0000-0000-0000-0000000593f1', '00000000-0000-0000-0000-0000000593c1', '00000000-0000-0000-0000-0000000593b3', 'grandma open', null, null),
  ('00000000-0000-0000-0000-0000000593e4', '00000000-0000-0000-0000-0000000593f1', '00000000-0000-0000-0000-0000000593c1', '00000000-0000-0000-0000-0000000593b1', 'mom open', null, null);
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000593a1';
do $$ declare ok boolean; t uuid; begin
  perform set_config('familybridge.removing', '', true);
  -- Before: the family can't clear who a task is for.
  ok := false;
  begin
    update care_tasks set assigned_member_id = null where id = '00000000-0000-0000-0000-0000000593e4';
  exception when others then ok := sqlerrm = 'only the professional can change a task';
  end;
  assert ok, 'a client cannot clear the assignee';
  perform remove_member('00000000-0000-0000-0000-0000000593b2');  -- Dad (an account)
  perform remove_member('00000000-0000-0000-0000-0000000593b3');  -- Grandma (no account)
  -- With the removal's flag still set (it lasts to the end of the transaction, here the whole test), a client
  -- still can't clear a current member's task, a done task for someone who left, or change anything else.
  foreach t in array array['00000000-0000-0000-0000-0000000593e4', '00000000-0000-0000-0000-0000000593e2']::uuid[] loop
    ok := false;
    begin
      update care_tasks set assigned_member_id = null where id = t;
    exception when others then ok := sqlerrm = 'only the professional can change a task';
    end;
    assert ok, 'still refused under the flag: ' || t;
  end loop;
  ok := false;
  begin
    update care_tasks set title = 'renamed', assigned_member_id = null where id = '00000000-0000-0000-0000-0000000593e2';
  exception when others then ok := sqlerrm = 'only the professional can change a task';
  end;
  assert ok, 'and no other change rides along';
end $$;
reset role;
do $$ begin
  assert (select assigned_member_id is null from care_tasks where id = '00000000-0000-0000-0000-0000000593e1'), 'Dad''s open task: whole family';
  assert (select assigned_member_id is null from care_tasks where id = '00000000-0000-0000-0000-0000000593e3'), 'Grandma''s open task: whole family';
  assert (select assigned_member_id = '00000000-0000-0000-0000-0000000593b2' and done_by_member_id = '00000000-0000-0000-0000-0000000593b2'
          and title = 'dad done' from care_tasks where id = '00000000-0000-0000-0000-0000000593e2'), 'Dad''s done task keeps him, for history';
  assert (select assigned_member_id = '00000000-0000-0000-0000-0000000593b1' from care_tasks where id = '00000000-0000-0000-0000-0000000593e4'), 'Mom''s task untouched';
end $$;
-- The practice: a new task or a reassign to someone who left is refused; to a current member it works, and
-- clearing to no one still works.
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000593a3';
do $$ declare ok boolean; m uuid; begin
  perform set_config('familybridge.removing', '', true);
  foreach m in array array['00000000-0000-0000-0000-0000000593b2', '00000000-0000-0000-0000-0000000593b3']::uuid[] loop
    ok := false;
    begin
      insert into care_tasks(family_id, org_id, assigned_member_id, title, created_by_staff_id) values
        ('00000000-0000-0000-0000-0000000593f1', '00000000-0000-0000-0000-0000000593c1', m, 'new for left', '00000000-0000-0000-0000-0000000593d1');
    exception when others then ok := sqlerrm = 'that person has left this family';
    end;
    assert ok, 'a new task for a left member is refused: ' || m;
    ok := false;
    begin
      update care_tasks set assigned_member_id = m where id = '00000000-0000-0000-0000-0000000593e4';
    exception when others then ok := sqlerrm = 'that person has left this family';
    end;
    assert ok, 'a reassign to a left member is refused: ' || m;
  end loop;
  insert into care_tasks(family_id, org_id, assigned_member_id, title, created_by_staff_id) values
    ('00000000-0000-0000-0000-0000000593f1', '00000000-0000-0000-0000-0000000593c1', '00000000-0000-0000-0000-0000000593b1', 'new for mom', '00000000-0000-0000-0000-0000000593d1');
  update care_tasks set assigned_member_id = '00000000-0000-0000-0000-0000000593b1' where id = '00000000-0000-0000-0000-0000000593e1';
  update care_tasks set assigned_member_id = null where id = '00000000-0000-0000-0000-0000000593e4';
  -- A done task still for a member who left can still be edited (its assignee isn't being set).
  update care_tasks set title = 'dad done (edited)' where id = '00000000-0000-0000-0000-0000000593e2';
end $$;
reset role;
do $$ begin
  assert exists (select 1 from care_tasks where title = 'new for mom' and assigned_member_id = '00000000-0000-0000-0000-0000000593b1'), 'new task for Mom';
  assert (select assigned_member_id = '00000000-0000-0000-0000-0000000593b1' from care_tasks where id = '00000000-0000-0000-0000-0000000593e1'), 'reassigned to Mom';
  assert (select assigned_member_id is null from care_tasks where id = '00000000-0000-0000-0000-0000000593e4'), 'cleared by the practice';
  assert (select title = 'dad done (edited)' and assigned_member_id = '00000000-0000-0000-0000-0000000593b2' from care_tasks
          where id = '00000000-0000-0000-0000-0000000593e2'), 'done task edited, keeps Dad';
end $$;

-- 59d) Reopening a done task for someone who has left reopens it for the whole family, whether the family or the
--      practice reopens it; a done task for a current member reopens as theirs; and a family member still can't
--      change who a task is for while reopening it.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000594a1'), ('00000000-0000-0000-0000-0000000594a2'),
  ('00000000-0000-0000-0000-0000000594a3');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000594f1', 'Reopen 59');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000594b1', '00000000-0000-0000-0000-0000000594f1', '00000000-0000-0000-0000-0000000594a1', 'Mom', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000594b2', '00000000-0000-0000-0000-0000000594f1', '00000000-0000-0000-0000-0000000594a2', 'Dad', 'parent', 'active');
insert into organizations(id, name, kind, connect_code, staff_code) values
  ('00000000-0000-0000-0000-0000000594c1', 'Practice 594', 'interventionist', 'C594C0DE', 'S594C0DE');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000594d1', '00000000-0000-0000-0000-0000000594c1', '00000000-0000-0000-0000-0000000594a3', 'Pro', 'owner', 'active');
insert into family_links(family_id, org_id, status, kind, scopes) values
  ('00000000-0000-0000-0000-0000000594f1', '00000000-0000-0000-0000-0000000594c1', 'active', 'ongoing', '{"chat":true,"plan":true}');
insert into care_tasks(id, family_id, org_id, assigned_member_id, title, done_at, done_by_member_id) values
  ('00000000-0000-0000-0000-0000000594e1', '00000000-0000-0000-0000-0000000594f1', '00000000-0000-0000-0000-0000000594c1', '00000000-0000-0000-0000-0000000594b2', 'dad done (family)', now(), '00000000-0000-0000-0000-0000000594b2'),
  ('00000000-0000-0000-0000-0000000594e2', '00000000-0000-0000-0000-0000000594f1', '00000000-0000-0000-0000-0000000594c1', '00000000-0000-0000-0000-0000000594b2', 'dad done (practice)', now(), '00000000-0000-0000-0000-0000000594b2'),
  ('00000000-0000-0000-0000-0000000594e3', '00000000-0000-0000-0000-0000000594f1', '00000000-0000-0000-0000-0000000594c1', '00000000-0000-0000-0000-0000000594b1', 'mom done', now(), '00000000-0000-0000-0000-0000000594b1'),
  ('00000000-0000-0000-0000-0000000594e4', '00000000-0000-0000-0000-0000000594f1', '00000000-0000-0000-0000-0000000594c1', '00000000-0000-0000-0000-0000000594b1', 'mom done (practice)', now(), '00000000-0000-0000-0000-0000000594b1');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000594a1';
do $$ declare ok boolean := false; begin
  perform remove_member('00000000-0000-0000-0000-0000000594b2');  -- Dad
  perform set_config('familybridge.removing', '', true);
  update care_tasks set done_at = null, done_by_member_id = null where id = '00000000-0000-0000-0000-0000000594e1';
  -- Mom's own done task reopens as hers; and reopening it can't hand it to no one (or anyone else).
  begin
    update care_tasks set done_at = null, assigned_member_id = null where id = '00000000-0000-0000-0000-0000000594e3';
  exception when others then ok := sqlerrm = 'only the professional can change a task';
  end;
  assert ok, 'a client cannot clear a current member''s task while reopening it';
  update care_tasks set done_at = null where id = '00000000-0000-0000-0000-0000000594e3';
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000594a3';
update care_tasks set done_at = null, done_by_member_id = null where id in ('00000000-0000-0000-0000-0000000594e2', '00000000-0000-0000-0000-0000000594e4');
reset role;
do $$ begin
  assert (select done_at is null and done_by_member_id is null and assigned_member_id is null from care_tasks
          where id = '00000000-0000-0000-0000-0000000594e1'), 'reopened by the family: open, whole family';
  assert (select done_at is null and done_by_member_id is null and assigned_member_id is null from care_tasks
          where id = '00000000-0000-0000-0000-0000000594e2'), 'reopened by the practice: open, whole family';
  assert (select done_at is null and assigned_member_id = '00000000-0000-0000-0000-0000000594b1' from care_tasks
          where id = '00000000-0000-0000-0000-0000000594e3'), 'Mom''s task reopened by the family stays hers';
  assert (select done_at is null and assigned_member_id = '00000000-0000-0000-0000-0000000594b1' from care_tasks
          where id = '00000000-0000-0000-0000-0000000594e4'), 'Mom''s task reopened by the practice stays hers';
end $$;

-- 59e) register_lab_kit: refused ('unknown member') for a member who has left, an account or not; works for a
--      current member.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000595a1'), ('00000000-0000-0000-0000-0000000595a2');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000595f1', 'Kits 59');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000595b1', '00000000-0000-0000-0000-0000000595f1', '00000000-0000-0000-0000-0000000595a1', 'Mom', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000595b2', '00000000-0000-0000-0000-0000000595f1', '00000000-0000-0000-0000-0000000595a2', 'Son', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000595b3', '00000000-0000-0000-0000-0000000595f1', null, 'Grandpa', 'grandparent', 'active'),
  ('00000000-0000-0000-0000-0000000595b4', '00000000-0000-0000-0000-0000000595f1', null, 'Grandma', 'grandparent', 'active');
insert into lab_partners(id, name, slug, key_hash, active) values
  ('00000000-0000-0000-0000-0000000595c1', 'Lab 595', 'lab-595', 'x', true);
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000595a1';
do $$ declare ok boolean; m uuid; k uuid; begin
  perform remove_member('00000000-0000-0000-0000-0000000595b2');  -- an account
  perform remove_member('00000000-0000-0000-0000-0000000595b3');  -- no account
  perform set_config('familybridge.removing', '', true);
  foreach m in array array['00000000-0000-0000-0000-0000000595b2', '00000000-0000-0000-0000-0000000595b3']::uuid[] loop
    ok := false;
    begin
      perform register_lab_kit('00000000-0000-0000-0000-0000000595f1', m, '00000000-0000-0000-0000-0000000595c1', 'KIT-' || left(m::text, 4));
    exception when others then ok := sqlerrm = 'unknown member';
    end;
    assert ok, 'refused for a member who left: ' || m;
  end loop;
  k := register_lab_kit('00000000-0000-0000-0000-0000000595f1', '00000000-0000-0000-0000-0000000595b4', '00000000-0000-0000-0000-0000000595c1', ' kit-595 ');
  assert k is not null, 'a kit for a current member';
end $$;
reset role;
do $$ begin
  assert (select count(*) = 1 from lab_kits where family_id = '00000000-0000-0000-0000-0000000595f1'), 'only the one kit';
  assert (select member_id = '00000000-0000-0000-0000-0000000595b4' and kit_code = 'KIT-595' and registered_by = '00000000-0000-0000-0000-0000000595b1'
          and status = 'registered' from lab_kits where family_id = '00000000-0000-0000-0000-0000000595f1'), 'registered as before';
end $$;

-- 59f) A parent or partner can delete a drug test the family logged whose logger has left or was deleted; nobody
--      else can (a sibling, the person in recovery); a current member's test, a lab result and a test a
--      professional logged stay out of an approver's reach; and correcting such a test is still for its logger only.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000596a1'), ('00000000-0000-0000-0000-0000000596a2'),
  ('00000000-0000-0000-0000-0000000596a3'), ('00000000-0000-0000-0000-0000000596a4'), ('00000000-0000-0000-0000-0000000596a5'),
  ('00000000-0000-0000-0000-0000000596a6'), ('00000000-0000-0000-0000-0000000596a7');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000596f1', 'Tests 59');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000596b1', '00000000-0000-0000-0000-0000000596f1', '00000000-0000-0000-0000-0000000596a1', 'Mom', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000596b2', '00000000-0000-0000-0000-0000000596f1', '00000000-0000-0000-0000-0000000596a2', 'Dad', 'spouse', 'active'),
  ('00000000-0000-0000-0000-0000000596b3', '00000000-0000-0000-0000-0000000596f1', '00000000-0000-0000-0000-0000000596a3', 'R', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000596b4', '00000000-0000-0000-0000-0000000596f1', '00000000-0000-0000-0000-0000000596a4', 'Sib left', 'sibling', 'active'),
  ('00000000-0000-0000-0000-0000000596b5', '00000000-0000-0000-0000-0000000596f1', '00000000-0000-0000-0000-0000000596a5', 'Sib deleted', 'sibling', 'active'),
  ('00000000-0000-0000-0000-0000000596b6', '00000000-0000-0000-0000-0000000596f1', '00000000-0000-0000-0000-0000000596a6', 'Sib here', 'sibling', 'active');
insert into organizations(id, name, kind, connect_code, staff_code) values
  ('00000000-0000-0000-0000-0000000596c1', 'Practice 596', 'interventionist', 'C596C0DE', 'S596C0DE');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000596d1', '00000000-0000-0000-0000-0000000596c1', '00000000-0000-0000-0000-0000000596a7', 'Pro', 'owner', 'active');
insert into lab_partners(id, name, slug, key_hash, active) values
  ('00000000-0000-0000-0000-0000000596c2', 'Lab 596', 'lab-596', 'x', true);
insert into drug_tests(id, family_id, member_id, day, kind, result, logged_by_member) values
  ('00000000-0000-0000-0000-0000000596e1', '00000000-0000-0000-0000-0000000596f1', '00000000-0000-0000-0000-0000000596b3', current_date, 'urine', 'negative', '00000000-0000-0000-0000-0000000596b4'),
  ('00000000-0000-0000-0000-0000000596e2', '00000000-0000-0000-0000-0000000596f1', '00000000-0000-0000-0000-0000000596b3', current_date, 'urine', 'negative', '00000000-0000-0000-0000-0000000596b5'),
  ('00000000-0000-0000-0000-0000000596e3', '00000000-0000-0000-0000-0000000596f1', '00000000-0000-0000-0000-0000000596b3', current_date, 'urine', 'negative', '00000000-0000-0000-0000-0000000596b6');
insert into drug_tests(id, family_id, member_id, day, kind, result, logged_by_staff) values
  ('00000000-0000-0000-0000-0000000596e5', '00000000-0000-0000-0000-0000000596f1', '00000000-0000-0000-0000-0000000596b3', current_date, 'urine', 'negative', '00000000-0000-0000-0000-0000000596d1');
select set_config('request.jwt.claim.role', 'service_role', true);
insert into drug_tests(id, family_id, member_id, day, kind, result, lab_id, external_ref) values
  ('00000000-0000-0000-0000-0000000596e4', '00000000-0000-0000-0000-0000000596f1', '00000000-0000-0000-0000-0000000596b3', current_date, 'urine', 'negative', '00000000-0000-0000-0000-0000000596c2', 'REF-596');
select set_config('request.jwt.claim.role', '', true);
-- Sib left is removed; Sib deleted's member row goes (account deletion clears logged_by_member).
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000596a1';
select remove_member('00000000-0000-0000-0000-0000000596b4');
select set_config('familybridge.removing', '', true);
reset role;
delete from family_members where id = '00000000-0000-0000-0000-0000000596b5';
do $$ begin
  assert (select logged_by_member is null and lab_id is null and logged_by_staff is null and logged_by_org is null from drug_tests
          where id = '00000000-0000-0000-0000-0000000596e2'), 'the deleted logger is cleared';
  assert (select logged_by_org = '00000000-0000-0000-0000-0000000596c1' from drug_tests where id = '00000000-0000-0000-0000-0000000596e5'), 'staff row has its practice';
  assert (select lab_id is not null from drug_tests where id = '00000000-0000-0000-0000-0000000596e4'), 'lab row has its lab';
end $$;
delete from family_change_events where family_id = '00000000-0000-0000-0000-0000000596f1';  -- so the cue below is the test's
set local role authenticated;
do $$ declare who text; n int; begin
  -- Not an approver: the person in recovery, a current sibling (while a parent has an account).
  foreach who in array array['00000000-0000-0000-0000-0000000596a3', '00000000-0000-0000-0000-0000000596a6'] loop
    perform set_config('request.jwt.claim.sub', who, true);
    with d as (delete from drug_tests where id in ('00000000-0000-0000-0000-0000000596e1', '00000000-0000-0000-0000-0000000596e2') returning 1)
    select count(*) into n from d;
    assert n = 0, 'a non-approver deletes nothing: ' || who;
  end loop;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000596a1', true);
  -- The approver can't correct a test whose logger is gone (update stays the logger's).
  with u as (update drug_tests set result = 'positive' where id = '00000000-0000-0000-0000-0000000596e1' returning 1)
  select count(*) into n from u;
  assert n = 0, 'no correction by the approver';
  -- Nor delete a current member's test, a lab result or a professional's test.
  with d as (delete from drug_tests where id in ('00000000-0000-0000-0000-0000000596e3', '00000000-0000-0000-0000-0000000596e4',
                                                 '00000000-0000-0000-0000-0000000596e5') returning 1)
  select count(*) into n from d;
  assert n = 0, 'current member, lab and staff rows stay';
  -- Dad (a partner, also an approver) deletes the one whose logger left; Mom the one whose logger was deleted.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000596a2', true);
  with d as (delete from drug_tests where id = '00000000-0000-0000-0000-0000000596e1' returning 1) select count(*) into n from d;
  assert n = 1, 'logger left: deleted by an approver';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000596a1', true);
  with d as (delete from drug_tests where id = '00000000-0000-0000-0000-0000000596e2' returning 1) select count(*) into n from d;
  assert n = 1, 'logger deleted: deleted by an approver';
end $$;
reset role;
do $$ begin
  assert (select count(*) = 3 from drug_tests where family_id = '00000000-0000-0000-0000-0000000596f1'), 'the other three stay';
  assert (select result = 'negative' from drug_tests where id = '00000000-0000-0000-0000-0000000596e3'), 'unchanged';
  assert exists (select 1 from family_change_events where family_id = '00000000-0000-0000-0000-0000000596f1'), 'the delete sent the family''s cue';
end $$;

-- 59g) A parent or partner can delete a registered lab kit whose registrant left or was deleted; a sibling or the
--      person in recovery can't; and a current member's kit or a kit the lab has moved on stays.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000597a1'), ('00000000-0000-0000-0000-0000000597a2'),
  ('00000000-0000-0000-0000-0000000597a3'), ('00000000-0000-0000-0000-0000000597a4'), ('00000000-0000-0000-0000-0000000597a5'),
  ('00000000-0000-0000-0000-0000000597a6');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000597f1', 'Kits 597');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000597b1', '00000000-0000-0000-0000-0000000597f1', '00000000-0000-0000-0000-0000000597a1', 'Mom', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000597b2', '00000000-0000-0000-0000-0000000597f1', '00000000-0000-0000-0000-0000000597a2', 'Dad', 'spouse', 'active'),
  ('00000000-0000-0000-0000-0000000597b3', '00000000-0000-0000-0000-0000000597f1', '00000000-0000-0000-0000-0000000597a3', 'R', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000597b4', '00000000-0000-0000-0000-0000000597f1', '00000000-0000-0000-0000-0000000597a4', 'Sib left', 'sibling', 'active'),
  ('00000000-0000-0000-0000-0000000597b5', '00000000-0000-0000-0000-0000000597f1', '00000000-0000-0000-0000-0000000597a5', 'Sib deleted', 'sibling', 'active'),
  ('00000000-0000-0000-0000-0000000597b6', '00000000-0000-0000-0000-0000000597f1', '00000000-0000-0000-0000-0000000597a6', 'Sib here', 'sibling', 'active');
insert into lab_partners(id, name, slug, key_hash, active) values
  ('00000000-0000-0000-0000-0000000597c1', 'Lab 597', 'lab-597', 'x', true);
insert into lab_kits(id, family_id, member_id, lab_id, kit_code, status, registered_by) values
  ('00000000-0000-0000-0000-0000000597e1', '00000000-0000-0000-0000-0000000597f1', '00000000-0000-0000-0000-0000000597b3', '00000000-0000-0000-0000-0000000597c1', 'K597-1', 'registered', '00000000-0000-0000-0000-0000000597b4'),
  ('00000000-0000-0000-0000-0000000597e2', '00000000-0000-0000-0000-0000000597f1', '00000000-0000-0000-0000-0000000597b3', '00000000-0000-0000-0000-0000000597c1', 'K597-2', 'registered', '00000000-0000-0000-0000-0000000597b5'),
  ('00000000-0000-0000-0000-0000000597e3', '00000000-0000-0000-0000-0000000597f1', '00000000-0000-0000-0000-0000000597b3', '00000000-0000-0000-0000-0000000597c1', 'K597-3', 'registered', '00000000-0000-0000-0000-0000000597b6'),
  ('00000000-0000-0000-0000-0000000597e4', '00000000-0000-0000-0000-0000000597f1', '00000000-0000-0000-0000-0000000597b3', '00000000-0000-0000-0000-0000000597c1', 'K597-4', 'resulted', '00000000-0000-0000-0000-0000000597b4');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000597a1';
select remove_member('00000000-0000-0000-0000-0000000597b4');
select set_config('familybridge.removing', '', true);
reset role;
delete from family_members where id = '00000000-0000-0000-0000-0000000597b5';
do $$ begin
  assert (select registered_by is null from lab_kits where id = '00000000-0000-0000-0000-0000000597e2'), 'the deleted registrant is cleared';
end $$;
delete from family_change_events where family_id = '00000000-0000-0000-0000-0000000597f1';  -- so the cue below is the test's
set local role authenticated;
do $$ declare who text; n int; begin
  -- Not an approver: the person in recovery, a current sibling (while a parent has an account).
  foreach who in array array['00000000-0000-0000-0000-0000000597a3', '00000000-0000-0000-0000-0000000597a6'] loop
    perform set_config('request.jwt.claim.sub', who, true);
    with d as (delete from lab_kits where id in ('00000000-0000-0000-0000-0000000597e1', '00000000-0000-0000-0000-0000000597e2') returning 1)
    select count(*) into n from d;
    assert n = 0, 'a non-approver deletes nothing: ' || who;
  end loop;
  assert not exists (select 1 from family_change_events where family_id = '00000000-0000-0000-0000-0000000597f1'), 'no cue for nothing';
  -- The approver can't delete a current member's kit or one the lab has moved on.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000597a1', true);
  with d as (delete from lab_kits where id in ('00000000-0000-0000-0000-0000000597e3', '00000000-0000-0000-0000-0000000597e4') returning 1)
  select count(*) into n from d;
  assert n = 0, 'current member''s kit and a resulted kit stay';
  -- Dad (a partner) deletes the kit whose registrant left; Mom the one whose registrant was deleted.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000597a2', true);
  with d as (delete from lab_kits where id = '00000000-0000-0000-0000-0000000597e1' returning 1) select count(*) into n from d;
  assert n = 1, 'registrant left: deleted by an approver';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000597a1', true);
  with d as (delete from lab_kits where id = '00000000-0000-0000-0000-0000000597e2' returning 1) select count(*) into n from d;
  assert n = 1, 'registrant deleted: deleted by an approver';
  -- The current sibling can still delete their own registered kit.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000597a6', true);
  with d as (delete from lab_kits where id = '00000000-0000-0000-0000-0000000597e3' returning 1) select count(*) into n from d;
  assert n = 1, 'a registrant still deletes their own kit';
end $$;
reset role;
do $$ begin
  assert (select count(*) = 1 and bool_and(status = 'resulted') from lab_kits where family_id = '00000000-0000-0000-0000-0000000597f1'), 'only the resulted kit stays';
  assert exists (select 1 from family_change_events where family_id = '00000000-0000-0000-0000-0000000597f1'), 'the delete sent the family''s cue';
end $$;

-- 59h) A parent or partner can delete a removed author's letter and turn its sharing off (unshare_letter), and
--      nothing else (not its text, not sharing on); the person in recovery and a current sibling can't; a current
--      member's letter and another family's stay out of reach; the author's own rights are unchanged; unsharing and
--      deleting send the family's cue. A removed author's draft stays unreadable to the approver.
reset role;
do $$ begin
  assert has_function_privilege('authenticated', 'public.unshare_letter(uuid)', 'execute'), 'signed-in users';
  assert not has_function_privilege('anon', 'public.unshare_letter(uuid)', 'execute'), 'not anon';
end $$;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000598a1'), ('00000000-0000-0000-0000-0000000598a2'),
  ('00000000-0000-0000-0000-0000000598a3'), ('00000000-0000-0000-0000-0000000598a4'), ('00000000-0000-0000-0000-0000000598a5'),
  ('00000000-0000-0000-0000-0000000598a6'), ('00000000-0000-0000-0000-0000000598a7');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000598f1', 'Letters 59'), ('00000000-0000-0000-0000-0000000598f2', 'Other 598');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000598b1', '00000000-0000-0000-0000-0000000598f1', '00000000-0000-0000-0000-0000000598a1', 'Mom', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000598b2', '00000000-0000-0000-0000-0000000598f1', '00000000-0000-0000-0000-0000000598a2', 'Dad', 'spouse', 'active'),
  ('00000000-0000-0000-0000-0000000598b3', '00000000-0000-0000-0000-0000000598f1', '00000000-0000-0000-0000-0000000598a3', 'R', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000598b4', '00000000-0000-0000-0000-0000000598f1', '00000000-0000-0000-0000-0000000598a4', 'Sib left', 'sibling', 'active'),
  ('00000000-0000-0000-0000-0000000598b5', '00000000-0000-0000-0000-0000000598f1', '00000000-0000-0000-0000-0000000598a5', 'Sib here', 'sibling', 'active'),
  ('00000000-0000-0000-0000-0000000598b6', '00000000-0000-0000-0000-0000000598f2', '00000000-0000-0000-0000-0000000598a6', 'Q', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000598b7', '00000000-0000-0000-0000-0000000598f2', '00000000-0000-0000-0000-0000000598a7', 'Q sib', 'sibling', 'active'),
  -- Mom is in the other family too (an approver there? no: a sibling), so she can see its shared letters.
  ('00000000-0000-0000-0000-0000000598b8', '00000000-0000-0000-0000-0000000598f2', '00000000-0000-0000-0000-0000000598a1', 'Mom', 'sibling', 'active');
insert into intervention_letters(id, family_id, author_id, recipient, body, share_family, share_pro) values
  ('00000000-0000-0000-0000-0000000598e1', '00000000-0000-0000-0000-0000000598f1', '00000000-0000-0000-0000-0000000598b4', 'R', 'to unshare', true, true),
  ('00000000-0000-0000-0000-0000000598e2', '00000000-0000-0000-0000-0000000598f1', '00000000-0000-0000-0000-0000000598b4', 'R', 'to delete', true, false),
  ('00000000-0000-0000-0000-0000000598e3', '00000000-0000-0000-0000-0000000598f1', '00000000-0000-0000-0000-0000000598b4', 'R', 'draft', false, false),
  ('00000000-0000-0000-0000-0000000598e4', '00000000-0000-0000-0000-0000000598f1', '00000000-0000-0000-0000-0000000598b5', 'R', 'current', true, false),
  ('00000000-0000-0000-0000-0000000598e5', '00000000-0000-0000-0000-0000000598f2', '00000000-0000-0000-0000-0000000598b7', 'R', 'other family', true, false);
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000598a1';
select remove_member('00000000-0000-0000-0000-0000000598b4');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000598a6';
select remove_member('00000000-0000-0000-0000-0000000598b7');
select set_config('familybridge.removing', '', true);
reset role;
delete from family_change_events where family_id in ('00000000-0000-0000-0000-0000000598f1', '00000000-0000-0000-0000-0000000598f2');
set local role authenticated;
do $$ declare who text; n int; ok boolean; l uuid; begin
  -- Not an approver: the person in recovery, a current sibling (while a parent has an account).
  foreach who in array array['00000000-0000-0000-0000-0000000598a3', '00000000-0000-0000-0000-0000000598a5'] loop
    perform set_config('request.jwt.claim.sub', who, true);
    ok := false;
    begin
      perform unshare_letter('00000000-0000-0000-0000-0000000598e1');
    exception when others then ok := sqlerrm = 'only a parent or partner can do this';
    end;
    assert ok, 'a non-approver can''t unshare: ' || who;
    update intervention_letters set share_family = false where id in ('00000000-0000-0000-0000-0000000598e1', '00000000-0000-0000-0000-0000000598e2');
    get diagnostics n = row_count;
    assert n = 0, 'nor by a direct update: ' || who;
    delete from intervention_letters where id in ('00000000-0000-0000-0000-0000000598e1', '00000000-0000-0000-0000-0000000598e2');
    get diagnostics n = row_count;
    assert n = 0, 'a non-approver deletes nothing: ' || who;
  end loop;
  -- The current sibling still edits their own letter.
  update intervention_letters set body = 'current (edited)' where id = '00000000-0000-0000-0000-0000000598e4';
  get diagnostics n = row_count;
  assert n = 1, 'an author edits their own letter';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000598a1', true);
  -- The approver can't edit the removed author's text or turn sharing on (updates stay the author's).
  update intervention_letters set body = 'rewritten' where id = '00000000-0000-0000-0000-0000000598e1';
  get diagnostics n = row_count;
  assert n = 0, 'no edit of the text';
  update intervention_letters set share_pro = true where id = '00000000-0000-0000-0000-0000000598e2';
  get diagnostics n = row_count;
  assert n = 0, 'no sharing on';
  -- A current member's letter: refused; another family's removed author's letter (Mom isn't an approver there): refused.
  ok := false;
  begin
    perform unshare_letter('00000000-0000-0000-0000-0000000598e4');
  exception when others then ok := sqlerrm = 'only the author can change a letter';
  end;
  assert ok, 'no unshare of a current member''s letter';
  ok := false;
  begin
    perform unshare_letter('00000000-0000-0000-0000-0000000598e5');
  exception when others then ok := sqlerrm = 'only a parent or partner can do this';
  end;
  assert ok, 'no unshare of another family''s letter';
  ok := false;
  begin
    perform unshare_letter('00000000-0000-0000-0000-0000000598ff');
  exception when others then ok := sqlerrm = 'no such letter';
  end;
  assert ok, 'no such letter';
  delete from intervention_letters where id in ('00000000-0000-0000-0000-0000000598e4', '00000000-0000-0000-0000-0000000598e5');
  get diagnostics n = row_count;
  assert n = 0, 'no delete of a current member''s or another family''s letter';
  -- The removed author's draft stays unreadable.
  assert not exists (select 1 from intervention_letters where id = '00000000-0000-0000-0000-0000000598e3'), 'the draft stays private';
  assert not exists (select 1 from family_change_events where family_id = '00000000-0000-0000-0000-0000000598f1'), 'no cue yet';
  -- Mom turns sharing off (both kinds); that sends the cue. Again: nothing to do, no error.
  perform unshare_letter('00000000-0000-0000-0000-0000000598e1');
  perform unshare_letter('00000000-0000-0000-0000-0000000598e1');
  assert not exists (select 1 from intervention_letters where id = '00000000-0000-0000-0000-0000000598e1'), 'no longer readable';
end $$;
reset role;
do $$ begin
  assert (select not share_family and not share_pro and body = 'to unshare' and recipient = 'R' and status = 'draft'
          from intervention_letters where id = '00000000-0000-0000-0000-0000000598e1'), 'unshared, the rest as it was';
  assert exists (select 1 from family_change_events where family_id = '00000000-0000-0000-0000-0000000598f1'), 'unsharing sent the cue';
end $$;
delete from family_change_events where family_id = '00000000-0000-0000-0000-0000000598f1';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000598a2';
do $$ declare n int; begin
  -- Dad (a partner) deletes the other one.
  delete from intervention_letters where id = '00000000-0000-0000-0000-0000000598e2';
  get diagnostics n = row_count;
  assert n = 1, 'the approver deletes the removed author''s letter';
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from intervention_letters where id = '00000000-0000-0000-0000-0000000598e2'), 'deleted';
  assert exists (select 1 from family_change_events where family_id = '00000000-0000-0000-0000-0000000598f1'), 'the delete sent the cue';
  assert (select share_family and body = 'current (edited)' from intervention_letters where id = '00000000-0000-0000-0000-0000000598e4'), 'current member''s letter kept';
  assert (select share_family from intervention_letters where id = '00000000-0000-0000-0000-0000000598e5'), 'other family''s letter kept';
  assert exists (select 1 from intervention_letters where id = '00000000-0000-0000-0000-0000000598e3'), 'the draft is still there';
end $$;

-- 59i) set_link_guidance with p_fields: a lead-only call keeps the guidance, a guidance-only call keeps the lead,
--      no p_fields writes both as before; an unknown, null or empty field list is refused; the caller checks hold
--      (staff of the linked practice only; a lead from another practice is refused, 60b). There is one function.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000599a1'), ('00000000-0000-0000-0000-0000000599a2'),
  ('00000000-0000-0000-0000-0000000599a3'), ('00000000-0000-0000-0000-0000000599a4');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000599f1', 'Guidance 59');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000599b1', '00000000-0000-0000-0000-0000000599f1', '00000000-0000-0000-0000-0000000599a1', 'Mom', 'parent', 'active');
insert into organizations(id, name, kind, connect_code, staff_code) values
  ('00000000-0000-0000-0000-0000000599c1', 'Practice 599', 'interventionist', 'C599C0DE', 'S599C0DE'),
  ('00000000-0000-0000-0000-0000000599c2', 'Other 599', 'interventionist', 'C599C0D2', 'S599C0D2');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000599d1', '00000000-0000-0000-0000-0000000599c1', '00000000-0000-0000-0000-0000000599a2', 'Ann', 'owner', 'active'),
  ('00000000-0000-0000-0000-0000000599d2', '00000000-0000-0000-0000-0000000599c1', '00000000-0000-0000-0000-0000000599a3', 'Ben', 'staff', 'active'),
  ('00000000-0000-0000-0000-0000000599d3', '00000000-0000-0000-0000-0000000599c2', '00000000-0000-0000-0000-0000000599a4', 'Out', 'owner', 'active');
insert into family_links(id, family_id, org_id, status, kind, scopes) values
  ('00000000-0000-0000-0000-0000000599e1', '00000000-0000-0000-0000-0000000599f1', '00000000-0000-0000-0000-0000000599c1', 'active', 'ongoing', '{"chat":true}');
do $$ begin
  assert (select count(*) = 1 from pg_proc where proname = 'set_link_guidance' and pronamespace = 'public'::regnamespace), 'one set_link_guidance';
  assert has_function_privilege('authenticated', 'public.set_link_guidance(uuid, text, uuid, text[])', 'execute'), 'signed-in users';
  assert not has_function_privilege('anon', 'public.set_link_guidance(uuid, text, uuid, text[])', 'execute'), 'not anon';
end $$;
set local role authenticated;
do $$ declare L uuid := '00000000-0000-0000-0000-0000000599e1'; ok boolean; f text[]; g text; ld uuid; who text; begin
  -- Without p_fields: both written, as before (Ann: guidance and herself as lead).
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000599a2', true);
  perform set_link_guidance(L, 'Ann''s guidance', '00000000-0000-0000-0000-0000000599d1');
  select guidance, lead_staff_id into g, ld from family_links where id = L;
  assert g = 'Ann''s guidance' and ld = '00000000-0000-0000-0000-0000000599d1', 'both written';
  -- Ben, from an older copy (empty guidance), changes only the lead: the guidance stays.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000599a3', true);
  perform set_link_guidance(L, '', '00000000-0000-0000-0000-0000000599d2', array['lead']);
  select guidance, lead_staff_id into g, ld from family_links where id = L;
  assert g = 'Ann''s guidance' and ld = '00000000-0000-0000-0000-0000000599d2', 'lead-only keeps the guidance';
  -- Ann, from her older copy (herself as lead), changes only the guidance: the lead stays Ben.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000599a2', true);
  perform set_link_guidance(L, 'Newer guidance', '00000000-0000-0000-0000-0000000599d1', array['guidance']);
  select guidance, lead_staff_id into g, ld from family_links where id = L;
  assert g = 'Newer guidance' and ld = '00000000-0000-0000-0000-0000000599d2', 'guidance-only keeps the lead';
  -- Both named: both written. A null lead keeps the lead; a lead from another practice is ignored.
  perform set_link_guidance(L, 'Both', '00000000-0000-0000-0000-0000000599d1', array['lead', 'guidance']);
  select guidance, lead_staff_id into g, ld from family_links where id = L;
  assert g = 'Both' and ld = '00000000-0000-0000-0000-0000000599d1', 'both named';
  perform set_link_guidance(L, 'Null lead', null);
  select guidance, lead_staff_id into g, ld from family_links where id = L;
  assert g = 'Null lead' and ld = '00000000-0000-0000-0000-0000000599d1', 'a null lead keeps the lead';
  -- A lead from another practice is refused (60b), nothing written.
  ok := false;
  begin
    perform set_link_guidance(L, 'Outside lead', '00000000-0000-0000-0000-0000000599d3', array['guidance', 'lead']);
  exception when others then ok := sqlerrm = 'staff not on this team' and sqlstate = 'P0002';
  end;
  select guidance, lead_staff_id into g, ld from family_links where id = L;
  assert ok and g = 'Null lead' and ld = '00000000-0000-0000-0000-0000000599d1', 'an outside lead is refused and nothing is written';
  -- Unknown, null or empty field lists: refused, nothing written.
  foreach f slice 1 in array array[array['title', 'lead'], array['lead', null], array['Guidance', 'lead']] loop
    ok := false;
    begin
      perform set_link_guidance(L, 'nope', '00000000-0000-0000-0000-0000000599d2', f);
    exception when others then ok := sqlerrm = 'unknown field' and sqlstate = '22023';
    end;
    assert ok, 'refused: ' || array_to_string(f, ',', 'null');
  end loop;
  ok := false;
  begin
    perform set_link_guidance(L, 'nope', '00000000-0000-0000-0000-0000000599d2', '{}'::text[]);
  exception when others then ok := sqlerrm = 'unknown field';
  end;
  assert ok, 'an empty list is refused';
  -- Not the linked practice's staff (a family member, another practice's owner): not your family.
  foreach who in array array['00000000-0000-0000-0000-0000000599a1', '00000000-0000-0000-0000-0000000599a4'] loop
    perform set_config('request.jwt.claim.sub', who, true);
    ok := false;
    begin
      perform set_link_guidance(L, 'nope', null, array['guidance']);
    exception when others then ok := sqlerrm = 'not your family';
    end;
    assert ok, 'refused for ' || who;
  end loop;
end $$;
reset role;
do $$ begin
  assert (select guidance = 'Null lead' and lead_staff_id = '00000000-0000-0000-0000-0000000599d1' from family_links
          where id = '00000000-0000-0000-0000-0000000599e1'), 'nothing written by the refused calls';
end $$;

-- 59l) Push tokens: a direct insert or update is refused (writes go through claim_push_token); claim_push_token
--      still claims and re-claims; the owner still reads and deletes their row; release_push_token still works
--      without a session; the table refuses a bad token or platform even from a trusted writer.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-000000059ba1'), ('00000000-0000-0000-0000-000000059ba2');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000059ba1';
do $$ declare ok boolean; n int; begin
  ok := false;
  begin
    insert into push_tokens(token, user_id, platform) values ('not-an-expo-token', '00000000-0000-0000-0000-000000059ba1', 'windows');
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'a direct insert is refused';
  ok := false;
  begin
    insert into push_tokens(token, user_id, platform) values ('ExponentPushToken[direct-insert-59l]', '00000000-0000-0000-0000-000000059ba1', 'ios');
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'even a well-formed one';
  perform claim_push_token('ExponentPushToken[abcdefghijklmnop59l]', 'ios', 'en');
  assert (select platform = 'ios' and locale = 'en' from push_tokens where token = 'ExponentPushToken[abcdefghijklmnop59l]'), 'claimed and readable';
  update push_tokens set platform = 'windows', token = 'evil' where token = 'ExponentPushToken[abcdefghijklmnop59l]';
  get diagnostics n = row_count;
  assert n = 0, 'a direct update changes nothing';
  ok := false;
  begin
    perform claim_push_token('not-an-expo-token', 'ios', 'en');
  exception when others then ok := sqlerrm = 'bad token';
  end;
  assert ok, 'claim_push_token still checks the token';
  -- Another person signs in on the same device: the token moves to them; the first can't read it any more.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000059ba2', true);
  perform claim_push_token('ExponentPushToken[abcdefghijklmnop59l]', 'android', 'es');
  perform claim_push_token('ExponentPushToken[secondtoken0059l]', 'web', 'en');
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000059ba1', true);
  assert not exists (select 1 from push_tokens where token = 'ExponentPushToken[abcdefghijklmnop59l]'), 'not the old owner''s';
  delete from push_tokens where token = 'ExponentPushToken[abcdefghijklmnop59l]';
  get diagnostics n = row_count;
  assert n = 0, 'nor can they delete it';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000059ba2', true);
  assert (select user_id = '00000000-0000-0000-0000-000000059ba2' and platform = 'android' and locale = 'es' from push_tokens
          where token = 'ExponentPushToken[abcdefghijklmnop59l]'), 're-claimed by the new owner';
  assert (select platform = 'ios' from push_tokens where token = 'ExponentPushToken[secondtoken0059l]'), 'an unknown platform still becomes ios';
  delete from push_tokens where token = 'ExponentPushToken[secondtoken0059l]';
  get diagnostics n = row_count;
  assert n = 1, 'the owner deletes their row';
end $$;
-- release_push_token works without a session (anon), as before.
set local role anon;
set local request.jwt.claim.sub = '';
select release_push_token('ExponentPushToken[abcdefghijklmnop59l]');
reset role;
do $$ declare ok boolean; begin
  assert not exists (select 1 from push_tokens where token like 'ExponentPushToken[%59l]'), 'released';
  ok := false;
  begin
    insert into push_tokens(token, user_id, platform) values ('junk', '00000000-0000-0000-0000-000000059ba1', 'ios');
  exception when check_violation then ok := true;
  end;
  assert ok, 'the table refuses a bad token';
  ok := false;
  begin
    insert into push_tokens(token, user_id, platform) values ('ExponentPushToken[platformcheck59l]', '00000000-0000-0000-0000-000000059ba1', 'windows');
  exception when check_violation then ok := true;
  end;
  assert ok, 'and a bad platform';
  assert (select count(*) = 2 from pg_constraint where conrelid = 'public.push_tokens'::regclass and not convalidated
          and conname in ('push_tokens_token_format', 'push_tokens_platform_check')), 'both checks added not valid';
end $$;

-- 59m) delete_account_membership also deletes the family's stored insights (they quote the person); another
--      family's insights stay; the rest is as before (the person's chat and care messages go, the member row goes,
--      others' messages stay, the answer is 'member').
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-000000059ca1'), ('00000000-0000-0000-0000-000000059ca2'),
  ('00000000-0000-0000-0000-000000059ca3');
insert into families(id, name) values ('00000000-0000-0000-0000-000000059cf1', 'Quotes 59'), ('00000000-0000-0000-0000-000000059cf2', 'Other 59m');
update families set insights_enabled = true where id in ('00000000-0000-0000-0000-000000059cf1', '00000000-0000-0000-0000-000000059cf2');  -- readings are stored only while insights are on (60n)
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-000000059cb1', '00000000-0000-0000-0000-000000059cf1', '00000000-0000-0000-0000-000000059ca1', 'Mom', 'parent', 'active'),
  ('00000000-0000-0000-0000-000000059cb2', '00000000-0000-0000-0000-000000059cf1', '00000000-0000-0000-0000-000000059ca2', 'Sib', 'sibling', 'active'),
  ('00000000-0000-0000-0000-000000059cb3', '00000000-0000-0000-0000-000000059cf2', '00000000-0000-0000-0000-000000059ca3', 'Q', 'parent', 'active');
insert into chat_messages(family_id, member_id, text) values
  ('00000000-0000-0000-0000-000000059cf1', '00000000-0000-0000-0000-000000059cb2', 'my words'),
  ('00000000-0000-0000-0000-000000059cf1', '00000000-0000-0000-0000-000000059cb1', 'Mom''s words');
insert into family_insights(family_id, trigger, data) values
  ('00000000-0000-0000-0000-000000059cf1', 'daily', '{"window": {"signals": [{"quote": "my words"}]}}'),
  ('00000000-0000-0000-0000-000000059cf1', 'manual', '{"coaching": [{"shifts": [{"said": "my words"}]}]}'),
  ('00000000-0000-0000-0000-000000059cf2', 'daily', '{"window": {"signals": []}}');
do $$ begin
  assert delete_account_membership('00000000-0000-0000-0000-000000059cb2') = 'member', 'answers member';
  assert not exists (select 1 from family_insights where family_id = '00000000-0000-0000-0000-000000059cf1'), 'the family''s stored insights are gone';
  assert (select count(*) = 1 from family_insights where family_id = '00000000-0000-0000-0000-000000059cf2'), 'another family''s stay';
  assert not exists (select 1 from family_members where id = '00000000-0000-0000-0000-000000059cb2'), 'member row gone';
  assert not exists (select 1 from chat_messages where member_id = '00000000-0000-0000-0000-000000059cb2'), 'their chat gone';
  assert exists (select 1 from chat_messages where family_id = '00000000-0000-0000-0000-000000059cf1' and text = 'Mom''s words'), 'Mom''s chat stays';
  assert exists (select 1 from families where id = '00000000-0000-0000-0000-000000059cf1'), 'the family stays';
end $$;

-- 59n) admin_remove_member also deletes the family's stored insights (they quote the person); another
--      family's insights stay; the rest is as before (the person's chat and care messages go, the member row goes,
--      others' messages stay, the answer is 'removed').
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-000000059da1'), ('00000000-0000-0000-0000-000000059da2'),
  ('00000000-0000-0000-0000-000000059da3');
insert into families(id, name) values ('00000000-0000-0000-0000-000000059df1', 'Quotes 59n'), ('00000000-0000-0000-0000-000000059df2', 'Other 59n');
update families set insights_enabled = true where id in ('00000000-0000-0000-0000-000000059df1', '00000000-0000-0000-0000-000000059df2');  -- readings are stored only while insights are on (60n)
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-000000059db1', '00000000-0000-0000-0000-000000059df1', '00000000-0000-0000-0000-000000059da1', 'Mom', 'parent', 'active'),
  ('00000000-0000-0000-0000-000000059db2', '00000000-0000-0000-0000-000000059df1', '00000000-0000-0000-0000-000000059da2', 'Sib', 'sibling', 'active'),
  ('00000000-0000-0000-0000-000000059db3', '00000000-0000-0000-0000-000000059df2', '00000000-0000-0000-0000-000000059da3', 'Q', 'parent', 'active');
insert into chat_messages(family_id, member_id, text) values
  ('00000000-0000-0000-0000-000000059df1', '00000000-0000-0000-0000-000000059db2', 'my words'),
  ('00000000-0000-0000-0000-000000059df1', '00000000-0000-0000-0000-000000059db1', 'Mom''s words');
insert into family_insights(family_id, trigger, data) values
  ('00000000-0000-0000-0000-000000059df1', 'daily', '{"window": {"signals": [{"quote": "my words"}]}}'),
  ('00000000-0000-0000-0000-000000059df1', 'manual', '{"coaching": [{"shifts": [{"said": "my words"}]}]}'),
  ('00000000-0000-0000-0000-000000059df2', 'daily', '{"window": {"signals": []}}');
do $$ begin
  assert admin_remove_member('00000000-0000-0000-0000-000000059db2') = 'removed', 'answers removed';
  assert not exists (select 1 from family_insights where family_id = '00000000-0000-0000-0000-000000059df1'), 'the family''s stored insights are gone';
  assert (select count(*) = 1 from family_insights where family_id = '00000000-0000-0000-0000-000000059df2'), 'another family''s stay';
  assert not exists (select 1 from family_members where id = '00000000-0000-0000-0000-000000059db2'), 'member row gone';
  assert not exists (select 1 from chat_messages where member_id = '00000000-0000-0000-0000-000000059db2'), 'their chat gone';
  assert exists (select 1 from chat_messages where family_id = '00000000-0000-0000-0000-000000059df1' and text = 'Mom''s words'), 'Mom''s chat stays';
  assert exists (select 1 from families where id = '00000000-0000-0000-0000-000000059df1'), 'the family stays';
end $$;

-- 59o) Withdrawing a pending join request (delete_account_membership) or removing a pending member in the admin
--      portal leaves the family's insights alone; an active member's deletion still clears them (59m, 59n above);
--      clear_family_insights is for the service role only.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-000000059ea1'), ('00000000-0000-0000-0000-000000059ea2'),
  ('00000000-0000-0000-0000-000000059ea3');
insert into families(id, name) values ('00000000-0000-0000-0000-000000059ef1', 'Pending 59o');
update families set insights_enabled = true where id in ('00000000-0000-0000-0000-000000059ef1');  -- readings are stored only while insights are on (60n)
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-000000059eb1', '00000000-0000-0000-0000-000000059ef1', '00000000-0000-0000-0000-000000059ea1', 'Pa', 'parent', 'active'),
  ('00000000-0000-0000-0000-000000059eb2', '00000000-0000-0000-0000-000000059ef1', '00000000-0000-0000-0000-000000059ea2', 'Stranger', 'sibling', 'pending'),
  ('00000000-0000-0000-0000-000000059eb3', '00000000-0000-0000-0000-000000059ef1', '00000000-0000-0000-0000-000000059ea3', 'Stranger 2', 'sibling', 'pending');
insert into family_insights(family_id, trigger, data) values ('00000000-0000-0000-0000-000000059ef1', 'manual', '{"headline": "kept"}');
do $$ begin
  assert delete_account_membership('00000000-0000-0000-0000-000000059eb2') = 'member', 'the pending request is withdrawn';
  assert admin_remove_member('00000000-0000-0000-0000-000000059eb3') = 'removed', 'the pending member is removed';
  assert not exists (select 1 from family_members where id in ('00000000-0000-0000-0000-000000059eb2', '00000000-0000-0000-0000-000000059eb3')), 'both gone';
  assert (select count(*) = 1 from family_insights where family_id = '00000000-0000-0000-0000-000000059ef1'), 'the family''s insights stay';
  assert not has_function_privilege('authenticated', 'public.clear_family_insights(uuid)', 'execute'), 'not for signed-in users';
  assert has_function_privilege('service_role', 'public.clear_family_insights(uuid)', 'execute'), 'service role';
end $$;

-- 59p) After a member's account goes, an insight from a read that started before (created_at earlier than the clear)
--      is refused ('insights_cleared'); one read since is stored; other families are untouched; the stamp isn't
--      the app's to read or write.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-000000059fa1'), ('00000000-0000-0000-0000-000000059fa2');
insert into families(id, name) values ('00000000-0000-0000-0000-000000059ff1', 'In flight 59p'), ('00000000-0000-0000-0000-000000059ff2', 'Other 59p');
update families set insights_enabled = true where id in ('00000000-0000-0000-0000-000000059ff1', '00000000-0000-0000-0000-000000059ff2');  -- readings are stored only while insights are on (60n)
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-000000059fb1', '00000000-0000-0000-0000-000000059ff1', '00000000-0000-0000-0000-000000059fa1', 'Pa', 'parent', 'active'),
  ('00000000-0000-0000-0000-000000059fb2', '00000000-0000-0000-0000-000000059ff1', '00000000-0000-0000-0000-000000059fa2', 'Sib', 'sibling', 'active');
do $$ declare ok boolean := false; begin
  assert delete_account_membership('00000000-0000-0000-0000-000000059fb2') = 'member', 'Sib''s account goes';
  assert (select cleared_at > now() and cleared_at <= clock_timestamp() from family_insights_cleared
          where family_id = '00000000-0000-0000-0000-000000059ff1'), 'stamped with the clock at the end of the clear (59t)';
  -- The run that started a minute ago, before the clear, finishes now: refused.
  begin
    insert into family_insights(family_id, trigger, data, created_at)
      values ('00000000-0000-0000-0000-000000059ff1', 'daily', '{"window": {"signals": [{"quote": "Sib''s words"}]}}', now() - interval '1 minute');
  exception when others then ok := sqlerrm = 'insights_cleared' and sqlstate = '23514';
  end;
  assert ok, 'an insight read before the clear is refused';
  -- A run whose read started when this transaction did, before the clear finished, is refused too (59t).
  ok := false;
  begin
    insert into family_insights(family_id, trigger, data) values ('00000000-0000-0000-0000-000000059ff1', 'daily', '{}');
  exception when others then ok := sqlerrm = 'insights_cleared';
  end;
  assert ok, 'a read that started while the clear was under way is refused';
  -- A run that starts after it is stored; another family's older read is too.
  insert into family_insights(family_id, trigger, data, created_at) values ('00000000-0000-0000-0000-000000059ff1', 'daily', '{}', clock_timestamp());
  insert into family_insights(family_id, trigger, data, created_at) values ('00000000-0000-0000-0000-000000059ff2', 'daily', '{}', now() - interval '1 minute');
  assert (select count(*) = 1 from family_insights where family_id = '00000000-0000-0000-0000-000000059ff1'), 'the new read is stored';
  assert (select count(*) = 1 from family_insights where family_id = '00000000-0000-0000-0000-000000059ff2'), 'another family is untouched';
  assert not has_table_privilege('authenticated', 'public.family_insights_cleared', 'select')
     and not has_table_privilege('authenticated', 'public.family_insights_cleared', 'insert')
     and not has_table_privilege('anon', 'public.family_insights_cleared', 'select'), 'not the app''s';
end $$;

-- 59q) The 59k backfill (outreach created_at from sent_at, run once when the column is added) takes now() for a
--      sent_at in the future (a phone clock ahead), and sent_at otherwise. Re-run here on a table without the column.
reset role;
drop trigger stamp_outreach_created on public.outreach_messages;
alter table public.outreach_messages drop column created_at;
insert into auth.users(id) values ('00000000-0000-0000-0000-00000005a0a1');
insert into families(id, name) values ('00000000-0000-0000-0000-00000005a0f1', 'Backfill 59q');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-00000005a0b1', '00000000-0000-0000-0000-00000005a0f1', '00000000-0000-0000-0000-00000005a0a1', 'Pa', 'parent', 'active');
insert into outreach_messages(id, family_id, member_id, body, sent_at) values
  ('00000000-0000-0000-0000-00000005a0e1', '00000000-0000-0000-0000-00000005a0f1', '00000000-0000-0000-0000-00000005a0b1', 'ahead', now() + interval '400 days'),
  ('00000000-0000-0000-0000-00000005a0e2', '00000000-0000-0000-0000-00000005a0f1', '00000000-0000-0000-0000-00000005a0b1', 'past', now() - interval '3 days');
\ir ../../migrations/20261101000000_whole_app_audit.sql
reset role;
do $$ begin
  assert (select created_at = now() and sent_at > now() from outreach_messages where id = '00000000-0000-0000-0000-00000005a0e1'), 'a future sent_at backfills as now';
  assert (select created_at = sent_at from outreach_messages where id = '00000000-0000-0000-0000-00000005a0e2'), 'a past one keeps its sent_at';
  assert not exists (select 1 from outreach_messages where created_at > now()), 'none in the future';
  assert exists (select 1 from pg_trigger where tgname = 'stamp_outreach_created' and tgrelid = 'public.outreach_messages'::regclass), 'the trigger is back';
end $$;

-- 59r) register_lab_kit retried for the same family, member and lab returns the existing kit's id; the same code at
--      that lab for another member or another family still answers 'kit already registered'.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-00000005b0a1'), ('00000000-0000-0000-0000-00000005b0a2');
insert into families(id, name) values ('00000000-0000-0000-0000-00000005b0f1', 'Kits 59r'), ('00000000-0000-0000-0000-00000005b0f2', 'Other 59r');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-00000005b0b1', '00000000-0000-0000-0000-00000005b0f1', '00000000-0000-0000-0000-00000005b0a1', 'Mom', 'parent', 'active'),
  ('00000000-0000-0000-0000-00000005b0b2', '00000000-0000-0000-0000-00000005b0f1', null, 'Son', 'recovery', 'active'),
  ('00000000-0000-0000-0000-00000005b0b3', '00000000-0000-0000-0000-00000005b0f2', '00000000-0000-0000-0000-00000005b0a2', 'Q', 'parent', 'active');
insert into lab_partners(id, name, slug, key_hash, active) values
  ('00000000-0000-0000-0000-00000005b0c1', 'Lab 59r', 'lab-59r', 'x', true);
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000005b0a1';
do $$ declare k1 uuid; k2 uuid; ok boolean; begin
  k1 := register_lab_kit('00000000-0000-0000-0000-00000005b0f1', '00000000-0000-0000-0000-00000005b0b2', '00000000-0000-0000-0000-00000005b0c1', 'KIT-59R');
  k2 := register_lab_kit('00000000-0000-0000-0000-00000005b0f1', '00000000-0000-0000-0000-00000005b0b2', '00000000-0000-0000-0000-00000005b0c1', ' kit-59r ');
  assert k1 is not null and k2 = k1, 'a retry returns the same kit';
  ok := false;
  begin
    perform register_lab_kit('00000000-0000-0000-0000-00000005b0f1', '00000000-0000-0000-0000-00000005b0b1', '00000000-0000-0000-0000-00000005b0c1', 'KIT-59R');
  exception when others then ok := sqlerrm = 'kit already registered';
  end;
  assert ok, 'the same code for another member: already registered';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000005b0a2', true);
  ok := false;
  begin
    perform register_lab_kit('00000000-0000-0000-0000-00000005b0f2', '00000000-0000-0000-0000-00000005b0b3', '00000000-0000-0000-0000-00000005b0c1', 'KIT-59R');
  exception when others then ok := sqlerrm = 'kit already registered';
  end;
  assert ok, 'the same code in another family: already registered';
end $$;
reset role;
do $$ begin
  assert (select count(*) = 1 from lab_kits where kit_code = 'KIT-59R'), 'one kit';
end $$;

-- 59s) A member the family removed (remove_member), whose words an insight then quotes, removed later in the admin
--      portal: their chat goes and so do the family's insights. (Placeholders: see 59x.)
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-00000005c0a1'), ('00000000-0000-0000-0000-00000005c0a2');
insert into families(id, name) values ('00000000-0000-0000-0000-00000005c0f1', 'Left 59s');
update families set insights_enabled = true where id in ('00000000-0000-0000-0000-00000005c0f1');  -- readings are stored only while insights are on (60n)
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-00000005c0b1', '00000000-0000-0000-0000-00000005c0f1', '00000000-0000-0000-0000-00000005c0a1', 'Pa', 'parent', 'active'),
  ('00000000-0000-0000-0000-00000005c0b2', '00000000-0000-0000-0000-00000005c0f1', '00000000-0000-0000-0000-00000005c0a2', 'Sib', 'sibling', 'active'),
  ('00000000-0000-0000-0000-00000005c0b3', '00000000-0000-0000-0000-00000005c0f1', null, 'Grandma', 'grandparent', 'active');
insert into chat_messages(family_id, member_id, text) values ('00000000-0000-0000-0000-00000005c0f1', '00000000-0000-0000-0000-00000005c0b2', 'Sib''s words');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000005c0a1';
select remove_member('00000000-0000-0000-0000-00000005c0b2');
select set_config('familybridge.removing', '', true);
reset role;
insert into family_insights(family_id, trigger, data, created_at)
  values ('00000000-0000-0000-0000-00000005c0f1', 'daily', '{"window": {"signals": [{"quote": "Sib''s words"}]}}', clock_timestamp());
do $$ begin
  assert (select left_at is not null and user_id is null and status = 'active' from family_members
          where id = '00000000-0000-0000-0000-00000005c0b2'), 'Sib was removed by the family';
  assert admin_remove_member('00000000-0000-0000-0000-00000005c0b2') = 'removed', 'and now in the admin portal';
  assert not exists (select 1 from chat_messages where member_id = '00000000-0000-0000-0000-00000005c0b2'), 'their chat goes';
  assert not exists (select 1 from family_insights where family_id = '00000000-0000-0000-0000-00000005c0f1'), 'and the insight quoting them';
end $$;

-- 59t) The insert check waits for a clear in progress: it takes a share lock on the family row, which a clear holds
--      for update. (Here, in one transaction: the check's lock is taken and the clear's stamp is the clock after it.)
do $$ begin
  assert (select pg_get_functiondef('public.guard_insight_after_clear()'::regprocedure) like '%from families where id = new.family_id for share%'),
    'the check takes the family row''s share lock first';
  assert (select pg_get_functiondef('public.clear_family_insights(uuid)'::regprocedure) like '%clock_timestamp()%'), 'the stamp is the clock';
end $$;

-- 59u) crisis_cycle's calendar month is the UTC month whatever the session's time zone.
reset role;
insert into families(id, name) values ('00000000-0000-0000-0000-00000005d0f1', 'Cycle 59u');
do $$ declare z text; s timestamptz; e timestamptz;
  want_s timestamptz := date_trunc('month', now() at time zone 'UTC') at time zone 'UTC';
  want_e timestamptz := (date_trunc('month', now() at time zone 'UTC') + interval '1 month') at time zone 'UTC';
begin
  foreach z in array array['Etc/GMT+12', 'Etc/GMT-14', 'America/Los_Angeles', 'UTC'] loop
    perform set_config('timezone', z, true);
    select cycle_start, cycle_end into s, e from crisis_cycle('00000000-0000-0000-0000-00000005d0f1');
    assert s = want_s and e = want_e, 'the UTC month in ' || z || ': ' || s || ' to ' || e;
  end loop;
  perform set_config('timezone', 'UTC', true);
end $$;
reset timezone;

-- 59v) family_change_events.id is a random uuid, not a counter shared by every family; a delete still writes its cue.
do $$ begin
  assert (select data_type from information_schema.columns where table_schema = 'public' and table_name = 'family_change_events' and column_name = 'id') = 'uuid',
    'family_change_events.id is a uuid, not an app-wide counter';
  assert (select is_identity from information_schema.columns where table_schema = 'public' and table_name = 'family_change_events' and column_name = 'id') = 'NO'
    and pg_get_expr((select adbin from pg_attrdef where adrelid = 'family_change_events'::regclass and adnum = (select attnum from pg_attribute where attrelid = 'family_change_events'::regclass and attname = 'id')), 'family_change_events'::regclass) = 'gen_random_uuid()',
    'its default is gen_random_uuid()';
  assert exists (select 1 from pg_constraint where conrelid = 'family_change_events'::regclass and contype = 'p'
                 and conkey = array[(select attnum from pg_attribute where attrelid = 'family_change_events'::regclass and attname = 'id')]),
    'id is still the primary key';
  assert exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'family_change_events'),
    'still published for realtime';
end $$;
insert into families(id, name) values ('00000000-0000-0000-0000-00000005e0f1', 'Events 59v');
truncate family_change_events;
insert into family_change_events(family_id, at) values ('00000000-0000-0000-0000-00000005e0f1', now() - interval '2 hours');
insert into family_members(id, family_id, name, role, status) values ('00000000-0000-0000-0000-00000005eb01', '00000000-0000-0000-0000-00000005e0f1', 'R', 'recovery', 'active');
insert into check_ins(family_id, member_id, day, mood, stress) values ('00000000-0000-0000-0000-00000005e0f1', '00000000-0000-0000-0000-00000005eb01', current_date, 3, 3);
delete from check_ins where family_id = '00000000-0000-0000-0000-00000005e0f1';
do $$ begin
  assert (select count(*) from family_change_events where family_id = '00000000-0000-0000-0000-00000005e0f1') = 1
    and not exists (select 1 from family_change_events where family_id = '00000000-0000-0000-0000-00000005e0f1' and at < now() - interval '1 hour'),
    'a delete still writes one cue and clears the old one';
end $$;

-- 59w/59x) Admin removal clears insights for every active member, whatever of theirs the member delete removes (an
--      insight may quote any of it); only a pending member keeps them. delete_account_membership clears the same way.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-00000005f0a1'), ('00000000-0000-0000-0000-00000005f0a2'),
  ('00000000-0000-0000-0000-00000005f0a3'), ('00000000-0000-0000-0000-00000005f0a4'), ('00000000-0000-0000-0000-00000005f0a5'),
  ('00000000-0000-0000-0000-00000005f0a6');
insert into families(id, name) values ('00000000-0000-0000-0000-00000005f0f1', 'Quotes 59x');
update families set insights_enabled = true where id in ('00000000-0000-0000-0000-00000005f0f1');  -- readings are stored only while insights are on (60n)
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-00000005f0b1', '00000000-0000-0000-0000-00000005f0f1', '00000000-0000-0000-0000-00000005f0a1', 'Pa', 'parent', 'active'),
  ('00000000-0000-0000-0000-00000005f0b2', '00000000-0000-0000-0000-00000005f0f1', '00000000-0000-0000-0000-00000005f0a2', 'Sib', 'sibling', 'active'),
  ('00000000-0000-0000-0000-00000005f0b3', '00000000-0000-0000-0000-00000005f0f1', null, 'Grandma', 'grandparent', 'active'),
  ('00000000-0000-0000-0000-00000005f0b4', '00000000-0000-0000-0000-00000005f0f1', '00000000-0000-0000-0000-00000005f0a3', 'New', 'sibling', 'pending'),
  ('00000000-0000-0000-0000-00000005f0b5', '00000000-0000-0000-0000-00000005f0f1', '00000000-0000-0000-0000-00000005f0a4', 'Aunt', 'sibling', 'active'),
  ('00000000-0000-0000-0000-00000005f0b6', '00000000-0000-0000-0000-00000005f0f1', '00000000-0000-0000-0000-00000005f0a5', 'Uncle', 'sibling', 'active'),
  ('00000000-0000-0000-0000-00000005f0b7', '00000000-0000-0000-0000-00000005f0f1', '00000000-0000-0000-0000-00000005f0a6', 'Cousin', 'sibling', 'active');
set local role authenticated;
-- Sib's only words: a check-in note. Aunt's only words: a pause notice (posted_by, no member_id).
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000005f0a2';
insert into check_ins(family_id, member_id, day, mood, stress, note) values ('00000000-0000-0000-0000-00000005f0f1', '00000000-0000-0000-0000-00000005f0b2', current_date, 2, 8, 'Sib private note');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000005f0a4';
insert into chat_messages(family_id, kind, text) values ('00000000-0000-0000-0000-00000005f0f1', 'pause', 'Aunt asked for a pause');
-- Uncle's only words: a check-in note. Cousin's only words: a pause notice. (For delete_account_membership.)
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000005f0a5';
insert into check_ins(family_id, member_id, day, mood, stress, note) values ('00000000-0000-0000-0000-00000005f0f1', '00000000-0000-0000-0000-00000005f0b6', current_date, 3, 6, 'Uncle note');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000005f0a6';
insert into chat_messages(family_id, kind, text) values ('00000000-0000-0000-0000-00000005f0f1', 'pause', 'Cousin asked for a pause');
-- Pa logs a check-in for the placeholder, Grandma; then the family removes Sib and Aunt.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000005f0a1';
insert into check_ins(family_id, member_id, day, mood, stress, note) values ('00000000-0000-0000-0000-00000005f0f1', '00000000-0000-0000-0000-00000005f0b3', current_date, 3, 5, 'Grandma said X');
select remove_member('00000000-0000-0000-0000-00000005f0b2');
select set_config('familybridge.removing', '', true);
select remove_member('00000000-0000-0000-0000-00000005f0b5');
select set_config('familybridge.removing', '', true);
reset role;
create temp table q59x(who text primary key, quote text);
insert into q59x values ('pending', 'nothing'), ('sib', 'Sib private note'), ('aunt', 'Aunt asked for a pause'),
  ('grandma', 'Grandma said X'), ('uncle', 'Uncle note'), ('cousin', 'Cousin asked for a pause');
create function pg_temp.quote59x(w text) returns void language sql as $f$
  insert into family_insights(family_id, trigger, data, created_at)
  select '00000000-0000-0000-0000-00000005f0f1', 'daily', jsonb_build_object('window', jsonb_build_object('signals', jsonb_build_array(jsonb_build_object('quote', quote)))), clock_timestamp()
  from q59x where who = w;
$f$;
do $$ begin
  assert (select left_at is not null and user_id is null and status = 'active' from family_members
          where id = '00000000-0000-0000-0000-00000005f0b2'), 'Sib was removed by the family';
  assert exists (select 1 from chat_messages where posted_by = '00000000-0000-0000-0000-00000005f0b5' and member_id is null), 'Aunt''s pause notice stays after the family removed Aunt';
  -- A pending member never had anything in the family: keeps.
  perform pg_temp.quote59x('pending');
  assert admin_remove_member('00000000-0000-0000-0000-00000005f0b4') = 'removed', 'pending member removed';
  assert (select count(*) = 1 from family_insights where family_id = '00000000-0000-0000-0000-00000005f0f1'), 'a pending member keeps the insights';
  delete from family_insights where family_id = '00000000-0000-0000-0000-00000005f0f1';
  -- A former account whose only words were a check-in note: clears.
  perform pg_temp.quote59x('sib');
  assert admin_remove_member('00000000-0000-0000-0000-00000005f0b2') = 'removed', 'former account removed';
  assert not exists (select 1 from check_ins where member_id = '00000000-0000-0000-0000-00000005f0b2'), 'their check-in goes';
  assert not exists (select 1 from family_insights where family_id = '00000000-0000-0000-0000-00000005f0f1'), 'a former account with only a check-in note clears';
  -- A former account whose only words were a pause notice: clears.
  perform pg_temp.quote59x('aunt');
  assert admin_remove_member('00000000-0000-0000-0000-00000005f0b5') = 'removed', 'pause-only poster removed';
  assert not exists (select 1 from chat_messages where posted_by = '00000000-0000-0000-0000-00000005f0b5'), 'their pause notice goes';
  assert not exists (select 1 from family_insights where family_id = '00000000-0000-0000-0000-00000005f0f1'), 'a pause-only poster clears';
  -- A placeholder with a check-in another member logged for them: clears.
  perform pg_temp.quote59x('grandma');
  assert admin_remove_member('00000000-0000-0000-0000-00000005f0b3') = 'removed', 'placeholder removed';
  assert not exists (select 1 from check_ins where member_id = '00000000-0000-0000-0000-00000005f0b3'), 'the logged check-in goes';
  assert not exists (select 1 from family_insights where family_id = '00000000-0000-0000-0000-00000005f0f1'), 'a placeholder with a logged check-in clears';
  -- delete_account_membership: a member whose only words are a check-in note, or a pause notice, clears too.
  perform pg_temp.quote59x('uncle');
  assert delete_account_membership('00000000-0000-0000-0000-00000005f0b6') = 'member', 'Uncle leaves';
  assert not exists (select 1 from family_insights where family_id = '00000000-0000-0000-0000-00000005f0f1'), 'leaving with only a check-in note clears';
  perform pg_temp.quote59x('cousin');
  assert delete_account_membership('00000000-0000-0000-0000-00000005f0b7') = 'member', 'Cousin leaves';
  assert not exists (select 1 from chat_messages where posted_by = '00000000-0000-0000-0000-00000005f0b7'), 'their pause notice goes';
  assert not exists (select 1 from family_insights where family_id = '00000000-0000-0000-0000-00000005f0f1'), 'leaving with only a pause notice clears';
end $$;

-- 59y) Disconnecting during an SOS ends the session there and then; a new SOS is a new session (a credit, since the
--      included one was used this cycle), and crisis-close's window for the first holds only its own messages.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000600a1');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000600f1', 'SOS 59y');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000600b1', '00000000-0000-0000-0000-0000000600f1', '00000000-0000-0000-0000-0000000600a1', 'Mom', 'parent', 'active');
insert into family_subscriptions(family_id, active_until, period_start) values ('00000000-0000-0000-0000-0000000600f1', now() + interval '20 days', now() - interval '10 days');
insert into crisis_credits(family_id, source) values ('00000000-0000-0000-0000-0000000600f1', 'admin');
create temp table sos59y as select (select id from organizations where is_crisis_line order by created_at limit 1) as org, null::uuid as link1, null::uuid as link2;
grant all on sos59y to authenticated;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000600a1';
update sos59y set link1 = start_crisis_session('00000000-0000-0000-0000-0000000600f1');
insert into care_messages(family_id, org_id, sender_member_id, text)
  select '00000000-0000-0000-0000-0000000600f1', org, '00000000-0000-0000-0000-0000000600b1', 'first session' from sos59y;
select revoke_link(link1) from sos59y;
reset role;
do $$ begin
  assert (select status = 'revoked' and ended_by = 'family' from family_links where id = (select link1 from sos59y)), 'the crisis link is disconnected';
  assert (select ends_at = now() and source = 'included' from crisis_sessions where family_id = '00000000-0000-0000-0000-0000000600f1'),
    'and its session ends there and then';
end $$;
-- The first session (and its message) really started two hours ago; its end stays the disconnect.
update crisis_sessions set started_at = started_at - interval '2 hours' where family_id = '00000000-0000-0000-0000-0000000600f1';
update care_messages set at = at - interval '2 hours' where family_id = '00000000-0000-0000-0000-0000000600f1';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000600a1';
update sos59y set link2 = start_crisis_session('00000000-0000-0000-0000-0000000600f1');
insert into care_messages(family_id, org_id, sender_member_id, text)
  select '00000000-0000-0000-0000-0000000600f1', org, '00000000-0000-0000-0000-0000000600b1', 'second session' from sos59y;
reset role;
do $$ begin
  assert (select link2 = link1 from sos59y), 'the new SOS takes over the same link row';
  assert (select count(*) = 2 from crisis_sessions where family_id = '00000000-0000-0000-0000-0000000600f1'), 'a new session';
  assert (select source = 'purchased' and credit_id is not null and ends_at = now() + interval '24 hours' from crisis_sessions
          where family_id = '00000000-0000-0000-0000-0000000600f1' and started_at = now()),
    'it spends the credit (the included SOS was used this cycle) and runs 24 hours';
  assert (select count(*) = 1 from crisis_credits where family_id = '00000000-0000-0000-0000-0000000600f1' and used_at is not null), 'one credit used';
  -- crisis-close: ended sessions not yet reported (ends_at before its clock), each with the messages in its window.
  assert (select array_agg(s.source) from crisis_sessions s where s.family_id = '00000000-0000-0000-0000-0000000600f1'
          and s.ends_at < clock_timestamp() and s.reported_at is null) = array['included'], 'crisis-close picks up the ended session only';
  assert (select string_agg(m.text, ' | ' order by m.at) from crisis_sessions s join care_messages m on m.family_id = s.family_id
          and m.org_id = (select org from sos59y) and m.at >= s.started_at and m.at < s.ends_at
          where s.family_id = '00000000-0000-0000-0000-0000000600f1' and s.source = 'included') = 'first session',
    'its report holds its own messages, not the next session''s';
end $$;

-- 59z) A family member's message over a live crisis link gets through the respect filter even when the practice
--      stops being the crisis line mid-session; once that link isn't a live crisis one, the filter applies again.
reset role;
update organizations set is_crisis_line = false where id = (select org from sos59y);
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000600a1';
insert into care_messages(family_id, org_id, sender_member_id, text)
  select '00000000-0000-0000-0000-0000000600f1', org, '00000000-0000-0000-0000-0000000600b1', 'He screamed "fuck you, I will end you" and left' from sos59y;
reset role;
do $$ begin
  assert exists (select 1 from care_messages where family_id = '00000000-0000-0000-0000-0000000600f1' and text like 'He screamed%'),
    'a quote of danger still gets through in an open crisis conversation after the flag change';
end $$;
-- The link becomes ongoing care (same row): the filter applies to a non-urgent message, not to an urgent one.
update family_links set kind = 'ongoing', expires_at = null where id = (select link1 from sos59y);
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000600a1';
do $$ begin
  begin
    insert into care_messages(family_id, org_id, sender_member_id, text)
      select '00000000-0000-0000-0000-0000000600f1', org, '00000000-0000-0000-0000-0000000600b1', 'fuck you' from sos59y;
    assert false, 'ongoing care goes through the filter';
  exception when raise_exception then assert sqlerrm = 'blocked by the family respect filter', sqlerrm;
  end;
  insert into care_messages(family_id, org_id, sender_member_id, text, urgent)
    select '00000000-0000-0000-0000-0000000600f1', org, '00000000-0000-0000-0000-0000000600b1', 'He said "fuck you" again', true from sos59y;
end $$;
reset role;
update organizations set is_crisis_line = true where id = (select org from sos59y);

-- 60a/60c) An SOS whose link became ongoing care (an accepted invite) and was then disconnected: the disconnect ends
--      the session (60c). A session still left open (as before 60c) is ended by the next SOS (60a), which opens only
--      the new one; crisis-close's selection and window stay right.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000601a1'), ('00000000-0000-0000-0000-0000000601a2');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000601f1', 'SOS 60a');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000601b1', '00000000-0000-0000-0000-0000000601f1', '00000000-0000-0000-0000-0000000601a1', 'Mom', 'parent', 'active');
insert into family_subscriptions(family_id, active_until, period_start) values ('00000000-0000-0000-0000-0000000601f1', now() + interval '20 days', now() - interval '10 days');
insert into crisis_credits(family_id, source) values ('00000000-0000-0000-0000-0000000601f1', 'admin');
create temp table sos60a as select (select id from organizations where is_crisis_line order by created_at limit 1) as org, null::uuid as link1, null::uuid as h, null::uuid as link2;
grant all on sos60a to authenticated;
insert into org_staff(id, org_id, user_id, name, role, status)
  select '00000000-0000-0000-0000-0000000601d1', org, '00000000-0000-0000-0000-0000000601a2', 'Lead', 'owner', 'active' from sos60a;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000601a1';
update sos60a set link1 = start_crisis_session('00000000-0000-0000-0000-0000000601f1');
insert into care_messages(family_id, org_id, sender_member_id, text)
  select '00000000-0000-0000-0000-0000000601f1', org, '00000000-0000-0000-0000-0000000601b1', 'first session' from sos60a;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000601a2';
update sos60a set h = invite_to_practice('00000000-0000-0000-0000-0000000601f1', org, 'join us');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000601a1';
select decide_handoff(h, true, null) from sos60a;
select revoke_link(link1) from sos60a;
reset role;
do $$ begin
  assert (select kind = 'ongoing' and status = 'revoked' from family_links where id = (select link1 from sos60a)), 'ongoing care, then disconnected';
  assert (select ends_at = now() from crisis_sessions where family_id = '00000000-0000-0000-0000-0000000601f1'),
    'the disconnect ends the session there and then (60c)';
end $$;
-- The first session (and its message) really started two hours ago; and, as one the disconnect left open before 60c,
-- it is still marked open.
update crisis_sessions set started_at = started_at - interval '2 hours', ends_at = now() + interval '22 hours'
 where family_id = '00000000-0000-0000-0000-0000000601f1';
update care_messages set at = at - interval '2 hours' where family_id = '00000000-0000-0000-0000-0000000601f1';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000601a1';
update sos60a set link2 = start_crisis_session('00000000-0000-0000-0000-0000000601f1');
insert into care_messages(family_id, org_id, sender_member_id, text)
  select '00000000-0000-0000-0000-0000000601f1', org, '00000000-0000-0000-0000-0000000601b1', 'second session' from sos60a;
-- While that SOS is live, asking again returns the live link and ends nothing.
do $$ begin
  assert start_crisis_session('00000000-0000-0000-0000-0000000601f1') = (select link2 from sos60a), 'a live SOS is returned';
end $$;
reset role;
do $$ begin
  assert (select link2 = link1 from sos60a), 'the new SOS takes over the same link row';
  assert (select count(*) = 2 from crisis_sessions where family_id = '00000000-0000-0000-0000-0000000601f1'), 'two sessions, not three';
  assert (select ends_at = now() from crisis_sessions where family_id = '00000000-0000-0000-0000-0000000601f1' and source = 'included'),
    'the first session ended when the new one started';
  assert (select array_agg(source) from crisis_sessions where family_id = '00000000-0000-0000-0000-0000000601f1' and ends_at > now()) = array['purchased'],
    'only the new session is open';
  assert (select credit_id is not null and ends_at = now() + interval '24 hours' from crisis_sessions
          where family_id = '00000000-0000-0000-0000-0000000601f1' and source = 'purchased'), 'it spends the credit and runs 24 hours';
  assert (select count(*) = 1 from crisis_credits where family_id = '00000000-0000-0000-0000-0000000601f1' and used_at is not null), 'one credit used';
  assert (select array_agg(s.source) from crisis_sessions s where s.family_id = '00000000-0000-0000-0000-0000000601f1'
          and s.ends_at < clock_timestamp() and s.reported_at is null) = array['included'], 'crisis-close picks up the ended session only';
  assert (select string_agg(m.text, ' | ' order by m.at) from crisis_sessions s join care_messages m on m.family_id = s.family_id
          and m.org_id = (select org from sos60a) and m.at >= s.started_at and m.at < s.ends_at
          where s.family_id = '00000000-0000-0000-0000-0000000601f1' and s.source = 'included') = 'first session',
    'its report holds its own messages, not the next session''s';
end $$;

-- 60b) set_link_guidance: a lead removed from the practice (on another device) is refused, with nothing written; a
--      current staff member is set; a null lead keeps the lead; a guidance-only call ignores p_lead.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000602a1'), ('00000000-0000-0000-0000-0000000602a2'),
  ('00000000-0000-0000-0000-0000000602a3'), ('00000000-0000-0000-0000-0000000602a4');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000602f1', 'Lead 60b');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000602b1', '00000000-0000-0000-0000-0000000602f1', '00000000-0000-0000-0000-0000000602a1', 'Mom', 'parent', 'active');
insert into organizations(id, name, kind, connect_code, staff_code) values
  ('00000000-0000-0000-0000-0000000602c1', 'Practice 602', 'interventionist', 'C602C0DE', 'S602C0DE');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000602d1', '00000000-0000-0000-0000-0000000602c1', '00000000-0000-0000-0000-0000000602a2', 'Ann', 'owner', 'active'),
  ('00000000-0000-0000-0000-0000000602d2', '00000000-0000-0000-0000-0000000602c1', '00000000-0000-0000-0000-0000000602a3', 'Ben', 'staff', 'active'),
  ('00000000-0000-0000-0000-0000000602d3', '00000000-0000-0000-0000-0000000602c1', '00000000-0000-0000-0000-0000000602a4', 'Cy', 'staff', 'active');
insert into family_links(id, family_id, org_id, status, kind, scopes, guidance, lead_staff_id) values
  ('00000000-0000-0000-0000-0000000602e1', '00000000-0000-0000-0000-0000000602f1', '00000000-0000-0000-0000-0000000602c1', 'active', 'ongoing', '{"chat":true}', 'Start', '00000000-0000-0000-0000-0000000602d1');
-- Cy is removed from the team.
delete from org_staff where id = '00000000-0000-0000-0000-0000000602d3';
set local role authenticated;
do $$ declare L uuid := '00000000-0000-0000-0000-0000000602e1'; ok boolean; g text; ld uuid; f text[]; begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000602a2', true);
  -- A removed staff member as lead: refused, whether 'lead' is named or both are written; nothing changes.
  foreach f slice 1 in array array[array['lead', 'lead'], array['lead', 'guidance']] loop
    ok := false;
    begin
      perform set_link_guidance(L, 'Changed', '00000000-0000-0000-0000-0000000602d3', f);
    exception when others then ok := sqlerrm = 'staff not on this team' and sqlstate = 'P0002';
    end;
    assert ok, 'a removed staff member as lead is refused: ' || array_to_string(f, ',');
  end loop;
  ok := false;
  begin
    perform set_link_guidance(L, 'Changed', '00000000-0000-0000-0000-0000000602d3');
  exception when others then ok := sqlerrm = 'staff not on this team';
  end;
  assert ok, 'and without p_fields';
  select guidance, lead_staff_id into g, ld from family_links where id = L;
  assert g = 'Start' and ld = '00000000-0000-0000-0000-0000000602d1', 'nothing written';
  -- A current staff member: set.
  perform set_link_guidance(L, '', '00000000-0000-0000-0000-0000000602d2', array['lead']);
  select guidance, lead_staff_id into g, ld from family_links where id = L;
  assert g = 'Start' and ld = '00000000-0000-0000-0000-0000000602d2', 'a current staff member is set as lead';
  -- A null lead keeps the lead (as before).
  perform set_link_guidance(L, '', null, array['lead']);
  select lead_staff_id into ld from family_links where id = L;
  assert ld = '00000000-0000-0000-0000-0000000602d2', 'a null lead keeps the lead';
  -- Guidance only: p_lead is not looked at, even a removed one.
  perform set_link_guidance(L, 'Guidance only', '00000000-0000-0000-0000-0000000602d3', array['guidance']);
  select guidance, lead_staff_id into g, ld from family_links where id = L;
  assert g = 'Guidance only' and ld = '00000000-0000-0000-0000-0000000602d2', 'a guidance-only call is unaffected';
end $$;
reset role;
do $$ begin
  assert (select count(*) = 1 from pg_proc where proname = 'set_link_guidance' and pronamespace = 'public'::regnamespace), 'still one set_link_guidance';
end $$;

-- 60c) The practice completes care on a link that became ongoing during an SOS: the session ends there and then, and
--      crisis-close picks it up. Completing care on a link with no open session ends nothing else.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000603a1'), ('00000000-0000-0000-0000-0000000603a2');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000603f1', 'SOS 60c');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000603b1', '00000000-0000-0000-0000-0000000603f1', '00000000-0000-0000-0000-0000000603a1', 'Mom', 'parent', 'active');
insert into crisis_credits(family_id, source) values ('00000000-0000-0000-0000-0000000603f1', 'admin');
create temp table sos60c as select (select id from organizations where is_crisis_line order by created_at limit 1) as org, null::uuid as link, null::uuid as h;
grant all on sos60c to authenticated;
insert into org_staff(id, org_id, user_id, name, role, status)
  select '00000000-0000-0000-0000-0000000603d1', org, '00000000-0000-0000-0000-0000000603a2', 'Lead', 'owner', 'active' from sos60c;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000603a1';
update sos60c set link = start_crisis_session('00000000-0000-0000-0000-0000000603f1');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000603a2';
update sos60c set h = invite_to_practice('00000000-0000-0000-0000-0000000603f1', org, 'join us');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000603a1';
select decide_handoff(h, true, null) from sos60c;
reset role;
do $$ begin
  assert (select kind = 'ongoing' and status = 'active' from family_links where id = (select link from sos60c)), 'the SOS link is now ongoing care';
  assert (select ends_at > now() from crisis_sessions where family_id = '00000000-0000-0000-0000-0000000603f1'), 'its session is open';
end $$;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000603a2';
select complete_care(link, 'All done') from sos60c;
reset role;
do $$ begin
  assert (select status = 'revoked' and ended_by = 'practice' and end_note = 'All done' from family_links where id = (select link from sos60c)),
    'care completed as before';
  assert (select ends_at = now() from crisis_sessions where family_id = '00000000-0000-0000-0000-0000000603f1'),
    'completing care ends the SOS session there and then';
  assert (select count(*) = 1 from crisis_sessions where family_id = '00000000-0000-0000-0000-0000000603f1'
          and ends_at < clock_timestamp() and reported_at is null), 'crisis-close picks it up';
end $$;

-- 60d) A handoff with end_my_care from a link that became ongoing during an SOS: accepting it ends the SOS session
--      there and then, and crisis-close picks it up.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000604a1'), ('00000000-0000-0000-0000-0000000604a2');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000604f1', 'SOS 60d');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000604b1', '00000000-0000-0000-0000-0000000604f1', '00000000-0000-0000-0000-0000000604a1', 'Mom', 'parent', 'active');
insert into crisis_credits(family_id, source) values ('00000000-0000-0000-0000-0000000604f1', 'admin');
insert into organizations(id, name, kind, connect_code, staff_code) values
  ('00000000-0000-0000-0000-0000000604c2', 'Next 604', 'interventionist', 'N604C0DE', 'S604C0DE');
create temp table sos60d as select (select id from organizations where is_crisis_line order by created_at limit 1) as org,
  null::uuid as link, null::uuid as h, null::uuid as h2, null::uuid as link2;
grant all on sos60d to authenticated;
insert into org_staff(id, org_id, user_id, name, role, status)
  select '00000000-0000-0000-0000-0000000604d1', org, '00000000-0000-0000-0000-0000000604a2', 'Lead', 'owner', 'active' from sos60d;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000604a1';
update sos60d set link = start_crisis_session('00000000-0000-0000-0000-0000000604f1');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000604a2';
update sos60d set h = invite_to_practice('00000000-0000-0000-0000-0000000604f1', org, 'join us');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000604a1';
select decide_handoff(h, true, null) from sos60d;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000604a2';
update sos60d set h2 = create_handoff('00000000-0000-0000-0000-0000000604f1', org, 'N604C0DE', 'over to you', false, false, true);
reset role;
do $$ begin
  assert (select kind = 'ongoing' and status = 'active' from family_links where id = (select link from sos60d)), 'the SOS link is now ongoing care';
  assert (select ends_at > now() from crisis_sessions where family_id = '00000000-0000-0000-0000-0000000604f1'), 'its session is open';
end $$;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000604a1';
update sos60d set link2 = decide_handoff(h2, true, null);
reset role;
do $$ begin
  assert (select status = 'revoked' and ended_by = 'handoff' from family_links where id = (select link from sos60d)), 'the handoff ends the sending link';
  assert (select org_id = '00000000-0000-0000-0000-0000000604c2' and status = 'active' and kind = 'ongoing' from family_links
          where id = (select link2 from sos60d)), 'and connects the next practice';
  assert (select ends_at = now() from crisis_sessions where family_id = '00000000-0000-0000-0000-0000000604f1'),
    'the handoff ends the SOS session there and then';
  assert (select count(*) = 1 from crisis_sessions where family_id = '00000000-0000-0000-0000-0000000604f1'
          and ends_at < clock_timestamp() and reported_at is null), 'crisis-close picks it up';
end $$;

-- 60e) set_link_guidance: a pending join request as lead is refused, with nothing written; active staff still set.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000605a1');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000605d1', '00000000-0000-0000-0000-0000000602c1', '00000000-0000-0000-0000-0000000605a1', 'Pending', 'staff', 'pending');
set local role authenticated;
do $$ declare L uuid := '00000000-0000-0000-0000-0000000602e1'; ok boolean := false; g text; ld uuid; g0 text; ld0 uuid; begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000602a2', true);
  select guidance, lead_staff_id into g0, ld0 from family_links where id = L;
  begin
    perform set_link_guidance(L, 'Pending pick', '00000000-0000-0000-0000-0000000605d1', array['lead', 'guidance']);
  exception when others then ok := sqlerrm = 'staff not on this team' and sqlstate = 'P0002';
  end;
  select guidance, lead_staff_id into g, ld from family_links where id = L;
  assert ok and g = g0 and ld = ld0, 'a pending join request as lead is refused and nothing is written';
  perform set_link_guidance(L, '', '00000000-0000-0000-0000-0000000602d1', array['lead']);
  select lead_staff_id into ld from family_links where id = L;
  assert ld = '00000000-0000-0000-0000-0000000602d1', 'active staff is still set as lead';
end $$;
reset role;

-- 60f) care_sessions: a session can't be credited to a pending join request, on insert or by changing staff_id; one
--      credited to active staff is saved, and stays editable after that staff member is set back to pending.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000606a1'), ('00000000-0000-0000-0000-0000000606a2'), ('00000000-0000-0000-0000-0000000606a3');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000606f1', 'Sessions 60f');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000606b1', '00000000-0000-0000-0000-0000000606f1', '00000000-0000-0000-0000-0000000606a3', 'Parent', 'parent', 'active');
insert into organizations(id, name, kind) values ('00000000-0000-0000-0000-0000000606c1', 'Org 606', 'interventionist');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000606d1', '00000000-0000-0000-0000-0000000606c1', '00000000-0000-0000-0000-0000000606a1', 'Active', 'owner', 'active'),
  ('00000000-0000-0000-0000-0000000606d2', '00000000-0000-0000-0000-0000000606c1', '00000000-0000-0000-0000-0000000606a2', 'Pending applicant', 'staff', 'pending');
insert into family_links(id, family_id, org_id, status, kind, scopes) values
  ('00000000-0000-0000-0000-0000000606e1', '00000000-0000-0000-0000-0000000606f1', '00000000-0000-0000-0000-0000000606c1', 'active', 'ongoing', '{}');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000606a1';
do $$ declare ok boolean := false; sid uuid; begin
  begin
    insert into care_sessions(family_id, org_id, staff_id, at)
    values ('00000000-0000-0000-0000-0000000606f1', '00000000-0000-0000-0000-0000000606c1', '00000000-0000-0000-0000-0000000606d2', now() + interval '1 day');
  exception when others then ok := sqlerrm = 'staff not on this team' and sqlstate = 'P0002';
  end;
  assert ok, 'a session credited to a pending join request is refused';
  assert not exists (select 1 from care_sessions where family_id = '00000000-0000-0000-0000-0000000606f1'), 'nothing saved';
  insert into care_sessions(family_id, org_id, staff_id, at)
  values ('00000000-0000-0000-0000-0000000606f1', '00000000-0000-0000-0000-0000000606c1', '00000000-0000-0000-0000-0000000606d1', now() + interval '1 day')
  returning id into sid;
  assert sid is not null, 'a session credited to active staff is saved';
end $$;
reset role;
update org_staff set status = 'pending' where id = '00000000-0000-0000-0000-0000000606d1';
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000606d3', '00000000-0000-0000-0000-0000000606c1', '00000000-0000-0000-0000-0000000606a3', 'Owner 2', 'owner', 'active');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000606a3';
do $$ declare ok boolean := false; n int; begin
  -- The credited staff member is now pending: another column can still be changed.
  update care_sessions set at = now() + interval '2 days' where family_id = '00000000-0000-0000-0000-0000000606f1';
  get diagnostics n = row_count;
  assert n = 1, 'a session whose staff is now pending stays editable';
  -- Saving the same staff_id again (a full-row save) is not a change.
  update care_sessions set staff_id = '00000000-0000-0000-0000-0000000606d1' where family_id = '00000000-0000-0000-0000-0000000606f1';
  -- Changing staff_id to a pending row is refused.
  begin
    update care_sessions set staff_id = '00000000-0000-0000-0000-0000000606d2' where family_id = '00000000-0000-0000-0000-0000000606f1';
  exception when others then ok := sqlerrm = 'staff not on this team' and sqlstate = 'P0002';
  end;
  assert ok, 'changing staff_id to a pending join request is refused';
  update care_sessions set staff_id = '00000000-0000-0000-0000-0000000606d3' where family_id = '00000000-0000-0000-0000-0000000606f1';
  assert (select staff_id = '00000000-0000-0000-0000-0000000606d3' and at = now() + interval '2 days' from care_sessions
          where family_id = '00000000-0000-0000-0000-0000000606f1'), 'changing it to active staff works';
  update care_sessions set staff_id = null where family_id = '00000000-0000-0000-0000-0000000606f1';
end $$;
reset role;

-- 60g) connect_org again for a practice the family is already a client of keeps their sharing; reconnecting a
--      revoked link takes the new scopes.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000607a1');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000607f1', 'Connect 60g');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000607b1', '00000000-0000-0000-0000-0000000607f1', '00000000-0000-0000-0000-0000000607a1', 'Mom', 'parent', 'active');
insert into organizations(id, name, kind, connect_code, staff_code) values
  ('00000000-0000-0000-0000-0000000607c1', 'Practice 607', 'interventionist', 'C607C0DE', 'S607C0DE'),
  ('00000000-0000-0000-0000-0000000607c2', 'Practice 607b', 'interventionist', 'C607C0D2', 'S607C0D2');
insert into family_links(id, family_id, org_id, status, kind, scopes, connected_by) values
  ('00000000-0000-0000-0000-0000000607e1', '00000000-0000-0000-0000-0000000607f1', '00000000-0000-0000-0000-0000000607c1', 'active', 'ongoing',
   '{"money":false,"meetings":true,"appointments":false,"meds":false,"tests":false,"plan":false,"checkins":false,"chat":true}', '00000000-0000-0000-0000-0000000607b1'),
  ('00000000-0000-0000-0000-0000000607e2', '00000000-0000-0000-0000-0000000607f1', '00000000-0000-0000-0000-0000000607c2', 'revoked', 'ongoing',
   '{"money":false,"meetings":false,"appointments":false,"meds":false,"tests":false,"plan":false,"checkins":false,"chat":false}', '00000000-0000-0000-0000-0000000607b1');
update family_links set revoked_at = now() - interval '1 day', ended_by = 'family' where id = '00000000-0000-0000-0000-0000000607e2';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000607a1';
do $$ declare full_ jsonb := '{"money":true,"meetings":true,"appointments":true,"meds":true,"tests":true,"plan":true,"checkins":true,"chat":true}'; begin
  assert connect_org('00000000-0000-0000-0000-0000000607f1', 'C607C0DE', full_) = '00000000-0000-0000-0000-0000000607e1', 'the same link';
  assert (select scopes = '{"money":false,"meetings":true,"appointments":false,"meds":false,"tests":false,"plan":false,"checkins":false,"chat":true}'::jsonb
          and status = 'active' and kind = 'ongoing' from family_links where id = '00000000-0000-0000-0000-0000000607e1'),
    'connecting again keeps what the family shares';
  assert connect_org('00000000-0000-0000-0000-0000000607f1', 'c607c0d2', full_) = '00000000-0000-0000-0000-0000000607e2', 'the revoked link';
  assert (select scopes = full_ and status = 'active' and revoked_at is null and ended_by is null from family_links
          where id = '00000000-0000-0000-0000-0000000607e2'), 'a revoked link reconnected takes the new scopes';
end $$;
reset role;

-- 60h/60j) Pending requests to one practice: create_handoff and invite_to_practice take the family lock (no key
--      update) before any check, and so does decide_handoff, then both practices (60k), then the request; accepting one request cancels every other pending request
--      to that practice (a duplicate from before the lock included), so a leftover can't be accepted later.
reset role;
do $$ begin
  assert (select pg_get_functiondef('public.create_handoff(uuid, uuid, text, text, boolean, boolean, boolean)'::regprocedure)
          like '%begin%from families where id = p_family for no key update;%is_org_staff%if exists (select 1 from care_handoffs%'),
    'create_handoff locks the family (no key update) before any check';
  assert (select pg_get_functiondef('public.invite_to_practice(uuid, uuid, text)'::regprocedure)
          like '%begin%from families where id = p_family for no key update;%is_org_staff%if exists (select 1 from care_handoffs%'), 'invite_to_practice too';
  assert (select pg_get_functiondef('public.decide_handoff(uuid, boolean, jsonb)'::regprocedure)
          like '%from families where id = fid for no key update;%from organizations where id in (tid, sid) order by id for update;%from care_handoffs where id = p_handoff for update%'),
    'decide_handoff: the family (no key update), then both practices in id order, then the request (60k)';
end $$;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000608a1'), ('00000000-0000-0000-0000-0000000608a2');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000608f1', 'Handoffs 60h');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000608b1', '00000000-0000-0000-0000-0000000608f1', '00000000-0000-0000-0000-0000000608a1', 'Mom', 'parent', 'active');
insert into organizations(id, name, kind, connect_code, staff_code) values
  ('00000000-0000-0000-0000-0000000608c1', 'From 608', 'interventionist', 'F608C0DE', 'S608C0DE'),
  ('00000000-0000-0000-0000-0000000608c2', 'To 608', 'interventionist', 'T608C0DE', 'S608C0D2');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000608d1', '00000000-0000-0000-0000-0000000608c1', '00000000-0000-0000-0000-0000000608a2', 'Lead', 'owner', 'active');
insert into family_links(id, family_id, org_id, status, kind, scopes) values
  ('00000000-0000-0000-0000-0000000608e1', '00000000-0000-0000-0000-0000000608f1', '00000000-0000-0000-0000-0000000608c1', 'active', 'ongoing', '{"chat":true}');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000608a2';
create temp table h60h as select create_handoff('00000000-0000-0000-0000-0000000608f1', '00000000-0000-0000-0000-0000000608c1', 'T608C0DE', 'first', false, false, false) as h;
do $$ declare ok boolean := false; begin
  begin
    perform create_handoff('00000000-0000-0000-0000-0000000608f1', '00000000-0000-0000-0000-0000000608c1', 'T608C0DE', 'again', false, false, false);
  exception when others then ok := sqlerrm = 'already pending';
  end;
  assert ok, 'a second request to the same practice is refused';
end $$;
reset role;
grant all on h60h to authenticated;
-- A duplicate pending request (as two requests at once could leave before the lock).
insert into care_handoffs(id, family_id, from_org, to_org, from_org_name, to_org_name, to_org_kind, note, include_history, include_notes, end_my_care)
values ('00000000-0000-0000-0000-000000060801', '00000000-0000-0000-0000-0000000608f1', '00000000-0000-0000-0000-0000000608c1',
        '00000000-0000-0000-0000-0000000608c2', 'From 608', 'To 608', 'interventionist', 'duplicate', false, false, false);
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000608a1';
select decide_handoff(h, true, '{"chat":false}') from h60h;
reset role;
do $$ begin
  assert (select status = 'accepted' from care_handoffs where id = (select h from h60h)), 'the request is accepted';
  assert (select status = 'cancelled' from care_handoffs where id = '00000000-0000-0000-0000-000000060801'), 'the duplicate is cancelled';
  assert not exists (select 1 from care_handoffs where family_id = '00000000-0000-0000-0000-0000000608f1' and status = 'pending'), 'nothing left pending';
end $$;

-- 60i) Approve, then a decline of the same request (as a second parent's or owner's screen still shows it): the
--      decline is refused ('no pending request') and the member or staff member just approved stays. Both lock first.
reset role;
do $$ begin
  assert (select pg_get_functiondef('public.approve_member(uuid, boolean)'::regprocedure)
          like '%from families where id = fid for update;%status = ''pending''%'), 'approve_member locks the family first';
  assert (select pg_get_functiondef('public.approve_staff(uuid, boolean)'::regprocedure)
          like '%from organizations where id = oid for update;%status = ''pending''%'), 'approve_staff locks the practice first';
end $$;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000609a1'), ('00000000-0000-0000-0000-0000000609a2'),
  ('00000000-0000-0000-0000-0000000609a3'), ('00000000-0000-0000-0000-0000000609a4'), ('00000000-0000-0000-0000-0000000609a5');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000609f1', 'Approve 60i');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000609b1', '00000000-0000-0000-0000-0000000609f1', '00000000-0000-0000-0000-0000000609a1', 'Mom', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000609b2', '00000000-0000-0000-0000-0000000609f1', '00000000-0000-0000-0000-0000000609a2', 'Dad', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000609b3', '00000000-0000-0000-0000-0000000609f1', '00000000-0000-0000-0000-0000000609a3', 'New', 'sibling', 'pending');
insert into organizations(id, name, kind, connect_code, staff_code) values ('00000000-0000-0000-0000-0000000609c1', 'Practice 609', 'interventionist', 'C609C0DE', 'S609C0DE');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000609d1', '00000000-0000-0000-0000-0000000609c1', '00000000-0000-0000-0000-0000000609a4', 'Owner', 'owner', 'active'),
  ('00000000-0000-0000-0000-0000000609d2', '00000000-0000-0000-0000-0000000609c1', '00000000-0000-0000-0000-0000000609a5', 'Applicant', 'staff', 'pending');
set local role authenticated;
do $$ declare ok boolean; begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000609a1', true);
  perform approve_member('00000000-0000-0000-0000-0000000609b3', true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000609a2', true);
  ok := false;
  begin
    perform approve_member('00000000-0000-0000-0000-0000000609b3', false);
  exception when others then ok := sqlerrm = 'no pending request';
  end;
  assert ok, 'a decline after the approve is refused';
  assert (select status = 'active' from family_members where id = '00000000-0000-0000-0000-0000000609b3'), 'the approved member stays';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000609a4', true);
  perform approve_staff('00000000-0000-0000-0000-0000000609d2', true);
  ok := false;
  begin
    perform approve_staff('00000000-0000-0000-0000-0000000609d2', false);
  exception when others then ok := sqlerrm = 'no pending request';
  end;
  assert ok, 'a staff decline after the approve is refused';
  assert (select status = 'active' from org_staff where id = '00000000-0000-0000-0000-0000000609d2'), 'the approved staff member stays';
  ok := false;
  begin
    perform approve_member('00000000-0000-0000-0000-000000060999', true);
  exception when others then ok := sqlerrm = 'no pending request';
  end;
  assert ok, 'an unknown request is refused as before';
end $$;
reset role;

-- 60l) connect_org locks the family (no key update) first, before the practice (assert_org_capacity).
do $$ begin
  assert (select pg_get_functiondef('public.connect_org(uuid, text, jsonb)'::regprocedure)
          like '%begin%from families where id = p_family for no key update;%is_family_approver%assert_org_capacity%'),
    'connect_org locks the family first, then the practice';
end $$;

-- 60m) trust_steps.wording_version: 0 on insert whatever the app sends; a reword adds 1 (and a sent value is
--      ignored); an agreement sent for the old wording_version updates no row, one for the current version does.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000610a1'), ('00000000-0000-0000-0000-0000000610a2');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000610f1', 'Trust 60m');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000610b1', '00000000-0000-0000-0000-0000000610f1', '00000000-0000-0000-0000-0000000610a1', 'Mom', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000610b2', '00000000-0000-0000-0000-0000000610f1', '00000000-0000-0000-0000-0000000610a2', 'Sam', 'recovery', 'active');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000610a1';
insert into trust_steps(id, family_id, title, requirement, wording_version)
  values ('00000000-0000-0000-0000-0000000610e1', '00000000-0000-0000-0000-0000000610f1', 'Car keys', 'Thirty days sober', 7);
do $$ declare n int; begin
  assert (select wording_version = 0 from trust_steps where id = '00000000-0000-0000-0000-0000000610e1'), 'a new step starts at 0, whatever the app sends';
  -- Mom rewords it (and tries to set the version herself).
  update trust_steps set requirement = 'Sixty days sober', wording_version = 42 where id = '00000000-0000-0000-0000-0000000610e1';
  assert (select wording_version = 1 from trust_steps where id = '00000000-0000-0000-0000-0000000610e1'), 'a reword adds 1; the sent value is ignored';
  -- A change that isn't wording (status, back to working) keeps it.
  update trust_steps set status = 'paused', wording_version = 5 where id = '00000000-0000-0000-0000-0000000610e1';
  assert (select wording_version = 1 from trust_steps where id = '00000000-0000-0000-0000-0000000610e1'), 'other changes keep it';
  update trust_steps set status = 'working' where id = '00000000-0000-0000-0000-0000000610e1';
  -- Sam agrees from the old copy (version 0): no row.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000610a2', true);
  update trust_steps set agreements = '{"00000000-0000-0000-0000-0000000610b2": "agree"}'
   where id = '00000000-0000-0000-0000-0000000610e1' and wording_version = 0;
  get diagnostics n = row_count;
  assert n = 0, 'an Agree on the old wording updates no row';
  assert not (select agreements ? '00000000-0000-0000-0000-0000000610b2' from trust_steps where id = '00000000-0000-0000-0000-0000000610e1'), 'and is not recorded';
  -- From the current copy (version 1): recorded, and the version stays (Sam can't change it either).
  update trust_steps set agreements = '{"00000000-0000-0000-0000-0000000610b2": "agree"}', wording_version = 9
   where id = '00000000-0000-0000-0000-0000000610e1' and wording_version = 1;
  get diagnostics n = row_count;
  assert n = 1 and (select agreements ->> '00000000-0000-0000-0000-0000000610b2' = 'agree' and wording_version = 1
                    from trust_steps where id = '00000000-0000-0000-0000-0000000610e1'), 'an Agree on the current wording is recorded';
end $$;
reset role;
do $$ begin
  assert (select column_default = '0' and is_nullable = 'NO' and data_type = 'integer' from information_schema.columns
          where table_schema = 'public' and table_name = 'trust_steps' and column_name = 'wording_version'), 'integer, not null, default 0';
end $$;

-- 60n) A reading is stored only while the family's Family Insights are on: off, the insert is refused with
--      'insights_off' (23514), whoever inserts it; on again, it is stored.
reset role;
insert into families(id, name) values ('00000000-0000-0000-0000-0000000611f1', 'Insights 60n');
do $$ declare ok boolean := false; begin
  begin
    insert into family_insights(family_id, trigger, data, created_at) values ('00000000-0000-0000-0000-0000000611f1', 'daily', '{}', clock_timestamp());
  exception when others then ok := sqlerrm = 'insights_off' and sqlstate = '23514';
  end;
  assert ok, 'a reading for a family with insights off is refused';
  assert not exists (select 1 from family_insights where family_id = '00000000-0000-0000-0000-0000000611f1'), 'nothing stored';
  update families set insights_enabled = true where id = '00000000-0000-0000-0000-0000000611f1';
  insert into family_insights(family_id, trigger, data, created_at) values ('00000000-0000-0000-0000-0000000611f1', 'daily', '{}', clock_timestamp());
  assert (select count(*) = 1 from family_insights where family_id = '00000000-0000-0000-0000-0000000611f1'), 'with insights on it is stored';
end $$;
update families set insights_enabled = false where id = '00000000-0000-0000-0000-0000000611f1';
-- As the service role (the insights function), where it can write the table (the Supabase-style replay).
set local role service_role;
do $$ declare ok boolean := false; begin
  if not has_table_privilege('service_role', 'public.family_insights', 'insert') then return; end if;
  begin
    insert into family_insights(family_id, trigger, data, created_at) values ('00000000-0000-0000-0000-0000000611f1', 'manual', '{}', clock_timestamp());
  exception when others then ok := sqlerrm = 'insights_off' and sqlstate = '23514';
  end;
  assert ok, 'the service role (the insights function) is refused too once insights are off';
end $$;
reset role;

-- 60o) crisis_requires_plus on: a family without Plus but with a paid session (credit) can start SOS, spending the
--      credit; without a credit it is still refused with 'plus required'.
reset role;
insert into app_config(key, value) values ('crisis_requires_plus', 'true')
  on conflict (key) do update set value = excluded.value;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000612a1'), ('00000000-0000-0000-0000-0000000612a2');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000612f1', 'Credit 60o'), ('00000000-0000-0000-0000-0000000612f2', 'No credit 60o');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000612b1', '00000000-0000-0000-0000-0000000612f1', '00000000-0000-0000-0000-0000000612a1', 'Mom', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000612b2', '00000000-0000-0000-0000-0000000612f2', '00000000-0000-0000-0000-0000000612a2', 'Dad', 'parent', 'active');
insert into crisis_credits(family_id, source) values ('00000000-0000-0000-0000-0000000612f1', 'admin');
do $$ begin
  assert not family_is_premium('00000000-0000-0000-0000-0000000612f1') and not family_is_premium('00000000-0000-0000-0000-0000000612f2'), 'neither has Plus';
end $$;
set local role authenticated;
do $$ declare ok boolean := false; begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000612a1', true);
  assert start_crisis_session('00000000-0000-0000-0000-0000000612f1') is not null, 'a family with a credit starts SOS';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000612a2', true);
  begin
    perform start_crisis_session('00000000-0000-0000-0000-0000000612f2');
  exception when raise_exception then ok := sqlerrm = 'plus required';
  end;
  assert ok, 'without a credit it still needs Plus';
end $$;
reset role;
do $$ begin
  assert (select count(*) = 1 and bool_and(source = 'purchased' and credit_id is not null) from crisis_sessions
          where family_id = '00000000-0000-0000-0000-0000000612f1'), 'the session spends the credit';
  assert (select count(*) = 1 from crisis_credits where family_id = '00000000-0000-0000-0000-0000000612f1' and used_at is not null), 'the credit is used';
  assert not exists (select 1 from crisis_sessions where family_id = '00000000-0000-0000-0000-0000000612f2'), 'no session without a credit';
end $$;
delete from app_config where key = 'crisis_requires_plus';

-- 60p) crisis_requires_plus on: a family without Plus spends its one credit on the first start; a second start by
--      another member gets the same live link back (not 'plus required'), and no second credit is used.
reset role;
insert into app_config(key, value) values ('crisis_requires_plus', 'true')
  on conflict (key) do update set value = excluded.value;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000613a1'), ('00000000-0000-0000-0000-0000000613a2');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000613f1', 'Live link 60p');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000613b1', '00000000-0000-0000-0000-0000000613f1', '00000000-0000-0000-0000-0000000613a1', 'Mom', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000613b2', '00000000-0000-0000-0000-0000000613f1', '00000000-0000-0000-0000-0000000613a2', 'Dad', 'parent', 'active');
insert into crisis_credits(family_id, source) values
  ('00000000-0000-0000-0000-0000000613f1', 'admin'), ('00000000-0000-0000-0000-0000000613f1', 'admin');
do $$ begin
  assert not family_is_premium('00000000-0000-0000-0000-0000000613f1'), 'no Plus';
end $$;
create temp table sos60p(n int, lid uuid);
grant all on sos60p to authenticated;
set local role authenticated;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000613a1', true);
  insert into sos60p values (1, start_crisis_session('00000000-0000-0000-0000-0000000613f1'));
end $$;
reset role;
-- The second credit is refunded, so the family holds none: only the live link can answer the second start.
update crisis_credits set refunded_at = now() where family_id = '00000000-0000-0000-0000-0000000613f1' and used_at is null;
set local role authenticated;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000613a2', true);
  insert into sos60p values (2, start_crisis_session('00000000-0000-0000-0000-0000000613f1'));
end $$;
reset role;
do $$ begin
  assert (select count(distinct lid) = 1 and count(*) = 2 and bool_and(lid is not null) from sos60p), 'both starts return the same live link';
  assert (select count(*) = 1 from crisis_credits where family_id = '00000000-0000-0000-0000-0000000613f1' and used_at is not null), 'only one credit is used';
  assert (select count(*) = 1 from crisis_sessions where family_id = '00000000-0000-0000-0000-0000000613f1'), 'one session';
end $$;
delete from app_config where key = 'crisis_requires_plus';

-- 60q) crisis_line_status says whether the family has a live crisis link: false with none, true after a start,
--      false once the link has expired.
reset role;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000614a1');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000614f1', 'Live 60q');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000614b1', '00000000-0000-0000-0000-0000000614f1', '00000000-0000-0000-0000-0000000614a1', 'Mom', 'parent', 'active');
insert into crisis_credits(family_id, source) values ('00000000-0000-0000-0000-0000000614f1', 'admin');
set local role authenticated;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000614a1', true);
  assert (crisis_line_status('00000000-0000-0000-0000-0000000614f1')->>'live')::boolean = false, 'not live without a link';
  perform start_crisis_session('00000000-0000-0000-0000-0000000614f1');
  assert (crisis_line_status('00000000-0000-0000-0000-0000000614f1')->>'live')::boolean, 'live after a start';
end $$;
reset role;
update family_links set expires_at = now() - interval '1 minute' where family_id = '00000000-0000-0000-0000-0000000614f1';
set local role authenticated;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000614a1', true);
  assert (crisis_line_status('00000000-0000-0000-0000-0000000614f1')->>'live')::boolean = false, 'not live once the link expired';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000999', true);
  assert crisis_line_status('00000000-0000-0000-0000-0000000614f1') is null, 'null for a non-member';
end $$;
reset role;

select 'whole_app_audit: ok';
rollback;
