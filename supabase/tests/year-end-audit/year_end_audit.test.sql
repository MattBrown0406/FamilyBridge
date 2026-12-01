-- Year-end audit (20261102000000_year_end_audit.sql). Runs in one transaction and rolls back.
-- Run against a local database only: psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/year-end-audit/year_end_audit.test.sql
-- Its repairs on existing rows are checked by repairs_before.sql / repairs_after.sql in this folder.
begin;
grant select, insert, update, delete on all tables in schema public to authenticated;

create function pg_temp.ok(cond boolean, what text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', what; end if;
end $$;
-- Act as a signed-in user (null: back to the migration's role).
create function pg_temp.be(u text) returns void language plpgsql as $$
begin
  if u is null then
    reset role;
    perform set_config('request.jwt.claim.sub', '', true);
  else
    perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000' || u, true);
    set local role authenticated;
  end if;
end $$;
grant execute on all functions in schema pg_temp to authenticated;

-- u01 parent, u02 spouse, u03 recovery, u04 sibling, u05 pending, u06 outsider (family B sibling), u07 family B sibling,
-- u08 family B recovery, u09/u10 family C recovery couple, u11 solo sibling; u21 practice with every scope, u22 no scopes,
-- u23 revoked link, u24 expired SOS, u25 money only, u26 another practice's owner.
insert into auth.users(id) select ('00000000-0000-0000-0000-0000000000' || x)::uuid from unnest(array['01','02','03','04','05','06','07','08','09','10','11','21','22','23','24','25','26']) x;
\set fa '''00000000-0000-0000-0000-0000000000f1'''
\set fb '''00000000-0000-0000-0000-0000000000f2'''
\set fc '''00000000-0000-0000-0000-0000000000f3'''
insert into families(id, name, insights_enabled, finance_rules) values
  (:fa, 'Family A', true, '{"approvalsNeeded": 2}'), (:fb, 'Family B', true, '{"approvalsNeeded": 2}'), (:fc, 'Family C', true, '{"approvalsNeeded": 1}');
insert into family_members(id, family_id, user_id, name, role, relation, status, created_at) values
  ('00000000-0000-0000-0000-0000000001a1', :fa, '00000000-0000-0000-0000-000000000001', 'Mom', 'parent', 'mom', 'active', now() - interval '9 days'),
  ('00000000-0000-0000-0000-0000000001a2', :fa, '00000000-0000-0000-0000-000000000002', 'Dad', 'spouse', 'dad', 'active', now() - interval '8 days'),
  ('00000000-0000-0000-0000-0000000001a3', :fa, '00000000-0000-0000-0000-000000000003', 'Sam', 'recovery', '', 'active', now() - interval '7 days'),
  ('00000000-0000-0000-0000-0000000001a4', :fa, '00000000-0000-0000-0000-000000000004', 'Sis', 'sibling', 'sister', 'active', now() - interval '6 days'),
  ('00000000-0000-0000-0000-0000000001a5', :fa, '00000000-0000-0000-0000-000000000005', 'Newbie', 'sibling', '', 'pending', now() - interval '5 days'),
  ('00000000-0000-0000-0000-0000000001a6', :fa, null, 'Kid', 'child', '', 'active', now() - interval '4 days'),
  ('00000000-0000-0000-0000-0000000001b1', :fb, '00000000-0000-0000-0000-000000000006', 'Ann', 'sibling', 'sister', 'active', now() - interval '9 days'),
  ('00000000-0000-0000-0000-0000000001b2', :fb, '00000000-0000-0000-0000-000000000007', 'Bea', 'sibling', 'sister', 'active', now() - interval '8 days'),
  ('00000000-0000-0000-0000-0000000001b3', :fb, '00000000-0000-0000-0000-000000000008', 'Cal', 'recovery', '', 'active', now() - interval '7 days'),
  ('00000000-0000-0000-0000-0000000001c1', :fc, '00000000-0000-0000-0000-000000000009', 'Rae', 'recovery', '', 'active', now() - interval '9 days'),
  ('00000000-0000-0000-0000-0000000001c2', :fc, '00000000-0000-0000-0000-000000000010', 'Roy', 'recovery', '', 'active', now() - interval '8 days');
insert into organizations(id, name, kind, connect_code) values
  ('00000000-0000-0000-0000-00000000c001', 'O1', 'therapist', 'YEARO1'), ('00000000-0000-0000-0000-00000000c002', 'O2', 'therapist', 'YEARO2'),
  ('00000000-0000-0000-0000-00000000c003', 'O3', 'therapist', 'YEARO3'), ('00000000-0000-0000-0000-00000000c004', 'O4', 'therapist', 'YEARO4'),
  ('00000000-0000-0000-0000-00000000c005', 'O5', 'therapist', 'YEARO5'), ('00000000-0000-0000-0000-00000000c006', 'O6', 'therapist', 'YEARO6');
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-000000000021', 'Pro All', 'owner', 'active'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c002', '00000000-0000-0000-0000-000000000022', 'Pro None', 'owner', 'active'),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-00000000c003', '00000000-0000-0000-0000-000000000023', 'Pro Revoked', 'owner', 'active'),
  ('00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-00000000c004', '00000000-0000-0000-0000-000000000024', 'Pro Expired', 'owner', 'active'),
  ('00000000-0000-0000-0000-00000000d005', '00000000-0000-0000-0000-00000000c005', '00000000-0000-0000-0000-000000000025', 'Pro Money', 'owner', 'active'),
  ('00000000-0000-0000-0000-00000000d006', '00000000-0000-0000-0000-00000000c006', '00000000-0000-0000-0000-000000000026', 'Pro Other', 'owner', 'active');
insert into family_links(id, family_id, org_id, status, kind, scopes, expires_at, revoked_at, created_at) values
  ('00000000-0000-0000-0000-00000000e001', :fa, '00000000-0000-0000-0000-00000000c001', 'active', 'ongoing', '{"money":true,"meetings":true,"appointments":true,"meds":true,"tests":true,"plan":true,"checkins":true,"chat":true}', null, null, now() - interval '30 days'),
  ('00000000-0000-0000-0000-00000000e002', :fa, '00000000-0000-0000-0000-00000000c002', 'active', 'ongoing', '{"money":false,"meetings":false,"appointments":false,"meds":false,"tests":false,"plan":false,"checkins":false,"chat":false}', null, null, now() - interval '30 days'),
  ('00000000-0000-0000-0000-00000000e003', :fa, '00000000-0000-0000-0000-00000000c003', 'revoked', 'ongoing', '{"money":true,"plan":true}', null, now() - interval '1 day', now() - interval '30 days'),
  ('00000000-0000-0000-0000-00000000e004', :fa, '00000000-0000-0000-0000-00000000c004', 'active', 'crisis', '{"money":true}', now() - interval '1 hour', null, now() - interval '30 days'),
  ('00000000-0000-0000-0000-00000000e005', :fa, '00000000-0000-0000-0000-00000000c005', 'active', 'ongoing', '{"money":true}', null, null, now() - interval '30 days');
insert into lab_partners(id, name, slug, key_hash) values ('00000000-0000-0000-0000-00000000b001', 'Lab', 'year-audit', 'x');

-- One or more rows in every table the bundle reads. Guards are off for the seed only.
set session_replication_role = replica;
insert into finance_requests(family_id, requester_id, amount, purpose, category, pay_to) values (:fa, '00000000-0000-0000-0000-0000000001a3', 5, 'p', 'other', 'vendor');
insert into meeting_logs(family_id, member_id, type, name, date) values (:fa, '00000000-0000-0000-0000-0000000001a3', 'AA', 'n', current_date);
insert into appointments(family_id, member_id, kind, title, at) values (:fa, '00000000-0000-0000-0000-0000000001a3', 'therapy', 't', now());
insert into medications(id, family_id, member_id, name, share_with_family) values
  ('00000000-0000-0000-0000-00000000a0a1', :fa, '00000000-0000-0000-0000-0000000001a3', 'shared', true),
  ('00000000-0000-0000-0000-00000000a0a2', :fa, '00000000-0000-0000-0000-0000000001a3', 'private', false),
  ('00000000-0000-0000-0000-00000000a0a3', :fa, '00000000-0000-0000-0000-0000000001a6', 'kid private', false);
insert into dose_logs(family_id, med_id, day, time) values (:fa, '00000000-0000-0000-0000-00000000a0a1', current_date, '08:00'), (:fa, '00000000-0000-0000-0000-00000000a0a2', current_date, '08:00');
insert into chat_messages(family_id, member_id, text) values (:fa, '00000000-0000-0000-0000-0000000001a1', 'hi'), (:fa, '00000000-0000-0000-0000-0000000001a3', 'hello');
insert into boundaries(family_id, owner_id, category, if_text, then_text) values (:fa, '00000000-0000-0000-0000-0000000001a1', 'c', 'i', 't');
insert into goals(family_id, title) values (:fa, 'g');
insert into agenda_items(id, family_id, text, helpers_only) values
  ('00000000-0000-0000-0000-00000000a1a1', :fa, 'everyone', false), ('00000000-0000-0000-0000-00000000a1a2', :fa, 'helpers', true);
insert into wins(family_id, member_id, text) values (:fa, '00000000-0000-0000-0000-0000000001a3', 'w');
insert into check_ins(family_id, member_id, day, mood, stress) values (:fa, '00000000-0000-0000-0000-0000000001a3', current_date, 3, 3);
insert into care_contacts(family_id, name) values (:fa, 'c');
insert into drug_tests(family_id, member_id, day, kind, result) values (:fa, '00000000-0000-0000-0000-0000000001a3', current_date, 'urine', 'negative');
insert into intervention_letters(family_id, author_id, recipient, body, share_family, share_pro) values
  (:fa, '00000000-0000-0000-0000-0000000001a1', 'R', 'private letter', false, false),
  (:fa, '00000000-0000-0000-0000-0000000001a1', 'R', 'family letter', true, false),
  (:fa, '00000000-0000-0000-0000-0000000001a2', 'R', 'pro letter', false, true);
insert into conversation_logs(family_id, member_id, summary) values (:fa, '00000000-0000-0000-0000-0000000001a1', 'mine'), (:fa, '00000000-0000-0000-0000-0000000001a2', 'theirs');
insert into alignment_responses(family_id, member_id, round) values (:fa, '00000000-0000-0000-0000-0000000001a1', '2026-10'), (:fa, '00000000-0000-0000-0000-0000000001a2', '2026-10');
insert into asks(family_id, member_id, kind) values (:fa, '00000000-0000-0000-0000-0000000001a1', 'money');
insert into family_pacts(family_id) values (:fa);
insert into pact_signatures(family_id, member_id, version) values (:fa, '00000000-0000-0000-0000-0000000001a1', 1);
insert into family_scripts(family_id, situation, words) values (:fa, 's', 'w');
insert into treatment_plans(family_id) values (:fa);
insert into trust_steps(family_id, title) values (:fa, 't');
insert into program_progress(family_id, member_id, lesson) values (:fa, '00000000-0000-0000-0000-0000000001a1', 'a1');
insert into family_meetings(family_id) values (:fa);
insert into family_moments(family_id, member_id, situation) values (:fa, '00000000-0000-0000-0000-0000000001a1', 'money');
insert into outreach_messages(family_id, member_id) values (:fa, '00000000-0000-0000-0000-0000000001a1');
insert into warning_observations(family_id, member_id, sign) values (:fa, '00000000-0000-0000-0000-0000000001a1', 's');
insert into naloxone_kits(family_id) values (:fa);
insert into safety_training(family_id, member_id) values (:fa, '00000000-0000-0000-0000-0000000001a1');
insert into family_insights(family_id, data, created_at) select :fa, '{"n":1}', now() - (x || ' days')::interval from generate_series(1, 7) x;
insert into lab_kits(family_id, member_id, lab_id, kit_code) values (:fa, '00000000-0000-0000-0000-0000000001a3', '00000000-0000-0000-0000-00000000b001', 'KIT-12345');
-- A row of another family: never returned.
insert into goals(family_id, title) values (:fb, 'other family');
set session_replication_role = origin;

-- ------------------------------------------------------------------ load_family_bundle
-- As each kind of person, every table's array is exactly what that person's own read of the table gives.
do $$
declare
  u text;
  t text;
  fid uuid := '00000000-0000-0000-0000-0000000000f1';
  bundle jsonb;
  direct jsonb;
  tables text[] := array['finance_requests','meeting_logs','appointments','medications','dose_logs','chat_messages','boundaries','goals','agenda_items','wins','check_ins','care_contacts','drug_tests','intervention_letters','conversation_logs','alignment_responses','asks','family_pacts','pact_signatures','family_scripts','treatment_plans','trust_steps','program_progress','family_meetings','family_moments','outreach_messages','warning_observations','naloxone_kits','safety_training','lab_kits','family_members'];
  counts text;
begin
  foreach u in array array['01','02','03','04','05','06','21','22','23','24','25','26'] loop
    perform pg_temp.be(u);
    bundle := public.load_family_bundle(fid);
    counts := '';
    foreach t in array tables loop
      if t = 'family_members' then
        select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at, x.id), '[]') into direct from family_members x where x.family_id = fid;
      elsif t = 'lab_kits' then
        select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id), '[]') into direct from lab_kits x where x.family_id = fid;
      else
        execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from public.%I x where x.family_id = $1', t) into direct using fid;
      end if;
      perform pg_temp.ok(bundle -> t = direct, format('bundle %s as user %s: %s vs %s', t, u, bundle -> t, direct));
      counts := counts || ' ' || t || '=' || jsonb_array_length(direct);
    end loop;
    select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id), '[]') into direct
      from (select i.id, i.created_at, i.trigger, i.data from family_insights i where i.family_id = fid order by i.created_at desc, i.id limit 5) x;
    perform pg_temp.ok(bundle -> 'family_insights' = direct, 'bundle family_insights as user ' || u);
    perform pg_temp.be(null);
    raise notice 'user %:%  insights=%', u, counts, jsonb_array_length(direct);
  end loop;
