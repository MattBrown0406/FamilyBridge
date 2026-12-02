-- Stage history for "treatment started" (20261201000200_stage_changes.sql). Runs in one transaction and rolls back.
-- Run: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/7.0/stage_changes.test.sql
begin;
insert into auth.users(id) values
  ('00000000-0000-0000-0000-00000000a301'), ('00000000-0000-0000-0000-00000000a302'),
  ('00000000-0000-0000-0000-00000000a303'), ('00000000-0000-0000-0000-00000000a304'),
  ('00000000-0000-0000-0000-00000000a305'), ('00000000-0000-0000-0000-00000000a306');
-- f301: made two days ago, still using. f302: just made (sign-up). f303: someone else's. f304: made two days ago, its
-- sign-up stage couldn't be saved then (offline) and is saved now with the start marker.
insert into families(id, name, created_at) values
  ('00000000-0000-0000-0000-00000000f301', 'Older family', now() - interval '2 days'),
  ('00000000-0000-0000-0000-00000000f302', 'New family', now()),
  ('00000000-0000-0000-0000-00000000f303', 'Other family', now() - interval '2 days'),
  ('00000000-0000-0000-0000-00000000f304', 'Offline sign-up', now() - interval '2 days');
-- Their creation rows say when they were made (the trigger wrote them now; the older ones were made two days ago).
update family_stage_changes set changed_at = now() - interval '2 days'
 where from_stage is null and family_id in ('00000000-0000-0000-0000-00000000f301', '00000000-0000-0000-0000-00000000f303', '00000000-0000-0000-0000-00000000f304');
insert into family_members(family_id, user_id, name, role) values
  ('00000000-0000-0000-0000-00000000f301', '00000000-0000-0000-0000-00000000a301', 'Mom', 'parent'),
  ('00000000-0000-0000-0000-00000000f301', '00000000-0000-0000-0000-00000000a302', 'Son', 'recovery'),
  ('00000000-0000-0000-0000-00000000f302', '00000000-0000-0000-0000-00000000a304', 'Aunt', 'parent'),
  ('00000000-0000-0000-0000-00000000f304', '00000000-0000-0000-0000-00000000a306', 'Gran', 'parent');
insert into organizations(id, name, kind) values
  ('00000000-0000-0000-0000-00000000c301', 'Practice', 'therapist'),
  ('00000000-0000-0000-0000-00000000c302', 'Crisis line', 'other');
insert into org_staff(org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-00000000c301', '00000000-0000-0000-0000-00000000a303', 'Pro', 'owner', 'active'),
  ('00000000-0000-0000-0000-00000000c302', '00000000-0000-0000-0000-00000000a305', 'Crisis pro', 'owner', 'active');
-- An ongoing link that shares little, and a 24-hour SOS link.
insert into family_links(family_id, org_id, status, kind, scopes, expires_at) values
  ('00000000-0000-0000-0000-00000000f301', '00000000-0000-0000-0000-00000000c301', 'active', 'ongoing', '{"plan":false}', null),
  ('00000000-0000-0000-0000-00000000f301', '00000000-0000-0000-0000-00000000c302', 'active', 'crisis', '{"plan":true}', now() + interval '1 day');
-- Two changes from before the practice connected (as the trigger would have written them a day ago: into recovery and
-- back to still using).
insert into family_stage_changes(family_id, from_stage, to_stage, changed_at) values
  ('00000000-0000-0000-0000-00000000f301', 'active', 'recovery', now() - interval '1 day'),
  ('00000000-0000-0000-0000-00000000f301', 'recovery', 'active', now() - interval '1 day' + interval '1 minute');
grant select, update on families to authenticated;

-- A helper moves the family into treatment; sign-up saves a stage right after create_family; the offline sign-up's
-- stage is saved two days late with the marker.
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a301';
update families set stage = 'treatment' where id = '00000000-0000-0000-0000-00000000f301';
update families set name = 'Older family!' where id = '00000000-0000-0000-0000-00000000f301';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a304';
update families set stage = 'recovery' where id = '00000000-0000-0000-0000-00000000f302';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a306';
update families set stage = 'treatment', stage_is_start = true where id = '00000000-0000-0000-0000-00000000f304' and stage = 'active';

reset role;
do $$ begin
  -- f301: made (at the start), two changes a day ago (before the practice), now into treatment (not at the start).
  assert (select count(*) from family_stage_changes where family_id = '00000000-0000-0000-0000-00000000f301') = 4, 'f301 rows';
  assert exists (select 1 from family_stage_changes where family_id = '00000000-0000-0000-0000-00000000f301'
                  and from_stage = 'active' and to_stage = 'treatment' and not at_start and changed_at = now()), 'f301 started treatment';
  -- Saved within the hour after the family was made: where it started.
  assert exists (select 1 from family_stage_changes where family_id = '00000000-0000-0000-0000-00000000f302'
                  and from_stage = 'active' and to_stage = 'recovery' and at_start), 'f302 started in recovery';
  -- Saved two days late, marked: still where it started; the marker is never stored.
  assert exists (select 1 from family_stage_changes where family_id = '00000000-0000-0000-0000-00000000f304'
                  and from_stage = 'active' and to_stage = 'treatment' and at_start), 'f304 late sign-up save is the start';
  assert (select stage_is_start from families where id = '00000000-0000-0000-0000-00000000f304') is null, 'marker cleared';
end $$;

-- When the family was made can't be changed from the app: not pushed into the future (every move would read as the
-- start) nor reset to now (the next move would).
set local role authenticated;
do $$
declare who text;
begin
  foreach who in array array['00000000-0000-0000-0000-00000000a302', '00000000-0000-0000-0000-00000000a301'] loop
    perform set_config('request.jwt.claim.sub', who, true);
    begin
      update families set created_at = '2100-01-01' where id = '00000000-0000-0000-0000-00000000f301';
      raise exception 'created_at moved to the future';
    exception when raise_exception then
      if sqlerrm <> 'when a family was made is set by the server' then raise; end if;
    end;
    begin
      update families set created_at = now() where id = '00000000-0000-0000-0000-00000000f301';
      raise exception 'created_at reset';
    exception when raise_exception then
      if sqlerrm <> 'when a family was made is set by the server' then raise; end if;
    end;
  end loop;
