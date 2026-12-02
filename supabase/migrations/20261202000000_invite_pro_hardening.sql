-- Invite / professional hardening (2026-12-02 professional-onboarding deep dive). Safe to run twice. Safe for the live
-- builds 6.2 (1) - 6.3.x and 7.0.0 (1): every client since the fourth audit (2026-09-29, in 6.2 (1)) reads a family as a
-- professional through pro_family() and names organizations' columns (never '*', never staff_code; the owner reads the
-- staff code through org_staff_code()).
--
-- 1) HIGH. A practice's staff could read a family's whole row directly (families.pro_read): the money rules and the
--    relapse plan even when the family turned those areas off, and the family's invite code. pro_family() already gives
--    a practice only what the family shares. And anyone who could read a practice's row (every member of a family
--    ever linked to it, the person in recovery included) could read its staff code and ask to join its team. This is
--    supabase/pending/lock_pro_family_and_staff_code.sql (held back since the fourth audit for builds 6.0 and 6.1, whose
--    practice screens select both tables with '*'; replaced in the App Store by 6.2 on 2026-10-12), with the two columns
--    added since then (trial_ai_used: src/lib/proAssistant.ts and the pro-assistant function read it with the
--    professional's token; full_notified_at) in the grant list.
drop policy if exists pro_read on public.families;

-- Every column but staff_code. NOTE: a column added to organizations later must be granted here too, or a select naming
-- it fails (supabase/tests/permissions/invite_pro_hardening.test.sql checks that only staff_code is left out).
revoke select on public.organizations from public, anon, authenticated;
grant select (id, name, kind, connect_code, created_at, is_crisis_line, brand_name, brand_logo_path, brand_primary,
              brand_accent, white_label_until, plan, plan_until, billing_period, trial_ai_used, full_notified_at)
  on public.organizations to authenticated;
grant all on public.organizations to service_role;

-- 3) Guessing codes: each account gets 20 misses an hour (a clock hour). Postgres keeps nothing a call writes when the
--    call then fails, so a miss can only be counted where the lookup answers without an error: preview_org (which the
--    apps call before connecting, and after a family invite code didn't match in Join my family). join_family,
--    join_org, connect_org and create_handoff refuse every code once the account is over the limit, but their own
--    misses aren't counted (that needs a lookup that returns instead of raising: a later app change).
create table if not exists public.code_misses (
  user_id uuid primary key references auth.users(id) on delete cascade,
  hour timestamptz not null default date_trunc('hour', now()),
  misses int not null default 0
);
-- No policies: only the functions below (security definer) read or write it.
alter table public.code_misses enable row level security;
revoke all on public.code_misses from public, anon, authenticated;
grant all on public.code_misses to service_role;

-- Raises once the caller has missed 20 codes this hour (a signed-out or server caller isn't limited).
create or replace function public.assert_code_tries()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and exists (
       select 1 from code_misses where user_id = auth.uid() and hour = date_trunc('hour', now()) and misses >= 20) then
    raise exception 'too many tries, wait a bit';
  end if;
end $$;
revoke all on function public.assert_code_tries() from public, anon, authenticated;

-- One more miss for the caller this hour (a new hour starts again at 1).
create or replace function public.note_code_miss()
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return; end if;
  insert into code_misses(user_id, hour, misses) values (auth.uid(), date_trunc('hour', now()), 1)
  on conflict (user_id) do update set
    misses = case when code_misses.hour = excluded.hour then code_misses.misses + 1 else 1 end,
    hour = excluded.hour;
end $$;
revoke all on function public.note_code_miss() from public, anon, authenticated;

-- 2) Codes are 8 letters and digits; the people typing them add dashes, spaces in the middle and a full stop. Each
--    lookup matches the code as before (upper(trim())) or with everything but A-Z and 0-9 taken out, so no code that
--    matched before stops matching.
-- 4) join_family takes only the roles the app offers when joining (onboarding's ROLES in 6.2-7.0; 'professional' is
--    a member a family adds by hand, never someone joining with a code).
create or replace function public.join_family(p_code text, p_member_name text, p_role text, p_relation text)
returns uuid language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if p_role is null or p_role not in ('parent', 'spouse', 'sibling', 'child', 'grandparent', 'recovery') then raise exception 'unknown role'; end if;
  perform assert_code_tries();
  select id into fid from families where invite_code in (upper(trim(p_code)), regexp_replace(upper(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g'));
  if fid is null then raise exception 'invalid invite code'; end if;
  -- One at a time per account (the key create_family uses): two joins from two devices can't both pass the checks.
  perform pg_advisory_xact_lock(hashtext('create_family:' || auth.uid()::text));
  if exists (select 1 from family_members where user_id = auth.uid() and family_id <> fid) then raise exception 'already a member of a family'; end if;
  if exists (select 1 from org_staff where user_id = auth.uid()) then raise exception 'already on a practice team'; end if;
  insert into family_members(family_id, user_id, name, role, relation, status)
  values (fid, auth.uid(), p_member_name, p_role, p_relation, 'pending')
  on conflict (family_id, user_id) do nothing;
  return fid;
end $$;
revoke all on function public.join_family(text, text, text, text) from public, anon;
grant execute on function public.join_family(text, text, text, text) to authenticated;

create or replace function public.join_org(p_code text, p_staff_name text, p_title text)
returns uuid language plpgsql security definer set search_path = public as $$
declare oid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  perform assert_code_tries();
  select id into oid from organizations where staff_code in (upper(trim(p_code)), regexp_replace(upper(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g'));
  if oid is null then raise exception 'invalid staff code'; end if;
  perform pg_advisory_xact_lock(hashtext('create_family:' || auth.uid()::text));
  if exists (select 1 from org_staff where user_id = auth.uid() and org_id <> oid) then raise exception 'already on a practice team'; end if;
  if exists (select 1 from family_members where user_id = auth.uid()) then raise exception 'already a member of a family'; end if;
  insert into org_staff(org_id, user_id, name, title, role, status) values (oid, auth.uid(), p_staff_name, p_title, 'staff', 'pending')
  on conflict (org_id, user_id) do nothing;
  return oid;
end $$;
revoke all on function public.join_org(text, text, text) from public, anon;
grant execute on function public.join_org(text, text, text) to authenticated;

-- 4) A practice needs a name (the app asks for one; a direct call could make a practice families see as blank).
create or replace function public.create_org(p_name text, p_kind text, p_staff_name text, p_title text)
returns uuid language plpgsql security definer set search_path = public as $$
declare oid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if coalesce(p_name, '') !~ '[^[:space:]]' then raise exception 'practice name required'; end if;
  -- The same lock as the other three, so a create and a join for one account wait for each other.
  perform pg_advisory_xact_lock(hashtext('create_family:' || auth.uid()::text));
  if exists (select 1 from org_staff where user_id = auth.uid()) then raise exception 'already on a practice team'; end if;
  if exists (select 1 from family_members where user_id = auth.uid()) then raise exception 'already a member of a family'; end if;
  insert into organizations(name, kind) values (p_name, p_kind) returning id into oid;
  insert into org_staff(org_id, user_id, name, title, role, status) values (oid, auth.uid(), p_staff_name, p_title, 'owner', 'active');
  return oid;
end $$;
revoke all on function public.create_org(text, text, text, text) from public, anon;
grant execute on function public.create_org(text, text, text, text) to authenticated;

create or replace function public.connect_org(p_family uuid, p_code text, p_scopes jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare oid uuid; lid uuid;
begin
  if not is_family_approver(p_family) then raise exception 'only a parent or partner can connect a professional'; end if;
  perform assert_code_tries();
  select id into oid from organizations where connect_code in (upper(trim(p_code)), regexp_replace(upper(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g'));
  if oid is null then raise exception 'invalid connect code'; end if;
  perform assert_org_capacity(oid, p_family);
  insert into family_links(family_id, org_id, status, kind, scopes, connected_by)
  values (p_family, oid, 'active', 'ongoing', p_scopes, my_member_id(p_family))
  on conflict (family_id, org_id) do update set status = 'active', kind = 'ongoing', expires_at = null, scopes = excluded.scopes,
    revoked_at = null, ended_by = null, end_note = null, connected_by = excluded.connected_by,
    connected_at = case when family_links.status = 'active' and family_links.kind = 'ongoing' and family_links.expires_at is null then family_links.connected_at else now() end,
    ai_allowed = case when family_links.status = 'active' and family_links.kind = 'ongoing' and family_links.expires_at is null then family_links.ai_allowed else false end
  returning id into lid;
  update care_handoffs set status = 'cancelled', decided_at = now()
   where family_id = p_family and to_org = oid and kind = 'invite' and status = 'pending';
  return lid;
end $$;
revoke all on function public.connect_org(uuid, text, jsonb) from public, anon;
grant execute on function public.connect_org(uuid, text, jsonb) to authenticated;

create or replace function public.create_handoff(p_family uuid, p_from_org uuid, p_to_code text, p_note text, p_history boolean, p_notes boolean, p_end boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare src record; dst record; hid uuid;
begin
  if not is_org_staff(p_from_org) or not exists (
    select 1 from family_links where family_id = p_family and org_id = p_from_org and status = 'active' and kind = 'ongoing') then
    raise exception 'not your family';
  end if;
  perform assert_code_tries();
  select id, name, coalesce(brand_name, name) display into src from organizations where id = p_from_org;
  select id, coalesce(brand_name, name) display, kind into dst from organizations where connect_code in (upper(trim(p_to_code)), regexp_replace(upper(coalesce(p_to_code, '')), '[^A-Z0-9]', '', 'g'));
  if dst.id is null then raise exception 'invalid connect code'; end if;
  if dst.id = p_from_org then raise exception 'cannot hand off to yourself'; end if;
  if exists (select 1 from care_handoffs where family_id = p_family and to_org = dst.id and status = 'pending') then raise exception 'already pending'; end if;
  begin
    insert into care_handoffs(family_id, from_org, to_org, from_org_name, to_org_name, to_org_kind, created_by_staff, note, include_history, include_notes, end_my_care)
    values (p_family, p_from_org, dst.id, src.display, dst.display, dst.kind, my_staff_id(p_from_org), left(trim(coalesce(p_note, '')), 4000),
            coalesce(p_history, true), coalesce(p_notes, false) and coalesce(p_history, true), coalesce(p_end, false))
    returning id into hid;
  exception when unique_violation then
    raise exception 'already pending';
  end;
  perform call_edge('notify', jsonb_build_object('event', 'handoff_request', 'id', hid, 'internal', true));
  return hid;
end $$;
revoke all on function public.create_handoff(uuid, uuid, text, text, boolean, boolean, boolean) from public, anon;
grant execute on function public.create_handoff(uuid, uuid, text, text, boolean, boolean, boolean) to authenticated;

-- 5) The lookup also says whether the practice is full (the app can say so before a family is made, instead of at
--    Connect). A new last column: older apps read id, name, kind and paid by name and ignore it. It counts a miss (3),
--    so it is plpgsql and volatile now; a miss in a read-only transaction just isn't counted.
drop function if exists public.preview_org(text);
create function public.preview_org(p_code text)
returns table(id uuid, name text, kind text, paid boolean, at_capacity boolean) language plpgsql volatile security definer set search_path = public as $$
begin
  perform assert_code_tries();
  return query
    select o.id, coalesce(nullif(trim(o.brand_name), ''), o.name), o.kind, org_plan_active(o.id), org_at_capacity(o.id)
      from organizations o where o.connect_code in (upper(trim(p_code)), regexp_replace(upper(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g'));
  if not found then
    begin
      perform note_code_miss();
    exception when read_only_sql_transaction then
      null;
    end;
  end if;
end $$;
revoke all on function public.preview_org(text) from public, anon;
grant execute on function public.preview_org(text) to authenticated, service_role;