end $$;

select pg_temp.be('21');
select pg_temp.ok(jsonb_array_length(public.load_family_bundle(:fa) -> 'family_insights') = 5, 'a practice with every scope reads the 5 newest insights');
select pg_temp.ok(jsonb_array_length(public.load_family_bundle(:fa) -> 'goals') = 1, 'a practice with the plan reads this family''s goals only');
select pg_temp.ok(jsonb_array_length(public.load_family_bundle(:fa) -> 'agenda_items') = 2, 'a practice with the plan keeps today''s access to the agenda');
select pg_temp.be('22');
select pg_temp.ok(jsonb_array_length(public.load_family_bundle(:fa) -> 'goals') = 0, 'a practice with no scopes reads no goals');
select pg_temp.ok(jsonb_array_length(public.load_family_bundle(:fa) -> 'family_insights') = 0, 'a practice with no scopes reads no insights');
select pg_temp.be('23');
select pg_temp.ok(jsonb_array_length(public.load_family_bundle(:fa) -> 'finance_requests') = 0, 'a revoked practice reads nothing');
select pg_temp.be('24');
select pg_temp.ok(jsonb_array_length(public.load_family_bundle(:fa) -> 'finance_requests') = 0, 'an expired SOS link reads nothing');
select pg_temp.be('25');
select pg_temp.ok(jsonb_array_length(public.load_family_bundle(:fa) -> 'finance_requests') = 1, 'a money-only practice reads money');
select pg_temp.ok(jsonb_array_length(public.load_family_bundle(:fa) -> 'goals') = 0, 'a money-only practice reads no goals');
select pg_temp.be('03');
select pg_temp.ok(jsonb_array_length(public.load_family_bundle(:fa) -> 'agenda_items') = 1, 'the person in recovery does not get helper-only items in the bundle');
select pg_temp.ok(jsonb_array_length(public.load_family_bundle(:fa) -> 'family_insights') = 0, 'the person in recovery does not get insights in the bundle');
select pg_temp.be('05');
select pg_temp.ok(jsonb_array_length(public.load_family_bundle(:fa) -> 'goals') = 0, 'someone still pending reads no family rows');
select pg_temp.be(null);
select pg_temp.ok(not has_function_privilege('anon', 'public.load_family_bundle(uuid)', 'execute'), 'the bundle is not for anon');
select pg_temp.ok(has_function_privilege('authenticated', 'public.load_family_bundle(uuid)', 'execute'), 'the bundle is for signed-in users');
select pg_temp.ok((select not prosecdef from pg_proc where oid = 'public.load_family_bundle(uuid)'::regprocedure), 'the bundle runs as the caller');

