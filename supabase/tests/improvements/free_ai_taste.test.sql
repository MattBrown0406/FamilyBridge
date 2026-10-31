-- Free AI taste (20261031000000_free_ai_taste.sql). Runs in one transaction and rolls back.
-- Run against a local database only: psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/improvements/free_ai_taste.test.sql
begin;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000000a1'), ('00000000-0000-0000-0000-0000000000a2'), ('00000000-0000-0000-0000-0000000000a3');
insert into families(id, name) values ('00000000-0000-0000-0000-0000000000f1', 'Free family');
insert into family_members(family_id, user_id, name, role) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1', 'Mom', 'parent'),
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a2', 'Son', 'recovery'),
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a3', 'Dad', 'parent');
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000000a4');
update app_config set value = '{"coach": 2, "outreach": 1, "insights": 1}' where key = 'free_ai_limits';

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$
declare a jsonb;
begin
  a := ai_allowance('00000000-0000-0000-0000-0000000000f1');
  assert (a->>'plus')::boolean = false, 'free family is not Plus';
  assert (a->'coach'->>'remaining')::int = 2, 'two coach questions to start';
  assert use_free_ai('coach') is not null and use_free_ai('coach') is not null, 'first two coach questions allowed';
  assert use_free_ai('coach') is null, 'third coach question refused';
  assert (ai_allowance()->'coach'->>'remaining')::int = 0, 'none left';
  assert use_free_ai('outreach') is not null and use_free_ai('outreach') is null, 'outreach has its own allowance';
  assert use_free_ai('insights') is null, 'insights needs a family';
  assert use_free_ai('insights', '00000000-0000-0000-0000-0000000000f9') is null, 'insights needs your own family';
  assert use_free_ai('insights', '00000000-0000-0000-0000-0000000000f1') = '{"charged": "none", "offered": false}', 'a free read is charged by the Insights function (charge_free_insights), not here';
  assert use_free_ai('bogus') is null, 'unknown kind refused';
end $$;

reset role;
do $$ begin
  assert not exists (select 1 from free_ai_usage where kind = 'insights'), 'so no free read is used';
end $$;
set local role authenticated;

-- The person in recovery never gets Insights.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$ begin
  assert use_free_ai('insights', '00000000-0000-0000-0000-0000000000f1') is null, 'recovery member refused';
  assert use_free_ai('coach') is not null, 'but has their own coach questions';
end $$;

-- An account with no family gets no free AI.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a4';
do $$ begin
  assert use_free_ai('coach') = '{"charged": "none", "offered": false}' and use_free_ai('outreach') = '{"charged": "none", "offered": false}', 'no family, no free AI';
  assert (ai_allowance()->'coach'->>'limit')::int = 0, 'no family shows none';
end $$;

-- What a free use returns: the counter and the period to give back.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$ begin
  assert use_free_ai('outreach') = jsonb_build_object('charged', 'free', 'period', current_date), 'free use names its period';
end $$;

-- Signed out: nothing.
set local request.jwt.claim.sub = '';
do $$ begin
  assert use_free_ai('coach') is null, 'signed out refused';
  assert ai_allowance() is null, 'signed out has no allowance';
end $$;

-- 0 switches a kind off.
reset role;
update app_config set value = '{"coach": 0}' where key = 'free_ai_limits';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a3';
do $$ begin
  assert use_free_ai('coach') = '{"charged": "none", "offered": false}', 'limit 0 means no free coach (not offered, not used up)';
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
-- Recovery member: no Insights to show; a typo'd limit falls back to the default.
reset role;
update app_config set value = '{"coach": "lots", "outreach": 2.5, "insights": 1}' where key = 'free_ai_limits';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$ declare a jsonb; begin
  a := ai_allowance('00000000-0000-0000-0000-0000000000f1');
  assert (a->'insights'->>'limit')::int = 0, 'recovery member sees no Insights';
  assert (a->'coach'->>'limit')::int = 3 and (a->'outreach'->>'limit')::int = 3, 'non-whole limits fall back to the default';
  assert (a->>'family_plus')::boolean = false, 'free family';
end $$;

