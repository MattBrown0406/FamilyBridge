-- Permissions (d): role-by-role smoke test of the main family tables against perm_read / perm_write in matrix.sql.
-- Two families with fake users (auth.users rows), a linked and an unlinked practice; each role is played with
-- `set local role` + request.jwt.claims, exactly as PostgREST does. Uses the database's real table grants.
-- Local throwaway database only (scripts/sql-tests.sh). One transaction, rolled back.
begin;
\ir matrix.sql

-- Users: a1 parent, a2 helper (sibling), a3 recovery, a4 pending; b1 family B parent; c1 linked practice owner,
-- d1 unlinked practice owner.
insert into auth.users(id) values
  ('00000000-0000-0000-0000-0000000700a1'), ('00000000-0000-0000-0000-0000000700a2'), ('00000000-0000-0000-0000-0000000700a3'),
  ('00000000-0000-0000-0000-0000000700a4'), ('00000000-0000-0000-0000-0000000700b1'), ('00000000-0000-0000-0000-0000000700c1'),
  ('00000000-0000-0000-0000-0000000700d1');

-- Fixture rows go in with triggers off (as a restore would); the checks below run with them on.
set local session_replication_role = replica;
insert into families(id, name, insights_enabled, radar_shared) values
  ('00000000-0000-0000-0000-0000000700f1', 'Perm A', true, false), ('00000000-0000-0000-0000-0000000700f2', 'Perm B', false, false);
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000701a1', '00000000-0000-0000-0000-0000000700f1', '00000000-0000-0000-0000-0000000700a1', 'Pat', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000701a2', '00000000-0000-0000-0000-0000000700f1', '00000000-0000-0000-0000-0000000700a2', 'Sam', 'sibling', 'active'),
  ('00000000-0000-0000-0000-0000000701a3', '00000000-0000-0000-0000-0000000700f1', '00000000-0000-0000-0000-0000000700a3', 'Ray', 'recovery', 'active'),
  ('00000000-0000-0000-0000-0000000701a4', '00000000-0000-0000-0000-0000000700f1', '00000000-0000-0000-0000-0000000700a4', 'Nia', 'sibling', 'pending'),
  ('00000000-0000-0000-0000-0000000701b1', '00000000-0000-0000-0000-0000000700f2', '00000000-0000-0000-0000-0000000700b1', 'Quin', 'parent', 'active');
insert into organizations(id, name, kind) values
  ('00000000-0000-0000-0000-0000000702c0', 'Linked practice', 'therapist'), ('00000000-0000-0000-0000-0000000702d0', 'Other practice', 'coach');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000702c1', '00000000-0000-0000-0000-0000000702c0', '00000000-0000-0000-0000-0000000700c1', 'Cal', 'owner', 'active'),
  ('00000000-0000-0000-0000-0000000702d1', '00000000-0000-0000-0000-0000000702d0', '00000000-0000-0000-0000-0000000700d1', 'Dee', 'owner', 'active');
insert into family_links(id, family_id, org_id, status, kind, scopes) values
  ('00000000-0000-0000-0000-0000000703c0', '00000000-0000-0000-0000-0000000700f1', '00000000-0000-0000-0000-0000000702c0', 'active', 'ongoing',
   '{"money":false,"meetings":false,"appointments":false,"meds":false,"plan":true,"checkins":false,"tests":true,"chat":false}');

-- One fixture row per table in family A, id = 7nn (the row perm_read asks about).
create temp table fixture (tbl text primary key, id uuid not null);
insert into fixture values
  ('families', '00000000-0000-0000-0000-0000000700f1'), ('family_members', '00000000-0000-0000-0000-0000000701a1'),
  ('family_links', '00000000-0000-0000-0000-0000000703c0');