-- ------------------------------------------------------------------ helper-only agenda items
select pg_temp.be('03');
select pg_temp.ok((select count(*) = 1 from agenda_items where family_id = :fa), 'recovery reads only the shared agenda item');
with u as (update agenda_items set text = 'x' where id = '00000000-0000-0000-0000-00000000a1a2' returning 1) select pg_temp.ok((select count(*) = 0 from u), 'recovery cannot update a helper-only item');
with d as (delete from agenda_items where id = '00000000-0000-0000-0000-00000000a1a2' returning 1) select pg_temp.ok((select count(*) = 0 from d), 'recovery cannot delete a helper-only item');
with u as (update agenda_items set text = 'shared edit' where id = '00000000-0000-0000-0000-00000000a1a1' returning 1) select pg_temp.ok((select count(*) = 1 from u), 'recovery still edits a shared item');
insert into agenda_items(family_id, text) values (:fa, 'old build, no column');
select pg_temp.be('04');
select pg_temp.ok((select count(*) = 3 from agenda_items where family_id = :fa), 'a helper reads all of them');
with u as (update agenda_items set text = 'y' where id = '00000000-0000-0000-0000-00000000a1a2' returning 1) select pg_temp.ok((select count(*) = 1 from u), 'a helper edits a helper-only item');
select pg_temp.be(null);

-- ------------------------------------------------------------------ who approves
select pg_temp.be('01'); select pg_temp.ok(is_family_approver(:fa), 'a parent approves');
select pg_temp.be('04'); select pg_temp.ok(not is_family_approver(:fa), 'a sibling does not when there is a parent');
select pg_temp.be('03'); select pg_temp.ok(not is_family_approver(:fa), 'recovery does not when there is a parent');
select pg_temp.be('05'); select pg_temp.ok(not is_family_approver(:fa), 'someone pending does not');
select pg_temp.be('06'); select pg_temp.ok(is_family_approver(:fb), 'a sibling does when there is no parent');
select pg_temp.be('08'); select pg_temp.ok(not is_family_approver(:fb), 'recovery does not when other account holders exist');
select pg_temp.be('09'); select pg_temp.ok(is_family_approver(:fc), 'the earliest-joined of a recovery-only family does');
select pg_temp.be('10'); select pg_temp.ok(not is_family_approver(:fc), 'the later one does not');
select pg_temp.be(null);

-- ------------------------------------------------------------------ money
-- Family B (no parent): Cal asks; both sisters vote; two are needed.
select pg_temp.be('08');
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to) values
  ('00000000-0000-0000-0000-00000000fa01', :fb, '00000000-0000-0000-0000-0000000001b3', 5, 'p', 'other', 'vendor');
select pg_temp.be('06');
update finance_requests set votes = votes || '{"00000000-0000-0000-0000-0000000001b1":"yes"}' where id = '00000000-0000-0000-0000-00000000fa01';
select pg_temp.ok((select status = 'pending' from finance_requests where id = '00000000-0000-0000-0000-00000000fa01'), 'one yes of two is pending');
select pg_temp.be('07');
update finance_requests set votes = votes || '{"00000000-0000-0000-0000-0000000001b2":"yes"}' where id = '00000000-0000-0000-0000-00000000fa01';
select pg_temp.ok((select status = 'approved' from finance_requests where id = '00000000-0000-0000-0000-00000000fa01'), 'two yeses approve in a family with no parent');
-- Ann asks: Bea is the only other approver, one yes is enough, and Ann can't vote.
select pg_temp.be('06');
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to) values
  ('00000000-0000-0000-0000-00000000fa02', :fb, '00000000-0000-0000-0000-0000000001b1', 5, 'p', 'other', 'vendor');
do $$ begin
  update finance_requests set votes = votes || '{"00000000-0000-0000-0000-0000000001b1":"yes"}' where id = '00000000-0000-0000-0000-00000000fa02';
  raise exception 'FAIL: the requester voted on their own request';
exception when others then
  if sqlerrm not like '%cannot vote on your own%' then raise; end if;
end $$;
-- Cal (not an approver here) can't vote, and Ann can't log a request "for" Bea, who approves.
select pg_temp.be('08');
do $$ begin
  update finance_requests set votes = votes || '{"00000000-0000-0000-0000-0000000001b3":"yes"}' where id = '00000000-0000-0000-0000-00000000fa02';
  raise exception 'FAIL: recovery voted though others approve';
exception when others then
  if sqlerrm not like '%only parents or partners vote%' then raise; end if;
end $$;
select pg_temp.be('06');
do $$ begin
  insert into finance_requests(family_id, requester_id, amount, purpose, category, pay_to) values
    ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000001b2', 5, 'p', 'other', 'vendor');
  raise exception 'FAIL: logged a request for another approver';
exception when others then
  if sqlerrm not like '%logs their own money requests%' then raise; end if;
end $$;
select pg_temp.be('07');
update finance_requests set votes = votes || '{"00000000-0000-0000-0000-0000000001b2":"no"}' where id = '00000000-0000-0000-0000-00000000fa02';
select pg_temp.ok((select status = 'declined' from finance_requests where id = '00000000-0000-0000-0000-00000000fa02'), 'the only other approver declines');
-- A recovery-only couple: Roy asks, Rae (the approver) decides.
select pg_temp.be('10');
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to) values
  ('00000000-0000-0000-0000-00000000fa03', :fc, '00000000-0000-0000-0000-0000000001c2', 5, 'p', 'other', 'vendor');
select pg_temp.be('09');
update finance_requests set votes = votes || '{"00000000-0000-0000-0000-0000000001c1":"yes"}' where id = '00000000-0000-0000-0000-00000000fa03';
select pg_temp.ok((select status = 'approved' from finance_requests where id = '00000000-0000-0000-0000-00000000fa03'), 'the recovery-only family''s approver decides');
-- Family A is as before: a sibling can't vote; two parents decide; a parent's no with two needed declines.
select pg_temp.be('03');
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to) values
  ('00000000-0000-0000-0000-00000000fa04', :fa, '00000000-0000-0000-0000-0000000001a3', 5, 'p', 'other', 'vendor');
select pg_temp.be('04');
do $$ begin
  update finance_requests set votes = votes || '{"00000000-0000-0000-0000-0000000001a4":"yes"}' where id = '00000000-0000-0000-0000-00000000fa04';
  raise exception 'FAIL: a sibling voted though parents approve';
exception when others then
  if sqlerrm not like '%only parents or partners vote%' then raise; end if;
end $$;
select pg_temp.be('01');
update finance_requests set votes = votes || '{"00000000-0000-0000-0000-0000000001a1":"no"}' where id = '00000000-0000-0000-0000-00000000fa04';
select pg_temp.ok((select status = 'declined' from finance_requests where id = '00000000-0000-0000-0000-00000000fa04'), 'a no with two needed of two declines');
select pg_temp.be(null);

-- ------------------------------------------------------------------ ai_allowed / connected_at
select pg_temp.ok((select not ai_allowed from family_links where id = '00000000-0000-0000-0000-00000000e001'), 'AI is off by default');
select pg_temp.ok(has_function_privilege('authenticated', 'public.set_link_ai(uuid, boolean)', 'execute'), 'set_link_ai is for signed-in users');
select pg_temp.ok(not has_function_privilege('anon', 'public.set_link_ai(uuid, boolean)', 'execute'), 'set_link_ai is not for anon');
do $$
declare u text;
begin
  foreach u in array array['03', '04', '05', '21', '06'] loop
    perform pg_temp.be(u);
    begin
      perform public.set_link_ai('00000000-0000-0000-0000-00000000e001', true);
      raise exception 'FAIL: user % changed AI for the family', u;
    exception when others then
      if sqlerrm not like 'only a parent%' then raise; end if;
    end;
    perform pg_temp.be(null);
  end loop;
