-- One included SOS session per billing cycle; extra 24-hour sessions are bought (in-app purchase) as credits.

alter table public.family_subscriptions add column if not exists period_start timestamptz;

create table if not exists public.crisis_credits (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  source text not null default 'iap' check (source in ('iap', 'admin')),
  purchased_by uuid references auth.users(id) on delete set null,
  product_id text,
  transaction_id text unique,            -- store transaction id: a replayed webhook can't grant twice
  created_at timestamptz not null default now(),
  used_at timestamptz,
  refunded_at timestamptz
);

create table if not exists public.crisis_sessions (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  link_id uuid references public.family_links(id) on delete set null,
  started_by uuid references public.family_members(id) on delete set null,
  started_at timestamptz not null default now(),
  ends_at timestamptz not null,
  source text not null check (source in ('included', 'purchased')),
  credit_id uuid references public.crisis_credits(id) on delete set null
);

alter table public.crisis_credits enable row level security;
alter table public.crisis_sessions enable row level security;
drop policy if exists credits_read on public.crisis_credits;
create policy credits_read on public.crisis_credits for select using (is_family_member(family_id));
drop policy if exists sessions_read on public.crisis_sessions;
create policy sessions_read on public.crisis_sessions for select using (is_family_member(family_id));
-- No client writes: credits come from the purchase webhook or an admin; sessions from start_crisis_session.

-- Current billing cycle: the subscription period if the family has Plus, otherwise the calendar month (UTC).
create or replace function public.crisis_cycle(fid uuid, out cycle_start timestamptz, out cycle_end timestamptz)
language sql stable security definer set search_path = public as $$
  select coalesce(s.period_start, date_trunc('month', now())),
         coalesce(s.active_until, date_trunc('month', now()) + interval '1 month')
  from (select 1) x
  left join family_subscriptions s on s.family_id = fid and s.active_until > now() and s.period_start is not null;
$$;

create or replace function public.start_crisis_session(p_family uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  oid uuid;
  lid uuid;
  needs_plus boolean;
  cyc record;
  credit uuid;
  src text;
begin
  if my_member_id(p_family) is null then raise exception 'not a member of this family'; end if;
  select id into oid from organizations where is_crisis_line order by created_at limit 1;
  if oid is null then raise exception 'crisis line not configured'; end if;
  select coalesce((value)::text::boolean, false) into needs_plus from app_config where key = 'crisis_requires_plus';
  if coalesce(needs_plus, false) and not family_is_premium(p_family) then raise exception 'plus required'; end if;

  -- Already open: reopen, no charge.
  select id into lid from family_links where family_id = p_family and org_id = oid and status = 'active' and expires_at > now();
  if lid is not null then return lid; end if;

  -- One included session per cycle, then purchased credits (oldest first).
  select * into cyc from crisis_cycle(p_family);
  if not exists (select 1 from crisis_sessions where family_id = p_family and source = 'included' and started_at >= cyc.cycle_start) then
    src := 'included';
  else
    select id into credit from crisis_credits where family_id = p_family and used_at is null and refunded_at is null order by created_at limit 1 for update skip locked;
    if credit is null then raise exception 'purchase required'; end if;
    src := 'purchased';
    update crisis_credits set used_at = now() where id = credit;
  end if;

  insert into family_links(family_id, org_id, status, kind, scopes, expires_at, connected_by)
  values (p_family, oid, 'active', 'crisis',
          '{"money":false,"meetings":false,"appointments":false,"meds":false,"plan":false,"checkins":false,"chat":false}',
          now() + interval '24 hours', my_member_id(p_family))
  on conflict (family_id, org_id) do update
    set status = 'active', kind = 'crisis', expires_at = now() + interval '24 hours', revoked_at = null, connected_by = excluded.connected_by
  returning id into lid;

  insert into crisis_sessions(family_id, link_id, started_by, ends_at, source, credit_id)
  values (p_family, lid, my_member_id(p_family), now() + interval '24 hours', src, credit);
  return lid;
end $$;

create or replace function public.crisis_line_status(p_family uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare cyc record;
begin
  if my_member_id(p_family) is null then return null; end if;
  select * into cyc from crisis_cycle(p_family);
  return jsonb_build_object(
    'configured', exists (select 1 from organizations where is_crisis_line),
    'requires_plus', coalesce((select (value)::text::boolean from app_config where key = 'crisis_requires_plus'), false),
    'premium', family_is_premium(p_family),
    'included_remaining', case when exists (select 1 from crisis_sessions where family_id = p_family and source = 'included' and started_at >= cyc.cycle_start) then 0 else 1 end,
    'credits', (select count(*) from crisis_credits where family_id = p_family and used_at is null and refunded_at is null),
    'cycle_ends_at', cyc.cycle_end);
end $$;

revoke all on function public.crisis_cycle(uuid) from public, anon, authenticated;
grant execute on function public.crisis_cycle(uuid) to service_role;
