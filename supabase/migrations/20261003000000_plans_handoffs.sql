-- Practice plans, sponsored Family Plus, care handoffs between practices, and completing care.
--
-- Plans (billed outside the app; set by a FamilyBridge admin):
--   solo $149/mo · 15 families   practice $399/mo · 50 families   organization $1,499/mo · unlimited (+ white label)
--   none: a free trial for up to 3 families.
-- Families connected (ongoing) to a practice on a paid plan get Family Plus included, plus 14 days
-- after the last practice completes care — then they continue on their own $19.99 subscription.

alter table public.organizations add column if not exists plan text not null default 'none' check (plan in ('none', 'solo', 'practice', 'organization'));
alter table public.organizations add column if not exists plan_until timestamptz;
alter table public.organizations drop constraint if exists organizations_kind_check;
alter table public.organizations add constraint organizations_kind_check
  check (kind in ('treatment_center', 'interventionist', 'therapist', 'coach', 'sober_living', 'outpatient', 'other'));

alter table public.family_links add column if not exists ended_by text check (ended_by in ('family', 'practice', 'handoff'));
alter table public.family_links add column if not exists end_note text check (char_length(end_note) <= 2000);

-- Plan fields are admin-only, like white label.
create or replace function public.guard_org_update()
returns trigger language plpgsql as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and current_user in ('authenticated', 'anon') then
    new.white_label_until := old.white_label_until;
    new.is_crisis_line := old.is_crisis_line;
    new.connect_code := old.connect_code;
    new.staff_code := old.staff_code;
    new.plan := old.plan;
    new.plan_until := old.plan_until;
  end if;
  if new.brand_logo_path is not null and new.brand_logo_path not like new.id::text || '/%' then
    raise exception 'logo must live in the practice''s own folder';
  end if;
  return new;
end $$;

create or replace function public.org_plan_active(oid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from organizations where id = oid and plan <> 'none' and plan_until > now());
$$;

-- How many ongoing families a practice may have (null = unlimited).
create or replace function public.org_family_limit(oid uuid)
returns int language sql stable security definer set search_path = public as $$
  select case when o.plan <> 'none' and o.plan_until > now() then
           case o.plan when 'solo' then 15 when 'practice' then 50 else null end
         else 3 end
  from organizations o where o.id = oid;
$$;

create or replace function public.org_family_count(oid uuid)
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from family_links
  where org_id = oid and status = 'active' and kind = 'ongoing' and (expires_at is null or expires_at > now());
$$;

create or replace function public.assert_org_capacity(oid uuid, fid uuid)
returns void language plpgsql stable security definer set search_path = public as $$
declare lim int := org_family_limit(oid);
begin
  if lim is null then return; end if;
  if exists (select 1 from family_links where org_id = oid and family_id = fid and status = 'active' and kind = 'ongoing') then return; end if;
  if org_family_count(oid) >= lim then raise exception 'practice at capacity'; end if;
end $$;

-- Family Plus: the family's own subscription, or included by a practice on a paid plan
-- (while connected, and for 14 days after care ends).
create or replace function public.family_sponsor(fid uuid)
returns table (org_id uuid, org_name text, until timestamptz) language sql stable security definer set search_path = public as $$
  select o.id, coalesce(o.brand_name, o.name),
         case when l.status = 'active' then o.plan_until else least(o.plan_until, l.revoked_at + interval '14 days') end
  from family_links l join organizations o on o.id = l.org_id
  where l.family_id = fid and l.kind = 'ongoing' and o.plan <> 'none' and o.plan_until > now()
    and (l.status = 'active' or (l.status = 'revoked' and l.revoked_at > now() - interval '14 days'))
  order by (l.status = 'active') desc, 3 desc
  limit 1;
$$;

create or replace function public.family_is_premium(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from family_subscriptions where family_id = fid and active_until > now())
      or exists (select 1 from family_sponsor(fid));
$$;

