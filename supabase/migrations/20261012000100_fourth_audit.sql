-- Fourth audit (2026-09-29).

-- 1) A family started by the person in recovery could never admit anyone: the third audit kept them out of the
--    "no parent/partner account" fallback, and approve_member needs an approver. They now stand in while they're the
--    family's only account; once another adult with an account is in, that person (or a parent/partner) decides.
create or replace function public.is_family_approver(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from family_members me where me.family_id = fid and me.user_id = auth.uid() and me.status = 'active'
                 and (me.role in ('parent', 'spouse', 'grandparent')
                      or (not exists (select 1 from family_members a where a.family_id = fid and a.status = 'active'
                                      and a.user_id is not null and a.role in ('parent', 'spouse', 'grandparent'))
                          and (me.role <> 'recovery'
                               or not exists (select 1 from family_members o where o.family_id = fid and o.status = 'active'
                                              and o.user_id is not null and o.id <> me.id)))));
$$;

-- 2) A retry after a lost response (or a second tap) created a second family / practice. One per account; the app
--    reloads the account when it sees these errors.
create or replace function public.create_family(p_name text, p_member_name text, p_role text, p_relation text)
returns uuid language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  perform pg_advisory_xact_lock(hashtext('create_family:' || auth.uid()::text));
  if exists (select 1 from family_members where user_id = auth.uid()) then raise exception 'already a member of a family'; end if;
  insert into families(name) values (p_name) returning id into fid;
  insert into family_members(family_id, user_id, name, role, relation) values (fid, auth.uid(), p_member_name, p_role, p_relation);
  return fid;
end $$;

create or replace function public.create_org(p_name text, p_kind text, p_staff_name text, p_title text)
returns uuid language plpgsql security definer set search_path = public as $$
declare oid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  perform pg_advisory_xact_lock(hashtext('create_org:' || auth.uid()::text));
  if exists (select 1 from org_staff where user_id = auth.uid()) then raise exception 'already on a practice team'; end if;
  insert into organizations(name, kind) values (p_name, p_kind) returning id into oid;
  insert into org_staff(org_id, user_id, name, title, role, status) values (oid, auth.uid(), p_staff_name, p_title, 'owner', 'active');
  return oid;
end $$;

-- 3) Family Plus follows the subscriber: someone who subscribed and then joined (or moved to) another family brings
--    Plus with them, without waiting for the next App Store event to rewrite family_subscriptions.
create or replace function public.family_is_premium(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from family_subscriptions where family_id = fid and active_until > now())
      or exists (select 1 from plus_subscribers p join family_members m on m.user_id = p.user_id
                 where m.family_id = fid and m.status = 'active' and p.active_until > now())
      or exists (select 1 from family_sponsor(fid));
$$;

create or replace function public.family_plan_status(p_family uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s record; own timestamptz;
begin
  if my_member_id(p_family) is null then return null; end if;
  select max(x.until) into own from (
    select active_until as until from family_subscriptions where family_id = p_family and active_until > now()
    union all
    select p.active_until from plus_subscribers p join family_members m on m.user_id = p.user_id
     where m.family_id = p_family and m.status = 'active' and p.active_until > now()
  ) x;
  select * into s from family_sponsor(p_family);
  return jsonb_build_object('own_until', own, 'sponsor_org', s.org_name, 'sponsor_org_id', s.org_id, 'sponsor_until', s.until);
end $$;

-- 4) Someone waiting for approval could read the whole families row (invite code, money rules, relapse plan).
--    They only need the family's name for the "waiting for approval" screen.
drop policy if exists families_read_pending on public.families;
create or replace function public.my_pending_family()
returns table (family_id uuid, family_name text) language sql stable security definer set search_path = public as $$
  select f.id, f.name from family_members m join families f on f.id = m.family_id
   where m.user_id = auth.uid() and m.status = 'pending'
   order by m.created_at limit 1;
$$;
revoke all on function public.my_pending_family() from public, anon;
grant execute on function public.my_pending_family() to authenticated;

-- 5) Professionals read the whole families row (invite code, money rules, relapse plan) whatever the family shared.
--    They now get the basics, plus the relapse plan only with "plan" and the money rules only with "money".
drop policy if exists pro_read on public.families;
create or replace function public.pro_family(fid uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', f.id, 'name', f.name, 'recovery_start_day', f.recovery_start_day,
                            'next_family_meeting', f.next_family_meeting, 'insights_enabled', f.insights_enabled)
         || case when pro_can_view(f.id, 'plan') then jsonb_build_object('relapse_plan', f.relapse_plan) else '{}'::jsonb end
         || case when pro_can_view(f.id, 'money') then jsonb_build_object('finance_rules', f.finance_rules) else '{}'::jsonb end
    from families f where f.id = fid and pro_can_view(fid, null);
$$;
revoke all on function public.pro_family(uuid) from public, anon;
grant execute on function public.pro_family(uuid) to authenticated;

-- 6) Anyone who could see a practice (connected families, pending staff) could read its staff code and join its team.
--    The staff code is now the owner's alone; every other column stays readable under org_read.
--    NOTE: a column added to organizations later must be granted here too, or '*'-free selects of it will fail.
revoke select on public.organizations from public, anon, authenticated;
grant select (id, name, kind, connect_code, created_at, is_crisis_line, brand_name, brand_logo_path, brand_primary,
              brand_accent, white_label_until, plan, plan_until, billing_period) on public.organizations to authenticated;
