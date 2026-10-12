-- Family safety: "What's happening right now?" (moments), one voice outside the app (outreach), the early-warning
-- radar (warning signs, high-risk times) and overdose readiness (naloxone kits, training, the family's state).
-- Helpers = active family members who aren't the person in recovery (is_family_helper, from the Together migration).

/* ---------- Family settings ---------- */
-- The family's state (for where to get naloxone), who reaches out on which day, whether the person in recovery
-- sees the radar, the dates the family marks as hard, and when the loved one last came home (a high-risk window).
alter table public.families add column if not exists home_state text check (home_state is null or home_state ~ '^[A-Z]{2}$');
alter table public.families add column if not exists outreach_rotation jsonb not null default '{}';
alter table public.families add column if not exists radar_shared boolean not null default false;
alter table public.families add column if not exists risk_dates jsonb not null default '[]';
alter table public.families add column if not exists came_home jsonb;
-- When the radar last asked the family to huddle (written by the notify function, so it doesn't repeat).
alter table public.families add column if not exists radar_alert_at timestamptz;

alter table public.families drop constraint if exists families_outreach_rotation_object;
alter table public.families add constraint families_outreach_rotation_object check (jsonb_typeof(outreach_rotation) = 'object');
alter table public.families drop constraint if exists families_risk_dates_array;
alter table public.families add constraint families_risk_dates_array check (jsonb_typeof(risk_dates) = 'array' and jsonb_array_length(risk_dates) <= 30);
alter table public.families drop constraint if exists families_came_home_shape;
alter table public.families add constraint families_came_home_shape check (
  came_home is null or (jsonb_typeof(came_home) = 'object'
    and came_home->>'from' in ('treatment', 'detox', 'jail', 'hospital', 'other')
    and (came_home->>'day') ~ '^\d{4}-\d{2}-\d{2}$'));

create or replace function public.guard_family_update()
returns trigger language plpgsql as $$
begin
  -- Only direct app writes are checked (security-definer RPCs and the service role run as other roles).
  if current_user in ('authenticated', 'anon') then
    if new.insights_enabled is distinct from old.insights_enabled or new.insights_enabled_by is distinct from old.insights_enabled_by then
      raise exception 'use set_insights_enabled to change Family Insights';
    end if;
    if not is_family_approver(old.id)
       and (new.finance_rules is distinct from old.finance_rules or new.name is distinct from old.name or new.invite_code is distinct from old.invite_code
            or new.radar_shared is distinct from old.radar_shared) then
      raise exception 'only a parent or partner can change family settings';
    end if;
    if not is_family_helper(old.id)
       and (new.stage is distinct from old.stage or new.program_started_at is distinct from old.program_started_at
            or new.outreach_rotation is distinct from old.outreach_rotation or new.risk_dates is distinct from old.risk_dates
            or new.came_home is distinct from old.came_home) then
      raise exception 'family helpers set the family''s stage, program and safety plan';
    end if;
    if new.radar_alert_at is distinct from old.radar_alert_at then
      raise exception 'radar alerts are set by the server';
    end if;
  end if;
  return new;
end $$;

/* ---------- 1) What's happening right now: hard moments a helper handled (helpers only) ---------- */
create table if not exists public.family_moments (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  situation text not null check (situation in ('intoxicated', 'money', 'found', 'unresponsive', 'angry', 'suicide', 'missing', 'lying', 'usingAgain', 'refusesHelp', 'wantsHelp', 'leavingTreatment')),
  note text not null default '' check (char_length(note) <= 500),
  told_family boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists moments_family_time on public.family_moments (family_id, created_at desc);
alter table public.family_moments enable row level security;
drop policy if exists moments_read on public.family_moments;
create policy moments_read on public.family_moments for select using (public.is_family_helper(family_id) or public.pro_can_view(family_id, 'plan'));
drop policy if exists moments_insert on public.family_moments;
create policy moments_insert on public.family_moments for insert with check (member_id = public.my_member_id(family_id) and public.is_family_helper(family_id));
drop policy if exists moments_own on public.family_moments;
create policy moments_own on public.family_moments for update using (member_id = public.my_member_id(family_id)) with check (member_id = public.my_member_id(family_id));
drop policy if exists moments_delete on public.family_moments;
create policy moments_delete on public.family_moments for delete using (member_id = public.my_member_id(family_id));

/* ---------- 2) One voice: what each helper sent or said to the loved one outside the app (helpers only) ---------- */
create table if not exists public.outreach_messages (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  channel text not null default 'text' check (channel in ('text', 'call', 'visit', 'other')),
  body text not null default '' check (char_length(body) <= 2000),
  sent_at timestamptz not null default now()
);
create index if not exists outreach_family_time on public.outreach_messages (family_id, sent_at desc);
alter table public.outreach_messages enable row level security;
drop policy if exists outreach_read on public.outreach_messages;
create policy outreach_read on public.outreach_messages for select using (public.is_family_helper(family_id) or public.pro_can_view(family_id, 'chat'));
drop policy if exists outreach_insert on public.outreach_messages;
create policy outreach_insert on public.outreach_messages for insert with check (member_id = public.my_member_id(family_id) and public.is_family_helper(family_id));
drop policy if exists outreach_own on public.outreach_messages;
create policy outreach_own on public.outreach_messages for update using (member_id = public.my_member_id(family_id)) with check (member_id = public.my_member_id(family_id));
drop policy if exists outreach_delete on public.outreach_messages;
create policy outreach_delete on public.outreach_messages for delete using (member_id = public.my_member_id(family_id));

-- A reply the loved one sent, logged from the outreach screen, is a conversation like any other.
alter table public.conversation_logs drop constraint if exists conversation_logs_source_check;
alter table public.conversation_logs add constraint conversation_logs_source_check check (source in ('manual', 'live_coach', 'outreach'));

/* ---------- 3) Early-warning radar: warning signs someone noticed ---------- */
-- Helpers see every observation; the person in recovery sees their own self-reports, and everything once a parent or
-- partner shares the radar with them. A self-report is always the person in recovery's own.
create table if not exists public.warning_observations (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  sign text not null check (char_length(sign) between 1 and 200),
  note text not null default '' check (char_length(note) <= 500),
  self_report boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists observations_family_time on public.warning_observations (family_id, created_at desc);
alter table public.warning_observations enable row level security;

create or replace function public.radar_is_shared(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select radar_shared from families where id = fid), false);
$$;
revoke all on function public.radar_is_shared(uuid) from public, anon;
grant execute on function public.radar_is_shared(uuid) to authenticated;

drop policy if exists observations_read on public.warning_observations;
create policy observations_read on public.warning_observations for select using (
  public.is_family_helper(family_id)
  or (public.is_family_member(family_id) and (public.radar_is_shared(family_id) or member_id = public.my_member_id(family_id)))
  or public.pro_can_view(family_id, 'plan'));
drop policy if exists observations_insert on public.warning_observations;
create policy observations_insert on public.warning_observations for insert with check (
  member_id = public.my_member_id(family_id) and public.is_family_member(family_id)
  and self_report = public.i_am_recovery(family_id));
drop policy if exists observations_own on public.warning_observations;
create policy observations_own on public.warning_observations for update
  using (member_id = public.my_member_id(family_id))
  with check (member_id = public.my_member_id(family_id) and self_report = public.i_am_recovery(family_id));
drop policy if exists observations_delete on public.warning_observations;
create policy observations_delete on public.warning_observations for delete using (member_id = public.my_member_id(family_id));

/* ---------- 4) Overdose readiness: where the naloxone is, and who has practiced ---------- */
-- Everyone in the family sees the kits — the person in recovery included (they should know where it is too).
create table if not exists public.naloxone_kits (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  holder_id uuid references public.family_members(id) on delete set null,
  location text not null default '' check (char_length(location) <= 200),
  expires_on date,
  kind text not null default 'nasal' check (kind in ('nasal', 'injection', 'other')),
  created_by uuid references public.family_members(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists naloxone_family on public.naloxone_kits (family_id);
alter table public.naloxone_kits enable row level security;
drop policy if exists naloxone_read on public.naloxone_kits;
create policy naloxone_read on public.naloxone_kits for select using (public.is_family_member(family_id) or public.pro_can_view(family_id, 'plan'));
drop policy if exists naloxone_write on public.naloxone_kits;
create policy naloxone_write on public.naloxone_kits for all using (public.is_family_member(family_id)) with check (public.is_family_member(family_id));

create table if not exists public.safety_training (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  kind text not null default 'naloxone' check (kind in ('naloxone')),
  done_at timestamptz not null default now(),
  unique (member_id, kind)
);
alter table public.safety_training enable row level security;
drop policy if exists training_read on public.safety_training;
create policy training_read on public.safety_training for select using (public.is_family_member(family_id) or public.pro_can_view(family_id, 'plan'));
drop policy if exists training_own on public.safety_training;
create policy training_own on public.safety_training for insert with check (member_id = public.my_member_id(family_id));
drop policy if exists training_delete on public.safety_training;
create policy training_delete on public.safety_training for delete using (member_id = public.my_member_id(family_id));

/* ---------- Access: signed-in people only, row by row through the policies above ---------- */
-- (Production grants new tables to the API roles by default; this keeps it explicit wherever the migration runs.)
grant select, insert, update, delete on public.family_moments, public.outreach_messages, public.warning_observations, public.naloxone_kits, public.safety_training to authenticated;
revoke all on public.family_moments, public.outreach_messages, public.warning_observations, public.naloxone_kits, public.safety_training from anon;

/* ---------- Realtime: the family sees each other's changes live ---------- */
do $$
declare t text;
begin
  foreach t in array array['family_moments', 'outreach_messages', 'warning_observations', 'naloxone_kits', 'safety_training'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
