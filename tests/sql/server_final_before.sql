-- Final server audit (20261128000100): the state before the migration. Run on a database with every earlier migration
-- applied (see tests/server-final-sql.test.ts). Two families, one practice, one partner lab: Dana's family was linked
-- to the practice and disconnected; Ozzy's family is linked now.
\set ON_ERROR_STOP 1
delete from public.families where id in ('c0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000002');
delete from public.organizations where id = 'c1000000-0000-0000-0000-000000000001';
delete from public.lab_partners where id = 'c2000000-0000-0000-0000-000000000001';
delete from auth.users where id::text like '00000000-0000-0000-0000-0000000000c%';
insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000c1'), ('00000000-0000-0000-0000-0000000000c2'),
  ('00000000-0000-0000-0000-0000000000c3'), ('00000000-0000-0000-0000-0000000000c5');
insert into public.families (id, name) values
  ('c0000000-0000-0000-0000-000000000001', 'Disconnected'), ('c0000000-0000-0000-0000-000000000002', 'Linked');
insert into public.family_members (id, family_id, user_id, name, role, status) values
  ('ca000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'Dana', 'parent', 'active'),
  ('ca000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c2', 'Jo', 'recovery', 'active'),
  ('ca000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c3', 'Ozzy', 'parent', 'active');
insert into public.organizations (id, name, kind) values ('c1000000-0000-0000-0000-000000000001', 'Practice', 'interventionist');
insert into public.org_staff (id, org_id, user_id, name, role, status) values
  ('cb000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c5', 'Pat', 'owner', 'active');
insert into public.intake_templates (org_id, questions, agreement) values
  ('c1000000-0000-0000-0000-000000000001', '[{"id":"q1","text":"Why now?"}]', 'Agreement');
insert into public.family_links (id, family_id, org_id, status, revoked_at, ended_by) values
  ('cc000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001', 'revoked', now(), 'family'),
  ('cc000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000001', 'active', null, null);
insert into public.lab_partners (id, name, slug, key_hash, active) values
  ('c2000000-0000-0000-0000-000000000001', 'Test lab', 'testlab-final', 'x', true);
select 'server final before: ok';
