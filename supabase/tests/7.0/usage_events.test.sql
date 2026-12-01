-- Privacy-safe usage numbers (20261201000100_usage_events.sql). Runs in one transaction and rolls back.
-- Run: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/7.0/usage_events.test.sql
begin;
insert into auth.users(id) values ('00000000-0000-0000-0000-00000000a201'), ('00000000-0000-0000-0000-00000000a202');
insert into app_admins(user_id, email) values ('00000000-0000-0000-0000-00000000a202', 'admin@example.com');

-- The row holds only what it says: no user, family, content or time column.
do $$ begin
  assert (select array_agg(column_name::text order by column_name) from information_schema.columns
           where table_schema = 'public' and table_name = 'usage_events')
         = array['app_version', 'day', 'install_id', 'name', 'platform'], 'usage_events columns';
end $$;

-- Signed out (the app sends without the person's sign-in).
set local role anon;
do $$
declare n int;
begin
  n := track_usage('11111111-1111-4111-8111-111111111111', '7.0.0', 'ios',
    jsonb_build_array(jsonb_build_object('name', 'first_open', 'day', current_date::text),
                      jsonb_build_object('name', 'app_open', 'day', current_date::text),
                      jsonb_build_object('name', 'made_up_event', 'day', current_date::text),
                      jsonb_build_object('name', 'app_open', 'day', current_date::text),
                      jsonb_build_object('name', 'onboarding_started', 'day', '1999-01-01'),
                      jsonb_build_object('name', 'first_check_in', 'day', 'not a day'),
                      '"just text"'::jsonb));
  -- first_open, app_open (once a day), onboarding_started + first_check_in (bad days read as today); the rest skipped.
  assert n = 4, format('added %s', n);
  -- A funnel step counts once ever, app_open once a day.
  n := track_usage('11111111-1111-4111-8111-111111111111', '7.0.0', 'ios',
    jsonb_build_array(jsonb_build_object('name', 'first_open', 'day', (current_date - 1)::text),
                      jsonb_build_object('name', 'app_open', 'day', (current_date - 1)::text),
                      jsonb_build_object('name', 'app_open', 'day', current_date::text)));
  assert n = 1, format('second batch added %s', n);
  -- Reading or writing the table directly is refused.
  begin
    perform 1 from usage_events;
    raise exception 'anon read usage_events';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into usage_events values ('11111111-1111-4111-8111-111111111111', 'app_open', '7.0.0', 'ios', current_date - 2);
    raise exception 'anon inserted directly';
  exception when insufficient_privilege then null;
  end;
  -- Bad requests: version with text in it, unknown platform, too many events, not a list.
  begin
    perform track_usage('11111111-1111-4111-8111-111111111111', '7.0.0 (my name)', 'ios', '[]'::jsonb);
    raise exception 'free-text version accepted';
  exception when raise_exception then
    if sqlerrm <> 'bad usage request' then raise; end if;
  end;
  begin
    perform track_usage('11111111-1111-4111-8111-111111111111', '7.0.0', 'windows', '[]'::jsonb);
    raise exception 'bad platform accepted';
  exception when raise_exception then
    if sqlerrm <> 'bad usage request' then raise; end if;
  end;
  begin
    perform track_usage('11111111-1111-4111-8111-111111111111', '7.0.0', 'ios',
      (select jsonb_agg(jsonb_build_object('name', 'app_open')) from generate_series(1, 21)));
    raise exception 'oversized batch accepted';
  exception when raise_exception then
    if sqlerrm <> 'bad usage request' then raise; end if;
  end;
  begin
    perform track_usage('11111111-1111-4111-8111-111111111111', '7.0.0', 'ios', '{"name":"app_open"}'::jsonb);
    raise exception 'object accepted';
  exception when raise_exception then
    if sqlerrm <> 'bad usage request' then raise; end if;
  end;
  begin
    perform admin_usage_report(12);
    raise exception 'anon read the report';
  exception when insufficient_privilege then null;
  end;
end $$;

-- A signed-in person who isn't an admin can send but not read.
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a201';
do $$ begin
  assert track_usage('22222222-2222-4222-8222-222222222222', '7.0', 'android', '[{"name":"first_open"},{"name":"first_check_in"}]'::jsonb) = 2, 'authenticated send';
  begin
    perform 1 from usage_events;
    raise exception 'member read usage_events';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from usage_weekly;
    raise exception 'member read the weekly view';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from usage_funnel;
    raise exception 'member read the funnel view';
  exception when insufficient_privilege then null;
  end;
  begin
    perform admin_usage_report(12);
    raise exception 'member read the report';
  exception when raise_exception then
    if sqlerrm <> 'admins only' then raise; end if;
  end;
end $$;

-- The admin's report: counts per event per week, the funnel in order, versions.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a202';
do $$
declare r jsonb := admin_usage_report(4);
begin
  assert (select (f ->> 'installs')::int from jsonb_array_elements(r -> 'funnel') f where f ->> 'name' = 'first_open') = 2, 'two installs opened';
  assert (select (f ->> 'installs')::int from jsonb_array_elements(r -> 'funnel') f where f ->> 'name' = 'first_check_in') = 2, 'two checked in';
  assert (select (f ->> 'installs')::int from jsonb_array_elements(r -> 'funnel') f where f ->> 'name' = 'onboarding_finished') = 0, 'nobody finished';
  assert (select array_agg((f ->> 'step')::int order by ord) from jsonb_array_elements(r -> 'funnel') with ordinality t(f, ord)) = array[1,2,3,4,5,6,7,8,9], 'funnel in step order';
  assert (select sum((w ->> 'installs')::int) from jsonb_array_elements(r -> 'weekly') w where w ->> 'name' = 'app_open') = 1, 'app_open counted once per install per week';
  assert jsonb_array_length(r -> 'versions') = 2, 'versions';
end $$;

-- The day's cap stops a flood.
reset role;
create or replace function public.usage_daily_cap() returns int language sql immutable as $$ select 6 $$;
set local role anon;
do $$ begin
  assert track_usage('33333333-3333-4333-8333-333333333333', '7.0.0', 'web', '[{"name":"first_open"}]'::jsonb) = 0, 'cap reached';
end $$;
reset role;
select 'usage_events: ok';
rollback;