end $$;
select pg_temp.be('01');
select set_link_ai('00000000-0000-0000-0000-00000000e001', true);
select pg_temp.ok((select ai_allowed from family_links where id = '00000000-0000-0000-0000-00000000e001'), 'a parent turns AI on');
-- Connecting again to a live link keeps the choice and when it was made: reports and the 13-week check start from it.
select pg_temp.be(null);
update family_links set connected_at = now() - interval '30 days' where id = '00000000-0000-0000-0000-00000000e001';
select pg_temp.be('01');
select connect_org(:fa, 'YEARO1', '{"money":true}');
select pg_temp.be(null);
select pg_temp.ok((select ai_allowed and connected_at < now() - interval '29 days' and created_at < now() - interval '29 days' from family_links where id = '00000000-0000-0000-0000-00000000e001'), 'connecting again keeps the choice, connected_at and created_at');
-- Reconnecting a revoked link starts with AI off.
update family_links set ai_allowed = true where id = '00000000-0000-0000-0000-00000000e003';
select pg_temp.be('01');
select connect_org(:fa, 'YEARO3', '{"money":true}');
select pg_temp.be(null);
select pg_temp.ok((select status = 'active' and not ai_allowed and connected_at > created_at from family_links where id = '00000000-0000-0000-0000-00000000e003'), 'a reconnected link starts with AI off');
-- A new link's connected_at is set; an accepted handoff moves it on the on-conflict branch too.
select pg_temp.be('21');
select create_handoff(:fa, '00000000-0000-0000-0000-00000000c001', 'YEARO2', 'n', false, false, false) as handoff_id \gset
select pg_temp.be('01');
update family_links set connected_at = now() - interval '5 days', ai_allowed = false where id = '00000000-0000-0000-0000-00000000e002';
select decide_handoff(:'handoff_id', true, '{"money":false}');
select pg_temp.be(null);
select pg_temp.ok((select connected_at > now() - interval '1 minute' from family_links where id = '00000000-0000-0000-0000-00000000e002'), 'an accepted handoff moves connected_at');
-- An SOS that takes over a practice's ended link starts with AI off too.
insert into organizations(id, name, kind, connect_code, is_crisis_line) values ('00000000-0000-0000-0000-00000000c0c1', 'Crisis', 'interventionist', 'YEARCC', true);
insert into family_links(id, family_id, org_id, status, kind, scopes, revoked_at, ai_allowed, created_at, connected_at) values
  ('00000000-0000-0000-0000-00000000e0c1', :fa, '00000000-0000-0000-0000-00000000c0c1', 'revoked', 'ongoing', '{}', now() - interval '1 day', true, now() - interval '9 days', now() - interval '9 days');
insert into crisis_credits(family_id, source) values (:fa, 'admin');
select pg_temp.be('01');
select start_crisis_session(:fa);
select pg_temp.be(null);
select pg_temp.ok((select not ai_allowed and connected_at > now() - interval '1 minute' and created_at < now() - interval '8 days' from family_links where id = '00000000-0000-0000-0000-00000000e0c1'), 'an SOS starts with AI off and a new connected_at');
select pg_temp.ok((select paged_at is null from crisis_sessions where link_id = '00000000-0000-0000-0000-00000000e0c1'), 'a new session has not been paged');

-- ------------------------------------------------------------------ only one crisis line
do $$ begin
  update organizations set is_crisis_line = true where id = '00000000-0000-0000-0000-00000000c001';
  raise exception 'FAIL: a second crisis line was allowed';
exception when unique_violation then null;
end $$;
update organizations set is_crisis_line = false where id = '00000000-0000-0000-0000-00000000c0c1';
update organizations set is_crisis_line = true where id = '00000000-0000-0000-0000-00000000c001';
update organizations set is_crisis_line = false where id = '00000000-0000-0000-0000-00000000c001';

-- ------------------------------------------------------------------ pending handoffs and invites
do $$ begin
  insert into care_handoffs(family_id, to_org, from_org_name, to_org_name, to_org_kind) values
    ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c006', 'a', 'b', 'therapist'),
    ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c006', 'a', 'b', 'therapist');
  raise exception 'FAIL: two pending handoffs to one practice';
exception when unique_violation then null;
end $$;
select pg_temp.be('21');
select create_handoff(:fa, '00000000-0000-0000-0000-00000000c001', 'YEARO6', 'n', false, false, false);
do $$ begin
  perform public.create_handoff('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c001', 'YEARO6', 'n', false, false, false);
  raise exception 'FAIL: a second pending handoff';
exception when others then
  if sqlerrm <> 'already pending' then raise; end if;
end $$;
select pg_temp.be(null);

-- ------------------------------------------------------------------ cancel_pending_request
select pg_temp.be('05');
select pg_temp.ok(cancel_pending_request() = 1, 'the pending request is removed');
select pg_temp.ok(cancel_pending_request() = 0, 'nothing more to remove');
select pg_temp.be('01');
select pg_temp.ok(cancel_pending_request() = 0, 'an active member is not removed');
select pg_temp.be(null);
select pg_temp.ok((select count(*) = 0 from family_members where id = '00000000-0000-0000-0000-0000000001a5'), 'the request is gone');
select pg_temp.ok((select count(*) = 1 from family_members where id = '00000000-0000-0000-0000-0000000001a1'), 'the parent stays');
select pg_temp.ok(not has_function_privilege('anon', 'public.cancel_pending_request()', 'execute'), 'not for anon');
-- They can start another family now.
select pg_temp.be('05');
select create_family('Mine', 'Newbie', 'recovery', '') as new_family \gset
select pg_temp.be(null);
select pg_temp.ok((select stage = 'recovery' from families where id = :'new_family'), 'a family started by the person in recovery is in recovery');
select pg_temp.be('11');
select create_family('Other', 'Sib', 'sibling', '') as other_family \gset
select pg_temp.be(null);
select pg_temp.ok((select stage = 'active' from families where id = :'other_family'), 'anyone else''s family starts as it did');

-- ------------------------------------------------------------------ insights
update family_links set scopes = '{"money":true,"meetings":true,"appointments":true,"meds":true,"tests":true,"plan":true,"checkins":true,"chat":true}' where id = '00000000-0000-0000-0000-00000000e001';
select pg_temp.be('21'); select pg_temp.ok((select count(*) = 7 from family_insights where family_id = :fa), 'insights on: the practice reads them');
select pg_temp.be('01'); select pg_temp.ok((select count(*) = 7 from family_insights where family_id = :fa), 'insights on: a helper reads them');
select pg_temp.be(null);
update families set insights_enabled = false where id = :fa;
select pg_temp.be('21'); select pg_temp.ok((select count(*) = 0 from family_insights where family_id = :fa), 'insights off: the practice reads none');
select pg_temp.be('01'); select pg_temp.ok((select count(*) = 0 from family_insights where family_id = :fa), 'insights off: a helper reads none');
select pg_temp.be(null);
update families set insights_enabled = true where id = :fa;

-- ------------------------------------------------------------------ goals.steps
do $$ begin
  insert into goals(family_id, title, steps) values ('00000000-0000-0000-0000-0000000000f1', 'bad', '{"a":1}');
  raise exception 'FAIL: goal steps that are not a list';
exception when check_violation then null;
end $$;
insert into goals(family_id, title, steps) values (:fa, 'good', '[{"text":"a","done":false}]');
select pg_temp.ok((select convalidated from pg_constraint where conname = 'goals_steps_is_array'), 'the constraint is validated when old rows pass');

-- ------------------------------------------------------------------ Live Coaching usage
select pg_temp.be('01');
select pg_temp.ok(bump_live_usage(), 'no argument (a function not yet redeployed) counts a cue');
select pg_temp.ok(bump_live_usage('cue'), 'a cue');
select pg_temp.ok(bump_live_usage('help'), 'help');
select pg_temp.ok(bump_live_usage('debrief'), 'a debrief');
select pg_temp.be(null);
select pg_temp.ok((select count = 2 and other_count = 2 from live_coach_usage where user_id = '00000000-0000-0000-0000-000000000001'), 'only cues on the cue count');
select pg_temp.be('01');
do $$ begin
  perform public.refund_live_usage('00000000-0000-0000-0000-000000000001', 'cue');
  raise exception 'FAIL: the app gave itself back a use';
exception when insufficient_privilege then null;
end $$;
select pg_temp.be(null);
select refund_live_usage('00000000-0000-0000-0000-000000000001', 'cue');
select refund_live_usage('00000000-0000-0000-0000-000000000001', 'help');
select pg_temp.ok((select count = 1 and other_count = 1 from live_coach_usage where user_id = '00000000-0000-0000-0000-000000000001'), 'a failed call is given back');
update live_coach_usage set count = 150 where user_id = '00000000-0000-0000-0000-000000000001';
select pg_temp.be('01');
select pg_temp.ok(not bump_live_usage('cue'), 'the 151st cue is refused');
select pg_temp.ok(bump_live_usage('help'), 'help still works after the cue limit');
select pg_temp.be(null);
update live_coach_usage set other_count = 100 where user_id = '00000000-0000-0000-0000-000000000001';
select pg_temp.be('01');
select pg_temp.ok(not bump_live_usage('debrief'), 'help and debrief have a limit of their own');
select pg_temp.be(null);

