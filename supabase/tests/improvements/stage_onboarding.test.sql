-- Stage-first onboarding (20261031000100_stage_onboarding.sql). Runs in one transaction and rolls back.
begin;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000000b1'), ('00000000-0000-0000-0000-0000000000b2');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000000f2', 'Stage family');
insert into family_members(family_id, user_id, name, role) values
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000b1', 'Dad', 'parent'),
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000b2', 'Kid', 'recovery');
grant select, update on families to authenticated;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
update families set stage = 'treatment', focus = 'money', first_step_done_at = now() where id = '00000000-0000-0000-0000-0000000000f2';

set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
do $$ begin
  begin
    update families set focus = 'myself' where id = '00000000-0000-0000-0000-0000000000f2';
    raise exception 'recovery member changed focus';
  exception when raise_exception then
    if sqlerrm = 'recovery member changed focus' then raise; end if;
  end;
end $$;

reset role;
do $$ begin
  assert (select focus from families where id = '00000000-0000-0000-0000-0000000000f2') = 'money', 'helper set focus';
  begin
    update families set focus = 'bogus' where id = '00000000-0000-0000-0000-0000000000f2';
    raise exception 'bad focus accepted';
  exception when check_violation then null;
  end;
end $$;
select 'stage_onboarding: ok';
rollback;
