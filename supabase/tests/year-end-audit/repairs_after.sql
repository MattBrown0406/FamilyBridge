-- See repairs_before.sql.
create function pg_temp.ok(cond boolean, what text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', what; end if;
end $$;
-- Family stage.
select pg_temp.ok((select stage = 'recovery' from families where id = '00000000-0000-0000-0000-0000000000f1'), 'recovery only with a start day is repaired');
select pg_temp.ok((select stage = 'active' from families where id = '00000000-0000-0000-0000-0000000000f2'), 'recovery only with no start day stays');
select pg_temp.ok((select stage = 'active' from families where id = '00000000-0000-0000-0000-0000000000f3'), 'a family with a parent stays');
select pg_temp.ok((select stage = 'treatment' from families where id = '00000000-0000-0000-0000-0000000000f6'), 'only stage active is repaired');
-- Crisis line: the oldest stays.
select pg_temp.ok((select array_agg(name) = array['Crisis, oldest'] from organizations where is_crisis_line), 'one crisis line, the oldest');
-- Handoffs: the oldest of a family and practice stays pending.
select pg_temp.ok((select array_agg(id::text order by created_at) = array['00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f004'] from care_handoffs where status = 'pending'), 'the oldest pending stays');
select pg_temp.ok((select count(*) = 2 from care_handoffs where status = 'cancelled' and decided_at is not null), 'the duplicates are cancelled');
select pg_temp.ok((select status = 'declined' from care_handoffs where id = '00000000-0000-0000-0000-00000000f005'), 'an answered one is untouched');
-- Links and sessions.
select pg_temp.ok((select connected_at = created_at and not ai_allowed from family_links where id = '00000000-0000-0000-0000-00000000e001'), 'connected_at comes from created_at; AI is off');
select pg_temp.ok((select paged_at = started_at from crisis_sessions where id = '00000000-0000-0000-0000-00000000cc01'), 'sessions from before this count as paged, so no old page goes out');
-- Money: nothing left that nobody can decide.
select pg_temp.ok((select status = 'pending' from finance_requests where id = '00000000-0000-0000-0000-00000000aa01'), 'reopened in a family with no parent, it can be voted on now');
select pg_temp.ok((select status = 'declined' and decided_at is not null from finance_requests where id = '00000000-0000-0000-0000-00000000aa02'), 'the only approver''s own request goes back to declined');
select pg_temp.ok((select status = 'declined' from finance_requests where id = '00000000-0000-0000-0000-00000000aa03'), 'a real decline stays');
select pg_temp.ok((select status = 'declined' from finance_requests where id = '00000000-0000-0000-0000-00000000aa04'), 'pending from the only approver, nobody else can vote');
select pg_temp.ok(not exists (select 1 from finance_requests r where r.status = 'pending'
                                and not exists (select 1 from family_approver_ids(r.family_id) a(id) where a.id <> r.requester_id)), 'no undecidable pending request');
select pg_temp.ok((select count(*) = 1 from pg_trigger where tgname = 'guard_finance_request' and tgenabled = 'O'), 'the money guard is back on');
-- Goals: an old bad row leaves the constraint not validated, and new bad rows are refused.
select pg_temp.ok((select not convalidated from pg_constraint where conname = 'goals_steps_is_array'), 'not validated while an old row fails');
do $$ begin
  insert into goals(family_id, title, steps) values ('00000000-0000-0000-0000-0000000000f3', 'bad', '"x"');
  raise exception 'FAIL: a new goal with bad steps';
exception when check_violation then null;
end $$;
-- Messages already there get their audience by the same rule.
select pg_temp.ok((select not hidden_from_recovery from care_messages where id = '00000000-0000-0000-0000-00000000bb01'), 'an old routine message stays visible');
select pg_temp.ok((select hidden_from_recovery from care_messages where id = '00000000-0000-0000-0000-00000000bb02'), 'an urgent message becomes private');
select pg_temp.ok((select hidden_from_recovery and answers_member = '00000000-0000-0000-0000-0000000001a3' from care_messages where id = '00000000-0000-0000-0000-00000000bb03'), 'its answer too, and it answers the sender');
select 'year-end audit repairs: all passed' as result;
