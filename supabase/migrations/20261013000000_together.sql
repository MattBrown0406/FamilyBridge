-- "Together": the family's path from divided to united.
--   Alignment Check (private answers, shared map) · Before you say yes (asks) · Family Pact + signatures · Our words
--   · Treatment plan ("the window is open") · Trust Ladder · Family program progress · Family meeting records.
-- Helpers = active family members who aren't the person in recovery.

create or replace function public.is_family_helper(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from family_members where family_id = fid and user_id = auth.uid() and status = 'active' and role <> 'recovery');
$$;
revoke all on function public.is_family_helper(uuid) from public, anon;
grant execute on function public.is_family_helper(uuid) to authenticated;

-- Where the family is: still using, in treatment, or in early recovery (changes what the app puts first).
alter table public.families add column if not exists stage text not null default 'active' check (stage in ('active', 'treatment', 'recovery'));
alter table public.families add column if not exists program_started_at timestamptz;

create or replace function public.guard_family_update()
returns trigger language plpgsql as $$
begin
  -- Only direct app writes are checked (security-definer RPCs and the service role run as other roles).
  if current_user in ('authenticated', 'anon') then
    if new.insights_enabled is distinct from old.insights_enabled or new.insights_enabled_by is distinct from old.insights_enabled_by then
      raise exception 'use set_insights_enabled to change Family Insights';
    end if;
    if not is_family_approver(old.id)
       and (new.finance_rules is distinct from old.finance_rules or new.name is distinct from old.name or new.invite_code is distinct from old.invite_code) then
      raise exception 'only a parent or partner can change family settings';
    end if;
    if not is_family_helper(old.id)
       and (new.stage is distinct from old.stage or new.program_started_at is distinct from old.program_started_at) then
      raise exception 'family helpers set the family''s stage and program';
    end if;
  end if;
  return new;
end $$;

-- 1) Alignment Check: each helper's answers are private; the family sees only the combined map (alignment_map).
create table if not exists public.alignment_responses (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  round text not null check (round ~ '^\d{4}-\d{2}$'),
  answers jsonb not null default '{}',
  need text not null default '' check (char_length(need) <= 500),
  share_need boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (member_id, round)
);
alter table public.alignment_responses enable row level security;
drop policy if exists alignment_own on public.alignment_responses;
create policy alignment_own on public.alignment_responses for all
  using (member_id = public.my_member_id(family_id) and public.is_family_helper(family_id))
  with check (member_id = public.my_member_id(family_id) and public.is_family_helper(family_id));

-- The combined map per month: how many people answered each option — never who. Needs two answers before
-- anything is shown. Family helpers and professionals the family shares its plan with can read it.
create or replace function public.alignment_map(p_family uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare out jsonb;
begin
  if not (is_family_helper(p_family) or pro_can_view(p_family, 'plan')) then raise exception 'not allowed'; end if;
  with r as (
    select a.* from alignment_responses a
    join family_members m on m.id = a.member_id and m.status = 'active' and m.left_at is null
    where a.family_id = p_family
  ), rounds as (
    select round, count(*) n from r group by round order by round desc limit 12
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'round', x.round,
      'respondents', x.n,
      'counts', case when x.n >= 2 then (
        select coalesce(jsonb_object_agg(q.key, q.counts), '{}') from (
          select e.key, jsonb_build_array(
                   count(*) filter (where e.value = '1'), count(*) filter (where e.value = '2'), count(*) filter (where e.value = '3'),
                   count(*) filter (where e.value = '4'), count(*) filter (where e.value = '5')) counts
            from r, jsonb_each_text(r.answers) e where r.round = x.round group by e.key) q) else '{}'::jsonb end,
      'needs', case when x.n >= 2 then (
        select coalesce(jsonb_agg(r.need order by md5(r.id::text)), '[]') from r
         where r.round = x.round and r.share_need and r.need <> '') else '[]'::jsonb end
    ) order by x.round desc), '[]')
    into out from rounds x;
  return out;
end $$;
revoke all on function public.alignment_map(uuid) from public, anon;
grant execute on function public.alignment_map(uuid) to authenticated;

-- 2) Before you say yes: someone asked a helper for something. Helpers only (and professionals with the plan).
create table if not exists public.asks (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  kind text not null check (kind in ('money', 'housing', 'ride', 'legal', 'bills', 'help', 'other')),
  note text not null default '' check (char_length(note) <= 500),
  amount numeric(10, 2) check (amount is null or amount > 0),
  response text not null default 'holding' check (response in ('holding', 'yes', 'family', 'struggling')),
  created_at timestamptz not null default now()
);
create index if not exists asks_family_time on public.asks (family_id, created_at desc);
alter table public.asks enable row level security;
drop policy if exists asks_read on public.asks;
create policy asks_read on public.asks for select using (public.is_family_helper(family_id) or public.pro_can_view(family_id, 'plan'));
drop policy if exists asks_insert on public.asks;
create policy asks_insert on public.asks for insert with check (member_id = public.my_member_id(family_id) and public.is_family_helper(family_id));
drop policy if exists asks_own on public.asks;
create policy asks_own on public.asks for update using (member_id = public.my_member_id(family_id)) with check (member_id = public.my_member_id(family_id));
drop policy if exists asks_delete on public.asks;
create policy asks_delete on public.asks for delete using (member_id = public.my_member_id(family_id));

