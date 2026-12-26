-- Feature switches (20261201000000_feature_switches.sql). Runs in one transaction and rolls back.
-- Run: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/7.0/feature_switches.test.sql
begin;
insert into auth.users(id) values
  ('00000000-0000-0000-0000-00000000a101'), ('00000000-0000-0000-0000-00000000a102'),
  ('00000000-0000-0000-0000-00000000a103'), ('00000000-0000-0000-0000-00000000a104');
insert into families(id, name, stage) values
  ('00000000-0000-0000-0000-00000000f101', 'Switch family', 'recovery'),
  ('00000000-0000-0000-0000-00000000f102', 'Other family', 'active');
insert into family_members(family_id, user_id, name, role) values
  ('00000000-0000-0000-0000-00000000f101', '00000000-0000-0000-0000-00000000a101', 'Mom', 'parent'),
  ('00000000-0000-0000-0000-00000000f102', '00000000-0000-0000-0000-00000000a102', 'Dad', 'parent');
insert into app_admins(user_id, email) values ('00000000-0000-0000-0000-00000000a104', 'admin@example.com');

-- Rows Matt (service role / postgres) set: global off, recovery stage on, family f101 off again; another family's row.
insert into feature_switches(key, scope, stage, family_id, enabled) values
  ('talk_tab', 'global', null, null, false),
  ('talk_tab', 'stage', 'recovery', null, true),
  ('coach_front_door', 'stage', 'recovery', null, false),
  ('coach_front_door', 'family', null, '00000000-0000-0000-0000-00000000f101', true),
  ('one_next_step', 'family', null, '00000000-0000-0000-0000-00000000f102', false);

do $$ begin
  -- Shape: a stage row needs a stage, a family row a family, a global row neither.
  begin
    insert into feature_switches(key, scope, enabled) values ('talk_tab', 'stage', true);
    raise exception 'stage row without a stage accepted';
  exception when check_violation then null;
  end;
  begin
    insert into feature_switches(key, scope, stage, enabled) values ('talk_tab', 'global', 'active', true);
    raise exception 'global row with a stage accepted';
  exception when check_violation then null;
  end;
  -- One row per key and target.
  begin
    insert into feature_switches(key, scope, enabled) values ('talk_tab', 'global', true);
    raise exception 'second global row accepted';
  exception when unique_violation then null;
  end;
  begin
    insert into feature_switches(key, scope, enabled) values ('Bad Key!', 'global', true);
    raise exception 'bad key accepted';
  exception when check_violation then null;
  end;
end $$;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a101';
do $$
declare r jsonb := my_feature_switches();
begin
  assert r ->> 'family' = '00000000-0000-0000-0000-00000000f101', 'my family';
  assert r ->> 'stage' = 'recovery', 'my stage';
  -- Stage row beats global; family row beats stage; another family's row never applies.
  assert (r -> 'switches' ->> 'talk_tab')::boolean = true, 'stage beats global';
  assert (r -> 'switches' ->> 'coach_front_door')::boolean = true, 'family beats stage';
  assert not (r -> 'switches' ? 'one_next_step'), 'another family''s row stays out';
  -- Members read global, stage and their own family's rows, never another family's.
  assert (r -> 'switches' ->> 'organization_programs')::boolean is true, 'organization storage is installed';
  assert (r -> 'switches' ->> 'family_programs')::boolean is true, 'program storage is installed';
  assert (select count(*) from feature_switches where key in ('talk_tab','coach_front_door','one_next_step')) = 4, 'members see global + stage + own family rows';
  assert not exists (select 1 from feature_switches where family_id = '00000000-0000-0000-0000-00000000f102'), 'other family hidden';
  -- Nobody writes from the app.
  begin
    insert into feature_switches(key, scope, enabled) values ('new_thing', 'global', true);
    raise exception 'member inserted a switch';
  exception when insufficient_privilege then null;
  end;
  begin
    update feature_switches set enabled = false where key = 'talk_tab';
    raise exception 'member changed a switch';
  exception when insufficient_privilege then null;
  end;
  -- Admin functions are refused.
  begin
    perform admin_set_feature_switch('talk_tab', 'global', null, null, true);
    raise exception 'member used the admin function';
  exception when raise_exception then
    if sqlerrm <> 'admins only' then raise; end if;
  end;
  begin
    perform feature_on('talk_tab', null, true);
    raise exception 'member called the server-only feature_on';
  exception when insufficient_privilege then null;
  end;
end $$;

-- An account with no family (a practice, or someone setting up): global rows only.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a103';
do $$
declare r jsonb := my_feature_switches();
begin
  assert r -> 'family' = 'null'::jsonb, 'no family';
  assert (r -> 'switches' ->> 'talk_tab')::boolean = false, 'global only';
  assert not (r -> 'switches' ? 'coach_front_door'), 'stage rows need a family';
end $$;

-- Signed out: refused.
reset role;
set local role anon;
do $$ begin
  begin
    perform my_feature_switches();
    raise exception 'anon read switches';
  exception when insufficient_privilege then null;
  end;
end $$;

-- An admin sets and clears switches, on the record.
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a104';
do $$
declare n int;
begin
  perform admin_set_feature_switch('talk_tab', 'family', null, '00000000-0000-0000-0000-00000000f101', false);
  perform admin_set_feature_switch('talk_tab', 'family', null, '00000000-0000-0000-0000-00000000f101', true);
  select count(*) into n from feature_switches where key = 'talk_tab' and scope = 'family';
  assert n = 1, 'set twice is one row';
  assert (select enabled from feature_switches where key = 'talk_tab' and scope = 'family'), 'second set wins';
  assert jsonb_array_length(admin_feature_switches()) = (select count(*) from feature_switches)
    and (select count(*) from feature_switches where key in ('talk_tab','coach_front_door','one_next_step')) = 6, 'admin sees every row';
  assert admin_clear_feature_switch('talk_tab', 'family', null, '00000000-0000-0000-0000-00000000f101'), 'cleared';
  assert not admin_clear_feature_switch('talk_tab', 'family', null, '00000000-0000-0000-0000-00000000f101'), 'nothing left to clear';
  begin
    perform admin_set_feature_switch('talk_tab', 'stage', null, null, true);
    raise exception 'admin stage row without stage accepted';
  exception when check_violation then null;
  end;
end $$;
reset role;
do $$ begin
  assert (select count(*) from admin_audit where action like 'switch.%' and admin_email = 'admin@example.com') = 3, 'admin changes audited';
  assert feature_on('talk_tab', '00000000-0000-0000-0000-00000000f101', false) = true, 'server: stage row';
  assert feature_on('talk_tab', '00000000-0000-0000-0000-00000000f102', true) = false, 'server: global row';
  assert feature_on('unknown_key', null, true) = true, 'server: default';
end $$;
select 'feature_switches: ok';
rollback;
