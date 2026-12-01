-- FamilyBridge 7.0: outcomes proof (track B). "Treatment started" needs to know WHEN a family's stage moved from
-- "still using" to "in treatment" or "in recovery"; families.stage only holds where the family is now. This keeps a
-- small history of stage changes, written only by the database itself (a trigger), never by the app.
--
-- The family reads its own history (every member: the stage is no secret inside the family). A practice reads the
-- history of a family it is connected to: the stage itself is already part of every practice's view (pro_family), so
-- its history adds no new kind of information.
--
-- A stage set within an hour of the family being made is where the family STARTED (stage-first sign-up saves the stage
-- right after create_family), not a move into treatment: at_start = true. Families that existed before this migration
-- get one row for where they are now, marked before_records (when they got there is unknown).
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

alter table public.family_stage_changes enable row level security;
drop policy if exists stage_changes_read on public.family_stage_changes;
create policy stage_changes_read on public.family_stage_changes for select to authenticated
  using (is_family_member(family_id) or pro_can_view(family_id, null));
revoke insert, update, delete, truncate on public.family_stage_changes from anon, authenticated;
revoke all on public.family_stage_changes from anon;

create or replace function public.record_stage_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into family_stage_changes (family_id, from_stage, to_stage, at_start) values (new.id, null, new.stage, true);
  elsif new.stage is distinct from old.stage then
    insert into family_stage_changes (family_id, from_stage, to_stage, at_start)
    values (new.id, old.stage, new.stage, now() - coalesce(new.created_at, now()) < interval '1 hour');
  end if;
  return null;
end $$;
revoke all on function public.record_stage_change() from public, anon, authenticated;

drop trigger if exists record_stage_change_insert on public.families;
create trigger record_stage_change_insert after insert on public.families
  for each row execute function public.record_stage_change();
drop trigger if exists record_stage_change_update on public.families;
create trigger record_stage_change_update after update of stage on public.families
  for each row execute function public.record_stage_change();

-- Families from before: where they are now, date unknown. Once only (a re-run adds nothing).
insert into public.family_stage_changes (family_id, from_stage, to_stage, changed_at, at_start, before_records)
select f.id, null, f.stage, now(), false, true
  from public.families f
 where not exists (select 1 from public.family_stage_changes c where c.family_id = f.id);
