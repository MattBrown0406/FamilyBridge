-- Stage history for "treatment started" (20261201000200_stage_changes.sql). Runs in one transaction and rolls back.
-- Run: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/7.0/stage_changes.test.sql
begin;
insert into auth.users(id) values
  ('00000000-0000-0000-0000-00000000a301'), ('00000000-0000-0000-0000-00000000a302'),
  ('00000000-0000-0000-0000-00000000a303'), ('00000000-0000-0000-0000-00000000a304');
-- f301: made two days ago, still using. f302: just made (sign-up). f303: someone else's.
insert into families(id, name, created_at) values
  ('00000000-0000-0000-0000-00000000f301', 'Older family', now() - interval '2 days'),
  ('00000000-0000-0000-0000-00000000f302', 'New family', now()),
  ('00000000-0000-0000-0000-00000000f303', 'Other family', now() - interval '2 days');
insert into family_members(family_id, user_id, name, role) values
  ('00000000-0000-0000-0000-00000000f301', '00000000-0000-0000-0000-00000000a301', 'Mom', 'parent'),
  ('00000000-0000-0000-0000-00000000f301', '00000000-0000-0000-0000-00000000a302', 'Son', 'recovery'),
  ('00000000-0000-0000-0000-00000000f302', '00000000-0000-0000-0000-00000000a304', 'Aunt', 'parent');
insert into organizations(id, name, kind) values ('00000000-0000-0000-0000-00000000c301', 'Practice', 'therapist');
insert into org_staff(org_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-00000000c301', '00000000-0000-0000-0000-00000000a303', 'Pro', 'owner', 'active');
insert into family_links(family_id, org_id, status, scopes) values
  ('00000000-0000-0000-0000-00000000f301', '00000000-0000-0000-0000-00000000c301', 'active', '{"plan":false}');
grant select, update on families to authenticated;

-- A helper moves the family into treatment; sign-up saves a stage right after create_family.
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a301';
update families set stage = 'treatment' where id = '00000000-0000-0000-0000-00000000f301';
update families set name = 'Older family!' where id = '00000000-0000-0000-0000-00000000f301';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a304';
update families set stage = 'recovery' where id = '00000000-0000-0000-0000-00000000f302';

reset role;
do $$ begin
  -- Made: one row each, at the start. f301 then moved into treatment (not at the start); a name change adds nothing.
  assert (select count(*) from family_stage_changes where family_id = '00000000-0000-0000-0000-00000000f301') = 2, 'f301 rows';
  assert exists (select 1 from family_stage_changes where family_id = '00000000-0000-0000-0000-00000000f301'
                  and from_stage = 'active' and to_stage = 'treatment' and not at_start), 'f301 started treatment';
  -- Saved within the hour after the family was made: where it started.
  assert exists (select 1 from family_stage_changes where family_id = '00000000-0000-0000-0000-00000000f302'
                  and from_stage = 'active' and to_stage = 'recovery' and at_start), 'f302 started in recovery';
end $$;

set local role authenticated;
-- The person in recovery reads the family's history too; another family's history stays out.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a302';
do $$ begin
  assert (select count(*) from family_stage_changes) = 2, 'member reads own family only';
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
-- A connected practice reads it (the stage is part of every practice's view), whatever the family shares.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a303';
do $$ begin
  assert (select count(*) from family_stage_changes) = 2, 'practice reads its family only';
  assert not exists (select 1 from family_stage_changes where family_id <> '00000000-0000-0000-0000-00000000f301'), 'practice: no other family';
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
