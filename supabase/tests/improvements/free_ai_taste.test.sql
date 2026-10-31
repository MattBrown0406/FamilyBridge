-- Free AI taste (20261031000000_free_ai_taste.sql). Runs in one transaction and rolls back.
-- Run against a local database only: psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/improvements/free_ai_taste.test.sql
begin;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000000a1'), ('00000000-0000-0000-0000-0000000000a2'), ('00000000-0000-0000-0000-0000000000a3');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000000f1', 'Free family');
insert into family_members(family_id, user_id, name, role) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1', 'Mom', 'parent'),
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a2', 'Son', 'recovery');
update app_config set value = '{"coach": 2, "outreach": 1, "insights": 1}' where key = 'free_ai_limits';

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$
declare a jsonb;
begin
  a := ai_allowance('00000000-0000-0000-0000-0000000000f1');
  assert (a->>'plus')::boolean = false, 'free family is not Plus';
  assert (a->'coach'->>'remaining')::int = 2, 'two coach questions to start';
  assert use_free_ai('coach') and use_free_ai('coach'), 'first two coach questions allowed';
  assert not use_free_ai('coach'), 'third coach question refused';
  assert (ai_allowance()->'coach'->>'remaining')::int = 0, 'none left';
  assert use_free_ai('outreach') and not use_free_ai('outreach'), 'outreach has its own allowance';
  assert not use_free_ai('insights'), 'insights needs a family';
  assert not use_free_ai('insights', '00000000-0000-0000-0000-0000000000f9'), 'insights needs your own family';
  assert use_free_ai('insights', '00000000-0000-0000-0000-0000000000f1'), 'one insights read';
  assert not use_free_ai('insights', '00000000-0000-0000-0000-0000000000f1'), 'second read refused this month';
  assert not use_free_ai('bogus'), 'unknown kind refused';
end $$;

-- The person in recovery never gets Insights.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$ begin
  assert not use_free_ai('insights', '00000000-0000-0000-0000-0000000000f1'), 'recovery member refused';
  assert use_free_ai('coach'), 'but has their own coach questions';
end $$;

-- Signed out: nothing.
set local request.jwt.claim.sub = '';
do $$ begin
  assert not use_free_ai('coach'), 'signed out refused';
  assert ai_allowance() is null, 'signed out has no allowance';
end $$;

-- 0 switches a kind off.
reset role;
update app_config set value = '{"coach": 0}' where key = 'free_ai_limits';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a3';
do $$ begin
  assert not use_free_ai('coach'), 'limit 0 means no free coach';
  assert (ai_allowance()->'outreach'->>'limit')::int = 3, 'missing kinds fall back to the default';
end $$;

-- The usage table can't be read directly (no grant, or RLS with no policies shows nothing).
do $$ declare n int; begin
  begin
    select count(*) into n from free_ai_usage;
    assert n = 0, 'free_ai_usage rows were visible';
  exception when insufficient_privilege then null;
  end;
end $$;
select 'free_ai_taste: ok';
rollback;