-- Refunds: only edge functions (service role) can give a use back, and never below zero.
reset role;
set local role service_role;
select charge_free_insights('00000000-0000-0000-0000-0000000000f1', date_trunc('month', current_date)::date);
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$ begin
  begin
    perform refund_free_ai('insights', '00000000-0000-0000-0000-0000000000f1', date_trunc('month', current_date)::date);
    assert false, 'a signed-in person refunded their own use';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set local role service_role;
select refund_free_ai('insights', '00000000-0000-0000-0000-0000000000f1', date_trunc('month', current_date)::date);
select refund_free_ai('insights', '00000000-0000-0000-0000-0000000000f1', date_trunc('month', current_date)::date);
reset role;
do $$ begin
  assert (select count from free_ai_usage where scope_id = '00000000-0000-0000-0000-0000000000f1' and kind = 'insights') = 0, 'refund floors at zero';
end $$;
set local role service_role;
do $$ begin
  assert charge_free_insights('00000000-0000-0000-0000-0000000000f1', date_trunc('month', current_date)::date), 'the refunded read can be used again';
end $$;
reset role;

-- Free uses count toward the usual daily cap on AI calls (10 a day without Plus); past it, nothing is used.
reset role;
insert into coach_usage(user_id, day, count) values ('00000000-0000-0000-0000-0000000000a3', current_date, 10);
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a3';
do $$ begin
  assert use_free_ai('coach') = '{"charged": "none", "limit": true}', 'free coach past the daily cap is refused';
end $$;
reset role;
do $$ begin
  assert coalesce((select count from free_ai_usage where scope_id = '00000000-0000-0000-0000-0000000000a3' and kind = 'coach'), 0) = 0, 'and none of its free questions is used';
  assert (select count from coach_usage where user_id = '00000000-0000-0000-0000-0000000000a1' and day = current_date) = 3,
    'each free coach or outreach use counts toward the daily cap; refused attempts and insights do not';
end $$;
create temp table usage_before as select count from coach_usage where user_id = '00000000-0000-0000-0000-0000000000a1' and day = current_date;
grant select on usage_before to authenticated;

-- A Plus family: Insights goes by the family's Plus and uses the usual daily limit, not the free count.
insert into family_subscriptions(family_id, active_until) values ('00000000-0000-0000-0000-0000000000f1', now() + interval '1 day');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$ declare a jsonb; begin
  a := ai_allowance('00000000-0000-0000-0000-0000000000f1');
  assert (a->>'plus')::boolean and (a->>'family_plus')::boolean, 'Plus family';
  assert use_free_ai('insights', '00000000-0000-0000-0000-0000000000f1') = '{"charged": "plus"}', 'Plus family reads Insights past the free read';
  assert use_free_ai('coach') = '{"charged": "plus"}', 'Plus member asks the coach past the free questions';
end $$;
reset role;
do $$ begin
  assert (select count from free_ai_usage where scope_id = '00000000-0000-0000-0000-0000000000f1' and kind = 'insights') = 1, 'Plus use is not counted as free';
  assert (select count from coach_usage where user_id = '00000000-0000-0000-0000-0000000000a1' and day = current_date)
    = (select count from usage_before) + 2, 'Plus use counts toward the usual daily limit';
end $$;

-- The Insights edge function charges the read once it's stored, for the month it checked (service role only).
reset role;
delete from family_subscriptions where family_id = '00000000-0000-0000-0000-0000000000f1';
delete from free_ai_usage where scope_id = '00000000-0000-0000-0000-0000000000f1';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$ begin
  assert (ai_allowance('00000000-0000-0000-0000-0000000000f1')->'insights'->>'period')::date = date_trunc('month', current_date)::date, 'allowance names the month';
  begin
    perform charge_free_insights('00000000-0000-0000-0000-0000000000f1', current_date);
    assert false, 'a signed-in person charged a read';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set local role service_role;
do $$ begin
  assert charge_free_insights('00000000-0000-0000-0000-0000000000f1', '2026-10-01'), 'first read charged to the month checked';
  assert not charge_free_insights('00000000-0000-0000-0000-0000000000f1', '2026-10-01'), 'a second read that month is not counted twice';
  assert charge_free_insights('00000000-0000-0000-0000-0000000000f1', '2026-11-01'), 'the next month is separate';
end $$;
reset role;
select 'free_ai_taste: ok';
rollback;
