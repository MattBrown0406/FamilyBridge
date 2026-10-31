-- Free AI taste: families without Family Plus get a small free allowance of the AI features that show the
-- product's value fastest, then the upgrade screen. Everything else AI (Live Coaching, Rehearse, document reading,
-- the daily Insights run) stays Plus-only.
--
--   coach     AI Coach questions (includes "help me reword" from chat), per person per day
--   outreach  "Reach out" text rewrites / reply ideas, per person per day
--   insights  on-demand Family Insights reads, per family per calendar month
--
-- Limits live in app_config so they can be changed without a deploy:
--   update app_config set value = '{"coach": 3, "outreach": 3, "insights": 1}' where key = 'free_ai_limits';
-- Set a kind to 0 to switch its free allowance off.

insert into public.app_config(key, value)
values ('free_ai_limits', '{"coach": 3, "outreach": 3, "insights": 1}')
on conflict (key) do nothing;

create table if not exists public.free_ai_usage (
  -- The person for coach/outreach, the family for insights.
  scope_id uuid not null,
  kind text not null check (kind in ('coach', 'outreach', 'insights')),
  -- The day for coach/outreach, the first of the month for insights.
  period date not null,
  count int not null default 0,
  primary key (scope_id, kind, period)
);
alter table public.free_ai_usage enable row level security;
-- No policies: only the security-definer functions below read or write it.

create or replace function public.free_ai_limit(p_kind text)
returns int language sql stable security definer set search_path = public as $$
  -- A value that isn't a whole number (a typo in app_config) falls back to the default instead of erroring.
  select greatest(0, coalesce(
    (select (value ->> p_kind)::int from app_config
      where key = 'free_ai_limits' and jsonb_typeof(value -> p_kind) = 'number' and (value ->> p_kind) ~ '^[0-9]{1,6}$'),
    case p_kind when 'coach' then 3 when 'outreach' then 3 when 'insights' then 1 else 0 end
  ));
$$;
revoke all on function public.free_ai_limit(text) from public, anon, authenticated;

create or replace function public.free_ai_period(p_kind text)
returns date language sql stable as $$
  select case when p_kind = 'insights' then date_trunc('month', current_date)::date else current_date end;
$$;
revoke all on function public.free_ai_period(text) from public, anon, authenticated;

