-- Helpers' program data stays out of load_family_bundle, practice reports and the offline family cache.
create table public.helper_steps (
  family_id uuid not null references public.families on delete cascade,
  member_id uuid not null references public.family_members on delete cascade,
  item text not null,
  value text not null check (length(value) <= 280),
  primary key (family_id, member_id, item)
);
create table public.helper_decisions (
  family_id uuid not null references public.families on delete cascade,
  member_id uuid not null references public.family_members on delete cascade,
  scenario text not null,
  answer int not null check (answer between 0 and 2),
  endorse int check (endorse between 0 and 2),
  primary key (family_id, scenario, member_id)
);
create table public.helper_breaks (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families on delete cascade,
  member_id uuid not null references public.family_members on delete cascade,
  day date not null,
  slot text not null check (slot in ('morning','afternoon','evening')),
  task text not null check (task in ('calls','rides','meals')),
  volunteer uuid references public.family_members on delete set null,
  check (volunteer <> member_id),
  unique (family_id, member_id, day, slot),
  unique (volunteer, day, slot)
);
create index helper_steps_member on public.helper_steps(member_id);
create index helper_decisions_member on public.helper_decisions(member_id);
create index helper_breaks_member on public.helper_breaks(member_id);
create index helper_breaks_by_date on public.helper_breaks(family_id, day);
alter table public.helper_steps enable row level security;
alter table public.helper_decisions enable row level security;
alter table public.helper_breaks enable row level security;
revoke all on public.helper_steps, public.helper_decisions, public.helper_breaks from public, anon, authenticated;

-- Leaving keeps the ordinary family history, but retires personal program data and reopens any shifts.
create function public.retire_helper_programs() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from helper_steps where member_id = old.id;
  delete from helper_decisions where member_id = old.id;
  delete from helper_breaks where member_id = old.id;
  update helper_breaks set volunteer = null where volunteer = old.id;
  return new;
end $$;
revoke all on function public.retire_helper_programs() from public, anon, authenticated;
create trigger retire_helper_programs after update on public.family_members
for each row when (old.user_id is not null and old.left_at is null and old.status = 'active'
  and old.role not in ('professional','recovery') and (old.user_id is distinct from new.user_id
    or new.left_at is not null or new.status <> 'active' or new.role in ('professional','recovery')))
execute function public.retire_helper_programs();

