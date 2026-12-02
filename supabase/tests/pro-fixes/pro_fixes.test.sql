-- Professional-side fixes from the December 2 deep audit (20261202000100_pro_fixes.sql). One transaction, rolled back.
-- Run: scripts/sql-tests.sh supabase/tests/pro-fixes/pro_fixes.test.sql
begin;
insert into auth.users(id) select ('00000000-0000-0000-0000-00000000d5' || lpad(n::text, 2, '0'))::uuid from generate_series(1, 16) n;

-- Families: f1 (Mom d501, Son d502 in recovery) for reviews and the intake; f2 (d503) and f3 (d504) for handoffs.
insert into families(id, name) values
  ('00000000-0000-0000-0000-00000000f501', 'Reviews family'),
  ('00000000-0000-0000-0000-00000000f502', 'From a paying practice'),
  ('00000000-0000-0000-0000-00000000f503', 'From a practice on the trial');
insert into family_members(family_id, user_id, name, role) values
  ('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000d501', 'Mom Lee', 'parent'),
  ('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000d502', 'Son', 'recovery'),
  ('00000000-0000-0000-0000-00000000f502', '00000000-0000-0000-0000-00000000d503', 'Dad', 'parent'),
  ('00000000-0000-0000-0000-00000000f503', '00000000-0000-0000-0000-00000000d504', 'Gran', 'parent');

