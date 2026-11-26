-- Final server audit (20261128000100): run after server_final_before.sql and the migration. Every check raises on
-- failure (ON_ERROR_STOP), so a clean run prints "server final sql: ok" last. Sections marked ATTACK are the final
-- security audit's findings; each worked before the migration.
\set ON_ERROR_STOP 1
\set F1 'c0000000-0000-0000-0000-000000000001'
\set F2 'c0000000-0000-0000-0000-000000000002'
\set DANA 'ca000000-0000-0000-0000-000000000001'
\set JO 'ca000000-0000-0000-0000-000000000002'
\set OZZY 'ca000000-0000-0000-0000-000000000003'
\set LAB 'c2000000-0000-0000-0000-000000000001'
\set ORG 'c1000000-0000-0000-0000-000000000001'
create schema if not exists t;
grant usage on schema t to authenticated, service_role;
create or replace function t.expect_error(stmt text, pattern text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    if sqlerrm !~* pattern then raise exception 'expected error ~ "%" but got "%" for: %', pattern, sqlerrm, stmt; end if;
    return;
  end;
  raise exception 'expected error ~ "%" but it worked: %', pattern, stmt;
end $$;
create or replace function t.ok(cond boolean, what text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'check failed: %', what; end if; end $$;
grant execute on all functions in schema t to authenticated, service_role;
create or replace function t.kit(member text, code text) returns text language sql as $$
  select format('select public.register_lab_kit(%L, %L, %L, %L)', 'c0000000-0000-0000-0000-000000000001', member, 'c2000000-0000-0000-0000-000000000001', code) $$;
grant execute on function t.kit(text, text) to authenticated;
delete from public.lab_kits where family_id in (:'F1', :'F2');
delete from public.lab_kit_registrations where family_id in (:'F1', :'F2');
delete from public.ai_attempts where user_id::text like '00000000-0000-0000-0000-0000000000c%';
delete from public.live_coach_usage where user_id::text like '00000000-0000-0000-0000-0000000000c%';
delete from public.push_claims where event like 'test_%';
-- Ozzy's family holds a kit.
insert into public.lab_kits (family_id, member_id, lab_id, kit_code) values (:'F2', :'OZZY', :'LAB', 'TAKEN-1');

/* 1) Lab kits */
-- ATTACK: a bulk registration stops at the family's 5 open kits.
begin; set local role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true);
do $$ declare ok int := 0; begin
  for i in 1..50 loop
    begin perform public.register_lab_kit('c0000000-0000-0000-0000-000000000001', 'ca000000-0000-0000-0000-000000000001', 'c2000000-0000-0000-0000-000000000001', 'SK-' || lpad(i::text, 6, '0')); ok := ok + 1;
    exception when others then if sqlerrm <> 'kit_limit_open' then raise; end if; end;
  end loop;
  perform t.ok(ok = 5, 'bulk registration stops at 5 open kits, got ' || ok);
end $$;
-- A retry of the family's own kit still answers with that kit, at the limit too.
select t.ok((select public.register_lab_kit(:'F1', :'DANA', :'LAB', ' sk-000001 ')) = (select id from public.lab_kits where kit_code = 'SK-000001'), 'own retry returns the kit');
commit;
-- ATTACK: deleting the kits doesn't give the account's registrations back (5 a day).
delete from public.lab_kits where family_id = :'F1';
begin; set local role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true);
select t.expect_error(t.kit('ca000000-0000-0000-0000-000000000001', 'SK-000006'), '^kit_limit_daily$');
commit;
-- Another account in the family still can, and gets the same answer for a taken code as for one that isn't valid.
begin; set local role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c2', true);
select t.expect_error(t.kit('ca000000-0000-0000-0000-000000000002', 'TAKEN-1'), '^kit not accepted$');
select t.expect_error(t.kit('ca000000-0000-0000-0000-000000000002', 'SK-1..SK-9'), '^kit not accepted$');
select t.expect_error(t.kit('ca000000-0000-0000-0000-000000000002', 'SK-1,SK-2'), '^kit not accepted$');
select t.expect_error(t.kit('ca000000-0000-0000-0000-000000000002', 'SK'), '^kit not accepted$');
select t.ok((select public.register_lab_kit(:'F1', :'JO', :'LAB', 'JO-0001')) is not null, 'a real kit registers');
commit;
select t.ok((select family_id from public.lab_kits where kit_code = 'TAKEN-1') = :'F2', 'the taken kit stays with its family');
select t.ok((select count(*) from public.lab_kit_registrations where family_id = :'F1') = 6, 'six registrations counted');
-- Nobody reads or writes the registration log through the API.
begin; set local role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true);
select t.expect_error('select count(*) from public.lab_kit_registrations', 'permission denied');
commit;