-- The person in recovery asking for help (the "window is open" moment) — recorded for the helpers, who they can't see.
create or replace function public.ask_for_help(p_family uuid, p_note text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := my_member_id(p_family); aid uuid;
begin
  if me is null then raise exception 'not a member of this family'; end if;
  insert into asks (family_id, member_id, kind, note, response) values (p_family, me, 'help', left(coalesce(p_note, ''), 500), 'family')
  returning id into aid;
  return aid;
end $$;
revoke all on function public.ask_for_help(uuid, text) from public, anon;
grant execute on function public.ask_for_help(uuid, text) to authenticated;

-- 3) The Family Pact: one living agreement. Any change makes a new version that everyone signs again.
create table if not exists public.family_pacts (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null unique references public.families(id) on delete cascade,
  body jsonb not null default '{}',
  version integer not null default 1,
  updated_by uuid references public.family_members(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.family_pacts enable row level security;
drop policy if exists pact_read on public.family_pacts;
create policy pact_read on public.family_pacts for select using (public.is_family_member(family_id) or public.pro_can_view(family_id, 'plan'));
drop policy if exists pact_write on public.family_pacts;
create policy pact_write on public.family_pacts for insert with check (public.is_family_helper(family_id));
drop policy if exists pact_update on public.family_pacts;
create policy pact_update on public.family_pacts for update using (public.is_family_helper(family_id)) with check (public.is_family_helper(family_id));

create or replace function public.pact_versioning()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.version := 1;
  else
    new.family_id := old.family_id;
    new.version := case when new.body is distinct from old.body then old.version + 1 else old.version end;
    if new.body is not distinct from old.body then
      new.updated_by := old.updated_by;
      new.updated_at := old.updated_at;
      return new;
    end if;
  end if;
  new.updated_at := now();
  new.updated_by := coalesce(my_member_id(new.family_id), new.updated_by);
  return new;
end $$;
drop trigger if exists pact_versioning on public.family_pacts;
create trigger pact_versioning before insert or update on public.family_pacts for each row execute function public.pact_versioning();

create table if not exists public.pact_signatures (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  version integer not null,
  signed_at timestamptz not null default now(),
  unique (family_id, member_id)
);
alter table public.pact_signatures enable row level security;
drop policy if exists sig_read on public.pact_signatures;
create policy sig_read on public.pact_signatures for select using (public.is_family_member(family_id) or public.pro_can_view(family_id, 'plan'));
drop policy if exists sig_own on public.pact_signatures;
create policy sig_own on public.pact_signatures for insert with check (member_id = public.my_member_id(family_id));
drop policy if exists sig_update on public.pact_signatures;
create policy sig_update on public.pact_signatures for update using (member_id = public.my_member_id(family_id)) with check (member_id = public.my_member_id(family_id));
drop policy if exists sig_delete on public.pact_signatures;
create policy sig_delete on public.pact_signatures for delete using (member_id = public.my_member_id(family_id));

-- A signature is always for the pact as it is right now.
create or replace function public.pact_signature_version()
returns trigger language plpgsql security definer set search_path = public as $$
declare v int;
begin
  select version into v from family_pacts where family_id = new.family_id;
  if v is null then raise exception 'there is no pact to sign yet'; end if;
  new.version := v;
  new.signed_at := now();
  return new;
end $$;
drop trigger if exists pact_signature_version on public.pact_signatures;
create trigger pact_signature_version before insert or update on public.pact_signatures for each row execute function public.pact_signature_version();

-- 4) Our words: the lines the family agreed to use (helpers only — scripts aren't for the loved one's eyes).
create table if not exists public.family_scripts (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  kind text not null default 'other' check (kind in ('money', 'housing', 'ride', 'legal', 'bills', 'help', 'use', 'other')),
  situation text not null check (char_length(situation) between 1 and 300),
  words text not null check (char_length(words) between 1 and 600),
  created_by uuid references public.family_members(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.family_scripts enable row level security;
drop policy if exists scripts_read on public.family_scripts;
create policy scripts_read on public.family_scripts for select using (public.is_family_helper(family_id) or public.pro_can_view(family_id, 'plan'));
drop policy if exists scripts_write on public.family_scripts;
create policy scripts_write on public.family_scripts for all using (public.is_family_helper(family_id)) with check (public.is_family_helper(family_id));

-- 5) Treatment plan — everything ready for when the window opens (helpers only).
create table if not exists public.treatment_plans (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null unique references public.families(id) on delete cascade,
  data jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.treatment_plans enable row level security;
drop policy if exists tplan_read on public.treatment_plans;
create policy tplan_read on public.treatment_plans for select using (public.is_family_helper(family_id) or public.pro_can_view(family_id, 'plan'));
drop policy if exists tplan_write on public.treatment_plans;
create policy tplan_write on public.treatment_plans for all using (public.is_family_helper(family_id)) with check (public.is_family_helper(family_id));

-- 6) Trust Ladder (early recovery): what rebuilds trust and what it earns back. Everyone sees it; each person's
-- agreement is their own (the person in recovery agrees too); helpers write the steps.
create table if not exists public.trust_steps (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  requirement text not null default '' check (char_length(requirement) <= 300),
  days integer check (days is null or days between 1 and 3650),
  status text not null default 'working' check (status in ('working', 'earned', 'paused')),
  agreements jsonb not null default '{}',
  earned_at timestamptz,
  created_by uuid references public.family_members(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.trust_steps enable row level security;
drop policy if exists trust_read on public.trust_steps;
create policy trust_read on public.trust_steps for select using (public.is_family_member(family_id) or public.pro_can_view(family_id, 'plan'));
drop policy if exists trust_insert on public.trust_steps;
create policy trust_insert on public.trust_steps for insert with check (public.is_family_helper(family_id));
drop policy if exists trust_update on public.trust_steps;
create policy trust_update on public.trust_steps for update using (public.is_family_member(family_id)) with check (public.is_family_member(family_id));
drop policy if exists trust_delete on public.trust_steps;
create policy trust_delete on public.trust_steps for delete using (public.is_family_helper(family_id));

create or replace function public.merge_trust_step()
returns trigger language plpgsql set search_path = public as $$  -- runs as the caller, so it can tell app writes apart
declare
  me uuid := my_member_id(new.family_id);
  merged jsonb := old.agreements;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if me is null then raise exception 'not a member of this family'; end if;
  -- Only your own agreement comes from your update.
  merged := case when new.agreements ? me::text then merged || jsonb_build_object(me::text, new.agreements -> me::text) else merged - me::text end;
  new.agreements := merged;
  new.family_id := old.family_id;
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  if not is_family_helper(old.family_id) then
    -- The person in recovery can agree or not; the step itself is the helpers' to change.
    new.title := old.title; new.requirement := old.requirement; new.days := old.days;
    new.status := old.status; new.earned_at := old.earned_at;
  elsif new.status = 'earned' and old.status <> 'earned' then
    new.earned_at := now();
  elsif new.status <> 'earned' then
    new.earned_at := null;
  end if;
  return new;
end $$;
drop trigger if exists merge_trust_step on public.trust_steps;
create trigger merge_trust_step before update on public.trust_steps for each row execute function public.merge_trust_step();

-- 7) Family program: who finished which lesson (the family sees each other's progress).
create table if not exists public.program_progress (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  lesson text not null check (lesson ~ '^[ar][0-9]{1,2}$'),
  done_at timestamptz not null default now(),
  unique (member_id, lesson)
);
alter table public.program_progress enable row level security;
drop policy if exists progress_read on public.program_progress;
create policy progress_read on public.program_progress for select using (public.is_family_member(family_id) or public.pro_can_view(family_id, 'plan'));
drop policy if exists progress_own on public.program_progress;
create policy progress_own on public.program_progress for insert with check (member_id = public.my_member_id(family_id));
drop policy if exists progress_delete on public.program_progress;
create policy progress_delete on public.program_progress for delete using (member_id = public.my_member_id(family_id));

-- 8) Family meetings that were held: the topic, decisions and who was there.
create table if not exists public.family_meetings (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  held_at timestamptz not null default now(),
  topic text not null default '' check (char_length(topic) <= 300),
  decisions jsonb not null default '[]',
  attendees jsonb not null default '[]',
  created_by uuid references public.family_members(id) on delete set null
);
alter table public.family_meetings enable row level security;
drop policy if exists fmeet_read on public.family_meetings;
create policy fmeet_read on public.family_meetings for select using (public.is_family_member(family_id) or public.pro_can_view(family_id, 'plan'));
drop policy if exists fmeet_write on public.family_meetings;
create policy fmeet_write on public.family_meetings for all using (public.is_family_member(family_id)) with check (public.is_family_member(family_id));

-- Realtime: the family sees each other's changes live.
do $$
declare t text;
begin
  foreach t in array array['asks', 'family_pacts', 'pact_signatures', 'family_scripts', 'treatment_plans', 'trust_steps', 'program_progress', 'family_meetings', 'alignment_responses'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
