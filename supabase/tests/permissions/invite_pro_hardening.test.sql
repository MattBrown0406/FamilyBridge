-- 20261202000000_invite_pro_hardening: the two privacy holes from the professional-onboarding deep dive (2026-12-02),
-- codes typed with dashes/spaces/a full stop, the code-guessing limit, join roles, blank practice names and the
-- preview's at_capacity column. Without the migration the first check fails (a practice reads the family's money
-- rules, relapse plan and invite code), and so does the second (a family member reads the practice's staff code).
-- Roles are played like PostgREST does (set local role + request.jwt.claims).
-- Local throwaway database only (scripts/sql-tests.sh). One transaction, rolled back.
begin;

-- o1 owner, s1 active staff (not owner) of practice O; p1 parent, r1 recovery of family F (linked to O, plan and money
-- off); b1..b4 and c1 accounts with no family or team yet; c2 owns a second practice and plays the guesser.
insert into auth.users(id) values
  ('00000000-0000-0000-0000-0000000820a1'), ('00000000-0000-0000-0000-0000000820a2'), ('00000000-0000-0000-0000-0000000820a3'),
  ('00000000-0000-0000-0000-0000000820a4'), ('00000000-0000-0000-0000-0000000820b1'), ('00000000-0000-0000-0000-0000000820b2'),
  ('00000000-0000-0000-0000-0000000820b3'), ('00000000-0000-0000-0000-0000000820b4'), ('00000000-0000-0000-0000-0000000820c1'),
  ('00000000-0000-0000-0000-0000000820c2');

set local session_replication_role = replica;
insert into organizations(id, name, kind, connect_code, staff_code) values
  ('00000000-0000-0000-0000-0000000821a0', 'Hardening practice', 'therapist', 'C0DE8201', '5AFF8201'),
  ('00000000-0000-0000-0000-0000000821b0', 'Full practice', 'coach', 'C0DE8202', '5AFF8202'),
  ('00000000-0000-0000-0000-0000000821c0', 'Second practice', 'coach', 'C0DE8203', '5AFF8203');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000822a1', '00000000-0000-0000-0000-0000000821a0', '00000000-0000-0000-0000-0000000820a1', 'Olga', 'owner', 'active'),
  ('00000000-0000-0000-0000-0000000822a2', '00000000-0000-0000-0000-0000000821a0', '00000000-0000-0000-0000-0000000820a2', 'Stan', 'staff', 'active'),
  ('00000000-0000-0000-0000-0000000822c1', '00000000-0000-0000-0000-0000000821c0', '00000000-0000-0000-0000-0000000820c2', 'Cora', 'owner', 'active');
insert into families(id, name, invite_code) values
  ('00000000-0000-0000-0000-0000000823f1', 'Hardening family', 'FA4E8201'), ('00000000-0000-0000-0000-0000000823f2', 'Full 1', 'FA4E8202'),
  ('00000000-0000-0000-0000-0000000823f3', 'Full 2', 'FA4E8203'), ('00000000-0000-0000-0000-0000000823f4', 'Full 3', 'FA4E8204');
update families set relapse_plan = '{"secret":"PLAN-SECRET"}', finance_rules = '{"secret":"MONEY-SECRET"}'
 where id = '00000000-0000-0000-0000-0000000823f1';
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000824a3', '00000000-0000-0000-0000-0000000823f1', '00000000-0000-0000-0000-0000000820a3', 'Pia', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000824a4', '00000000-0000-0000-0000-0000000823f1', '00000000-0000-0000-0000-0000000820a4', 'Rex', 'recovery', 'active');
insert into family_links(id, family_id, org_id, status, kind, scopes) values
  ('00000000-0000-0000-0000-0000000825a1', '00000000-0000-0000-0000-0000000823f1', '00000000-0000-0000-0000-0000000821a0', 'active', 'ongoing',
   '{"money":false,"meetings":true,"appointments":true,"meds":true,"plan":false,"checkins":true,"tests":true,"chat":false}'),
  -- The free plan's three families: the full practice is at capacity.
  ('00000000-0000-0000-0000-0000000825b2', '00000000-0000-0000-0000-0000000823f2', '00000000-0000-0000-0000-0000000821b0', 'active', 'ongoing', '{}'),
  ('00000000-0000-0000-0000-0000000825b3', '00000000-0000-0000-0000-0000000823f3', '00000000-0000-0000-0000-0000000821b0', 'active', 'ongoing', '{}'),
  ('00000000-0000-0000-0000-0000000825b4', '00000000-0000-0000-0000-0000000823f4', '00000000-0000-0000-0000-0000000821b0', 'active', 'ongoing', '{}');
set local session_replication_role = origin;