-- What the signed-in person has left today (and their family this month, for Insights).
-- {"plus": bool, "coach": {"limit", "used", "remaining"}, "outreach": {...}, "insights": {...}}
create or replace function public.ai_allowance(p_family uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  out jsonb;
  k text;
  lim int;
  used int;
  scope uuid;
begin
  if me is null then return null; end if;
  -- family_plus: Insights goes by the family's Plus (family_is_premium), not the caller's.
  out := jsonb_build_object('plus', user_has_plus(),
    'family_plus', case when p_family is not null and my_member_id(p_family) is not null then family_is_premium(p_family) else false end);
  foreach k in array array['coach', 'outreach', 'insights'] loop
    -- Coach and outreach are per person, for someone in a family (a signed-up account with no family gets none).
    scope := case when k = 'insights' then case when p_family is not null and my_member_id(p_family) is not null then p_family end
      when exists (select 1 from family_members where user_id = me and status = 'active') then me end;
    lim := free_ai_limit(k);
    used := coalesce((select count from free_ai_usage where scope_id = scope and kind = k and period = free_ai_period(k)), 0);
    if scope is null then lim := 0; used := 0; end if;
    -- The person in recovery has no Insights (use_free_ai refuses it), so show none left.
    if k = 'insights' and scope is not null and exists (
      select 1 from family_members where family_id = p_family and user_id = me and status = 'active' and role = 'recovery'
    ) then lim := 0; used := 0; end if;
    out := out || jsonb_build_object(k, jsonb_build_object('limit', lim, 'used', used, 'remaining', greatest(0, lim - used), 'period', free_ai_period(k)));
  end loop;
  return out;
end $$;
revoke all on function public.ai_allowance(uuid) from public, anon;
grant execute on function public.ai_allowance(uuid) to authenticated;

-- Uses one AI request for someone on the free allowance. Returns null when refused, otherwise which counter it used:
--   {"charged": "free", "period": "2026-10-31"}  one of the free uses (refund_free_ai gives it back, for that period)
--   {"charged": "plus"}                          a Plus member (for Insights: Plus family), within the usual daily limit
--   {"charged": "plus", "limit": true}           a Plus member past the usual daily limit (nothing used)
--   {"charged": "none", "offered": false}        no free allowance for this person (no family, or the kind is set to 0)
--   {"charged": "none", "limit": true}           free uses left, but past the usual daily cap on AI attempts (nothing used)
-- The edge functions land on the Plus path only if their own Plus check failed. Coach and outreach need an active
-- family membership; Insights needs a family the caller is an active helper in.
-- Free Coach and outreach uses also count toward the usual daily cap (bump_coach_usage, 10 a day without Plus), which
-- refunds don't give back: a refund returns the free use, but there's still a hard limit on AI calls a day.
-- For a free family, Insights is never charged here: the Insights edge function charges the read once it's stored
-- (charge_free_insights below), so a read cut off mid-way costs nothing, and applies the daily cap itself.
create or replace function public.use_free_ai(p_kind text, p_family uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  scope uuid;
  lim int;
  n int;
  per date := free_ai_period(p_kind);
begin
  if me is null or p_kind not in ('coach', 'outreach', 'insights') then return null; end if;
  if p_kind = 'insights' then
    -- Insights is per family: Plus means this family has Plus, not that the caller has it somewhere else.
    if p_family is null or my_member_id(p_family) is null then return null; end if;
    if family_is_premium(p_family) then
      return case when bump_coach_usage() then '{"charged": "plus"}'::jsonb else '{"charged": "plus", "limit": true}'::jsonb end;
    end if;
    if exists (select 1 from family_members where family_id = p_family and user_id = me and status = 'active' and role = 'recovery') then
      return null;
    end if;
    -- A free family's monthly read is charged by the Insights edge function once the read is stored
    -- (charge_free_insights), never here, so nobody can use it up without getting a read.
    return '{"charged": "none", "offered": false}'::jsonb;
  else
    if user_has_plus() then
      return case when bump_coach_usage() then '{"charged": "plus"}'::jsonb else '{"charged": "plus", "limit": true}'::jsonb end;
    end if;
    if not exists (select 1 from family_members where user_id = me and status = 'active') then
      return '{"charged": "none", "offered": false}'::jsonb;
    end if;
    scope := me;
  end if;
  lim := free_ai_limit(p_kind);
  if lim <= 0 then return '{"charged": "none", "offered": false}'::jsonb; end if;
  insert into free_ai_usage(scope_id, kind, period, count) values (scope, p_kind, per, 1)
  on conflict (scope_id, kind, period) do update set count = free_ai_usage.count + 1
    where free_ai_usage.count < lim
  returning count into n;
  if n is null then return null; end if;
  -- Only an attempt that got a free use counts toward the daily cap; past the cap, the free use is put back.
  if p_kind <> 'insights' and not bump_coach_usage() then
    update free_ai_usage set count = count - 1 where scope_id = scope and kind = p_kind and period = per;
    return '{"charged": "none", "limit": true}'::jsonb;
  end if;
  return jsonb_build_object('charged', 'free', 'period', per);
end $$;
revoke all on function public.use_free_ai(text, uuid) from public, anon;
grant execute on function public.use_free_ai(text, uuid) to authenticated;

-- Gives back a free Coach question or text rewrite when the AI produced nothing (busy, failed, refused or empty), so
-- an outage doesn't eat someone's free uses. Edge functions only (service role).
-- p_period is the period use_free_ai charged (a request that fails just after midnight gives back yesterday's use).
create or replace function public.refund_free_ai(p_kind text, p_scope uuid, p_period date)
returns void language sql security definer set search_path = public as $$
  update free_ai_usage set count = greatest(0, count - 1)
  where scope_id = p_scope and kind = p_kind and period = p_period;
$$;
revoke all on function public.refund_free_ai(text, uuid, date) from public, anon, authenticated;
grant execute on function public.refund_free_ai(text, uuid, date) to service_role;

-- Charges a free family's monthly Insights read once the read is stored. p_period is the month the edge function
-- checked (from ai_allowance), so a read that finishes just after midnight on the 1st counts for the month it was
-- asked in. Returns false when another helper's read already used it (the read is kept). Edge functions only (service
-- role), so an expired sign-in after a long read can't skip the charge.
create or replace function public.charge_free_insights(p_family uuid, p_period date)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  lim int := free_ai_limit('insights');
  n int;
begin
  if p_family is null or p_period is null or lim <= 0 then return false; end if;
  insert into free_ai_usage(scope_id, kind, period, count) values (p_family, 'insights', p_period, 1)
  on conflict (scope_id, kind, period) do update set count = free_ai_usage.count + 1
    where free_ai_usage.count < lim
  returning count into n;
  return n is not null;
end $$;
revoke all on function public.charge_free_insights(uuid, date) from public, anon, authenticated;
grant execute on function public.charge_free_insights(uuid, date) to service_role;