grant all on public.organizations to service_role;
create or replace function public.org_staff_code(oid uuid)
returns text language sql stable security definer set search_path = public as $$
  select staff_code from organizations where id = oid and is_org_owner(oid);
$$;
revoke all on function public.org_staff_code(uuid) from public, anon;
grant execute on function public.org_staff_code(uuid) to authenticated;

-- 7) Inherited care history is for a practice that's working with the family now: an ongoing link that hasn't expired
--    (a 24-hour SOS session with the same practice doesn't open the family's earlier history).
create or replace function public.can_read_history(fid uuid, source uuid, notes boolean)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from care_history_access a
    where a.family_id = fid and a.source_org = source and (not notes or a.include_notes)
      and is_org_staff(a.org_id)
      and exists (select 1 from family_links l where l.family_id = fid and l.org_id = a.org_id and l.status = 'active'
                  and l.kind = 'ongoing' and (l.expires_at is null or l.expires_at > now())));
$$;

-- 8) Per-person records: anyone in the family could rewrite or delete anyone's check-in, boundary, meeting or win.
-- Check-ins are yours (or a no-account member's, logged for them).
drop policy if exists family_rw on public.check_ins;
drop policy if exists checkins_read on public.check_ins;
drop policy if exists checkins_insert on public.check_ins;
drop policy if exists checkins_update on public.check_ins;
drop policy if exists checkins_delete on public.check_ins;
create policy checkins_read on public.check_ins for select using (public.is_family_member(family_id));
create policy checkins_insert on public.check_ins for insert
  with check (public.is_family_member(family_id) and public.can_act_for(member_id));
create policy checkins_update on public.check_ins for update
  using (public.can_act_for(member_id)) with check (public.is_family_member(family_id) and public.can_act_for(member_id));
create policy checkins_delete on public.check_ins for delete using (public.can_act_for(member_id));

-- Meetings and wins: anyone in the family can log (e.g. for a child without an account); removing one is up to that
-- person (or whoever acts for them) or a parent/partner.
do $$
declare t text;
begin
  foreach t in array array['meeting_logs', 'wins'] loop
    execute format('drop policy if exists family_rw on public.%I', t);
    execute format('drop policy if exists family_read on public.%I', t);
    execute format('drop policy if exists family_insert on public.%I', t);
    execute format('drop policy if exists family_update on public.%I', t);
    execute format('drop policy if exists owner_delete on public.%I', t);
    execute format('create policy family_read on public.%I for select using (public.is_family_member(family_id))', t);
    execute format('create policy family_insert on public.%I for insert with check (public.is_family_member(family_id))', t);
    execute format('create policy family_update on public.%I for update using (public.is_family_member(family_id)) with check (public.is_family_member(family_id))', t);
    execute format('create policy owner_delete on public.%I for delete using (public.is_family_member(family_id) and (public.can_act_for(member_id) or public.is_family_approver(family_id)))', t);
  end loop;
end $$;

-- Boundaries: everyone answers and logs; the wording belongs to whoever proposed it.
drop policy if exists family_rw on public.boundaries;
drop policy if exists boundaries_read on public.boundaries;
drop policy if exists boundaries_insert on public.boundaries;
drop policy if exists boundaries_update on public.boundaries;
drop policy if exists boundaries_delete on public.boundaries;
create policy boundaries_read on public.boundaries for select using (public.is_family_member(family_id));
create policy boundaries_insert on public.boundaries for insert
  with check (public.is_family_member(family_id) and public.can_act_for(owner_id));
create policy boundaries_update on public.boundaries for update
  using (public.is_family_member(family_id)) with check (public.is_family_member(family_id));
create policy boundaries_delete on public.boundaries for delete
  using (public.is_family_member(family_id) and (public.can_act_for(owner_id) or public.is_family_approver(family_id)));

create or replace function public.protect_boundary()
returns trigger language plpgsql set search_path = public as $$  -- runs as the caller, so it can tell app writes apart
declare me uuid;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if new.owner_id is distinct from old.owner_id or new.category is distinct from old.category
     or new.if_text is distinct from old.if_text or new.then_text is distinct from old.then_text then
    if not (can_act_for(old.owner_id) and can_act_for(new.owner_id)) then
      raise exception 'only the person who proposed a boundary can change it';
    end if;
  end if;
  -- New wording is a new agreement: everyone else answers again.
  if new.if_text is distinct from old.if_text or new.then_text is distinct from old.then_text then
    me := my_member_id(old.family_id);
    new.agreements := case when me is not null and new.agreements ? me::text
                           then jsonb_build_object(me::text, new.agreements -> me::text) else '{}'::jsonb end;
  end if;
  return new;
end $$;
-- Triggers fire in name order: this runs after merge_boundary_agreements, so the reset isn't merged back.
drop trigger if exists protect_boundary on public.boundaries;
create trigger protect_boundary before update on public.boundaries for each row execute function public.protect_boundary();

-- 9) Internal plan/capacity helpers are only called by other database functions and the service role — not the app.
do $$
declare f text;
begin
  foreach f in array array['family_sponsor(uuid)', 'org_plan_active(uuid)', 'org_family_limit(uuid)', 'org_family_count(uuid)',
    'assert_org_capacity(uuid,uuid)', 'family_is_premium(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- 10) app_config was readable by anyone, including signed-out visitors (and the crisis report email address).
--     The app only reads crisis_requires_plus (through crisis_line_status); the admin and crisis functions use the service role.
drop policy if exists config_read on public.app_config;
create policy config_read on public.app_config for select to authenticated using (key = 'crisis_requires_plus');