create function pg_temp.become(uid text) returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claim.sub', uid, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1) HIGH: a practice reads a family only through pro_family(), which leaves out the areas the family didn't share.
do $$ declare n int; fam jsonb; begin
  perform pg_temp.become('00000000-0000-0000-0000-0000000820a2'); -- active staff, not the owner
  select count(*) into n from families where id = '00000000-0000-0000-0000-0000000823f1';
  assert n = 0, 'FAIL hole 1: practice staff read the families row directly (money rules, relapse plan, invite code)';
  fam := pro_family('00000000-0000-0000-0000-0000000823f1');
  assert fam ->> 'name' = 'Hardening family', 'pro_family still gives the family to its linked practice';
  assert not (fam ? 'relapse_plan') and not (fam ? 'finance_rules') and not (fam ? 'invite_code'),
    'pro_family leaves out what the family turned off: ' || fam::text;
  perform pg_temp.become('00000000-0000-0000-0000-0000000820a3'); -- the family's own parent still reads it
  select count(*) into n from families where id = '00000000-0000-0000-0000-0000000823f1' and finance_rules is not null;
  assert n = 1, 'the family reads its own row';
  reset role;
end $$;

-- 2) MEDIUM: the staff code is the owner's alone (org_staff_code()); a family member, the person in recovery and other
--    staff can't select it. Every other column stays readable.
do $$ declare who text; ok boolean; n int; begin
  foreach who in array array['00000000-0000-0000-0000-0000000820a3', '00000000-0000-0000-0000-0000000820a4',
                             '00000000-0000-0000-0000-0000000820a2', '00000000-0000-0000-0000-0000000820a1'] loop
    perform pg_temp.become(who);
    ok := false;
    begin
      perform staff_code from organizations where id = '00000000-0000-0000-0000-0000000821a0';
    exception when insufficient_privilege then ok := true;
    end;
    assert ok, 'FAIL hole 2: ' || who || ' read the practice staff code';
    select count(*) into n from organizations where id = '00000000-0000-0000-0000-0000000821a0' and connect_code = 'C0DE8201'
      and name is not null and trial_ai_used >= 0 and full_notified_at is null and plan is not null;
    assert n = 1, who || ' still reads the practice''s other columns';
  end loop;
  perform pg_temp.become('00000000-0000-0000-0000-0000000820a1');
  assert org_staff_code('00000000-0000-0000-0000-0000000821a0') = '5AFF8201', 'the owner reads it through org_staff_code';
  perform pg_temp.become('00000000-0000-0000-0000-0000000820a2');
  assert org_staff_code('00000000-0000-0000-0000-0000000821a0') is null, 'other staff do not';
  reset role;
  -- Only staff_code is left out of authenticated's column grant; anon has none (a new column must be granted).
  assert (select string_agg(attname, ',' order by attname) from pg_attribute
           where attrelid = 'public.organizations'::regclass and attnum > 0 and not attisdropped
             and not has_column_privilege('authenticated', 'public.organizations'::regclass, attname, 'select')) = 'staff_code',
    'authenticated can select every organizations column but staff_code';
  assert not has_table_privilege('anon', 'public.organizations', 'select')
     and not exists (select 1 from pg_attribute where attrelid = 'public.organizations'::regclass and attnum > 0 and not attisdropped
                       and has_column_privilege('anon', 'public.organizations'::regclass, attname, 'select')), 'anon selects nothing';
  assert not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'families' and policyname = 'pro_read'),
    'families.pro_read is gone';
end $$;