-- ------------------------------------------------------------------ renaming and appointments
select pg_temp.be('04');
update family_members set name = 'Sis Renamed', color = '#000000' where id = '00000000-0000-0000-0000-0000000001a4';
select pg_temp.ok((select name = 'Sis Renamed' and color = '#000000' from family_members where id = '00000000-0000-0000-0000-0000000001a4'), 'your own row stays yours to change');
update family_members set name = 'Hacked', relation = 'x', color = '#111111', meeting_goal = 3 where id = '00000000-0000-0000-0000-0000000001a1';
select pg_temp.ok((select name = 'Mom' and relation = 'mom' and color <> '#111111' and meeting_goal = 3 from family_members where id = '00000000-0000-0000-0000-0000000001a1'), 'someone else''s name stays; meeting_goal is still editable');
update family_members set name = 'Kiddo' where id = '00000000-0000-0000-0000-0000000001a6';
select pg_temp.ok((select name = 'Kiddo' from family_members where id = '00000000-0000-0000-0000-0000000001a6'), 'a member with no account can still be renamed');
select pg_temp.be(null);
update family_members set name = 'Admin Edit' where id = '00000000-0000-0000-0000-0000000001a1';
select pg_temp.ok((select name = 'Admin Edit' from family_members where id = '00000000-0000-0000-0000-0000000001a1'), 'the server and admins still can');
update family_members set name = 'Mom' where id = '00000000-0000-0000-0000-0000000001a1';

insert into appointments(id, family_id, member_id, kind, title, at) values
  ('00000000-0000-0000-0000-00000000ab01', :fa, '00000000-0000-0000-0000-0000000001a3', 'therapy', 'Sam''s', now()),
  ('00000000-0000-0000-0000-00000000ab02', :fa, '00000000-0000-0000-0000-0000000001a6', 'therapy', 'Kid''s', now());
select pg_temp.be('04');
with u as (update appointments set status = 'missed' where id = '00000000-0000-0000-0000-00000000ab01' returning 1) select pg_temp.ok((select count(*) = 0 from u), 'a helper can''t mark someone else''s appointment');
with u as (update appointments set status = 'attended' where id = '00000000-0000-0000-0000-00000000ab02' returning 1) select pg_temp.ok((select count(*) = 1 from u), 'anyone checks in for a member with no account');
with d as (delete from appointments where id = '00000000-0000-0000-0000-00000000ab01' returning 1) select pg_temp.ok((select count(*) = 0 from d), 'a non-approver can''t delete someone else''s appointment');
insert into appointments(family_id, member_id, kind, title, at) values (:fa, '00000000-0000-0000-0000-0000000001a3', 'therapy', 'booked for Sam', now());
do $$ begin
  insert into appointments(family_id, member_id, kind, title, at, status) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000001a3', 'therapy', 'fake', now(), 'missed');
  raise exception 'FAIL: logged a missed appointment for someone else';
exception when insufficient_privilege then null;
end $$;
select pg_temp.be('03');
with u as (update appointments set status = 'attended' where id = '00000000-0000-0000-0000-00000000ab01' returning 1) select pg_temp.ok((select count(*) = 1 from u), 'the person marks their own');
select pg_temp.be('01');
with d as (delete from appointments where id = '00000000-0000-0000-0000-00000000ab01' returning 1) select pg_temp.ok((select count(*) = 1 from d), 'an approver can delete');
select pg_temp.be('21');
select pg_temp.ok((select count(*) >= 1 from appointments where family_id = :fa), 'a practice with the scope still reads');
select pg_temp.be(null);

-- ------------------------------------------------------------------ account deletion
insert into crisis_sessions(id, family_id, ends_at, source) values ('00000000-0000-0000-0000-00000000cc01', :fa, now() - interval '1 day', 'purchased'),
  ('00000000-0000-0000-0000-00000000cc02', :fa, now() - interval '1 day', 'purchased'), ('00000000-0000-0000-0000-00000000cc03', :fa, now() - interval '1 day', 'purchased');
insert into crisis_session_reports(session_id, family_id, started_at, ended_at, message_count, summary, transcript) values
  ('00000000-0000-0000-0000-00000000cc01', :fa, now() - interval '2 days', now() - interval '1 day', 3, 'Sis said: I am scared.',
   '[{"at":"2026-10-01T00:00:00Z","from":"Sis Renamed (sister)","text":"I am scared","urgent":true,"sender_member_id":"00000000-0000-0000-0000-0000000001a4"},
     {"at":"2026-10-01T00:01:00Z","from":"Dad (dad)","text":"keep","urgent":false,"sender_member_id":"00000000-0000-0000-0000-0000000001a2"},
     {"at":"2026-10-01T00:02:00Z","from":"Pat (interventionist)","text":"staff","urgent":false,"sender_member_id":null}]'),
  -- An older transcript: no ids. The relation has changed since it was stored.
  ('00000000-0000-0000-0000-00000000cc02', :fa, now() - interval '2 days', now() - interval '1 day', 3, 'Old summary',
   '[{"at":"2026-09-01T00:00:00Z","from":"Sis Renamed (family)","text":"old words","urgent":false},
     {"at":"2026-09-01T00:01:00Z","from":"Mom (mom)","text":"keep","urgent":false},
     {"at":"2026-09-01T00:02:00Z","from":"Sis Renamed (interventionist)","text":"staff of the same name","urgent":false}]'),
  ('00000000-0000-0000-0000-00000000cc03', :fa, now() - interval '2 days', now() - interval '1 day', 1, 'Nothing from them',
   '[{"at":"2026-09-01T00:00:00Z","from":"Mom (mom)","text":"untouched","urgent":false}]');
insert into agenda_items(family_id, added_by, text) values (:fa, '00000000-0000-0000-0000-0000000001a4', 'a note of theirs');
select pg_temp.ok(delete_account_membership('00000000-0000-0000-0000-0000000001a4') = 'member', 'the member leaves, the family stays');
select pg_temp.ok(not exists (select 1 from agenda_items where text = 'a note of theirs'), 'their agenda note leaves with them');
select pg_temp.ok((select transcript -> 0 ->> 'text' = '[Removed: this person deleted their account.]' and transcript -> 0 ->> 'from' = 'Former family member' and (transcript -> 0 -> 'urgent')::boolean
                     and transcript -> 1 ->> 'text' = 'keep' and transcript -> 2 ->> 'text' = 'staff'
                     and summary like 'Summary removed%' and jsonb_array_length(transcript) = 3
                     from crisis_session_reports where session_id = '00000000-0000-0000-0000-00000000cc01'), 'their lines go, by id; the others keep theirs, in order; the summary goes');
select pg_temp.ok((select transcript -> 0 ->> 'text' like '[Removed%' and transcript -> 1 ->> 'text' = 'keep' and transcript -> 2 ->> 'text' = 'staff of the same name' and summary like 'Summary removed%'
                     from crisis_session_reports where session_id = '00000000-0000-0000-0000-00000000cc02'), 'older lines go by name; staff lines of the same name stay');
select pg_temp.ok((select summary = 'Nothing from them' and transcript -> 0 ->> 'text' = 'untouched' from crisis_session_reports where session_id = '00000000-0000-0000-0000-00000000cc03'), 'a report without them is untouched');
select pg_temp.ok((select count(*) = 0 from family_insights where family_id = :fa), 'that family''s stored insights go');
-- A read that was running when they left can't store their words afterward.
do $$ begin
  insert into family_insights(family_id, data, created_at) values ('00000000-0000-0000-0000-0000000000f1', '{}', now() - interval '30 seconds');
  raise exception 'FAIL: an insight read before the delete was stored';
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
end $$;
-- Someone only pending changes nothing of the family's.
insert into family_insights(family_id, data, created_at) values (:fa, '{}', now() + interval '1 minute');
insert into family_members(id, family_id, user_id, name, role, status) values ('00000000-0000-0000-0000-0000000001a9', :fa, '00000000-0000-0000-0000-000000000011', 'Mom', 'sibling', 'pending');
select pg_temp.ok(delete_account_membership('00000000-0000-0000-0000-0000000001a9') = 'member', 'a pending request is withdrawn');
select pg_temp.ok((select count(*) = 1 from family_insights where family_id = :fa), 'insights stay when only a pending request went');
select pg_temp.ok((select summary = 'Nothing from them' from crisis_session_reports where session_id = '00000000-0000-0000-0000-00000000cc03'), 'someone pending of the same name redacts nothing');

