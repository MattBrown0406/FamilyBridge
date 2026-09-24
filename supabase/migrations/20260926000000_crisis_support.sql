-- SOS: urgent messages to a family's professional, and 24-hour crisis messaging sessions
-- with FamilyBridge's crisis line (the founder, a certified interventionist) for families without one.

alter table public.organizations add column if not exists is_crisis_line boolean not null default false;
alter table public.family_links add column if not exists kind text not null default 'ongoing' check (kind in ('ongoing', 'crisis'));
alter table public.family_links add column if not exists expires_at timestamptz;
alter table public.care_messages add column if not exists urgent boolean not null default false;

create table if not exists public.app_config (
  key text primary key,
  value jsonb not null
);
alter table public.app_config enable row level security;
drop policy if exists config_read on public.app_config;
create policy config_read on public.app_config for select using (true);
-- Flip to true once subscriptions are live to make the 24-hour session a Plus benefit.
insert into public.app_config(key, value) values ('crisis_requires_plus', 'false') on conflict (key) do nothing;

-- A link counts only while it's active and (for crisis sessions) not yet expired.
create or replace function public.pro_can_view(fid uuid, scope text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_links l join org_staff s on s.org_id = l.org_id
    where l.family_id = fid and l.status = 'active' and (l.expires_at is null or l.expires_at > now())
      and s.user_id = auth.uid() and s.status = 'active'
      and (scope is null or coalesce((l.scopes ->> scope)::boolean, false))
  );
$$;

create or replace function public.pro_linked(fid uuid, oid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select is_org_staff(oid) and exists (
    select 1 from family_links where family_id = fid and org_id = oid and status = 'active' and (expires_at is null or expires_at > now()));
$$;

drop policy if exists msgs_insert on public.care_messages;
create policy msgs_insert on public.care_messages for insert with check (
  (sender_member_id is not null and sender_member_id = my_member_id(family_id)
     and exists (select 1 from family_links l where l.family_id = care_messages.family_id and l.org_id = care_messages.org_id
                 and l.status = 'active' and (l.expires_at is null or l.expires_at > now())))
  or (sender_staff_id is not null and sender_staff_id = my_staff_id(org_id) and pro_linked(family_id, org_id)));

-- Only families can mark a message urgent.
create or replace function public.guard_care_message()
returns trigger language plpgsql as $$
begin
  if chat_is_abusive(new.text) then raise exception 'blocked by the family respect filter'; end if;
  if new.sender_staff_id is not null then new.urgent := false; end if;
  new.at := now();
  return new;
end $$;

-- Any active family member can start a session: in a crisis, whoever is holding the phone matters.
create or replace function public.start_crisis_session(p_family uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  oid uuid;
  lid uuid;
  needs_plus boolean;
begin
  if my_member_id(p_family) is null then raise exception 'not a member of this family'; end if;
  select id into oid from organizations where is_crisis_line order by created_at limit 1;
  if oid is null then raise exception 'crisis line not configured'; end if;
  select coalesce((value)::text::boolean, false) into needs_plus from app_config where key = 'crisis_requires_plus';
  if coalesce(needs_plus, false) and not family_is_premium(p_family) then raise exception 'plus required'; end if;
  select id into lid from family_links where family_id = p_family and org_id = oid and status = 'active' and expires_at > now();
  if lid is not null then return lid; end if;
  insert into family_links(family_id, org_id, status, kind, scopes, expires_at, connected_by)
  values (p_family, oid, 'active', 'crisis',
          '{"money":false,"meetings":false,"appointments":false,"meds":false,"plan":false,"checkins":false,"chat":false}',
          now() + interval '24 hours', my_member_id(p_family))
  on conflict (family_id, org_id) do update
    set status = 'active', kind = 'crisis', expires_at = now() + interval '24 hours', revoked_at = null, connected_by = excluded.connected_by
  returning id into lid;
  return lid;
end $$;
revoke all on function public.start_crisis_session(uuid) from public, anon;
grant execute on function public.start_crisis_session(uuid) to authenticated;

-- Lets the SOS screen say whether the crisis line is available (no details exposed).
create or replace function public.crisis_line_status(p_family uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'configured', exists (select 1 from organizations where is_crisis_line),
    'requires_plus', coalesce((select (value)::text::boolean from app_config where key = 'crisis_requires_plus'), false),
    'premium', family_is_premium(p_family));
$$;
revoke all on function public.crisis_line_status(uuid) from public, anon;
grant execute on function public.crisis_line_status(uuid) to authenticated;