\set fa '''00000000-0000-0000-0000-0000000700f1'''
\set p '''00000000-0000-0000-0000-0000000701a1'''
\set r '''00000000-0000-0000-0000-0000000701a3'''
insert into check_ins(id, family_id, member_id, day, mood, stress, note) values ('00000000-0000-0000-0000-000000070401', :fa, :p, current_date, 3, 4, 'rough day');
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to) values ('00000000-0000-0000-0000-000000070402', :fa, :r, 20, 'bus pass', 'transport', 'vendor');
insert into chat_messages(id, family_id, member_id, text) values ('00000000-0000-0000-0000-000000070403', :fa, :p, 'hello');
insert into boundaries(id, family_id, owner_id, category, if_text, then_text) values ('00000000-0000-0000-0000-000000070404', :fa, :p, 'money', 'if', 'then');
insert into medications(id, family_id, member_id, name, share_with_family) values ('00000000-0000-0000-0000-000000070405', :fa, :r, 'med', false);
insert into intervention_letters(id, family_id, author_id, recipient, body, share_family, share_pro) values ('00000000-0000-0000-0000-000000070406', :fa, :p, 'Ray', 'letter', true, false);
insert into conversation_logs(id, family_id, member_id, summary) values ('00000000-0000-0000-0000-000000070407', :fa, :p, 'talked');
insert into treatment_plans(id, family_id) values ('00000000-0000-0000-0000-000000070408', :fa);
insert into family_scripts(id, family_id, situation, words) values ('00000000-0000-0000-0000-000000070409', :fa, 's', 'w');
insert into family_insights(id, family_id, data) values ('00000000-0000-0000-0000-00000007040a', :fa, '{}');
insert into crisis_sessions(id, family_id, ends_at, source, started_by) values ('00000000-0000-0000-0000-00000007040b', :fa, now() + interval '1 day', 'included', :p);
insert into location_checkins(id, family_id, member_id, lat, lng) values ('00000000-0000-0000-0000-00000007040c', :fa, :r, 30, -97);
insert into warning_observations(id, family_id, member_id, sign, self_report) values ('00000000-0000-0000-0000-00000007040d', :fa, :p, 'sign', false);
insert into drug_tests(id, family_id, member_id, day, kind, result, logged_by_member) values ('00000000-0000-0000-0000-00000007040e', :fa, :r, current_date, 'urine', 'negative', :p);
insert into meeting_logs(id, family_id, member_id, type, name, date) values ('00000000-0000-0000-0000-00000007040f', :fa, :r, 'AA', 'Tue', current_date);
insert into pro_notes(id, family_id, org_id, author_staff_id, body) values ('00000000-0000-0000-0000-000000070410', :fa, '00000000-0000-0000-0000-0000000702c0', '00000000-0000-0000-0000-0000000702c1', 'note');
insert into alignment_responses(id, family_id, member_id, round) values ('00000000-0000-0000-0000-000000070411', :fa, :p, '2026-11');
insert into asks(id, family_id, member_id, kind) values ('00000000-0000-0000-0000-000000070412', :fa, :p, 'ride');
insert into outreach_messages(id, family_id, member_id, body) values ('00000000-0000-0000-0000-000000070413', :fa, :p, 'hi');
insert into trust_steps(id, family_id, title) values ('00000000-0000-0000-0000-000000070414', :fa, 'Car keys');
insert into wins(id, family_id, member_id, text) values ('00000000-0000-0000-0000-000000070415', :fa, :r, '30 days');
insert into crisis_credits(id, family_id) values ('00000000-0000-0000-0000-000000070416', :fa);
insert into family_stage_changes(id, family_id, from_stage, to_stage) values ('00000000-0000-0000-0000-000000070417', :fa, 'active', 'treatment');
insert into feature_switches(id, key, scope, family_id, enabled) values ('00000000-0000-0000-0000-000000070418', 'perm_test_switch', 'family', :fa, true);
insert into fixture values
  ('check_ins', '00000000-0000-0000-0000-000000070401'), ('finance_requests', '00000000-0000-0000-0000-000000070402'),
  ('chat_messages', '00000000-0000-0000-0000-000000070403'), ('boundaries', '00000000-0000-0000-0000-000000070404'),
  ('medications', '00000000-0000-0000-0000-000000070405'), ('intervention_letters', '00000000-0000-0000-0000-000000070406'),
  ('conversation_logs', '00000000-0000-0000-0000-000000070407'), ('treatment_plans', '00000000-0000-0000-0000-000000070408'),
  ('family_scripts', '00000000-0000-0000-0000-000000070409'), ('family_insights', '00000000-0000-0000-0000-00000007040a'),
  ('crisis_sessions', '00000000-0000-0000-0000-00000007040b'), ('location_checkins', '00000000-0000-0000-0000-00000007040c'),
  ('warning_observations', '00000000-0000-0000-0000-00000007040d'), ('drug_tests', '00000000-0000-0000-0000-00000007040e'),
  ('meeting_logs', '00000000-0000-0000-0000-00000007040f'), ('pro_notes', '00000000-0000-0000-0000-000000070410'),
  ('alignment_responses', '00000000-0000-0000-0000-000000070411'), ('asks', '00000000-0000-0000-0000-000000070412'),
  ('outreach_messages', '00000000-0000-0000-0000-000000070413'), ('trust_steps', '00000000-0000-0000-0000-000000070414'),
  ('wins', '00000000-0000-0000-0000-000000070415'), ('crisis_credits', '00000000-0000-0000-0000-000000070416'),
  ('family_stage_changes', '00000000-0000-0000-0000-000000070417'), ('feature_switches', '00000000-0000-0000-0000-000000070418');
