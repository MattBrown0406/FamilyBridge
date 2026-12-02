-- 20261202000300_server_fixes.sql: a lapsed report authorization request can be asked again; remove_member withdraws
-- a pending request; names are kept to 80 characters; the morning list's release reminder is weekly; a lab kit that
-- stopped moving doesn't hold a place; a practice's "full" mark still works and is skipped when the practice goes.
-- Roles are played as PostgREST does (set role + request.jwt.claims). One transaction, rolled back. Local database only.
begin;
create function pg_temp.ok(cond boolean, what text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', what; end if;
end $$;
create function pg_temp.be(uid uuid) returns void language plpgsql as $$
begin
  reset role;
  if uid is null then
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    return;
  end if;
  perform set_config('request.jwt.claim.sub', uid::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;
-- What a call answers: 'ok', or the error's message.
create function pg_temp.try(q text) returns text language plpgsql as $$
begin
  execute q;
  return 'ok';
exception when others then
  return sqlerrm;
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated;

\set fam '''00000000-0000-0000-0000-0000000860f1'''
\set mom '''00000000-0000-0000-0000-0000000861a1'''
\set ray '''00000000-0000-0000-0000-0000000861a2'''
\set sib '''00000000-0000-0000-0000-0000000861a3'''
\set umom '''00000000-0000-0000-0000-0000000860a1'''
\set uray '''00000000-0000-0000-0000-0000000860a2'''
\set usib '''00000000-0000-0000-0000-0000000860a3'''
\set unew '''00000000-0000-0000-0000-0000000860a4'''
\set upro '''00000000-0000-0000-0000-0000000860b1'''
\set org '''00000000-0000-0000-0000-0000000862c1'''
\set staff '''00000000-0000-0000-0000-0000000863d1'''
\set link '''00000000-0000-0000-0000-0000000864e1'''
\set lab '''00000000-0000-0000-0000-0000000865b1'''

insert into auth.users(id) values (:umom), (:uray), (:usib), (:unew), (:upro);
set local session_replication_role = replica;
insert into families(id, name, invite_code) values (:fam, 'Fixes', 'FIXES860');
insert into family_members(id, family_id, user_id, name, role, status, created_at) values
  (:mom, :fam, :umom, 'May', 'parent', 'active', now() - interval '60 days'),
  (:ray, :fam, :uray, 'Ray', 'recovery', 'active', now() - interval '60 days');
insert into organizations(id, name, kind, plan, plan_until) values (:org, 'Paid practice', 'therapist', 'solo', now() + interval '20 days');
insert into org_staff(id, org_id, user_id, name, role, status) values (:staff, :org, :upro, 'Cal', 'owner', 'active');
insert into family_links(id, family_id, org_id, status, kind, scopes, lead_staff_id, connected_at, created_at) values
  (:link, :fam, :org, 'active', 'ongoing', '{}', :staff, now() - interval '50 days', now() - interval '50 days');
insert into lab_partners(id, name, slug, key_hash, active) values (:lab, 'Fix lab', 'fix-lab', 'x', true);
set local session_replication_role = origin;

/* ---------- 1. Report authorizations ---------- */
select pg_temp.be(:upro);
select pg_temp.ok(pg_temp.try($q$select request_report_authorization('00000000-0000-0000-0000-0000000860f1', '00000000-0000-0000-0000-0000000861a2', 'Probation officer', 'court', array['meetings'], current_date + 10)$q$) = 'ok',
  'a practice asks for an authorization');
select pg_temp.ok(pg_temp.try($q$select request_report_authorization('00000000-0000-0000-0000-0000000860f1', '00000000-0000-0000-0000-0000000861a2', ' probation OFFICER ', 'court', array['meetings'], current_date + 10)$q$)
  = 'a request for this recipient is already waiting for an answer', 'one that can still be signed is still waiting: no second request');
select pg_temp.be(null);
create temp table first_ask as select id, created_at from report_authorizations where family_id = :fam;
grant select on first_ask to authenticated;
-- Its last day is over (before yesterday): it can no longer be signed.
update report_authorizations set expires_on = current_date - 5, created_at = now() - interval '15 days' where family_id = :fam;
select pg_temp.be(:uray);
select pg_temp.ok(pg_temp.try(format('select answer_report_authorization(%L, true, %L)', (select id from first_ask), 'Ray R')) = 'this request has ended; the practice can ask again',
  'the person in recovery can no longer sign a lapsed request');
select pg_temp.be(:upro);
select pg_temp.ok(pg_temp.try($q$select request_report_authorization('00000000-0000-0000-0000-0000000860f1', '00000000-0000-0000-0000-0000000861a2', 'probation officer', 'court, again', array['meetings', 'tests'], current_date + 30)$q$) = 'ok',
  'the practice can ask again once the request has lapsed');
select pg_temp.ok((select count(*) = 1 and bool_and(id = (select id from first_ask) and status = 'requested' and expires_on = current_date + 30
                          and sections = array['meetings', 'tests'] and purpose = 'court, again' and recipient = 'probation officer'
                          and created_at > now() - interval '1 minute' and requested_by = '00000000-0000-0000-0000-0000000863d1')
                     from report_authorizations where family_id = '00000000-0000-0000-0000-0000000860f1'),
  'asking again renews the same request: one row, new end date, parts and purpose');
select pg_temp.ok(pg_temp.try($q$select request_report_authorization('00000000-0000-0000-0000-0000000860f1', '00000000-0000-0000-0000-0000000861a2', 'Probation officer', 'x', array['meetings'], current_date + 30)$q$)
  = 'a request for this recipient is already waiting for an answer', 'the renewed request is waiting again');
-- A lapsed request isn't renewed by a request that is itself refused.
select pg_temp.be(null);
update report_authorizations set expires_on = current_date - 5 where family_id = :fam;
select pg_temp.be(:upro);
select pg_temp.ok(pg_temp.try($q$select request_report_authorization('00000000-0000-0000-0000-0000000860f1', '00000000-0000-0000-0000-0000000861a2', 'Probation officer', 'x', array['meetings'], current_date + 900)$q$)
  = 'an authorization lasts from tomorrow up to a year', 'a refused new request changes nothing');
select pg_temp.ok((select expires_on = current_date - 5 and purpose = 'court, again' from report_authorizations where family_id = '00000000-0000-0000-0000-0000000860f1'), 'the lapsed request is as it was');
select pg_temp.ok(pg_temp.try($q$select request_report_authorization('00000000-0000-0000-0000-0000000860f1', '00000000-0000-0000-0000-0000000861a2', 'Probation officer', 'third', array['meetings'], current_date + 30)$q$) = 'ok', 'and can still be asked again');
select pg_temp.be(:uray);
select pg_temp.ok(pg_temp.try(format('select answer_report_authorization(%L, true, %L)', (select id from first_ask), 'Ray R')) = 'ok', 'the renewed request can be signed');
select pg_temp.be(:upro);
select pg_temp.ok(pg_temp.try($q$select request_report_authorization('00000000-0000-0000-0000-0000000860f1', '00000000-0000-0000-0000-0000000861a2', 'Probation officer', 'new', array['meetings'], current_date + 30)$q$) = 'ok',
  'after an answer, a new request is a new row');
select pg_temp.ok((select count(*) = 2 from report_authorizations where family_id = '00000000-0000-0000-0000-0000000860f1'), 'two rows: the signed one and the new request');

/* ---------- 2. remove_member on a pending request ---------- */
select pg_temp.be(:unew);
select pg_temp.ok(pg_temp.try($q$select join_family('FIXES860', 'Nia', 'sibling', 'Sister')$q$) = 'ok', 'someone asks to join');
select pg_temp.ok(pg_temp.try(format('select remove_member(%L)', (select id from family_members where user_id = auth.uid()))) = 'ok', 'and takes the request back with remove_member');
select pg_temp.be(null);
select pg_temp.ok(not exists (select 1 from family_members where family_id = :fam and name = 'Nia'), 'the pending row is gone: no "pending and left" row with no account');
select pg_temp.be(:unew);
select pg_temp.ok(pg_temp.try($q$select join_family('FIXES860', 'Nia', 'sibling', 'Sister')$q$) = 'ok', 'they can ask again');
select pg_temp.be(null);
create temp table nia as select id from family_members where family_id = :fam and name = 'Nia';
grant select on nia to authenticated;
select pg_temp.ok((select count(*) = 1 from nia), 'one pending row');
-- Someone who isn't a parent can't remove it; a parent can, and it is withdrawn the same way.
select pg_temp.be(:uray);
select pg_temp.ok(pg_temp.try(format('select remove_member(%L)', (select id from nia))) = 'only a parent or partner can remove someone', 'not the person in recovery (a parent approves here)');
select pg_temp.be(:umom);
select pg_temp.ok(pg_temp.try(format('select remove_member(%L)', (select id from nia))) = 'ok', 'a parent removes a pending request');
select pg_temp.be(null);
select pg_temp.ok(not exists (select 1 from family_members where family_id = :fam and name = 'Nia'), 'withdrawn, not kept as someone who left');
-- An active member still leaves a row behind (history), as before.
set local session_replication_role = replica;
insert into family_members(id, family_id, user_id, name, role, status, created_at) values (:sib, :fam, :usib, 'Sam', 'sibling', 'active', now() - interval '3 days');
set local session_replication_role = origin;
select pg_temp.be(:umom);
select pg_temp.ok(pg_temp.try('select remove_member(''00000000-0000-0000-0000-0000000861a3'')') = 'ok', 'a parent removes an active member');
select pg_temp.be(null);
select pg_temp.ok((select user_id is null and left_at is not null and status = 'active' from family_members where id = :sib), 'who stays as a member who left');

-- The one-off cleanup in the migration: requests to join that no account stands behind are removed (what the old
-- remove_member left: "pending" and "left"; and a request whose account was deleted outright). A member added without
-- a phone ('active', no account), one who left, and a request an account is still waiting on all stay.
select pg_temp.be(:unew);
select pg_temp.ok(pg_temp.try($q$select join_family('FIXES860', 'Nia', 'sibling', 'Sister')$q$) = 'ok', 'a real request to join, waiting');
select pg_temp.be(null);
set local session_replication_role = replica;
insert into family_members(id, family_id, user_id, name, role, status, left_at) values
  ('00000000-0000-0000-0000-0000000861c1', :fam, null, 'Ghost', 'sibling', 'pending', now()),
  ('00000000-0000-0000-0000-0000000861c2', :fam, null, 'Gone', 'sibling', 'pending', null),
  ('00000000-0000-0000-0000-0000000861c3', :fam, null, 'Grandpa', 'grandparent', 'active', null);
set local session_replication_role = origin;
\ir ../../migrations/20261202000300_server_fixes.sql
select pg_temp.ok(not exists (select 1 from family_members where id in ('00000000-0000-0000-0000-0000000861c1', '00000000-0000-0000-0000-0000000861c2')),
  'the requests to join with no account are gone');
select pg_temp.ok((select count(*) = 1 from family_members where id = '00000000-0000-0000-0000-0000000861c3' and status = 'active'), 'a member added without a phone stays');
select pg_temp.ok((select count(*) = 1 from family_members where user_id = :unew and status = 'pending'), 'a request with its account behind it stays');
select pg_temp.ok((select count(*) = 1 from family_members where id = :sib and user_id is null and left_at is not null), 'a member who left stays (history)');
select pg_temp.ok((select count(*) = 2 from family_members where family_id = :fam and status = 'active' and user_id is not null), 'and so do the members');
-- Nothing left for approve_member to turn into a member with no account.
select pg_temp.be(:umom);
select pg_temp.ok(pg_temp.try('select approve_member(''00000000-0000-0000-0000-0000000861c1'', true)') = 'no pending request', 'nothing to approve');
select pg_temp.be(null);
delete from family_members where id = '00000000-0000-0000-0000-0000000861c3';
select pg_temp.be(:unew);
select cancel_pending_request();
select pg_temp.be(null);

/* ---------- 3. Names ---------- */
select pg_temp.be(:unew);
select pg_temp.ok(pg_temp.try(format('select join_family(%L, %L, %L, %L)', 'FIXES860', repeat('N', 300), 'sibling', repeat('r', 200))) = 'ok', 'a join with a very long name is still taken');
select pg_temp.be(null);
select pg_temp.ok((select char_length(name) = 80 and char_length(relation) = 80 from family_members where user_id = :unew), 'kept to 80 characters (name and relation)');
select pg_temp.be(:unew);
select cancel_pending_request();
select pg_temp.be(:umom);
update families set name = repeat('F', 500) where id = '00000000-0000-0000-0000-0000000860f1';
update family_members set name = repeat('M', 200) where id = '00000000-0000-0000-0000-0000000861a1';
select pg_temp.be(null);
select pg_temp.ok((select char_length(name) = 80 from families where id = :fam), 'a family''s new name is kept to 80 characters');
select pg_temp.ok((select char_length(name) = 80 from family_members where id = :mom), 'a member''s new name too');
-- A row from before with a longer name can still be changed in other ways, and keeps its name.
set local session_replication_role = replica;
update family_members set name = repeat('O', 150) where id = :mom;
update families set name = repeat('O', 150) where id = :fam;
set local session_replication_role = origin;
select pg_temp.be(:umom);
update family_members set meeting_goal = 3, color = '#123456' where id = '00000000-0000-0000-0000-0000000861a1';
update families set next_family_meeting = now() where id = '00000000-0000-0000-0000-0000000860f1';
select pg_temp.be(null);
select pg_temp.ok((select char_length(name) = 150 and meeting_goal = 3 from family_members where id = :mom), 'an older, longer member name is left alone by other changes');
select pg_temp.ok((select char_length(name) = 150 from families where id = :fam), 'an older, longer family name too');
set local session_replication_role = replica;
update family_members set name = 'May' where id = :mom;
update families set name = 'Fixes' where id = :fam;
set local session_replication_role = origin;
-- create_family: the name it is given is cut the same way.
select pg_temp.be(:unew);
select pg_temp.ok(pg_temp.try(format('select create_family(%L, %L, %L, %L)', repeat('G', 200), repeat('P', 200), 'parent', 'Mom')) = 'ok', 'a new family with a very long name is still made');
select pg_temp.be(null);
select pg_temp.ok((select char_length(f.name) = 80 and char_length(m.name) = 80 from family_members m join families f on f.id = m.family_id where m.user_id = :unew), 'with both names kept to 80');
delete from families where id = (select family_id from family_members where user_id = :unew);

/* ---------- 4. The morning list's release reminder ---------- */
-- Nobody has answered the release. The list goes out at 15:00 UTC; a "day" starts then. Each case sets when the
-- practice connected, as hours before the next (or current) list.
create function pg_temp.release_listed(connected timestamptz) returns boolean language plpgsql as $$
begin
  update family_links set connected_at = connected where id = '00000000-0000-0000-0000-0000000864e1';
  return exists (select 1 from pro_digest_items() where family_id = '00000000-0000-0000-0000-0000000860f1' and 'release' = any(reasons));
end $$;
-- The list this run would be part of: today's 15:00 UTC if that has passed, else yesterday's (a run before 15:00).
create temp table slot as select date_trunc('day', (now() at time zone 'UTC') - interval '15 hours') + interval '15 hours' as at;
select pg_temp.ok(pg_temp.release_listed(((select at from slot) - interval '1 hour') at time zone 'UTC'), 'connected an hour before the list: on that first list');
select pg_temp.ok(not pg_temp.release_listed(((select at from slot) - interval '25 hours') at time zone 'UTC'), 'not the day after');
select pg_temp.ok(not pg_temp.release_listed(((select at from slot) - interval '3 days 1 hour') at time zone 'UTC'), 'nor three days after');
select pg_temp.ok(not pg_temp.release_listed(((select at from slot) - interval '6 days 1 hour') at time zone 'UTC'), 'nor six days after');
select pg_temp.ok(pg_temp.release_listed(((select at from slot) - interval '7 days 1 hour') at time zone 'UTC'), 'again a week after');
select pg_temp.ok(not pg_temp.release_listed(((select at from slot) - interval '8 days 1 hour') at time zone 'UTC'), 'not on the eighth day');
select pg_temp.ok(pg_temp.release_listed(((select at from slot) - interval '28 days 1 hour') at time zone 'UTC'), 'and every seventh day after that');
-- Counted per person from when they joined, when that is later than the connection.
update family_members set created_at = (((select at from slot) - interval '2 hours') at time zone 'UTC') where id = :mom;
select pg_temp.ok(pg_temp.release_listed(((select at from slot) - interval '3 days 1 hour') at time zone 'UTC'), 'someone who joined since: on the first list after they joined');
update family_members set created_at = now() - interval '60 days' where id = :mom;
-- Once everyone has answered (a "no" is an answer), it is not a reason on any day.
select pg_temp.be(:umom);
select answer_chat_release('00000000-0000-0000-0000-0000000860f1', '00000000-0000-0000-0000-0000000862c1', 'signed', 'May M', 1, 'en');
select pg_temp.be(:uray);
select answer_chat_release('00000000-0000-0000-0000-0000000860f1', '00000000-0000-0000-0000-0000000862c1', 'declined', null, 1, 'en');
select pg_temp.be(null);
select pg_temp.ok(not exists (select 1 from pro_digest_items() where family_id = :fam and 'release' = any(reasons)), 'everyone answered: no release reminder');
-- The other reasons are as before: daily while they apply.
insert into care_messages(family_id, org_id, sender_member_id, text) values (:fam, :org, :mom, 'Are you there?');
select pg_temp.ok((select reasons = array['reply'] from pro_digest_items() where family_id = :fam), 'a message waiting for a reply is listed (every day, as before)');

/* ---------- 5. Lab kits ---------- */
select pg_temp.be(null);
set local session_replication_role = replica;
insert into lab_kits(family_id, member_id, lab_id, kit_code, registered_by, status, status_at)
select :fam, :ray, :lab, 'OLD-000' || g, :mom, (array['registered', 'collected', 'received', 'collected', 'received'])[g], now() - interval '29 days'
  from generate_series(1, 5) g;
set local session_replication_role = origin;
select pg_temp.be(:umom);
select pg_temp.ok(pg_temp.try($q$select register_lab_kit('00000000-0000-0000-0000-0000000860f1', '00000000-0000-0000-0000-0000000861a2', '00000000-0000-0000-0000-0000000865b1', 'NEW-0001')$q$) = 'kit_limit_open',
  'five kits whose status moved in the last 30 days: a sixth is refused, as before');
select pg_temp.be(null);
update lab_kits set status_at = now() - interval '31 days' where kit_code in ('OLD-0002', 'OLD-0003');
select pg_temp.be(:umom);
select pg_temp.ok(pg_temp.try($q$select register_lab_kit('00000000-0000-0000-0000-0000000860f1', '00000000-0000-0000-0000-0000000861a2', '00000000-0000-0000-0000-0000000865b1', 'NEW-0001')$q$) = 'ok',
  'kits stuck for over 30 days (one collected, one received) no longer hold a place');
select pg_temp.ok(pg_temp.try($q$select register_lab_kit('00000000-0000-0000-0000-0000000860f1', '00000000-0000-0000-0000-0000000861a2', '00000000-0000-0000-0000-0000000865b1', 'NEW-0002')$q$) = 'ok', 'a second one fits too');
select pg_temp.ok(pg_temp.try($q$select register_lab_kit('00000000-0000-0000-0000-0000000860f1', '00000000-0000-0000-0000-0000000861a2', '00000000-0000-0000-0000-0000000865b1', 'NEW-0003')$q$) = 'kit_limit_open', 'and then the family is at five again');
select pg_temp.be(null);
select pg_temp.ok((select count(*) = 7 from lab_kits where family_id = :fam), 'no kit was deleted');

/* ---------- 6. Every foreign key has an index ---------- */
select pg_temp.ok(not exists (
  select 1 from pg_constraint c join pg_class r on r.oid = c.conrelid
   where c.contype = 'f' and r.relnamespace = 'public'::regnamespace
     and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1] and i.indexprs is null)),
  'every foreign key in public has an index starting with its column');