-- ------------------------------------------------------------------ deleting a user directly
delete from auth.users where id = '00000000-0000-0000-0000-000000000002';
select pg_temp.ok((select user_id is null and name = 'Dad' from family_members where id = '00000000-0000-0000-0000-0000000001a2'), 'deleting a user directly clears the member''s account');
delete from auth.users where id = '00000000-0000-0000-0000-000000000022';
select pg_temp.ok((select user_id is null from org_staff where id = '00000000-0000-0000-0000-00000000d002'), 'deleting a user directly clears the staff member''s account');
select pg_temp.be('01');
do $$ begin
  update family_members set user_id = null where id = '00000000-0000-0000-0000-0000000001a1';
  raise exception 'FAIL: a direct update cleared an account';
exception when others then
  if sqlerrm not like 'cannot reassign%' then raise; end if;
end $$;
select pg_temp.be(null);

-- ------------------------------------------------------------------ a practice plan moved by a restore
insert into organizations(id, name, kind, connect_code, plan, plan_until, billing_period) values
  ('00000000-0000-0000-0000-00000000c0a1', 'From', 'therapist', 'YEARM1', 'practice', now() + interval '20 days', 'monthly'),
  ('00000000-0000-0000-0000-00000000c0a2', 'To', 'therapist', 'YEARM2', 'solo', now() - interval '2 days', 'quarterly'),
  ('00000000-0000-0000-0000-00000000c0a3', 'New', 'therapist', 'YEARM3', 'none', null, null);
insert into practice_billing(org_id, source, apple_user_id, status, plan, period, last_payment_at, note) values
  ('00000000-0000-0000-0000-00000000c0a1', 'apple', '00000000-0000-0000-0000-000000000006', 'active', 'practice', 'monthly', now() - interval '1 day', 'admin line'),
  ('00000000-0000-0000-0000-00000000c0a2', 'square', null, 'past_due', 'solo', 'quarterly', null, E'A renewal payment failed.\nadmin keeps this');
update practice_billing set square_subscription_id = 'SUB' where org_id = '00000000-0000-0000-0000-00000000c0a2';
select pg_temp.ok(not has_function_privilege('authenticated', 'public.move_apple_plan(uuid, uuid, uuid, timestamptz, boolean, text[])', 'execute'), 'only the service role moves a plan');
select pg_temp.ok(has_function_privilege('service_role', 'public.move_apple_plan(uuid, uuid, uuid, timestamptz, boolean, text[])', 'execute'), 'the webhook can');
select pg_temp.ok(move_apple_plan('00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-00000000c0a2', '00000000-0000-0000-0000-000000000007', now(), true, array['A renewal payment failed.']), 'moved');
select pg_temp.ok((select plan = 'practice' and plan_until > now() + interval '19 days' and billing_period = 'monthly' from organizations where id = '00000000-0000-0000-0000-00000000c0a2'), 'the new practice has the plan');
select pg_temp.ok((select plan_until <= now() and plan = 'practice' from organizations where id = '00000000-0000-0000-0000-00000000c0a1'), 'the old one''s time ends');
select pg_temp.ok((select source = 'apple' and apple_user_id = '00000000-0000-0000-0000-000000000007' and status = 'active' and plan = 'practice' and period = 'monthly' and square_subscription_id is null and note = 'admin keeps this'
                     and last_payment_at is not null from practice_billing where org_id = '00000000-0000-0000-0000-00000000c0a2'), 'the new row: the buyer, the plan, Square gone, stale notes gone, others kept');
select pg_temp.ok((select apple_user_id is null and status = 'canceled' and note like E'admin line\nThe App Store plan moved%' from practice_billing where org_id = '00000000-0000-0000-0000-00000000c0a1'), 'the old row says why');
select pg_temp.ok(not move_apple_plan('00000000-0000-0000-0000-00000000c0a3', '00000000-0000-0000-0000-00000000c0a2', '00000000-0000-0000-0000-000000000007', now(), false, null), 'a practice with no App Store row moves nothing');
-- A new row, where the receiving practice had none.
update practice_billing set status = 'canceling', apple_user_id = '00000000-0000-0000-0000-000000000007' where org_id = '00000000-0000-0000-0000-00000000c0a2';
select pg_temp.ok(move_apple_plan('00000000-0000-0000-0000-00000000c0a2', '00000000-0000-0000-0000-00000000c0a3', '00000000-0000-0000-0000-000000000006', now(), false, null), 'moved to a practice with no row');
select pg_temp.ok((select status = 'canceling' and note is null from practice_billing where org_id = '00000000-0000-0000-0000-00000000c0a3'), 'a canceling plan stays canceling');

-- SOS and urgent messages don't reach the person in recovery. Each message stores its audience as it's written.
\set fam '''00000000-0000-0000-0000-0000000000a9'''
\set mom '''00000000-0000-0000-0000-00000000a0a1'''
\set sam '''00000000-0000-0000-0000-00000000a0a2'''
\set line '''00000000-0000-0000-0000-00000000b0b1'''
\set plain '''00000000-0000-0000-0000-00000000b0b2'''
\set linel '''00000000-0000-0000-0000-00000000e0e1'''
\set founder '''00000000-0000-0000-0000-00000000d0d1'''
\set pat '''00000000-0000-0000-0000-00000000d0d2'''
insert into families(id, name) values (:fam, 'Hidden');
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000000a1'), ('00000000-0000-0000-0000-0000000000a2') on conflict do nothing;
insert into family_members(id, family_id, user_id, name, role, relation, status) values
  (:mom, :fam, '00000000-0000-0000-0000-0000000000a1', 'Mom', 'parent', 'Mom', 'active'),
  (:sam, :fam, '00000000-0000-0000-0000-0000000000a2', 'Sam', 'recovery', 'Son', 'active');
insert into organizations(id, name, kind, is_crisis_line) values (:line, 'Line', 'interventionist', true), (:plain, 'Plain', 'interventionist', false);
insert into org_staff(id, org_id, user_id, name, role, status) values (:founder, :line, null, 'Founder', 'owner', 'active'), (:pat, :plain, null, 'Pat', 'owner', 'active');
insert into family_links(id, family_id, org_id, status, kind, scopes, connected_by) values
  ('00000000-0000-0000-0000-00000000e0e2', :fam, :plain, 'active', 'ongoing', '{}', :mom);
alter table care_messages disable trigger guard_care_message;
create function pg_temp.say(tag int, oid uuid, member uuid, staff uuid, body text, ago interval, is_urgent boolean default false) returns void language sql as $$
  insert into care_messages(id, family_id, org_id, sender_member_id, sender_staff_id, text, urgent, at)
  values (('00000000-0000-0000-0000-0000000f' || lpad(tag::text, 4, '0'))::uuid, '00000000-0000-0000-0000-0000000000a9', oid, member, staff, body, is_urgent, now() - ago);
$$;
create function pg_temp.sam_reads(oid uuid) returns text language plpgsql as $$
declare r text;
begin
  perform pg_temp.be('a2');
  select string_agg(right(id::text, 4), ',' order by id) into r from care_messages where family_id = '00000000-0000-0000-0000-0000000000a9' and org_id = oid and text not like 'Asked for help%';
  perform pg_temp.be(null);
  return coalesce(r, '');