set local session_replication_role = origin;

-- The writes perm_write names, by id. Each runs as its role and is always rolled back (one write never feeds another).
create temp table write_sql (id text primary key, sql text not null);
insert into write_sql values
  ('w01', $q$insert into intervention_letters(family_id, author_id, recipient, body) values ('00000000-0000-0000-0000-0000000700f1', '00000000-0000-0000-0000-0000000701a3', 'Mom', 'x')$q$),
  ('w02', $q$insert into intervention_letters(family_id, author_id, recipient, body) values ('00000000-0000-0000-0000-0000000700f1', '00000000-0000-0000-0000-0000000701a2', 'Ray', 'x')$q$),
  ('w03', $q$update treatment_plans set data = '{"program":"x"}' where id = '00000000-0000-0000-0000-000000070408'$q$),
  ('w04', $q$update treatment_plans set data = '{"program":"x"}' where id = '00000000-0000-0000-0000-000000070408'$q$),
  ('w05', $q$insert into conversation_logs(family_id, member_id, summary) values ('00000000-0000-0000-0000-0000000700f1', '00000000-0000-0000-0000-0000000701a3', 'x')$q$),
  ('w06', $q$insert into check_ins(family_id, member_id, day, mood, stress) values ('00000000-0000-0000-0000-0000000700f1', '00000000-0000-0000-0000-0000000701a3', current_date, 4, 2)$q$),
  ('w07', $q$insert into check_ins(family_id, member_id, day, mood, stress) values ('00000000-0000-0000-0000-0000000700f1', '00000000-0000-0000-0000-0000000701a1', current_date, 4, 2)$q$),
  ('w08', $q$insert into check_ins(family_id, member_id, day, mood, stress) values ('00000000-0000-0000-0000-0000000700f1', '00000000-0000-0000-0000-0000000701a1', current_date, 4, 2)$q$),
  ('w09', $q$insert into chat_messages(family_id, member_id, text) values ('00000000-0000-0000-0000-0000000700f1', '00000000-0000-0000-0000-0000000701a4', 'hi')$q$),
  ('w10', $q$insert into chat_messages(family_id, member_id, text) values ('00000000-0000-0000-0000-0000000700f1', '00000000-0000-0000-0000-0000000701a1', 'hi')$q$),
  ('w11', $q$update families set name = 'Renamed' where id = '00000000-0000-0000-0000-0000000700f1'$q$),
  ('w12', $q$update families set name = 'Renamed' where id = '00000000-0000-0000-0000-0000000700f1'$q$),
  ('w13', $q$update families set stage = 'treatment' where id = '00000000-0000-0000-0000-0000000700f1'$q$),
  ('w14', $q$update families set stage = 'treatment' where id = '00000000-0000-0000-0000-0000000700f1'$q$),
  ('w15', $q$update family_members set role = 'sibling' where id = '00000000-0000-0000-0000-0000000701a3'$q$),
  ('w16', $q$update boundaries set then_text = 'changed' where id = '00000000-0000-0000-0000-000000070404'$q$),
  ('w17', $q$delete from boundaries where id = '00000000-0000-0000-0000-000000070404'$q$),
  ('w18', $q$delete from wins where id = '00000000-0000-0000-0000-000000070415'$q$),
  ('w19', $q$insert into pro_notes(family_id, org_id, author_staff_id, body) values ('00000000-0000-0000-0000-0000000700f1', '00000000-0000-0000-0000-0000000702c0', '00000000-0000-0000-0000-0000000702c1', 'x')$q$),
  ('w20', $q$insert into pro_notes(family_id, org_id, author_staff_id, body) values ('00000000-0000-0000-0000-0000000700f1', '00000000-0000-0000-0000-0000000702d0', '00000000-0000-0000-0000-0000000702d1', 'x')$q$),
  ('w21', $q$insert into families(name) values ('Direct')$q$),
  ('w22', $q$insert into families(name) values ('Direct')$q$),
  ('w23', $q$insert into family_scripts(family_id, situation, words) values ('00000000-0000-0000-0000-0000000700f1', 's', 'w')$q$),
  ('w24', $q$insert into alignment_responses(family_id, member_id, round) values ('00000000-0000-0000-0000-0000000700f1', '00000000-0000-0000-0000-0000000701a3', '2026-11')$q$),
  ('w25', $q$update families set name = 'Renamed' where id = '00000000-0000-0000-0000-0000000700f1'$q$),
  ('w26', $q$insert into medications(family_id, member_id, name) values ('00000000-0000-0000-0000-0000000700f1', '00000000-0000-0000-0000-0000000701a3', 'x')$q$),
  ('w27', $q$insert into medications(family_id, member_id, name) values ('00000000-0000-0000-0000-0000000700f1', '00000000-0000-0000-0000-0000000701a3', 'x')$q$),
  ('w28', $q$insert into drug_tests(family_id, member_id, day, kind, result, logged_by_staff) values ('00000000-0000-0000-0000-0000000700f1', '00000000-0000-0000-0000-0000000701a3', current_date, 'urine', 'negative', '00000000-0000-0000-0000-0000000702c1')$q$),
  ('w29', $q$update finance_requests set purpose = 'changed' where id = '00000000-0000-0000-0000-000000070402'$q$),
  ('w30', $q$insert into chat_messages(family_id, text) values ('00000000-0000-0000-0000-0000000700f1', 'hi')$q$);