-- Practices (each with one owner, who is then every family's responsible person):
--   c1 ended care after 9 days (with a session the family attended) · c2 connected 5 days ago · c3 an SOS session only
--   c4 an SOS row that carries ended care (and wrote to the family) · c5 pays (solo) · c6 the practice referred to
--   c7 paid once, its plan ended ten days ago · c8 a one-person practice nobody is connected to yet (connect, end, review)
--   c9 ended care after 16 days, with nothing but being the responsible person
insert into organizations(id, name, kind, plan, plan_until) values
  ('00000000-0000-0000-0000-00000000c501', 'Ended care', 'interventionist', 'none', null),
  ('00000000-0000-0000-0000-00000000c502', 'New care', 'coach', 'none', null),
  ('00000000-0000-0000-0000-00000000c503', 'SOS only', 'other', 'none', null),
  ('00000000-0000-0000-0000-00000000c504', 'SOS after care', 'other', 'none', null),
  ('00000000-0000-0000-0000-00000000c505', 'Paying practice', 'interventionist', 'solo', now() + interval '20 days'),
  ('00000000-0000-0000-0000-00000000c506', 'Next practice', 'coach', 'none', null),
  ('00000000-0000-0000-0000-00000000c507', 'Lapsed practice', 'therapist', 'solo', now() - interval '10 days'),
  ('00000000-0000-0000-0000-00000000c508', 'Solo, just met', 'coach', 'none', null),
  ('00000000-0000-0000-0000-00000000c509', 'Sixteen days', 'coach', 'none', null);
insert into org_staff(id, org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-00000000e501', '00000000-0000-0000-0000-00000000c501', '00000000-0000-0000-0000-00000000d505', 'Ended Pro', 'owner', 'active'),
  ('00000000-0000-0000-0000-00000000e502', '00000000-0000-0000-0000-00000000c502', '00000000-0000-0000-0000-00000000d506', 'New Pro', 'owner', 'active'),
  ('00000000-0000-0000-0000-00000000e503', '00000000-0000-0000-0000-00000000c503', '00000000-0000-0000-0000-00000000d507', 'SOS Pro', 'owner', 'active'),
  ('00000000-0000-0000-0000-00000000e504', '00000000-0000-0000-0000-00000000c504', '00000000-0000-0000-0000-00000000d508', 'After Pro', 'owner', 'active'),
  ('00000000-0000-0000-0000-00000000e505', '00000000-0000-0000-0000-00000000c505', '00000000-0000-0000-0000-00000000d509', 'Paying Owner', 'owner', 'active'),
  ('00000000-0000-0000-0000-00000000e506', '00000000-0000-0000-0000-00000000c505', '00000000-0000-0000-0000-00000000d510', 'Paying Staff', 'staff', 'active'),
  ('00000000-0000-0000-0000-00000000e507', '00000000-0000-0000-0000-00000000c506', '00000000-0000-0000-0000-00000000d511', 'Next Pro', 'owner', 'active'),
  ('00000000-0000-0000-0000-00000000e508', '00000000-0000-0000-0000-00000000c507', '00000000-0000-0000-0000-00000000d512', 'Lapsed Owner', 'owner', 'active'),
  ('00000000-0000-0000-0000-00000000e509', '00000000-0000-0000-0000-00000000c507', '00000000-0000-0000-0000-00000000d513', 'Lapsed Staff', 'staff', 'active'),
  ('00000000-0000-0000-0000-00000000e510', '00000000-0000-0000-0000-00000000c508', '00000000-0000-0000-0000-00000000d514', 'Solo Pro', 'owner', 'active'),
  ('00000000-0000-0000-0000-00000000e511', '00000000-0000-0000-0000-00000000c509', '00000000-0000-0000-0000-00000000d515', 'Sixteen Pro', 'owner', 'active');

insert into family_links(family_id, org_id, status, kind, scopes, connected_at, revoked_at, ended_by, expires_at, care_ended_at, lead_staff_id) values
  ('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000c501', 'revoked', 'ongoing', '{}', now() - interval '9 days', now(), 'practice', null, null, '00000000-0000-0000-0000-00000000e501'),
  ('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000c502', 'active', 'ongoing', '{}', now() - interval '5 days', null, null, null, null, '00000000-0000-0000-0000-00000000e502'),
  ('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000c503', 'active', 'crisis', '{}', now() - interval '20 days', null, null, now() - interval '19 days', null, '00000000-0000-0000-0000-00000000e503'),
  ('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000c504', 'active', 'crisis', '{}', now() - interval '3 days', null, null, now() - interval '2 days', now() - interval '30 days', '00000000-0000-0000-0000-00000000e504'),
  ('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000c509', 'revoked', 'ongoing', '{}', now() - interval '16 days', now(), 'family', null, null, '00000000-0000-0000-0000-00000000e511'),
  -- Under a paying practice's licence every switch is saved off; the trial practice's family chose its own.
  ('00000000-0000-0000-0000-00000000f502', '00000000-0000-0000-0000-00000000c505', 'active', 'ongoing',
   '{"money":false,"meetings":false,"appointments":false,"meds":false,"tests":false,"plan":false,"checkins":false,"chat":false}', now() - interval '40 days', null, null, null, null, null),
  ('00000000-0000-0000-0000-00000000f503', '00000000-0000-0000-0000-00000000c501', 'active', 'ongoing',
   '{"money":false,"meetings":true,"appointments":false,"meds":false,"tests":true,"plan":false,"checkins":false,"chat":true}', now() - interval '40 days', null, null, null, null, null),
  -- A practice whose plan ended more than its days to renew ago is on the switches again: they are what it sees.
  ('00000000-0000-0000-0000-00000000f503', '00000000-0000-0000-0000-00000000c507', 'active', 'ongoing', '{"plan":true}', now() - interval '40 days', null, null, null, null, null);

/* ---------- 1) Reviews: two weeks connected, or care that has ended after real work ---------- */
-- The work done: the nine days of care ended after a session the family attended; the crisis line's earlier care wrote
-- to the family. (Seeded with triggers off: no push, and no check of who is sending.)
set local session_replication_role = replica;
insert into care_sessions(family_id, org_id, staff_id, at, status) values
  ('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000c501', '00000000-0000-0000-0000-00000000e501', now() - interval '4 days', 'attended');
insert into care_messages(family_id, org_id, sender_staff_id, text, at) values
  ('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000c504', '00000000-0000-0000-0000-00000000e504', 'See you Thursday.', now() - interval '40 days');
set local session_replication_role = origin;
create temp table solo_code as select connect_code from organizations where id = '00000000-0000-0000-0000-00000000c508';
grant select on solo_code to authenticated;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000d501';
do $$
declare got uuid[];
begin
  select array_agg(staff_id order by staff_id) into got from reviewable_professionals('00000000-0000-0000-0000-00000000f501');
  assert got = array['00000000-0000-0000-0000-00000000e501', '00000000-0000-0000-0000-00000000e504', '00000000-0000-0000-0000-00000000e511']::uuid[],
    'care that ended after 9 days with an attended session, the ended care an SOS row carries (they wrote to the family) and care that ended after 16 days can be reviewed; 5 days of new care and an SOS session alone cannot: ' || coalesce(got::text, 'none');
  perform save_review('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000e501', 5, 'Kind and clear.', 'TX');
  begin
    perform save_review('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000e502', 5, '', null);
    raise exception 'TEST FAILED: 5 days of care still going was reviewed';
  exception when others then
    if sqlerrm like 'TEST FAILED%' then raise; end if;
    assert sqlerrm like 'you can review a professional who has worked with your family for two weeks, or whose care has ended%', sqlerrm;
  end;
  begin
    perform save_review('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000e503', 5, '', null);
    raise exception 'TEST FAILED: an SOS session alone was reviewed';
  exception when others then
    if sqlerrm like 'TEST FAILED%' then raise; end if;
  end;
end $$;
-- Connect, end, review: a one-person practice is the family's responsible person the moment they connect
-- (fill_sole_lead). That alone is no work to review, however the care ended.
do $$
declare lid uuid; staff uuid := '00000000-0000-0000-0000-00000000e510'; fam uuid := '00000000-0000-0000-0000-00000000f501';
begin
  lid := connect_org(fam, (select connect_code from solo_code), '{}'::jsonb);
  assert (select lead_staff_id = staff from family_links where id = lid), 'the one person there is responsible at once';
  perform revoke_link(lid);
  assert (select status = 'revoked' from family_links where id = lid), 'care ended seconds after it began';
  assert not exists (select 1 from reviewable_professionals(fam) where staff_id = staff), 'connected and ended at once: nobody to review';
  begin
    perform save_review(fam, staff, 1, 'Terrible, avoid.', 'OR');
    raise exception 'TEST FAILED: a practice was reviewed seconds after connecting';
  exception when others then
    if sqlerrm like 'TEST FAILED%' then raise; end if;
    assert sqlerrm = 'you can review a professional who has worked with your family for two weeks, or whose care has ended after a session or a message from them', sqlerrm;
  end;
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from pro_reviews where staff_id = '00000000-0000-0000-0000-00000000e510'), 'no review was saved';
end $$;
-- Without its session, the nine days of care would not be reviewable either (its professional is only "responsible").
set local session_replication_role = replica;
update care_sessions set status = 'upcoming' where staff_id = '00000000-0000-0000-0000-00000000e501';
set local session_replication_role = origin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000d501';
do $$ begin
  assert not exists (select 1 from reviewable_professionals('00000000-0000-0000-0000-00000000f501') where staff_id = '00000000-0000-0000-0000-00000000e501'), 'nine days, ended, no session held: not yet';
end $$;
reset role;
set local session_replication_role = replica;
update care_sessions set status = 'attended' where staff_id = '00000000-0000-0000-0000-00000000e501';
-- A message from the one-person practice is work: the review opens.
insert into care_messages(family_id, org_id, sender_staff_id, text) values
  ('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000c508', '00000000-0000-0000-0000-00000000e510', 'Glad we talked today.');
set local session_replication_role = origin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000d501';
do $$ begin
  assert exists (select 1 from reviewable_professionals('00000000-0000-0000-0000-00000000f501') where staff_id = '00000000-0000-0000-0000-00000000e510'), 'ended care, and they wrote to the family';
end $$;
-- The person in recovery reviews nobody, as before.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000d502';
do $$ begin
  assert not exists (select 1 from reviewable_professionals('00000000-0000-0000-0000-00000000f501')), 'the person in recovery';
end $$;
reset role;
-- Two weeks of care still going opens the review, as before.
update family_links set connected_at = now() - interval '15 days'
 where family_id = '00000000-0000-0000-0000-00000000f501' and org_id = '00000000-0000-0000-0000-00000000c502';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000d501';
do $$ begin
  assert exists (select 1 from reviewable_professionals('00000000-0000-0000-0000-00000000f501') where staff_id = '00000000-0000-0000-0000-00000000e502'), 'two weeks connected';
  assert (select review_id is not null and rating = 5 from reviewable_professionals('00000000-0000-0000-0000-00000000f501') where staff_id = '00000000-0000-0000-0000-00000000e501'), 'the saved review comes back';
end $$;
reset role;

/* ---------- 2) A handoff accepted without switches ---------- */
insert into care_handoffs(id, family_id, from_org, to_org, from_org_name, to_org_name, to_org_kind) values
  ('00000000-0000-0000-0000-00000000b501', '00000000-0000-0000-0000-00000000f502', '00000000-0000-0000-0000-00000000c505', '00000000-0000-0000-0000-00000000c506', 'Paying practice', 'Next practice', 'coach'),
  ('00000000-0000-0000-0000-00000000b502', '00000000-0000-0000-0000-00000000f503', '00000000-0000-0000-0000-00000000c501', '00000000-0000-0000-0000-00000000c506', 'Ended care', 'Next practice', 'coach'),
  ('00000000-0000-0000-0000-00000000b503', '00000000-0000-0000-0000-00000000f503', '00000000-0000-0000-0000-00000000c507', '00000000-0000-0000-0000-00000000c502', 'Lapsed practice', 'New care', 'coach'),
  ('00000000-0000-0000-0000-00000000b504', '00000000-0000-0000-0000-00000000f502', '00000000-0000-0000-0000-00000000c505', '00000000-0000-0000-0000-00000000c502', 'Paying practice', 'New care', 'coach');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000d503';
select decide_handoff('00000000-0000-0000-0000-00000000b501', true, null);
select decide_handoff('00000000-0000-0000-0000-00000000b504', true, '{"plan":true}');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000d504';
select decide_handoff('00000000-0000-0000-0000-00000000b502', true, null);
select decide_handoff('00000000-0000-0000-0000-00000000b503', true, null);
reset role;
do $$ begin
  assert (select scopes from family_links where family_id = '00000000-0000-0000-0000-00000000f502' and org_id = '00000000-0000-0000-0000-00000000c506')
         = '{"money":true,"meetings":true,"appointments":true,"meds":true,"tests":true,"plan":true,"checkins":true,"chat":false}'::jsonb,
    'from a paying practice: the usual defaults, not its all-off switches';
  assert (select scopes from family_links where family_id = '00000000-0000-0000-0000-00000000f502' and org_id = '00000000-0000-0000-0000-00000000c502') = '{"plan":true}'::jsonb,
    'switches the family sent are kept as sent';
  assert (select scopes from family_links where family_id = '00000000-0000-0000-0000-00000000f503' and org_id = '00000000-0000-0000-0000-00000000c506')
         = '{"money":false,"meetings":true,"appointments":false,"meds":false,"tests":true,"plan":false,"checkins":false,"chat":true}'::jsonb,
    'from a practice on the trial: its own switches, as before';
  assert (select scopes from family_links where family_id = '00000000-0000-0000-0000-00000000f503' and org_id = '00000000-0000-0000-0000-00000000c502') = '{"plan":true}'::jsonb,
    'from a practice whose plan ended: its own switches (they are what it sees now)';
end $$;

/* ---------- 3) Intake answers can say what happened ---------- */
insert into intake_templates(org_id, questions, agreement) values
  ('00000000-0000-0000-0000-00000000c502', '[{"id":"safety","key":"safety"},{"id":"own","text":"Anything else?"}]', 'Our agreement.');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000d501';
do $$
declare said text := 'He called me a bitch, and his friends are junkies.';
begin
  assert chat_is_abusive(said), 'the respect filter would hold these words in the family chat';
  perform submit_intake('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000c502', jsonb_build_object('safety', said, 'other', 'dropped'), 'Mom Lee', 1);
  assert (select answers from intake_responses where org_id = '00000000-0000-0000-0000-00000000c502' and family_id = '00000000-0000-0000-0000-00000000f501')
         = jsonb_build_object('safety', said), 'the answer is kept as written (and only answers to its questions)';
end $$;
-- The other rules stand: the person in recovery doesn't fill it in, and the practice's own text keeps the filter.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000d502';
do $$ begin
  perform submit_intake('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000c502', '{}', 'Son Lee', 1);
  raise exception 'TEST FAILED: the person in recovery filled in the intake';
exception when others then
  if sqlerrm like 'TEST FAILED%' then raise; end if;
  assert sqlerrm = 'only family helpers fill in the intake', sqlerrm;
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000d506';
do $$ begin
  perform save_intake_template('[]'::jsonb, 'You junkies pay up front.', '');
  raise exception 'TEST FAILED: an abusive agreement was saved';
exception when others then
  if sqlerrm like 'TEST FAILED%' then raise; end if;
  assert sqlerrm = 'blocked by the family respect filter', sqlerrm;
end $$;
reset role;

/* ---------- 4) The monthly directory email's rows ---------- */
-- Paying practice: its owner is listed (nobody looked this month), its staff member still waits for review.
-- Lapsed practice: its owner was shown to a family early in the month, its staff member wasn't.
insert into pro_listings(staff_id, org_id, roles, no_kickbacks_at, status) values
  ('00000000-0000-0000-0000-00000000e505', '00000000-0000-0000-0000-00000000c505', '{interventionist}', now(), 'approved'),
  ('00000000-0000-0000-0000-00000000e506', '00000000-0000-0000-0000-00000000c505', '{family_coach}', now(), 'pending'),
  ('00000000-0000-0000-0000-00000000e508', '00000000-0000-0000-0000-00000000c507', '{family_coach}', now(), 'approved'),
  ('00000000-0000-0000-0000-00000000e509', '00000000-0000-0000-0000-00000000c507', '{family_coach}', now(), 'approved'),
  ('00000000-0000-0000-0000-00000000e501', '00000000-0000-0000-0000-00000000c501', '{interventionist}', now(), 'rejected');
insert into listing_views(staff_id, org_id, viewer, day) values
  ('00000000-0000-0000-0000-00000000e508', '00000000-0000-0000-0000-00000000c507', '00000000-0000-0000-0000-00000000d501', current_date);
do $$
declare got uuid[];
begin
  select array_agg(staff_id order by staff_id) into got from pro_monthly_items(current_date, current_date + 1);
  assert got = array['00000000-0000-0000-0000-00000000e505', '00000000-0000-0000-0000-00000000e508']::uuid[],
    'a live listing (even with nothing to count) and one that was shown this month; not one waiting, turned down, or lapsed and unseen: ' || coalesce(got::text, 'none');
  assert (select views = 1 and families = 0 and accepted = 0 and org_name = 'Lapsed practice' and staff_name = 'Lapsed Owner'
            from pro_monthly_items(current_date, current_date + 1) where staff_id = '00000000-0000-0000-0000-00000000e508'), 'the counts and names are as before';
  -- Another month: only what is live now.
  select array_agg(staff_id order by staff_id) into got from pro_monthly_items(current_date - 60, current_date - 30);
  assert got = array['00000000-0000-0000-0000-00000000e505']::uuid[], 'a month with nothing: ' || coalesce(got::text, 'none');
end $$;
rollback;