end $$;
-- An ordinary thread: everyone reads it.
select pg_temp.say(1, :plain, :mom, null, 'see you Tuesday', '3 days');
select pg_temp.say(2, :plain, null, :pat, 'see you then', '3 days');
-- Mom's urgent message, the answer, and the rest of the emergency stay away from Sam.
select pg_temp.say(3, :plain, :mom, null, 'he threatened me', '2 hours', true);
select pg_temp.say(4, :plain, null, :pat, 'are you safe?', '119 minutes');
select pg_temp.say(5, :plain, :mom, null, 'he took the keys', '118 minutes');
select pg_temp.say(6, :plain, null, :pat, 'call 911, do not go home', '117 minutes');
select pg_temp.ok(pg_temp.sam_reads(:plain) = '0001,0002', 'an urgent message, the answers and what follows stay away from the person in recovery');
-- Sam writes himself: he reads what he wrote and the answer to it, not what came before.
select pg_temp.say(7, :plain, :sam, null, 'whats going on', '60 minutes');
select pg_temp.say(8, :plain, null, :pat, 'we can talk Thursday', '59 minutes');
select pg_temp.ok(pg_temp.sam_reads(:plain) = '0001,0002,0007,0008', 'someone in recovery reads their own message and the answer to it');
select pg_temp.be('a1');
select pg_temp.ok((select count(*) = 8 from care_messages where family_id = :fam), 'a helper reads the whole thread');
select pg_temp.be(null);
-- A day later a routine message reaches everyone, and the privacy doesn't depend on the urgent message surviving.
select pg_temp.ok(not (care_message_audience(:fam, :plain, null, false, now() + interval '2 days')).hidden, 'a practice''s routine message a day after answering reaches everyone');
-- An urgent message nobody has answered: the first answer stays private however late it is, for a week.
insert into organizations(id, name, kind) values ('00000000-0000-0000-0000-00000000b0b3', 'Third', 'interventionist');
insert into org_staff(id, org_id, name, role, status) values ('00000000-0000-0000-0000-00000000d0d3', '00000000-0000-0000-0000-00000000b0b3', 'Lee', 'owner', 'active');
insert into family_links(id, family_id, org_id, status, kind, scopes, connected_by) values ('00000000-0000-0000-0000-00000000e0e3', :fam, '00000000-0000-0000-0000-00000000b0b3', 'active', 'ongoing', '{}', :mom);
select pg_temp.say(30, '00000000-0000-0000-0000-00000000b0b3', :mom, null, 'he had a knife', '30 hours', true);
select pg_temp.ok((care_message_audience(:fam, '00000000-0000-0000-0000-00000000b0b3', null, false, now())).hidden, 'the first answer to an urgent message stays private past 24 hours');
select pg_temp.ok(not (care_message_audience(:fam, '00000000-0000-0000-0000-00000000b0b3', null, false, now() + interval '8 days')).hidden, 'not for good: a message a week later is a routine one');
-- The practice can say who a message is for.
select pg_temp.ok(not (care_message_audience(:fam, '00000000-0000-0000-0000-00000000b0b3', null, false, now(), 'everyone')).hidden, 'a practice can send to everyone outside a session');
select pg_temp.ok((care_message_audience(:fam, :plain, null, false, now(), 'helpers')).hidden, 'a practice can keep a reply to helpers');
select pg_temp.ok((care_message_audience(:fam, :plain, null, false, now(), null, :sam)).answers = :sam, 'a practice can answer someone who wrote in the thread');
select pg_temp.ok((care_message_audience(:fam, '00000000-0000-0000-0000-00000000b0b3', null, false, now(), null, :sam)).answers is distinct from :sam, 'not someone who has no part in the thread');
-- A client's forged audience is ignored on a family member's message.
select pg_temp.ok(not (care_message_audience(:fam, :plain, :sam, false, now(), 'helpers', :mom)).hidden, 'a family member can''t set the audience');
delete from care_messages where id = '00000000-0000-0000-0000-0000000f0003';
select pg_temp.ok(pg_temp.sam_reads(:plain) = '0001,0002,0007,0008', 'the answer stays private after the urgent message is gone');
-- Mom's SOS: Sam sees neither it nor the link, is offered Start, and asking for help joins it free and pages the line.
insert into family_links(id, family_id, org_id, status, kind, scopes, expires_at, connected_by) values (:linel, :fam, :line, 'active', 'crisis', '{}', now() + interval '20 hours', :mom);
insert into crisis_sessions(family_id, link_id, started_by, started_at, ends_at, source) values (:fam, :linel, :mom, now() - interval '4 hours', now() + interval '20 hours', 'included');
select pg_temp.say(9, :line, :mom, null, 'he has a knife', '3 hours', true);
select pg_temp.say(10, :line, null, :founder, 'leave the house', '179 minutes');
select pg_temp.ok(pg_temp.sam_reads(:line) = '', 'someone in recovery reads nothing of a helper''s SOS');
select pg_temp.be('a2');
select pg_temp.ok((select count(*) = 0 from family_links where id = :linel), 'a helper''s crisis link is out of sight');
select pg_temp.ok((select count(*) = 0 from crisis_sessions where link_id = :linel), 'a helper''s session is out of sight');
select pg_temp.ok((crisis_line_status(:fam)->>'included_remaining')::int = 1, 'someone in recovery is offered Start, not a purchase, with a session open');
select pg_temp.ok(start_crisis_session(:fam) = :linel, 'asking for help joins the open session');
select pg_temp.ok((select count(*) = 1 from family_links where id = :linel), 'once joined, the link is theirs to see');
select pg_temp.be(null);
select pg_temp.ok((select count(*) = 1 from crisis_sessions where link_id = :linel), 'joining makes no new session and spends nothing');
select pg_temp.say(11, :line, :sam, null, 'i need help too', '10 minutes');
select pg_temp.say(12, :line, null, :founder, 'here for you', '9 minutes');
select pg_temp.say(13, :line, :mom, null, 'he is still here', '8 minutes');
select pg_temp.say(14, :line, null, :founder, 'stay in the bedroom', '7 minutes');
select pg_temp.ok(pg_temp.sam_reads(:line) = '0011,0012', 'in a session the practice answers whoever wrote last; a helper''s lines and the answers to them stay hidden');
-- A session helper reopened later: Sam's old part in it doesn't bring the link back.
update crisis_sessions set started_at = now() - interval '60 days', ends_at = now() - interval '59 days', started_by = :sam where link_id = :linel;
delete from crisis_participants;
insert into crisis_sessions(family_id, link_id, started_by, started_at, ends_at, source) values (:fam, :linel, :mom, now() - interval '1 minute', now() + interval '20 hours', 'included');
select pg_temp.be('a2');
select pg_temp.ok((select count(*) = 0 from family_links where id = :linel), 'an old session of theirs doesn''t bring back a helper''s new one');
select pg_temp.be(null);
select pg_temp.ok((care_message_audience(:fam, :line, null, false, now())).hidden, 'a practice''s reply in a helper''s new session stays private');
-- The line as an ongoing practice is an ordinary thread again.
update family_links set kind = 'ongoing', expires_at = null where id = :linel;
select pg_temp.ok((select count(*) = 0 from crisis_sessions where link_id = :linel and ends_at > now()), 'becoming a client ends the session');
delete from care_messages where org_id = :line;
select pg_temp.say(15, :line, null, :founder, 'hi Sam, first session is Tuesday', '0 seconds');
select pg_temp.ok(pg_temp.sam_reads(:line) = '0015', 'a crisis line that became the family''s practice reaches everyone');
-- An invitation from the crisis line is for those who decide.
update family_links set kind = 'crisis', expires_at = now() + interval '1 hour' where id = :linel;
insert into care_handoffs(id, family_id, from_org, to_org, from_org_name, to_org_name, to_org_kind, kind, note) values
  ('00000000-0000-0000-0000-0000000fa001', :fam, :line, :line, 'Line', 'Line', 'interventionist', 'invite', 'after what happened Tuesday');
select pg_temp.be('a2');
select pg_temp.ok((select count(*) = 0 from care_handoffs where family_id = :fam), 'a crisis line invitation stays away from the person in recovery');
select pg_temp.be('a1');
select pg_temp.ok((select count(*) = 1 from care_handoffs where family_id = :fam), 'an approver sees it');
select pg_temp.be(null);
alter table care_messages enable trigger guard_care_message;

-- The recovery date is the helpers' to set when a family has helpers.
select pg_temp.be('a2');
do $$ begin
  update families set recovery_start_day = '2024-01-01' where id = '00000000-0000-0000-0000-0000000000a9';
  raise exception 'FAIL: someone in recovery changed the date with helpers in the family';
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
end $$;
select pg_temp.be('a1');
update families set recovery_start_day = '2024-01-01' where id = '00000000-0000-0000-0000-0000000000a9';
select pg_temp.ok((select recovery_start_day = '2024-01-01' from families where id = '00000000-0000-0000-0000-0000000000a9'), 'a helper can set the recovery date');
select pg_temp.be(null);