/* ---------- 7. A practice's "full" mark ---------- */
-- A practice without a plan takes 3 families: the third connection marks it full, losing one clears the mark.
\set o2 '''00000000-0000-0000-0000-0000000862c2'''
set local session_replication_role = replica;
insert into organizations(id, name, kind) values (:o2, 'Small practice', 'coach');
insert into families(id, name) select ('00000000-0000-0000-0000-00000086700' || g)::uuid, 'Full ' || g from generate_series(1, 3) g;
set local session_replication_role = origin;
insert into family_links(family_id, org_id, status, kind, scopes)
select ('00000000-0000-0000-0000-00000086700' || g)::uuid, :o2, 'active', 'ongoing', '{}' from generate_series(1, 2) g;
select pg_temp.ok((select full_notified_at is null from organizations where id = :o2), 'two of three families: not full');
insert into family_links(family_id, org_id, status, kind, scopes) values ('00000000-0000-0000-0000-000000867003', :o2, 'active', 'ongoing', '{}');
select pg_temp.ok((select full_notified_at is not null from organizations where id = :o2), 'the third family marks the practice full');
delete from family_links where family_id = '00000000-0000-0000-0000-000000867003' and org_id = :o2;
select pg_temp.ok((select full_notified_at is null from organizations where id = :o2), 'a connection deleted on its own clears the mark, as before');
insert into family_links(family_id, org_id, status, kind, scopes) values ('00000000-0000-0000-0000-000000867003', :o2, 'active', 'ongoing', '{}');
delete from families where id = '00000000-0000-0000-0000-000000867003';
select pg_temp.ok((select full_notified_at is null from organizations where id = :o2), 'so does a family that is deleted');
-- The practice itself deleted: its connections go with it, and nothing fails.
delete from organizations where id = :o2;
select pg_temp.ok(not exists (select 1 from family_links where org_id = :o2), 'a deleted practice takes its connections with it');

select 'server_fixes: ok';
rollback;
