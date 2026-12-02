-- FamilyBridge 7.0: privacy-safe usage numbers (track B). An event row holds ONLY: the event's name (from the fixed
-- list below), the app version, the platform, the day (a date, never a time), and a random id made by the app on first
-- open that is linked to nobody: no user id, no family id, no content, no free text. The app sends events without the
-- person's sign-in (src/lib/usage.ts), and a person can turn them off in Family settings.
--
-- Rows go in only through track_usage(), which checks every name against the list, keeps each event to once a day per
-- install (the funnel's steps to once ever), and caps a day's rows. Nobody can read the rows from the app; Matt reads
-- weekly counts and the funnel through admin_usage_report() (app admins only) or the views below (service role / SQL).
--
-- Additive only: new tables, views and functions. Older app builds never send events.

/* ---------- The allow-list ---------- */
create table if not exists public.usage_event_names (
  name text primary key check (name ~ '^[a-z][a-z0-9_]{1,39}$'),
  -- The order of the funnel's steps (null: not a funnel step).
  funnel_step int unique,
  -- Counted once per install, ever (a funnel step); otherwise once per install per day.
  once boolean not null default false
);
alter table public.usage_event_names enable row level security;
revoke all on public.usage_event_names from anon, authenticated;

insert into public.usage_event_names (name, funnel_step, once) values
  ('first_open', 1, true),
  ('onboarding_started', 2, true),
  ('onboarding_finished', 3, true),
  ('first_coach_question', 4, true),
  ('first_plan_item', 5, true),
  ('family_invited', 6, true),
  ('invite_accepted', 7, true),
  ('first_check_in', 8, true),
  ('subscription_started', 9, true),
  ('app_open', null, false),
  ('progress_viewed', null, false)
on conflict (name) do update set funnel_step = excluded.funnel_step, once = excluded.once;

/* ---------- The events ---------- */
create table if not exists public.usage_events (
  install_id uuid not null,
  name text not null references public.usage_event_names(name),
  app_version text not null check (app_version ~ '^[0-9]{1,4}(\.[0-9]{1,4}){0,3}$'),
  platform text not null check (platform in ('ios', 'android', 'web')),
  day date not null,
  -- At most one row per install, event and day (this is also the per-day limit: one row per name).
  primary key (install_id, name, day)
);
create index if not exists usage_events_day on public.usage_events (day);
create index if not exists usage_events_name_day on public.usage_events (name, day);
alter table public.usage_events enable row level security;
-- No policies: the app can't read, write, change or delete a row. track_usage() writes; the report reads.
revoke all on public.usage_events from anon, authenticated;

/** The most events the whole app may send in one day (a flood of made-up install ids stops here). */
create or replace function public.usage_daily_cap() returns int language sql immutable as $$ select 200000 $$;

-- Events that arrived each day (by the server's date, whatever day they are dated), counted as they arrive: the cap
-- is one row's counter, not a count over the events. Server only, like the events.
create table if not exists public.usage_daily_counts (
  day date primary key,
  n int not null default 0
);
alter table public.usage_daily_counts enable row level security;
revoke all on public.usage_daily_counts from anon, authenticated;

/**
 * Record events for one install. p_events: [{ "name": "...", "day": "YYYY-MM-DD" }, ...] (at most 20). A name that isn't
 * on the list is skipped (an app newer than the database); any day but today or yesterday (the server's dates: a batch
 * sent just after midnight) is read as today. A funnel step already counted for this install, or an event already
 * counted that day, is skipped. Every listed event that arrives counts toward the day's cap (usage_daily_counts); a call that
 * would go over it adds nothing. Answers how many rows were added.
 */
create or replace function public.track_usage(p_install uuid, p_version text, p_platform text, p_events jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare e jsonb; nm text; d date; n int := 0; added int; arrived int; listed int;
begin
  if p_install is null or p_version is null or p_version !~ '^[0-9]{1,4}(\.[0-9]{1,4}){0,3}$'
     or p_platform is null or p_platform not in ('ios', 'android', 'web')
     or jsonb_typeof(p_events) is distinct from 'array' or jsonb_array_length(p_events) > 20 then
    raise exception 'bad usage request';
  end if;
  -- Only events whose name is on the list count toward the day's cap: junk can't use it up.
  select count(*) into listed from jsonb_array_elements(p_events) x
   where jsonb_typeof(x.value) = 'object' and exists (select 1 from usage_event_names u where u.name = x.value ->> 'name');
  if listed = 0 then return 0; end if;
  insert into usage_daily_counts (day, n) values (current_date, listed)
  on conflict (day) do update set n = usage_daily_counts.n + excluded.n
  returning usage_daily_counts.n into arrived;
  if arrived > usage_daily_cap() then return 0; end if;
  for e in select value from jsonb_array_elements(p_events) loop
    if jsonb_typeof(e) is distinct from 'object' then continue; end if;
    nm := e ->> 'name';
    begin
      d := (e ->> 'day')::date;
    exception when others then
      d := null;
    end;
    if d is null or d not in (current_date, current_date - 1) then d := current_date; end if;
    if not exists (select 1 from usage_event_names x where x.name = nm) then continue; end if;
    if (select once from usage_event_names x where x.name = nm)
       and exists (select 1 from usage_events u where u.install_id = p_install and u.name = nm) then continue; end if;
    insert into usage_events (install_id, name, app_version, platform, day)
    values (p_install, nm, p_version, p_platform, d)
    on conflict do nothing;
    get diagnostics added = row_count;
    n := n + added;
  end loop;
  return n;
end $$;
revoke all on function public.track_usage(uuid, text, text, jsonb) from public;
grant execute on function public.track_usage(uuid, text, text, jsonb) to anon, authenticated;

/* ---------- Matt's numbers ---------- */
-- Installs per event per week (weeks start Monday).
create or replace view public.usage_weekly with (security_invoker = true) as
  select date_trunc('week', day)::date as week, name, count(distinct install_id) as installs
    from usage_events group by 1, 2;
-- The funnel: how many installs reached each step, ever and in the last 30 days.
create or replace view public.usage_funnel with (security_invoker = true) as
  select n.funnel_step as step, n.name,
         count(distinct u.install_id) as installs,
         count(distinct u.install_id) filter (where u.day >= current_date - 30) as installs_30d
    from usage_event_names n left join usage_events u on u.name = n.name
   where n.funnel_step is not null
   group by n.funnel_step, n.name;
revoke all on public.usage_weekly, public.usage_funnel from anon, authenticated;

/** App admins: { weekly: [{week, name, installs}], funnel: [{step, name, installs, installs30}], versions: [...] }. */
create or replace function public.admin_usage_report(p_weeks int default 12)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare since date := date_trunc('week', current_date)::date - 7 * (least(greatest(coalesce(p_weeks, 12), 1), 52) - 1);
begin
  if not is_app_admin() then raise exception 'admins only'; end if;
  return jsonb_build_object(
    'weekly', coalesce((select jsonb_agg(jsonb_build_object('week', w.week, 'name', w.name, 'installs', w.installs) order by w.week desc, w.name)
                          from usage_weekly w where w.week >= since), '[]'::jsonb),
    'funnel', coalesce((select jsonb_agg(jsonb_build_object('step', f.step, 'name', f.name, 'installs', f.installs, 'installs30', f.installs_30d) order by f.step)
                          from usage_funnel f), '[]'::jsonb),
    'versions', coalesce((select jsonb_agg(jsonb_build_object('version', v.app_version, 'platform', v.platform, 'installs', v.n) order by v.n desc)
                            from (select app_version, platform, count(distinct install_id) n from usage_events
                                   where day >= current_date - 7 group by 1, 2) v), '[]'::jsonb));
end $$;
revoke all on function public.admin_usage_report(int) from public, anon;
grant execute on function public.admin_usage_report(int) to authenticated;