-- A session someone in recovery started stays theirs when a helper writes in it, unless the helper's message is urgent.
alter table care_messages disable trigger guard_care_message;
delete from care_handoffs where family_id = :fam;
delete from care_messages where org_id = :line;
update family_links set kind = 'crisis', status = 'active', expires_at = now() + interval '20 hours', connected_by = :sam where id = :linel;
insert into crisis_sessions(family_id, link_id, started_by, started_at, ends_at, source) values (:fam, :linel, :sam, now() - interval '4 hours', now() + interval '20 hours', 'included');
select pg_temp.say(40, :line, :sam, null, 'i took everything', '3 hours');
select pg_temp.say(41, :line, :mom, null, 'i am on my way', '2 hours');
select pg_temp.ok((care_message_audience(:fam, :line, null, false, now())).answers = :sam, 'a helper writing doesn''t cut off who started the session');
select pg_temp.say(42, :line, :mom, null, 'he has a gun', '1 hour', true);
select pg_temp.ok((care_message_audience(:fam, :line, null, false, now())).answers = :mom, 'a helper''s urgent message is answered privately');
alter table care_messages enable trigger guard_care_message;

-- Someone in recovery who joined a helper's session and hasn't been answered isn't cut off by a helper's ordinary message.
alter table care_messages disable trigger guard_care_message;
delete from care_messages where org_id = :line;
delete from crisis_sessions where link_id = :linel;
update family_links set connected_by = :mom where id = :linel;
insert into crisis_sessions(family_id, link_id, started_by, started_at, ends_at, source) values (:fam, :linel, :mom, now() - interval '4 hours', now() + interval '20 hours', 'included');
select pg_temp.say(50, :line, :sam, null, 'Asked for help here. / Pidió ayuda aquí.', '3 hours', true);
select pg_temp.say(51, :line, :mom, null, 'i am here too', '2 hours');
select pg_temp.ok((care_message_audience(:fam, :line, null, false, now())).answers = :sam, 'a joiner with no answer yet is who the next reply reaches');
select pg_temp.say(52, :line, null, :founder, 'are you safe?', '90 minutes');
select pg_temp.say(53, :line, :mom, null, 'yes i am', '1 hour');
select pg_temp.ok((care_message_audience(:fam, :line, null, false, now())).answers = :mom, 'once answered, the last writer again');
alter table care_messages enable trigger guard_care_message;
-- Deleting an account stamps the family's insights, so a read already running can't store that person's words.
select pg_temp.ok(pg_get_functiondef('public.delete_account_membership'::regproc) like '%clear_family_insights(%', 'deleting an account clears insights with the stamp');

-- An entry added without a phone and the account of the same person become one, with everything that was on the first.
\set ph '''00000000-0000-0000-0000-00000000a0a3'''
insert into family_members(id, family_id, name, role, relation, status, meeting_goal) values (:ph, :fam, 'Sam', 'recovery', 'Son', 'active', 3);
update family_members set meeting_goal = 0 where id = :sam;
-- A practice's task for the entry, one open and one finished: the family couldn't otherwise change either.
insert into care_tasks(id, family_id, org_id, assigned_member_id, title, created_by_staff_id) select '00000000-0000-0000-0000-0000000fb003', :fam, org_id, :ph, 'Open task', null from family_links where family_id = :fam limit 1;
insert into care_tasks(id, family_id, org_id, assigned_member_id, title, created_by_staff_id, done_at) select '00000000-0000-0000-0000-0000000fb004', :fam, org_id, :ph, 'Done task', null, now() from family_links where family_id = :fam limit 1;
alter table medications disable trigger user; alter table check_ins disable trigger user; alter table finance_requests disable trigger user;
insert into medications(id, family_id, member_id, name, dose, purpose, times, share_with_family) values ('00000000-0000-0000-0000-0000000fb001', :fam, :ph, 'Naltrexone', '50', '', '{}', true);
insert into check_ins(family_id, member_id, day, mood, stress, self_care) values (:fam, :ph, '2026-10-01', 3, 3, '{}'), (:fam, :ph, '2026-10-02', 3, 3, '{}'), (:fam, :sam, '2026-10-02', 5, 1, '{}');
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to, status, votes) values ('00000000-0000-0000-0000-0000000fb002', :fam, :ph, 40, 'bus', 'transport', 'vendor', 'pending', '{}');
alter table medications enable trigger user; alter table check_ins enable trigger user; alter table finance_requests enable trigger user;
select pg_temp.be('a2');
do $$ begin
  perform merge_placeholder_member('00000000-0000-0000-0000-00000000a0a3', '00000000-0000-0000-0000-00000000a0a2');
  raise exception 'FAIL: someone in recovery merged rows with helpers in the family';
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
end $$;
select pg_temp.be('a1');
select merge_placeholder_member(:ph, :sam);
select pg_temp.be(null);
select pg_temp.ok((select count(*) = 0 from family_members where id = :ph), 'the earlier entry is gone');
select pg_temp.ok((select member_id = :sam from medications where id = '00000000-0000-0000-0000-0000000fb001'), 'its medication moved');
select pg_temp.ok((select count(*) = 2 from care_tasks where assigned_member_id = :sam and id in ('00000000-0000-0000-0000-0000000fb003', '00000000-0000-0000-0000-0000000fb004')), 'a practice''s tasks moved, open or done');
select pg_temp.ok((select meeting_goal = 3 from family_members where id = :sam), 'its meeting goal came along, the account having none');
select pg_temp.ok((select requester_id = :sam from finance_requests where id = '00000000-0000-0000-0000-0000000fb002'), 'its money request moved');
select pg_temp.ok((select count(*) = 2 and min(mood) = 3 and max(mood) = 5 from check_ins where member_id = :sam and day in ('2026-10-01', '2026-10-02')), 'its check-ins moved; the account''s own stays on a day both have');

-- Someone in recovery doesn't see an SOS session being used; a helper does.
insert into crisis_credits(family_id, source) values (:fam, 'admin');
select pg_temp.be('a2');
select pg_temp.ok((select count(*) = 0 from crisis_credits where family_id = :fam), 'someone in recovery reads no credits');
select pg_temp.be('a1');
select pg_temp.ok((select count(*) > 0 from crisis_credits where family_id = :fam), 'a helper reads them');
select pg_temp.be(null);

-- A boundary log entry taken back really goes: only the latest match, and only by the family.
insert into boundaries(id, family_id, owner_id, category, if_text, then_text, log) values
  ('00000000-0000-0000-0000-0000000fb005', :fam, :mom, 'communication', 'if', 'then', '[{"day":"2026-11-01","held":false},{"day":"2026-11-02","held":true},{"day":"2026-11-02","held":false}]');
select pg_temp.be('a1');
select pg_temp.ok(undo_boundary_log('00000000-0000-0000-0000-0000000fb005', '2026-11-02', false), 'it finds the entry');
select pg_temp.ok((select log = '[{"day":"2026-11-01","held":false},{"day":"2026-11-02","held":true}]'::jsonb from boundaries where id = '00000000-0000-0000-0000-0000000fb005'), 'that one goes and the rest stay, as read back');
select pg_temp.ok(not undo_boundary_log('00000000-0000-0000-0000-0000000fb005', '2026-11-02', false), 'nothing to take back');
select pg_temp.be('zz');
do $$ begin
  perform undo_boundary_log('00000000-0000-0000-0000-0000000fb005', '2026-11-01', false);
  raise exception 'FAIL: someone outside the family took back a log entry';
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
end $$;
select pg_temp.be(null);

-- The respect filter reads clear Spanish profanity, whole words only.
select pg_temp.ok(chat_is_abusive('Eres un drogadicto de mierda'), 'mierda');
select pg_temp.ok(chat_is_abusive('qué cabrón'), 'cabrón, to the accent');
select pg_temp.ok(chat_is_abusive('HIJO DE PUTA'), 'hijo de puta');
select pg_temp.ok(not chat_is_abusive('Hubo una disputa con la computadora'), 'not inside a word');
select pg_temp.ok(not chat_is_abusive('Está borracho otra vez y tengo miedo'), 'describing what is happening goes through');

select 'year-end audit: all passed' as result;
rollback;