-- 3) Codes typed with dashes, spaces in the middle, lower case or a full stop.
do $$ declare r record; fid uuid; oid uuid; lid uuid; begin
  perform pg_temp.become('00000000-0000-0000-0000-0000000820b1');
  for r in select unnest(array['C0DE8201', 'c0de-8201', ' c0de 8201. ', 'C0DE.8201', 'C0 DE 82 01']) as code loop
    assert (select count(*) from preview_org(r.code)) = 1, 'preview_org finds ' || quote_literal(r.code);
  end loop;
  assert (select count(*) from preview_org('C0DE820')) = 0, 'a code one character short finds nothing';
  assert (select count(*) from preview_org('')) = 0 and (select count(*) from preview_org(null)) = 0, 'empty and null find nothing';
  fid := join_family('fa4e-8201', 'Jo', 'parent', 'Mom');
  assert fid = '00000000-0000-0000-0000-0000000823f1', 'join_family with a dash';
  perform pg_temp.become('00000000-0000-0000-0000-0000000820b2');
  oid := join_org(' 5aff 8201.', 'Jay', '');
  assert oid = '00000000-0000-0000-0000-0000000821a0', 'join_org with a space and a full stop';
  -- connect_org: an approver of a family with no link yet (Full 1's parent is made here).
  reset role;
  insert into family_members(id, family_id, user_id, name, role, status) values
    ('00000000-0000-0000-0000-0000000824b3', '00000000-0000-0000-0000-0000000823f2', '00000000-0000-0000-0000-0000000820b3', 'Ula', 'parent', 'active');
  perform pg_temp.become('00000000-0000-0000-0000-0000000820b3');
  lid := connect_org('00000000-0000-0000-0000-0000000823f2', 'c0de - 8201', '{"plan":true}');
  assert lid is not null, 'connect_org with spaces and a dash';
  -- create_handoff: the hardening practice's owner hands family F to the second practice by its code with a dash.
  perform pg_temp.become('00000000-0000-0000-0000-0000000820a1');
  assert create_handoff('00000000-0000-0000-0000-0000000823f1', '00000000-0000-0000-0000-0000000821a0', 'c0de-8203', 'over', true, false, false) is not null,
    'create_handoff with a dash';
  reset role;
end $$;

-- 4) Joining takes only the app's joining roles; a practice needs a name.
do $$ declare ok boolean; begin
  perform pg_temp.become('00000000-0000-0000-0000-0000000820b4');
  ok := false;
  begin perform join_family('FA4E8202', 'Pro', 'professional', ''); exception when others then ok := sqlerrm = 'unknown role'; end;
  assert ok, 'joining as a professional member is refused';
  ok := false;
  begin perform join_family('FA4E8202', 'X', null, ''); exception when others then ok := sqlerrm = 'unknown role'; end;
  assert ok, 'a missing role is refused';
  ok := false;
  begin perform create_org(E'  \t ', 'therapist', 'Bea', ''); exception when others then ok := sqlerrm = 'practice name required'; end;
  assert ok, 'a blank practice name is refused';
  assert create_org('Bea''s practice', 'therapist', 'Bea', '') is not null, 'a named practice is made';
  reset role;
  perform pg_temp.become('00000000-0000-0000-0000-0000000820c1');
  assert join_family('FA4E8203', 'Gran', 'grandparent', '') is not null, 'every joining role the app offers still works';
  reset role;
end $$;

-- 5) preview_org says whether the practice is full (a new last column; id, name, kind and paid unchanged).
do $$ declare r record; begin
  perform pg_temp.become('00000000-0000-0000-0000-0000000820b1');
  select * into r from preview_org('C0DE8202');
  assert r.name = 'Full practice' and r.kind = 'coach' and r.paid = false and r.at_capacity = true, 'full practice: ' || row_to_json(r)::text;
  select * into r from preview_org('C0DE8203');
  assert r.at_capacity = false, 'a practice with room';
  reset role;
end $$;

-- 6) Guessing: 20 misses an hour per account through preview_org, then every code RPC says to wait, the right code
--    too; a hit doesn't count; another account isn't affected; nobody but the server reads the counter.
do $$ declare i int; ok boolean; begin
  perform pg_temp.become('00000000-0000-0000-0000-0000000820c2');
  for i in 1..5 loop perform * from preview_org('C0DE8201'); end loop; -- hits: not counted
  for i in 1..20 loop perform * from preview_org('ZZZZ' || lpad(i::text, 4, '0')); end loop;
  reset role;
  assert (select misses from code_misses where user_id = '00000000-0000-0000-0000-0000000820c2') = 20, 'misses counted, hits not';
  perform pg_temp.become('00000000-0000-0000-0000-0000000820c2');
  ok := false;
  begin perform * from preview_org('C0DE8201'); exception when others then ok := sqlerrm = 'too many tries, wait a bit'; end;
  assert ok, 'the 21st lookup waits, even with the right code';
  ok := false;
  begin perform join_family('FA4E8204', 'G', 'parent', ''); exception when others then ok := sqlerrm = 'too many tries, wait a bit'; end;
  assert ok, 'join_family waits too';
  ok := false;
  begin perform join_org('5AFF8202', 'G', ''); exception when others then ok := sqlerrm = 'too many tries, wait a bit'; end;
  assert ok, 'join_org waits too';
  ok := false;
  begin perform * from code_misses; exception when insufficient_privilege then ok := true; end;
  assert ok, 'the counter is server-only';
  perform pg_temp.become('00000000-0000-0000-0000-0000000820b1');
  assert (select count(*) from preview_org('C0DE8201')) = 1, 'another account is not limited';
  reset role;
  -- Last hour's misses don't count this hour.
  update code_misses set hour = date_trunc('hour', now()) - interval '1 hour' where user_id = '00000000-0000-0000-0000-0000000820c2';
  perform pg_temp.become('00000000-0000-0000-0000-0000000820c2');
  assert (select count(*) from preview_org('C0DE8201')) = 1, 'a new hour starts again';
  perform * from preview_org('ZZZZ0000');
  reset role;
  assert (select misses from code_misses where user_id = '00000000-0000-0000-0000-0000000820c2') = 1, 'the count restarts at 1';
end $$;

rollback;
