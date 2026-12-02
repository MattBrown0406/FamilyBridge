-- FamilyBridge 7.0: outcomes proof (track B). "Treatment started" needs to know WHEN a family's stage moved from
-- "still using" to "in treatment" or "in recovery"; families.stage only holds where the family is now. This keeps a
-- small history of stage changes, written only by the database itself (a trigger), never by the app.
--
-- The family reads its own history (every member: the stage is no secret inside the family). A practice with an ongoing
-- connection reads the changes made since it connected (the stage itself is already part of every practice's view,
-- pro_family, so this adds only when it changed while they worked together).
--
-- A stage set within an hour of the family being made (its creation row below, not families.created_at) is where the family STARTED (stage-first sign-up saves the stage
-- right after create_family), not a move into treatment: at_start = true. A sign-up whose stage couldn't be saved then
-- (offline) saves it later with families.stage_is_start = true: that also counts as the start, as long as the family is
-- still at its default stage and has made no real change yet (the marker is cleared as it is read, never stored).
-- Families that existed before this migration get one row for where they are now, marked before_records (when they got
-- there is unknown).
--
-- A practice reads only the changes made while it is connected (at or after its live ongoing link's connected_at); an
-- SOS crisis link reads none. The family's history from before stays the family's.
--
-- Additive only: a new table and trigger; older app builds keep writing families.stage exactly as before.

create table if not exists public.family_stage_changes (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  from_stage text check (from_stage is null or from_stage in ('active', 'treatment', 'recovery')),
  to_stage text not null check (to_stage in ('active', 'treatment', 'recovery')),
  changed_at timestamptz not null default now(),
  -- Part of where the family started (sign-up), not a change it made later.
  at_start boolean not null default false,
  -- Written by this migration for a family that already existed: the stage then, with no known date.
  before_records boolean not null default false
);
create index if not exists family_stage_changes_family on public.family_stage_changes (family_id, changed_at);

-- Set by the app's deferred sign-up save only; read and cleared by record_stage_change (always null when stored).
alter table public.families add column if not exists stage_is_start boolean;

/** Whether the caller's practice may read a stage change made at `p_at`: a live ongoing link connected by then. */
create or replace function public.pro_sees_stage_change(fid uuid, p_at timestamptz)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_links l join org_staff s on s.org_id = l.org_id
     where l.family_id = fid and l.status = 'active' and l.kind = 'ongoing'
       and (l.expires_at is null or l.expires_at > now())
       and s.user_id = auth.uid() and s.status = 'active'
       and p_at >= coalesce(l.connected_at, l.created_at)
  );
$$;
revoke all on function public.pro_sees_stage_change(uuid, timestamptz) from public, anon;
grant execute on function public.pro_sees_stage_change(uuid, timestamptz) to authenticated;

alter table public.family_stage_changes enable row level security;
drop policy if exists stage_changes_read on public.family_stage_changes;
create policy stage_changes_read on public.family_stage_changes for select to authenticated
  using (is_family_member(family_id) or pro_sees_stage_change(family_id, changed_at));
revoke insert, update, delete, truncate on public.family_stage_changes from anon, authenticated;
revoke all on public.family_stage_changes from anon;

create or replace function public.record_stage_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare marked boolean;
begin
  if tg_op = 'INSERT' then
    insert into family_stage_changes (family_id, from_stage, to_stage, at_start) values (new.id, null, new.stage, true);
    return null;
  end if;
  -- BEFORE UPDATE: the marker is read here and never stored.
  marked := coalesce(new.stage_is_start, false);
  new.stage_is_start := null;
  if new.stage is distinct from old.stage then
    insert into family_stage_changes (family_id, from_stage, to_stage, at_start)
    values (new.id, old.stage, new.stage,
            -- Within an hour of the family's own creation row (written by the insert trigger; never families.created_at,
            -- which an app write could change). Families from before this history have no such row: older.
            exists (select 1 from family_stage_changes c
                     where c.family_id = new.id and c.from_stage is null and c.at_start and not c.before_records
                       and c.changed_at > now() - interval '1 hour')
            or (marked and old.stage = 'active'
                and not exists (select 1 from family_stage_changes c
                                 where c.family_id = new.id and not c.at_start and not c.before_records)));
  end if;
  return new;
end $$;
revoke all on function public.record_stage_change() from public, anon, authenticated;

drop trigger if exists record_stage_change_insert on public.families;
create trigger record_stage_change_insert after insert on public.families
  for each row execute function public.record_stage_change();
drop trigger if exists record_stage_change_update on public.families;
create trigger record_stage_change_update before update of stage, stage_is_start on public.families
  for each row execute function public.record_stage_change();

-- Families from before: where they are now, date unknown. Once only (a re-run adds nothing).
insert into public.family_stage_changes (family_id, from_stage, to_stage, changed_at, at_start, before_records)
select f.id, null, f.stage, now(), false, true
  from public.families f
 where not exists (select 1 from public.family_stage_changes c where c.family_id = f.id);

-- families.created_at was writable by any member through the app (guard_family_update didn't cover it); the stage
-- history no longer reads it, and app writes may not change it. Same as 20261102000000_year_end_audit (20), plus the
-- created_at check. No app build writes created_at (src/store/sync.ts famPatch, src/data/familyStart.ts).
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
       and not is_family_approver(old.id)
       and (new.stage is distinct from old.stage or new.program_started_at is distinct from old.program_started_at
            or new.outreach_rotation is distinct from old.outreach_rotation or new.risk_dates is distinct from old.risk_dates
            or new.came_home is distinct from old.came_home
            or new.focus is distinct from old.focus or new.first_step_done_at is distinct from old.first_step_done_at) then
      raise exception 'family helpers set the family''s stage, program and safety plan';
    end if;
    if not is_family_helper(old.id) and not is_family_approver(old.id) and new.recovery_start_day is distinct from old.recovery_start_day then
      raise exception 'family helpers set the family''s stage, program and safety plan';
    end if;
    if new.radar_alert_at is distinct from old.radar_alert_at then
      raise exception 'radar alerts are set by the server';
    end if;
    if new.insights_tried_at is distinct from old.insights_tried_at then
      raise exception 'insights runs are set by the server';
    end if;
    -- 7.0: when the family was made is the server's (the stage history's sign-up window used to read it).
    if new.created_at is distinct from old.created_at then
      raise exception 'when a family was made is set by the server';
    end if;
  end if;
  return new;
end $$;
