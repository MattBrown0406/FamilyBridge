-- Rows the year-end audit migration has to repair, as an older database holds them. Local database only.
-- Order: replay migrations up to 20261031000100, run this, apply 20261101000000 and 20261102000000, run repairs_after.sql.
insert into auth.users(id) select ('00000000-0000-0000-0000-0000000000' || x)::uuid from unnest(array['01','02','03','04','05','06','07','08','09','10']) x;
set session_replication_role = replica;
insert into families(id, name, stage, recovery_start_day) values
  ('00000000-0000-0000-0000-0000000000f1', 'Recovery only, day set', 'active', '2026-01-01'),
  ('00000000-0000-0000-0000-0000000000f2', 'Recovery only, no day', 'active', null),
  ('00000000-0000-0000-0000-0000000000f3', 'Has a parent', 'active', '2026-01-01'),
  ('00000000-0000-0000-0000-0000000000f4', 'Siblings only', 'active', null),
  ('00000000-0000-0000-0000-0000000000f5', 'Sole parent', 'active', null),
  ('00000000-0000-0000-0000-0000000000f6', 'Recovery couple, already treatment', 'treatment', '2026-01-01');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000000001', 'R1', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000001a2', '00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-000000000002', 'R2', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000001a3', '00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-000000000003', 'P3', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000001a4', '00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-000000000004', 'R3', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000001a5', '00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-000000000005', 'S1', 'sibling', 'active'),
  ('00000000-0000-0000-0000-0000000001a6', '00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-000000000006', 'R4', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000001a7', '00000000-0000-0000-0000-0000000000f5', '00000000-0000-0000-0000-000000000007', 'P5', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000001a8', '00000000-0000-0000-0000-0000000000f6', '00000000-0000-0000-0000-000000000008', 'R6', 'recovery', 'active');
insert into organizations(id, name, kind, connect_code, is_crisis_line, created_at) values
  ('00000000-0000-0000-0000-00000000c001', 'Crisis, newer', 'therapist', 'REPAIR1', true, now() - interval '1 day'),
  ('00000000-0000-0000-0000-00000000c002', 'Crisis, oldest', 'therapist', 'REPAIR2', true, now() - interval '9 days'),
  ('00000000-0000-0000-0000-00000000c003', 'Crisis, middle', 'therapist', 'REPAIR3', true, now() - interval '5 days'),
  ('00000000-0000-0000-0000-00000000c004', 'Plain', 'therapist', 'REPAIR4', false, now());
insert into family_links(id, family_id, org_id, status, kind, scopes, created_at) values
  ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000c004', 'active', 'ongoing', '{}', now() - interval '20 days');
insert into crisis_sessions(id, family_id, ends_at, source, started_at) values
  ('00000000-0000-0000-0000-00000000cc01', '00000000-0000-0000-0000-0000000000f3', now() + interval '10 hours', 'purchased', now() - interval '14 hours');
-- Three pending to one practice, one to another, an answered one that mustn't count.
insert into care_handoffs(id, family_id, from_org, to_org, from_org_name, to_org_name, to_org_kind, status, created_at) values
  ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000c004', '00000000-0000-0000-0000-00000000c001', 'a', 'b', 'therapist', 'pending', now() - interval '3 days'),
  ('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000c004', '00000000-0000-0000-0000-00000000c001', 'a', 'b', 'therapist', 'pending', now() - interval '2 days'),
  ('00000000-0000-0000-0000-00000000f003', '00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000c004', '00000000-0000-0000-0000-00000000c001', 'a', 'b', 'therapist', 'pending', now() - interval '1 day'),
  ('00000000-0000-0000-0000-00000000f004', '00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000c004', '00000000-0000-0000-0000-00000000c002', 'a', 'c', 'therapist', 'pending', now() - interval '1 day'),
  ('00000000-0000-0000-0000-00000000f005', '00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000c004', '00000000-0000-0000-0000-00000000c001', 'a', 'b', 'therapist', 'declined', now() - interval '9 days');
-- Requests the old guard declined with no vote (20261101000000 reopens them), and a real decline.
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to, status, votes, decided_at) values
  ('00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-0000000001a6', 5, 'p', 'c', 'vendor', 'declined', '{}', now()),
  ('00000000-0000-0000-0000-00000000aa02', '00000000-0000-0000-0000-0000000000f5', '00000000-0000-0000-0000-0000000001a7', 5, 'p', 'c', 'vendor', 'declined', '{}', now()),
  ('00000000-0000-0000-0000-00000000aa03', '00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-0000000001a4', 5, 'p', 'c', 'vendor', 'declined', '{"00000000-0000-0000-0000-0000000001a3":"no"}', now()),
  ('00000000-0000-0000-0000-00000000aa04', '00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-0000000001a5', 5, 'p', 'c', 'vendor', 'pending', '{}', null);
-- A goal whose steps isn't a list: the constraint must not fail the migration.
insert into goals(family_id, title, steps) values ('00000000-0000-0000-0000-0000000000f3', 'bad steps', '{"a":1}');
-- Messages the audience backfill reads, a practice's among them: it runs against what's already there.
insert into org_staff(id, org_id, name, role, status) values ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c004', 'Pat', 'owner', 'active');
insert into care_messages(id, family_id, org_id, sender_member_id, sender_staff_id, text, urgent, at) values
  ('00000000-0000-0000-0000-00000000bb01', '00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000c004', null, '00000000-0000-0000-0000-00000000d001', 'routine', false, now() - interval '30 days'),
  ('00000000-0000-0000-0000-00000000bb02', '00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000c004', '00000000-0000-0000-0000-0000000001a3', null, 'he has a knife', true, now() - interval '2 hours'),
  ('00000000-0000-0000-0000-00000000bb03', '00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000c004', null, '00000000-0000-0000-0000-00000000d001', 'are you safe?', false, now() - interval '1 hour');
set session_replication_role = origin;