-- Play a role: reset to the test's own role, then become anon or a signed-in user.
create function pg_temp.become(p_role text) returns void language plpgsql as $$
declare uid text := case p_role
  when 'parent' then '00000000-0000-0000-0000-0000000700a1' when 'helper' then '00000000-0000-0000-0000-0000000700a2'
  when 'recovery' then '00000000-0000-0000-0000-0000000700a3' when 'pending' then '00000000-0000-0000-0000-0000000700a4'
  when 'outsider' then '00000000-0000-0000-0000-0000000700b1' when 'staff_linked' then '00000000-0000-0000-0000-0000000700c1'
  when 'staff_unlinked' then '00000000-0000-0000-0000-0000000700d1' end;
begin
  reset role;
  if p_role = 'anon' then
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    set local role anon;
  else
    if uid is null then raise exception 'unknown role %', p_role; end if;
    perform set_config('request.jwt.claim.sub', uid, true);
    perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
    set local role authenticated;
  end if;
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated;

create temp table outcome (kind text, key text, role text, allowed boolean, detail text);
grant insert on outcome to anon, authenticated;

do $$
declare
  roles text[] := array['parent', 'helper', 'recovery', 'pending', 'outsider', 'staff_linked', 'staff_unlinked', 'anon'];
  tbls text[]; ids uuid[];
  w record; writes jsonb;
  rl text; i int; n bigint; ok boolean; msg text;
