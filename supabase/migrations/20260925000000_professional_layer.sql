-- Professional layer: practices (treatment centers, interventionists, therapists, coaches, sober living)
-- connect to families with the family's explicit, revocable, scoped consent.

create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null check (kind in ('treatment_center', 'interventionist', 'therapist', 'coach', 'sober_living', 'other')),
  connect_code text unique not null default upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8)),
  staff_code text unique not null default upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8)),
  created_at timestamptz not null default now()
);

create table if not exists public.org_staff (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  name text not null,
  title text not null default '',
  role text not null default 'staff' check (role in ('owner', 'staff')),
  status text not null default 'pending' check (status in ('active', 'pending')),
  created_at timestamptz not null default now(),
  unique (org_id, user_id)
);

create table if not exists public.family_links (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'revoked')),
  scopes jsonb not null default '{"money":true,"meetings":true,"appointments":true,"meds":true,"plan":true,"checkins":true,"chat":false}',
  lead_staff_id uuid references public.org_staff(id) on delete set null,
  guidance text not null default '',
  connected_by uuid references public.family_members(id) on delete set null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (family_id, org_id)
);

-- Helpers -------------------------------------------------------------------
create or replace function public.is_org_staff(oid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from org_staff where org_id = oid and user_id = auth.uid() and status = 'active');
$$;