/* 2) AI attempts */
-- Service role only.
begin; set local role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true);
select t.expect_error($q$select public.bump_ai_attempt('00000000-0000-0000-0000-0000000000c1', 'rehearse')$q$, 'permission denied');
select t.expect_error('select count(*) from public.ai_attempts', 'permission denied');
commit;
begin; set local role service_role;
do $$ declare n int := 0; begin
  for i in 1..161 loop if public.bump_ai_attempt('00000000-0000-0000-0000-0000000000c1', 'rehearse') then n := n + 1; end if; end loop;
  perform t.ok(n = 160, 'rehearse: 160 attempts a day, got ' || n);
  perform t.ok(not public.bump_ai_attempt('00000000-0000-0000-0000-0000000000c1', 'unknown'), 'an unknown kind never passes');
end $$;
commit;
-- ATTACK: Live Coaching uses given back after each call (as an empty answer used to) still reach the attempt ceiling.
do $$ declare n int := 0; allowed boolean; begin
  for i in 1..401 loop
    perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true);
    set local role authenticated;
    allowed := public.bump_live_usage('cue');
    reset role;
    if allowed then n := n + 1; end if;
    perform public.refund_live_usage('00000000-0000-0000-0000-0000000000c1', 'cue');
  end loop;
  perform t.ok(n = 400, 'live coach: 400 attempts a day, got ' || n);
  perform t.ok((select count from public.live_coach_usage where user_id = '00000000-0000-0000-0000-0000000000c1' and day = current_date) = 0, 'every use was given back');
end $$;
-- The usual limits still hold: 150 cues for someone else.
do $$ declare n int := 0; begin
  for i in 1..151 loop
    perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c3', true);
    set local role authenticated;
    if public.bump_live_usage('cue') then n := n + 1; end if;
    reset role;
  end loop;
  perform t.ok(n = 150, 'live coach: 150 cues, got ' || n);
end $$;

/* 3) Push claims */
begin; set local role service_role;
select t.ok(public.claim_push('test_win', 'w1'), 'first claim');
select t.ok(not public.claim_push('test_win', 'w1'), 'second claim refused');
select t.ok(public.claim_push('test_win', 'w2'), 'another row');
select t.ok(public.claim_push('test_pact', 'p1:2'), 'another event');
select public.release_push_claim('test_win', 'w1');
select t.ok(public.claim_push('test_win', 'w1'), 'claimable again once put back');
commit;
begin; set local role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true);
select t.expect_error($q$select public.claim_push('test_win', 'w9')$q$, 'permission denied');
select t.expect_error($q$select public.release_push_claim('test_win', 'w1')$q$, 'permission denied');
select t.expect_error('select count(*) from public.push_claims', 'permission denied');
commit;

/* 4) Live links */
-- ATTACK: the disconnected family no longer reads the practice's staff or intake; the practice row (its name in the
-- family's history) stays.
begin; set local role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true);
select t.ok(not public.my_family_linked_to(:'ORG'), 'Dana: no live link');
select t.ok(public.my_family_had_link_to(:'ORG'), 'Dana: had a link');
select t.ok((select count(*) from public.org_staff where org_id = :'ORG') = 0, 'Dana: no staff list');
select t.ok((select count(*) from public.intake_templates where org_id = :'ORG') = 0, 'Dana: no intake');
select t.ok((select count(*) from public.organizations where id = :'ORG') = 1, 'Dana: the practice name for history');
commit;
-- The linked family reads all three.
begin; set local role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c3', true);
select t.ok(public.my_family_linked_to(:'ORG'), 'Ozzy: live link');
select t.ok((select count(*) from public.org_staff where org_id = :'ORG') = 1, 'Ozzy: staff list');
select t.ok((select count(*) from public.intake_templates where org_id = :'ORG') = 1, 'Ozzy: intake');
select t.ok((select count(*) from public.organizations where id = :'ORG') = 1, 'Ozzy: practice');
commit;
-- An active link past its end (a 24-hour crisis session) is not live either.
update public.family_links set expires_at = now() - interval '1 minute' where id = 'cc000000-0000-0000-0000-000000000002';
begin; set local role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c3', true);
select t.ok(not public.my_family_linked_to(:'ORG'), 'expired: no live link');
select t.ok((select count(*) from public.org_staff where org_id = :'ORG') = 0, 'expired: no staff list');
commit;
update public.family_links set expires_at = null where id = 'cc000000-0000-0000-0000-000000000002';
-- Someone who never had a link reads nothing.
insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000c9') on conflict do nothing;
begin; set local role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c9', true);
select t.ok((select count(*) from public.organizations where id = :'ORG') = 0, 'stranger: no practice');
commit;

drop schema t cascade;
select 'server final sql: ok';
