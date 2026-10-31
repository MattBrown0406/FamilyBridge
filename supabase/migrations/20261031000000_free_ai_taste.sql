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
  select greatest(0, coalesce(
    (select (value ->> p_kind)::int from app_config where key = 'free_ai_limits'),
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
  out := jsonb_build_object('plus', user_has_plus());
  foreach k in array array['coach', 'outreach', 'insights'] loop
    scope := case when k = 'insights' then case when p_family is not null and my_member_id(p_family) is not null then p_family end else me end;
    lim := free_ai_limit(k);
    used := coalesce((select count from free_ai_usage where scope_id = scope and kind = k and period = free_ai_period(k)), 0);
    if scope is null then lim := 0; used := 0; end if;
    out := out || jsonb_build_object(k, jsonb_build_object('limit', lim, 'used', used, 'remaining', greatest(0, lim - used)));
  end loop;
  return out;
end $$;
revoke all on function public.ai_allowance(uuid) from public, anon;
grant execute on function public.ai_allowance(uuid) to authenticated;

-- Uses one free AI request. True if it was allowed. Plus members (for Insights: Plus families) are always allowed;
-- their own daily limits still apply through bump_coach_usage. Insights needs a family the caller is an active helper in.
create or replace function public.use_free_ai(p_kind text, p_family uuid default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  scope uuid;
  lim int;
  n int;
begin
  if me is null or p_kind not in ('coach', 'outreach', 'insights') then return false; end if;
  if p_kind = 'insights' then
    -- Insights is per family: Plus means this family has Plus, not that the caller has it somewhere else.
    if p_family is null or my_member_id(p_family) is null then return false; end if;
    if family_is_premium(p_family) then return true; end if;
    if exists (select 1 from family_members where family_id = p_family and user_id = me and status = 'active' and role = 'recovery') then
      return false;
    end if;
    scope := p_family;
  else
    if user_has_plus() then return true; end if;
    scope := me;
  end if;
  lim := free_ai_limit(p_kind);
  if lim <= 0 then return false; end if;
  insert into free_ai_usage(scope_id, kind, period, count) values (scope, p_kind, free_ai_period(p_kind), 1)
  on conflict (scope_id, kind, period) do update set count = free_ai_usage.count + 1
    where free_ai_usage.count < lim
  returning count into n;
  return n is not null;
end $$;
revoke all on function public.use_free_ai(text, uuid) from public, anon;
grant execute on function public.use_free_ai(text, uuid) to authenticated;