create or replace function public.my_staff_id(oid uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select id from org_staff where org_id = oid and user_id = auth.uid() and status = 'active' limit 1;
$$;

create or replace function public.is_org_owner(oid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from org_staff where org_id = oid and user_id = auth.uid() and status = 'active' and role = 'owner');
$$;

-- Can the signed-in professional see this family's data in this area? (scope null = any active link)
create or replace function public.pro_can_view(fid uuid, scope text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_links l join org_staff s on s.org_id = l.org_id
    where l.family_id = fid and l.status = 'active' and s.user_id = auth.uid() and s.status = 'active'
      and (scope is null or coalesce((l.scopes ->> scope)::boolean, false))
  );
$$;

create or replace function public.pro_linked(fid uuid, oid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select is_org_staff(oid) and exists (select 1 from family_links where family_id = fid and org_id = oid and status = 'active');
$$;

-- Parents/partners decide; if the family has none with an account, any active member can.
create or replace function public.is_family_approver(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from family_members where family_id = fid and user_id = auth.uid() and status = 'active'
                 and (role in ('parent', 'spouse', 'grandparent')
                      or not exists (select 1 from family_members a where a.family_id = fid and a.status = 'active'
                                     and a.user_id is not null and a.role in ('parent', 'spouse', 'grandparent'))));
$$;

-- RLS: practices, staff, links ------------------------------------------------
alter table public.organizations enable row level security;
drop policy if exists org_read on public.organizations;
create policy org_read on public.organizations for select using (
  is_org_staff(id) or exists (select 1 from family_links l where l.org_id = id and is_family_member(l.family_id))
  or exists (select 1 from org_staff s where s.org_id = id and s.user_id = auth.uid()));
drop policy if exists org_update on public.organizations;
create policy org_update on public.organizations for update using (is_org_owner(id)) with check (is_org_owner(id));

alter table public.org_staff enable row level security;
drop policy if exists staff_read on public.org_staff;
create policy staff_read on public.org_staff for select using (
  is_org_staff(org_id) or user_id = auth.uid()
  or (status = 'active' and exists (select 1 from family_links l where l.org_id = org_staff.org_id and is_family_member(l.family_id))));
drop policy if exists staff_update_self on public.org_staff;
create policy staff_update_self on public.org_staff for update using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function public.guard_staff_update()
returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('familybridge.approving', true), '') <> 'on'
     and (new.role <> old.role or new.status <> old.status or new.user_id is distinct from old.user_id or new.org_id <> old.org_id) then
    raise exception 'staff role and status are managed by the practice owner';
  end if;
  return new;
end $$;
drop trigger if exists guard_staff_update on public.org_staff;
create trigger guard_staff_update before update on public.org_staff for each row execute function public.guard_staff_update();

alter table public.family_links enable row level security;
drop policy if exists links_read on public.family_links;
create policy links_read on public.family_links for select using (is_family_member(family_id) or is_org_staff(org_id));

-- Professionals read family data only where the family said yes ------------------
do $$
declare r record;
begin
  for r in select * from (values
    ('finance_requests', 'money'), ('meeting_logs', 'meetings'), ('appointments', 'appointments'),
    ('boundaries', 'plan'), ('goals', 'plan'), ('agenda_items', 'plan'), ('wins', 'plan'), ('care_contacts', 'plan'),
    ('check_ins', 'checkins'), ('chat_messages', 'chat')) as t(tbl, scope)
  loop
    execute format('drop policy if exists pro_read on public.%I', r.tbl);
    execute format('create policy pro_read on public.%I for select using (public.pro_can_view(family_id, %L))', r.tbl, r.scope);
  end loop;
end $$;

drop policy if exists pro_read on public.families;
create policy pro_read on public.families for select using (pro_can_view(id, null));
drop policy if exists pro_read on public.family_members;
create policy pro_read on public.family_members for select using (status = 'active' and pro_can_view(family_id, null));
drop policy if exists pro_read on public.medications;
create policy pro_read on public.medications for select using (share_with_family and pro_can_view(family_id, 'meds'));
drop policy if exists pro_read on public.dose_logs;
create policy pro_read on public.dose_logs for select using (
  exists (select 1 from medications m where m.id = med_id and m.share_with_family and pro_can_view(m.family_id, 'meds')));

-- Shared care workspace ------------------------------------------------------------
create table if not exists public.care_tasks (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  assigned_member_id uuid references public.family_members(id) on delete set null, -- null = whole family
  title text not null,
  detail text,
  due_day date,
  created_by_staff_id uuid references public.org_staff(id) on delete set null,
  created_at timestamptz not null default now(),
  done_at timestamptz,
  done_by_member_id uuid references public.family_members(id) on delete set null
);

create table if not exists public.care_messages (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  sender_member_id uuid references public.family_members(id) on delete set null,
  sender_staff_id uuid references public.org_staff(id) on delete set null,
  text text not null check (char_length(text) between 1 and 4000),
  at timestamptz not null default now(),
  check ((sender_member_id is null) <> (sender_staff_id is null))
);

create table if not exists public.care_sessions (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  staff_id uuid references public.org_staff(id) on delete set null,
  at timestamptz not null,
  kind text not null default 'family_session',
  status text not null default 'upcoming' check (status in ('upcoming', 'attended', 'missed', 'cancelled')),
  summary text,
  created_at timestamptz not null default now()
);

create table if not exists public.pro_notes (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  author_staff_id uuid references public.org_staff(id) on delete set null,
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.access_log (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  staff_id uuid references public.org_staff(id) on delete set null,
  action text not null,
  at timestamptz not null default now()
);

alter table public.care_tasks enable row level security;
alter table public.care_messages enable row level security;
alter table public.care_sessions enable row level security;
alter table public.pro_notes enable row level security;
alter table public.access_log enable row level security;

drop policy if exists tasks_read on public.care_tasks;
create policy tasks_read on public.care_tasks for select using (is_family_member(family_id) or pro_linked(family_id, org_id));
drop policy if exists tasks_insert on public.care_tasks;
create policy tasks_insert on public.care_tasks for insert with check (pro_linked(family_id, org_id) and created_by_staff_id = my_staff_id(org_id));
drop policy if exists tasks_update on public.care_tasks;
create policy tasks_update on public.care_tasks for update using (is_family_member(family_id) or pro_linked(family_id, org_id));
drop policy if exists tasks_delete on public.care_tasks;
create policy tasks_delete on public.care_tasks for delete using (pro_linked(family_id, org_id));

-- Families can only mark tasks done/undone; professionals own the task itself.
create or replace function public.guard_task_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not pro_linked(old.family_id, old.org_id) then
    if new.title <> old.title or new.detail is distinct from old.detail or new.due_day is distinct from old.due_day
       or new.assigned_member_id is distinct from old.assigned_member_id or new.family_id <> old.family_id or new.org_id <> old.org_id then
      raise exception 'only the professional can change a task';
    end if;
    if new.done_at is not null and old.done_at is null then
      new.done_by_member_id := my_member_id(old.family_id);
      new.done_at := now();
    elsif new.done_at is null then
      new.done_by_member_id := null;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_task_update on public.care_tasks;
create trigger guard_task_update before update on public.care_tasks for each row execute function public.guard_task_update();

drop policy if exists msgs_read on public.care_messages;
create policy msgs_read on public.care_messages for select using (is_family_member(family_id) or pro_linked(family_id, org_id));
drop policy if exists msgs_insert on public.care_messages;
create policy msgs_insert on public.care_messages for insert with check (
  (sender_member_id is not null and sender_member_id = my_member_id(family_id)
     and exists (select 1 from family_links where family_id = care_messages.family_id and org_id = care_messages.org_id and status = 'active'))
  or (sender_staff_id is not null and sender_staff_id = my_staff_id(org_id) and pro_linked(family_id, org_id)));

create or replace function public.guard_care_message()
returns trigger language plpgsql as $$
begin
  if chat_is_abusive(new.text) then raise exception 'blocked by the family respect filter'; end if;
  new.at := now();
  return new;
end $$;
drop trigger if exists guard_care_message on public.care_messages;
create trigger guard_care_message before insert on public.care_messages for each row execute function public.guard_care_message();

drop policy if exists sessions_read on public.care_sessions;
create policy sessions_read on public.care_sessions for select using (is_family_member(family_id) or pro_linked(family_id, org_id));
drop policy if exists sessions_write on public.care_sessions;
create policy sessions_write on public.care_sessions for all using (pro_linked(family_id, org_id)) with check (pro_linked(family_id, org_id));

-- Private to the practice: never visible to the family.
drop policy if exists notes_rw on public.pro_notes;
create policy notes_rw on public.pro_notes for all using (pro_linked(family_id, org_id))
  with check (pro_linked(family_id, org_id) and author_staff_id = my_staff_id(org_id));

-- The family can see every time a professional opened their file.
drop policy if exists access_read on public.access_log;
create policy access_read on public.access_log for select using (is_family_member(family_id) or is_org_staff(org_id));

-- RPCs --------------------------------------------------------------------------
create or replace function public.create_org(p_name text, p_kind text, p_staff_name text, p_title text)
returns uuid language plpgsql security definer set search_path = public as $$
declare oid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into organizations(name, kind) values (p_name, p_kind) returning id into oid;
  insert into org_staff(org_id, user_id, name, title, role, status) values (oid, auth.uid(), p_staff_name, p_title, 'owner', 'active');
  return oid;
end $$;

create or replace function public.join_org(p_code text, p_staff_name text, p_title text)
returns uuid language plpgsql security definer set search_path = public as $$
declare oid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select id into oid from organizations where staff_code = upper(trim(p_code));
  if oid is null then raise exception 'invalid staff code'; end if;
  insert into org_staff(org_id, user_id, name, title, role, status) values (oid, auth.uid(), p_staff_name, p_title, 'staff', 'pending')
  on conflict (org_id, user_id) do nothing;
  return oid;
end $$;

create or replace function public.approve_staff(p_staff uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare target org_staff;
begin
  select * into target from org_staff where id = p_staff;
  if target.id is null or target.status <> 'pending' then raise exception 'no pending request'; end if;
  if not is_org_owner(target.org_id) then raise exception 'only the practice owner can approve staff'; end if;
  if p_approve then
    perform set_config('familybridge.approving', 'on', true);
    update org_staff set status = 'active' where id = p_staff;
  else
    delete from org_staff where id = p_staff;
  end if;
end $$;

-- Look up a practice by connect code (so the family sees who they are about to connect with).
create or replace function public.preview_org(p_code text)
returns table(id uuid, name text, kind text) language sql stable security definer set search_path = public as $$
  select id, name, kind from organizations where connect_code = upper(trim(p_code));
$$;

create or replace function public.connect_org(p_family uuid, p_code text, p_scopes jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare oid uuid; lid uuid;
begin
  if not is_family_approver(p_family) then raise exception 'only a parent or partner can connect a professional'; end if;
  select id into oid from organizations where connect_code = upper(trim(p_code));
  if oid is null then raise exception 'invalid connect code'; end if;
  insert into family_links(family_id, org_id, status, scopes, connected_by)
  values (p_family, oid, 'active', p_scopes, my_member_id(p_family))
  on conflict (family_id, org_id) do update set status = 'active', scopes = excluded.scopes, revoked_at = null, connected_by = excluded.connected_by
  returning id into lid;
  return lid;
end $$;

create or replace function public.update_link_scopes(p_link uuid, p_scopes jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  select family_id into fid from family_links where id = p_link;
  if fid is null or not is_family_approver(fid) then raise exception 'only a parent or partner can change sharing'; end if;
  update family_links set scopes = p_scopes where id = p_link;
end $$;

create or replace function public.revoke_link(p_link uuid)
returns void language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  select family_id into fid from family_links where id = p_link;
  if fid is null or not is_family_approver(fid) then raise exception 'only a parent or partner can disconnect a professional'; end if;
  update family_links set status = 'revoked', revoked_at = now() where id = p_link;
end $$;

create or replace function public.set_link_guidance(p_link uuid, p_guidance text, p_lead uuid)
returns void language plpgsql security definer set search_path = public as $$
declare l family_links;
begin
  select * into l from family_links where id = p_link;
  if l.id is null or not pro_linked(l.family_id, l.org_id) then raise exception 'not your family'; end if;
  update family_links set guidance = left(coalesce(p_guidance, ''), 2000), lead_staff_id = coalesce(p_lead, lead_staff_id) where id = p_link;
end $$;

create or replace function public.log_access(p_family uuid, p_org uuid, p_action text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not pro_linked(p_family, p_org) then return; end if;
  -- One entry per professional per family per 30 minutes is enough.
  if exists (select 1 from access_log where family_id = p_family and staff_id = my_staff_id(p_org) and action = p_action and at > now() - interval '30 minutes') then return; end if;
  insert into access_log(family_id, org_id, staff_id, action) values (p_family, p_org, my_staff_id(p_org), left(p_action, 60));
end $$;

create table if not exists public.pro_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null default current_date,
  count int not null default 0,
  primary key (user_id, day)
);
alter table public.pro_usage enable row level security;
create or replace function public.bump_pro_usage()
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null or not exists (select 1 from org_staff where user_id = auth.uid() and status = 'active') then return false; end if;
  insert into pro_usage(user_id, day, count) values (auth.uid(), current_date, 1)
  on conflict (user_id, day) do update set count = pro_usage.count + 1 returning count into n;
  return n <= 150;
end $$;

do $$
declare f text;
begin
  foreach f in array array['create_org(text,text,text,text)', 'join_org(text,text,text)', 'approve_staff(uuid,boolean)', 'preview_org(text)',
    'connect_org(uuid,text,jsonb)', 'update_link_scopes(uuid,jsonb)', 'revoke_link(uuid)', 'set_link_guidance(uuid,text,uuid)',
    'log_access(uuid,uuid,text)', 'bump_pro_usage()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

do $$
declare t text;
begin
  foreach t in array array['organizations', 'org_staff', 'family_links', 'care_tasks', 'care_messages', 'care_sessions', 'pro_notes', 'access_log'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