-- One action and a fresh personal snapshot in one transaction. p_member pins a request to the
-- account and family that opened the screen, even if the phone switches accounts while offline.
create function public.helper_programs(p_family uuid, p_member uuid, p_day date, p_command jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  op text := p_command->>'op';
  k text := p_command->>'key';
  v text := p_command->>'value';
  d date;
  target uuid;
  part text := p_command->>'slot';
  scenario_kind text;
begin
  perform 1 from family_members where family_id = p_family and id = p_member and user_id = auth.uid()
    and status = 'active' and left_at is null and role not in ('recovery','professional') for no key update;
  if not found or not feature_on('family_programs', p_family, false) then raise exception 'helper required'; end if;
  if p_day is null or p_day not between current_date - 1 and current_date + 1 then raise exception 'check local date'; end if;

  if op in ('set','clear') then
    if k = 'load:' || p_day::text then
      if op = 'set' and v !~ '^[0-9]$' then raise exception 'invalid score'; end if;
    elsif k ~ '^reset[1-7]$' then
      if op = 'set' and k = 'reset1' and v not in ('safety','treatment','talking','money','boundaries','relapse','myself') then
        raise exception 'invalid focus';
      end if;
    elsif k ~ '^road[1-5]$' then
      if op = 'set' and not family_is_premium(p_family) then raise exception 'plus required'; end if;
    elsif k !~ '^(prepare|home|month|work|finances|return|six|year)[1-4]$' or k is null then
      raise exception 'invalid step';
    end if;
    if op = 'clear' then
      delete from helper_steps where family_id = p_family and member_id = p_member and item = k;
    else
      insert into helper_steps values (p_family, p_member, k, v)
      on conflict (family_id, member_id, item) do update set value = excluded.value;
    end if;
  elsif op in ('answer','endorse') then
    if k is null or split_part(k, ':', 1) <> to_char(p_day,'YYYY-MM')
        or k !~ '^[0-9]{4}-[0-9]{2}:(money|housing|ride)(:[1-9][0-9]{0,9})?$'
        or v is null or v !~ '^[012]$' then raise exception 'invalid scenario'; end if;
    scenario_kind := split_part(k, ':', 2);
    if split_part(k, ':', 3) <> '' then
      if not family_is_premium(p_family) or not exists (
        select 1 from family_pacts where family_id = p_family and version::text = split_part(k, ':', 3)
          and nullif(trim(body->'answers'->>scenario_kind), '') is not null
      ) then raise exception 'check pact and plan'; end if;
    end if;
    if op = 'answer' then
      insert into helper_decisions(family_id, member_id, scenario, answer) values (p_family, p_member, k, v::int)
        on conflict do nothing;
    else
      if not exists (select 1 from helper_decisions where family_id = p_family and scenario = k and member_id <> p_member)
        then raise exception 'waiting for another response'; end if;
      update helper_decisions set endorse = v::int where family_id = p_family and member_id = p_member and scenario = k;
      if not found then raise exception 'answer first'; end if;
    end if;
  elsif op in ('request','cancel','take','release') then
    d := (p_command->>'day')::date;
    target := (p_command->>'owner')::uuid;
    if d is null or d not between p_day and p_day + 30 then raise exception 'check shift date'; end if;
    -- Serialize requests and volunteering by the same helper across two devices.
    if op in ('request','take') then
      if exists (select 1 from helper_breaks where family_id = p_family and day = d and slot = part
        and (member_id = p_member or volunteer = p_member)) then raise exception 'already scheduled'; end if;
    end if;
    if op = 'request' then
      insert into helper_breaks(family_id, member_id, day, slot, task) values (p_family, p_member, d, part, p_command->>'task');
    elsif op = 'cancel' then
      delete from helper_breaks where family_id = p_family and member_id = p_member and day = d and slot = part;
    else
      update helper_breaks set volunteer = case when op = 'take' then p_member end
        where family_id = p_family and member_id = target and target <> p_member and day = d and slot = part
          and task = p_command->>'task' and ((op = 'take' and volunteer is null) or (op = 'release' and volunteer = p_member));
      if not found then raise exception 'shift changed'; end if;
    end if;
  elsif op is distinct from 'read' then raise exception 'unknown action';
  end if;

  -- Only people who answered this exact scenario get counts. Never return a peer's vote or identifier.
  return jsonb_build_object(
    'steps', coalesce((select jsonb_object_agg(item, value) from helper_steps
      where family_id = p_family and member_id = p_member
        and (item not like 'load:%' or item >= 'load:' || (p_day - 100)::text)), '{}'),
    'votes', coalesce((select jsonb_object_agg(scenario, result) from (
      select a.scenario, jsonb_build_object('answer', a.answer, 'endorse', a.endorse,
        'counts', array[count(*) filter(where b.answer=0), count(*) filter(where b.answer=1), count(*) filter(where b.answer=2)],
        'support', array[count(*) filter(where b.endorse=0), count(*) filter(where b.endorse=1), count(*) filter(where b.endorse=2)]) result
      from helper_decisions a join helper_decisions b using (family_id, scenario)
      where a.family_id = p_family and a.member_id = p_member and a.scenario like to_char(p_day,'YYYY-MM') || ':%'
      group by a.scenario, a.answer, a.endorse
    ) results), '{}'),
    'shifts', coalesce((select jsonb_agg(jsonb_build_object('owner', member_id, 'day', day, 'slot', slot,
        'task', task, 'volunteer', volunteer) order by day, case slot when 'morning' then 1 when 'afternoon' then 2 else 3 end, member_id)
      from helper_breaks where family_id = p_family and day between p_day and p_day + 30), '[]')
  );
end $$;
revoke all on function public.helper_programs(uuid,uuid,date,jsonb) from public, anon;
grant execute on function public.helper_programs(uuid,uuid,date,jsonb) to authenticated;

insert into public.feature_switches(key, scope, enabled) values ('family_programs','global',true) on conflict do nothing;