create or replace function public.family_plan_status(p_family uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s record; own timestamptz;
begin
  if my_member_id(p_family) is null then return null; end if;
  select active_until into own from family_subscriptions where family_id = p_family and active_until > now();
  select * into s from family_sponsor(p_family);
  return jsonb_build_object('own_until', own, 'sponsor_org', s.org_name, 'sponsor_org_id', s.org_id, 'sponsor_until', s.until);
end $$;

-- Connecting now respects plan capacity.
create or replace function public.connect_org(p_family uuid, p_code text, p_scopes jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare oid uuid; lid uuid;
begin
  if not is_family_approver(p_family) then raise exception 'only a parent or partner can connect a professional'; end if;
  select id into oid from organizations where connect_code = upper(trim(p_code));
  if oid is null then raise exception 'invalid connect code'; end if;
  perform assert_org_capacity(oid, p_family);
  insert into family_links(family_id, org_id, status, kind, scopes, connected_by)
  values (p_family, oid, 'active', 'ongoing', p_scopes, my_member_id(p_family))
  on conflict (family_id, org_id) do update set status = 'active', kind = 'ongoing', expires_at = null, scopes = excluded.scopes,
    revoked_at = null, ended_by = null, end_note = null, connected_by = excluded.connected_by
  returning id into lid;
  return lid;
end $$;

create or replace function public.revoke_link(p_link uuid)
returns void language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  select family_id into fid from family_links where id = p_link;
  if fid is null or not is_family_approver(fid) then raise exception 'only a parent or partner can disconnect a professional'; end if;
  update family_links set status = 'revoked', revoked_at = now(), ended_by = 'family' where id = p_link;
end $$;

-- A practice completes its part of the family's care (step-down, discharge, graduation).
create or replace function public.complete_care(p_link uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare l record;
begin
  select * into l from family_links where id = p_link;
  if l.id is null or l.status <> 'active' or l.kind <> 'ongoing' or not is_org_staff(l.org_id) then raise exception 'not your family'; end if;
  update family_links set status = 'revoked', revoked_at = now(), ended_by = 'practice', end_note = left(trim(coalesce(p_note, '')), 2000) where id = p_link;
  perform call_edge('notify', jsonb_build_object('event', 'care_completed', 'id', p_link, 'internal', true));
end $$;

-- Don't turn a family's ongoing relationship with the crisis-line practice into a 24-hour session.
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

  -- Already this practice's family (or a session is open): use that connection, no charge.
  select id into lid from family_links where family_id = p_family and org_id = oid and status = 'active' and (expires_at is null or expires_at > now());
  if lid is not null then return lid; end if;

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
          '{"money":false,"meetings":false,"appointments":false,"meds":false,"tests":false,"plan":false,"checkins":false,"chat":false}',
          now() + interval '24 hours', my_member_id(p_family))
  on conflict (family_id, org_id) do update
    set status = 'active', kind = 'crisis', expires_at = now() + interval '24 hours', revoked_at = null, ended_by = null, connected_by = excluded.connected_by
  returning id into lid;

  insert into crisis_sessions(family_id, link_id, started_by, ends_at, source, credit_id)
  values (p_family, lid, my_member_id(p_family), now() + interval '24 hours', src, credit);
  return lid;
end $$;

/* ---------- Handoffs ---------- */
create table if not exists public.care_handoffs (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  from_org uuid references public.organizations(id) on delete set null,
  to_org uuid not null references public.organizations(id) on delete cascade,
  from_org_name text not null,
  to_org_name text not null,
  to_org_kind text not null,
  created_by_staff uuid references public.org_staff(id) on delete set null,
  note text not null default '' check (char_length(note) <= 4000),
  include_history boolean not null default true,
  include_notes boolean not null default false,
  end_my_care boolean not null default false,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  decided_by uuid references public.family_members(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists handoffs_family on public.care_handoffs(family_id, created_at desc);
alter table public.care_handoffs enable row level security;

-- The family sees its handoffs; the sending practice sees what it sent; the receiving practice
-- sees a handoff only once the family has accepted it.
create policy handoffs_read on public.care_handoffs for select using (
  public.is_family_member(family_id)
  or public.is_org_staff(from_org)
  or (status = 'accepted' and public.is_org_staff(to_org)));

-- Which earlier practices' care history (sessions, tasks, messages — and notes if shared) a practice may read.
create table if not exists public.care_history_access (
  family_id uuid not null references public.families(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  source_org uuid not null references public.organizations(id) on delete cascade,
  source_org_name text not null,
  include_notes boolean not null default false,
  handoff_id uuid references public.care_handoffs(id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (family_id, org_id, source_org)
);
alter table public.care_history_access enable row level security;
create policy history_read on public.care_history_access for select using (public.is_org_staff(org_id) or public.is_family_member(family_id));

create or replace function public.can_read_history(fid uuid, source uuid, notes boolean)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from care_history_access a
    where a.family_id = fid and a.source_org = source and (not notes or a.include_notes)
      and is_org_staff(a.org_id)
      and exists (select 1 from family_links l where l.family_id = fid and l.org_id = a.org_id and l.status = 'active'));
$$;

create policy history_tasks on public.care_tasks for select using (public.can_read_history(family_id, org_id, false));
create policy history_messages on public.care_messages for select using (public.can_read_history(family_id, org_id, false));
create policy history_sessions on public.care_sessions for select using (public.can_read_history(family_id, org_id, false));
create policy history_notes on public.pro_notes for select using (public.can_read_history(family_id, org_id, true));

-- A practice refers a family it works with to another practice (by that practice's connect code).
create or replace function public.create_handoff(p_family uuid, p_from_org uuid, p_to_code text, p_note text, p_history boolean, p_notes boolean, p_end boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare src record; dst record; hid uuid;
begin
  if not is_org_staff(p_from_org) or not exists (
    select 1 from family_links where family_id = p_family and org_id = p_from_org and status = 'active' and kind = 'ongoing') then
    raise exception 'not your family';
  end if;
  select id, name, coalesce(brand_name, name) display into src from organizations where id = p_from_org;
  select id, coalesce(brand_name, name) display, kind into dst from organizations where connect_code = upper(trim(p_to_code));
  if dst.id is null then raise exception 'invalid connect code'; end if;
  if dst.id = p_from_org then raise exception 'cannot hand off to yourself'; end if;
  if exists (select 1 from care_handoffs where family_id = p_family and to_org = dst.id and status = 'pending') then raise exception 'already pending'; end if;
  insert into care_handoffs(family_id, from_org, to_org, from_org_name, to_org_name, to_org_kind, created_by_staff, note, include_history, include_notes, end_my_care)
  values (p_family, p_from_org, dst.id, src.display, dst.display, dst.kind, my_staff_id(p_from_org), left(trim(coalesce(p_note, '')), 4000),
          coalesce(p_history, true), coalesce(p_notes, false) and coalesce(p_history, true), coalesce(p_end, false))
  returning id into hid;
  perform call_edge('notify', jsonb_build_object('event', 'handoff_request', 'id', hid, 'internal', true));
  return hid;
end $$;

create or replace function public.cancel_handoff(p_handoff uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update care_handoffs set status = 'cancelled', decided_at = now()
  where id = p_handoff and status = 'pending' and is_org_staff(from_org);
  if not found then raise exception 'not found'; end if;
end $$;

-- A parent/partner accepts (with the sharing they choose for the new practice) or declines.
create or replace function public.decide_handoff(p_handoff uuid, p_accept boolean, p_scopes jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare h record; scopes jsonb; lid uuid;
begin
  select * into h from care_handoffs where id = p_handoff for update;
  if h.id is null or h.status <> 'pending' then raise exception 'not pending'; end if;
  if not is_family_approver(h.family_id) then raise exception 'only a parent or partner can decide'; end if;

  if not coalesce(p_accept, false) then
    update care_handoffs set status = 'declined', decided_by = my_member_id(h.family_id), decided_at = now() where id = h.id;
    return null;
  end if;

  perform assert_org_capacity(h.to_org, h.family_id);
  scopes := coalesce(p_scopes, (select l.scopes from family_links l where l.family_id = h.family_id and l.org_id = h.from_org),
            '{"money":true,"meetings":true,"appointments":true,"meds":true,"tests":true,"plan":true,"checkins":true,"chat":false}'::jsonb);
  insert into family_links(family_id, org_id, status, kind, scopes, connected_by)
  values (h.family_id, h.to_org, 'active', 'ongoing', scopes, my_member_id(h.family_id))
  on conflict (family_id, org_id) do update set status = 'active', kind = 'ongoing', expires_at = null, scopes = excluded.scopes,
    revoked_at = null, ended_by = null, end_note = null, connected_by = excluded.connected_by
  returning id into lid;

  if h.include_history and h.from_org is not null then
    -- The sending practice's own history…
    insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, handoff_id)
    values (h.family_id, h.to_org, h.from_org, h.from_org_name, h.include_notes, h.id)
    on conflict (family_id, org_id, source_org) do update set include_notes = care_history_access.include_notes or excluded.include_notes, handoff_id = excluded.handoff_id;
    -- …and everything it had inherited, so the whole journey follows the family.
    insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, handoff_id)
    select a.family_id, h.to_org, a.source_org, a.source_org_name, a.include_notes and h.include_notes, h.id
    from care_history_access a where a.family_id = h.family_id and a.org_id = h.from_org and a.source_org <> h.to_org
    on conflict (family_id, org_id, source_org) do nothing;
  end if;

  if h.end_my_care then
    update family_links set status = 'revoked', revoked_at = now(), ended_by = 'handoff'
    where family_id = h.family_id and org_id = h.from_org and status = 'active' and kind = 'ongoing';
  end if;

  update care_handoffs set status = 'accepted', decided_by = my_member_id(h.family_id), decided_at = now() where id = h.id;
  perform call_edge('notify', jsonb_build_object('event', 'handoff_accepted', 'id', h.id, 'internal', true));
  return lid;
end $$;

do $$
declare f text;
begin
  foreach f in array array['org_plan_active(uuid)', 'org_family_limit(uuid)', 'org_family_count(uuid)', 'family_plan_status(uuid)', 'complete_care(uuid,text)',
    'create_handoff(uuid,uuid,text,text,boolean,boolean,boolean)', 'cancel_handoff(uuid)', 'decide_handoff(uuid,boolean,jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['assert_org_capacity(uuid,uuid)', 'family_sponsor(uuid)', 'can_read_history(uuid,uuid,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

do $$
declare t text;
begin
  foreach t in array array['care_handoffs', 'care_history_access'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