end $$;
reset role;
-- And the stage history doesn't read it anyway: even a created_at the server wrote in the future changes nothing.
update families set created_at = '2100-01-01' where id = '00000000-0000-0000-0000-00000000f301';

-- The marker can't turn a later real move into "the start": once the family has made a real change, or isn't at the
-- default stage, it is ignored.
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a301';
update families set stage = 'active' where id = '00000000-0000-0000-0000-00000000f301';
update families set stage = 'recovery', stage_is_start = true where id = '00000000-0000-0000-0000-00000000f301';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a306';
update families set stage = 'recovery', stage_is_start = true where id = '00000000-0000-0000-0000-00000000f304';
reset role;
do $$ begin
  assert not (select at_start from family_stage_changes where family_id = '00000000-0000-0000-0000-00000000f301'
               and from_stage = 'active' and to_stage = 'recovery' and changed_at = now()), 'marker after a real change ignored';
  assert not (select at_start from family_stage_changes where family_id = '00000000-0000-0000-0000-00000000f301'
               and from_stage = 'treatment' and to_stage = 'active'), 'a future created_at makes no move "the start"';
  assert not (select at_start from family_stage_changes where family_id = '00000000-0000-0000-0000-00000000f304'
               and from_stage = 'treatment' and to_stage = 'recovery'), 'marker off the default stage ignored';
  assert (select stage_is_start from families where id = '00000000-0000-0000-0000-00000000f301') is null, 'marker cleared again';
end $$;

set local role authenticated;
-- The person in recovery reads the family's whole history; another family's history stays out.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a302';
do $$ begin
  assert (select count(*) from family_stage_changes) = 6, format('member reads own family only (%s)', (select count(*) from family_stage_changes));
  begin
    insert into family_stage_changes(family_id, to_stage) values ('00000000-0000-0000-0000-00000000f301', 'recovery');
    raise exception 'member wrote history';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from family_stage_changes;
    raise exception 'member deleted history';
  exception when insufficient_privilege then null;
  end;
end $$;
-- A practice with an ongoing link reads the changes since it connected (whatever the family shares), not before.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a303';
do $$ begin
  assert (select count(*) from family_stage_changes) = 3, format('practice reads since connecting (%s)', (select count(*) from family_stage_changes));
  assert not exists (select 1 from family_stage_changes where changed_at < now()), 'nothing from before the link';
  assert not exists (select 1 from family_stage_changes where family_id <> '00000000-0000-0000-0000-00000000f301'), 'practice: no other family';
end $$;
-- A 24-hour SOS link reads none of it.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a305';
do $$ begin
  assert (select count(*) from family_stage_changes) = 0, 'crisis link reads nothing';
end $$;
reset role;
-- The link ends: the practice reads nothing.
update family_links set status = 'revoked', revoked_at = now() where family_id = '00000000-0000-0000-0000-00000000f301';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a303';
do $$ begin
  assert (select count(*) from family_stage_changes) = 0, 'ended link reads nothing';
end $$;
reset role;
set local role anon;
do $$ begin
  begin
    perform 1 from family_stage_changes;
    raise exception 'anon read history';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select 'stage_changes: ok';
rollback;