begin
  -- Read everything the probes need while still the test's own role.
  select array_agg(f.tbl order by f.tbl), array_agg(f.id order by f.tbl) into tbls, ids
    from fixture f where exists (select 1 from perm_read r where r.tbl = f.tbl);
  select jsonb_agg(jsonb_build_object('id', pw.id, 'role', pw.role, 'sql', s.sql)) into writes
    from perm_write pw join write_sql s using (id);

  -- Reads.
  foreach rl in array roles loop
    perform pg_temp.become(rl);
    for i in 1 .. array_length(tbls, 1) loop
      begin
        execute format('select count(*) from public.%I where id = $1', tbls[i]) into n using ids[i];
        ok := n > 0; msg := null;
      exception when others then ok := false; msg := sqlerrm;
      end;
      insert into outcome values ('read', tbls[i], rl, ok, msg);
    end loop;
  end loop;

  -- Writes: each in a subtransaction that is always undone; allowed = no error and at least one row.
  for w in select * from jsonb_to_recordset(writes) as x(id text, role text, sql text) loop
    perform pg_temp.become(w.role);
    begin
      execute w.sql;
      get diagnostics n = row_count;
      raise exception 'perm_probe_rows:%', n;
    exception when others then
      if sqlerrm like 'perm_probe_rows:%' then
        ok := split_part(sqlerrm, ':', 2)::bigint > 0; msg := case when ok then null else '0 rows' end;
      else ok := false; msg := sqlerrm;
      end if;
    end;
    insert into outcome values ('write', w.id, w.role, ok, msg);
  end loop;
  reset role;
end $$;
reset role;

do $$
declare bad text;
begin
  if (select count(*) from perm_read r where not exists (select 1 from fixture f where f.tbl = r.tbl)) > 0 then
    raise exception 'FAIL: perm_read names tables with no fixture row here: %',
      (select string_agg(distinct tbl, ', ') from perm_read r where not exists (select 1 from fixture f where f.tbl = r.tbl));
  end if;
  if exists (select 1 from perm_write w where not exists (select 1 from write_sql s where s.id = w.id))
     or exists (select 1 from write_sql s where not exists (select 1 from perm_write w where w.id = s.id)) then
    raise exception 'FAIL: perm_write and write_sql ids differ';
  end if;
  select string_agg(format('%s can%s read %s%s', o.role, case when o.allowed then '' else 'not' end, o.key,
                           coalesce(' (' || o.detail || ')', '')), E'\n  ' order by o.key, o.role) into bad
    from outcome o join perm_read r on r.tbl = o.key and r.role = o.role
   where o.kind = 'read' and o.allowed <> r.allowed;
  if bad is not null then raise exception E'FAIL: reads differ from perm_read in matrix.sql:\n  %', bad; end if;
  select string_agg(format('%s %s: %s %s (%s)%s', w.id, w.role, case when o.allowed then 'allowed' else 'refused' end,
                           w.tbl || ' ' || w.op, w.rule, coalesce(' - ' || o.detail, '')), E'\n  ' order by w.id) into bad
    from outcome o join perm_write w on w.id = o.key
   where o.kind = 'write' and o.allowed <> w.allowed;
  if bad is not null then raise exception E'FAIL: writes differ from perm_write in matrix.sql:\n  %', bad; end if;
  -- Why each refused write was refused (shown with SQL_TESTS_VERBOSE=1), so a refusal for the wrong reason is visible.
  for bad in select format('%s %s: %s', o.key, o.role, coalesce(o.detail, '?')) from outcome o where o.kind = 'write' and not o.allowed order by o.key loop
    raise warning 'refused %', bad;
  end loop;
  if (select count(*) from outcome) <> (select count(*) from perm_read) + (select count(*) from perm_write) then
    raise exception 'FAIL: not every expectation was probed';
  end if;
end $$;

rollback;
