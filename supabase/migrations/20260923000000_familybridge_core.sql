-- FamilyBridge core schema (Phase 2: real multi-user sync).
-- Every row belongs to a family; RLS lets only that family's members read/write it.
-- NOT YET APPLIED. Apply with `supabase db push --linked` once a project is created.

create extension if not exists pgcrypto;

create table if not exists public.families (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  recovery_start_day date,
  finance_rules jsonb not null default '{"monthlyCap":600,"noCash":true,"requireReceipt":true,"approvalsNeeded":2}',
  relapse_plan jsonb not null default '{"warningSigns":[],"steps":[],"whatWeWillNotDo":[]}',
  next_family_meeting timestamptz,
  invite_code text unique default upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8)),
  created_at timestamptz not null default now()
);

create table if not exists public.family_members (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  name text not null,
  role text not null check (role in ('recovery','parent','spouse','sibling','child','grandparent','professional')),
  relation text not null default '',
  color text not null default '#1F6F78',
  meeting_goal int not null default 0,
  created_at timestamptz not null default now(),
  unique (family_id, user_id)
);

create or replace function public.is_family_member(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from family_members where family_id = fid and user_id = auth.uid());
$$;

create or replace function public.my_member_id(fid uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select id from family_members where family_id = fid and user_id = auth.uid() limit 1;
$$;

create table if not exists public.finance_requests (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  requester_id uuid not null references public.family_members(id) on delete cascade,
  amount numeric(10,2) not null check (amount > 0),
  purpose text not null,
  category text not null,
  pay_to text not null check (pay_to in ('vendor','reimburse','cash')),
  status text not null default 'pending' check (status in ('pending','approved','declined')),
  votes jsonb not null default '{}',
  receipt_confirmed boolean not null default false,
  receipt_path text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

create table if not exists public.meeting_logs (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  type text not null,
  name text not null,
  date date not null,
  verification text not null default 'self',
  takeaway text,
  created_at timestamptz not null default now()
);

create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  kind text not null,
  title text not null,
  provider text not null default '',
  at timestamptz not null,
  status text not null default 'upcoming' check (status in ('upcoming','attended','missed','rescheduled')),
  note text
);

create table if not exists public.medications (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  name text not null,
  dose text not null default '',
  purpose text not null default '',
  times text[] not null default '{}',
  refill_date date,
  share_with_family boolean not null default true
);

create table if not exists public.dose_logs (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  med_id uuid not null references public.medications(id) on delete cascade,
  day date not null,
  time text not null,
  taken_at timestamptz not null default now(),
  unique (med_id, day, time)
);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid references public.family_members(id) on delete set null, -- null = system
  kind text not null default 'message',
  text text not null check (char_length(text) <= 4000),
  at timestamptz not null default now()
);

create table if not exists public.boundaries (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  owner_id uuid not null references public.family_members(id) on delete cascade,
  category text not null,
  if_text text not null,
  then_text text not null,
  agreements jsonb not null default '{}',
  log jsonb not null default '[]',
  created_at timestamptz not null default now()
);

create table if not exists public.goals (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  owner_id uuid references public.family_members(id) on delete cascade, -- null = whole family
  title text not null,
  why text not null default '',
  steps jsonb not null default '[]',
  due_day date
);

create table if not exists public.agenda_items (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  added_by uuid references public.family_members(id) on delete set null,
  text text not null,
  done boolean not null default false,
  source text not null default 'manual'
);

create table if not exists public.wins (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  text text not null,
  cheers uuid[] not null default '{}',
  at timestamptz not null default now()
);

create table if not exists public.check_ins (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  day date not null,
  mood int not null check (mood between 1 and 5),
  stress int not null check (stress between 0 and 10),
  craving int check (craving between 0 and 10),
  self_care text[] not null default '{}',
  note text,
  unique (member_id, day)
);

create table if not exists public.care_contacts (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  for_member_id uuid references public.family_members(id) on delete set null,
  name text not null,
  role text not null default '',
  phone text
);

-- RLS: family-scoped read/write on every table.
do $$
declare t text;
begin
  foreach t in array array['finance_requests','meeting_logs','appointments','dose_logs','chat_messages','boundaries','goals','agenda_items','wins','check_ins','care_contacts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists family_rw on public.%I', t);
    execute format('create policy family_rw on public.%I for all using (public.is_family_member(family_id)) with check (public.is_family_member(family_id))', t);
  end loop;
end $$;

alter table public.families enable row level security;
drop policy if exists families_read on public.families;
create policy families_read on public.families for select using (public.is_family_member(id));
drop policy if exists families_update on public.families;
create policy families_update on public.families for update using (public.is_family_member(id));

alter table public.family_members enable row level security;
drop policy if exists members_read on public.family_members;
create policy members_read on public.family_members for select using (public.is_family_member(family_id));
drop policy if exists members_update_self on public.family_members;
create policy members_update_self on public.family_members for update using (user_id = auth.uid());

-- Medications: private unless the owner shares; only the owner (or their linked user) edits.
alter table public.medications enable row level security;
drop policy if exists meds_read on public.medications;
create policy meds_read on public.medications for select
  using (public.is_family_member(family_id) and (share_with_family or member_id = public.my_member_id(family_id)));
drop policy if exists meds_write on public.medications;
create policy meds_write on public.medications for all
  using (member_id = public.my_member_id(family_id)) with check (member_id = public.my_member_id(family_id));

-- Create a family + join it as its first member in one call (avoids an RLS chicken-and-egg).
create or replace function public.create_family(p_name text, p_member_name text, p_role text, p_relation text)
returns uuid language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into families(name) values (p_name) returning id into fid;
  insert into family_members(family_id, user_id, name, role, relation) values (fid, auth.uid(), p_member_name, p_role, p_relation);
  return fid;
end $$;

create or replace function public.join_family(p_code text, p_member_name text, p_role text, p_relation text)
returns uuid language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select id into fid from families where invite_code = upper(trim(p_code));
  if fid is null then raise exception 'invalid invite code'; end if;
  insert into family_members(family_id, user_id, name, role, relation) values (fid, auth.uid(), p_member_name, p_role, p_relation)
  on conflict (family_id, user_id) do nothing;
  return fid;
end $$;

revoke all on function public.create_family(text,text,text,text) from public, anon;
revoke all on function public.join_family(text,text,text,text) from public, anon;
grant execute on function public.create_family(text,text,text,text) to authenticated;
grant execute on function public.join_family(text,text,text,text) to authenticated;
