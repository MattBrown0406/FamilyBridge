-- Final security audit, server side (November 28):
--   1. Lab kit squatting. Any active member could register any kit code, as many as they liked (the auditor registered
--      SK-000001..SK-005000), and the first family to register a code owns its result (lab-results files it there).
--      Now: one well-formed code per call, at most 5 open (not yet resulted or rejected) kits per family, at most 5
--      registrations per account per 24 hours (counted in lab_kit_registrations, so deleting a kit doesn't give the
--      registration back), and the same refusal ("kit not accepted") whether the code is taken or not valid, so codes
--      can't be told apart by the answer.
--      TODO (Matt's partner-lab decision): this only limits squatting. The real fix is proof that the family holds the
--      kit: a secret printed inside the kit (checked here), or the lab confirming the order before a result is filed.
--   2. AI cost loops. Live Coaching gave a use back whenever the model answered emptily or hit max_tokens, and Practice
--      gave its turn (and a failed debrief) back the same way, so a client could loop calls that cost a model run and
--      never reach a limit. The functions now give a use back only when the model was never reached. On top of that,
--      every attempt is counted per account per day in ai_attempts (never given back): Live Coaching stops at 400 a
--      day (150 cues + 100 help/debrief are the usual limits), Practice at 160 model calls a day (10 practices of 12
--      turns and a debrief are 130), and a Practice debrief is asked of the model at most 3 times a session.
--   3. Push spam. Some notify events (win, boundary_proposed, finance_request, finance_vote, pact_updated,
--      trust_earned, came_home, appointment_missed, ask, pause, moment) could be sent again with the same id without
--      end. Each is now claimed once per (event, row) in push_claims (a pact once per version, an ask once per answer,
--      a vote once per outcome, a homecoming once per day home) and the claim is put back if no push was accepted, as
--      location requests and claim_receipt_push already do.
--   4. my_family_linked_to ignored the link's status: after disconnecting, a family still read the practice's staff list
--      and intake. It now means a live link (active, not expired), as pro_linked does. The practice row itself (name,
--      kind, branding) stays readable to a family that was ever linked, through my_family_had_link_to, because the
--      family's care journey, past messages and reports name the practices they worked with.
-- Safe to run again.

/* ---------- 1. Lab kits ---------- */

-- Every successful registration, kept when the kit is deleted (so register, delete, register again is still counted).
create table if not exists public.lab_kit_registrations (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  at timestamptz not null default now()
);
create index if not exists lab_kit_registrations_user_at on public.lab_kit_registrations (user_id, at);
create index if not exists lab_kit_registrations_family on public.lab_kit_registrations (family_id);
alter table public.lab_kit_registrations enable row level security;
revoke all on public.lab_kit_registrations from public, anon, authenticated;
grant all on public.lab_kit_registrations to service_role;

-- As in 20261101000000 (59r), plus the limits above. The retry of the family's own registration (same family, member,
-- lab and code) still returns the existing kit, and is checked before the limits so a lost answer never counts twice.
create or replace function public.register_lab_kit(p_family uuid, p_member uuid, p_lab uuid, p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  kid uuid;
  me uuid := my_member_id(p_family);
  code text := upper(btrim(coalesce(p_code, '')));
  open_kits int;
  today int;
begin
  if me is null then raise exception 'not a member of this family'; end if;
  if not exists (select 1 from family_members where id = p_member and family_id = p_family and status = 'active'
                 and left_at is null) then raise exception 'unknown member'; end if;
  if not exists (select 1 from lab_partners where id = p_lab and active) then raise exception 'lab not available'; end if;
  -- One code, exactly as printed: no lists, ranges or patterns (anything but letters, digits and dashes is refused).
  if code !~ '^[A-Z0-9-]{4,40}$' then raise exception 'kit not accepted'; end if;
  select k.id into kid from lab_kits k
   where k.lab_id = p_lab and k.kit_code = code and k.family_id = p_family and k.member_id = p_member;
  if kid is not null then return kid; end if;
  -- Serialised per family and per account, so parallel calls can't all pass the counts below.
  perform pg_advisory_xact_lock(hashtextextended('register_lab_kit:family:' || p_family::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('register_lab_kit:user:' || auth.uid()::text, 0));
  select count(*) into open_kits from lab_kits where family_id = p_family and status in ('registered', 'collected', 'received');
  if open_kits >= 5 then raise exception 'kit_limit_open' using hint = 'At most 5 kits waiting for a result per family.'; end if;
  select count(*) into today from lab_kit_registrations where user_id = auth.uid() and at > now() - interval '24 hours';
  if today >= 5 then raise exception 'kit_limit_daily' using hint = 'At most 5 kits registered a day.'; end if;
  begin
    insert into lab_kits(family_id, member_id, lab_id, kit_code, registered_by)
    values (p_family, p_member, p_lab, code, me)
    returning id into kid;
  exception when unique_violation then
    -- Registered by another family (or for another member here): the same answer as a code that isn't valid.
    raise exception 'kit not accepted';
  end;
  insert into lab_kit_registrations(user_id, family_id) values (auth.uid(), p_family);
  return kid;
end $$;
revoke all on function public.register_lab_kit(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.register_lab_kit(uuid, uuid, uuid, text) to authenticated;

/* ---------- 2. AI attempts ---------- */

-- Every AI attempt, per account, kind and day. Never given back: a ceiling on attempts, under the usual limits.
create table if not exists public.ai_attempts (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('live_coach', 'rehearse')),
  day date not null default current_date,
  count int not null default 0,
  primary key (user_id, kind, day)
);
alter table public.ai_attempts enable row level security;
revoke all on public.ai_attempts from public, anon, authenticated;
grant all on public.ai_attempts to service_role;

create or replace function public.ai_attempt_limit(p_kind text)
returns int language sql immutable set search_path = public as $$
  select case p_kind when 'live_coach' then 400 when 'rehearse' then 160 else 0 end;
$$;

-- Counts one attempt and says whether it is within the day's ceiling. Server-side only (bump_live_usage and the
-- rehearse function, as the service role).
create or replace function public.bump_ai_attempt(p_user uuid, p_kind text)
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if p_user is null or ai_attempt_limit(p_kind) = 0 then return false; end if;
  insert into ai_attempts(user_id, kind, day, count) values (p_user, p_kind, current_date, 1)
  on conflict (user_id, kind, day) do update set count = ai_attempts.count + 1
  returning count into n;
  return n <= ai_attempt_limit(p_kind);
end $$;
revoke all on function public.bump_ai_attempt(uuid, text) from public, anon, authenticated;
grant execute on function public.bump_ai_attempt(uuid, text) to service_role;
revoke all on function public.ai_attempt_limit(text) from public, anon, authenticated;
grant execute on function public.ai_attempt_limit(text) to service_role;

-- Practice: model calls made for a session's debrief. A debrief the model ran but couldn't finish (cut off, refused, not
-- JSON) was asked again without end; the rehearse function now stops at 3 (a call that never reached the model is
-- given back).
alter table public.rehearsal_sessions add column if not exists debrief_tries int not null default 0 check (debrief_tries >= 0);

-- As in 20261102000000 (section 12), plus the attempt ceiling, checked first (an attempt past it counts nothing else).
create or replace function public.bump_live_usage(p_kind text default 'cue')
returns boolean language plpgsql security definer set search_path = public as $$
declare n int; cue boolean := coalesce(p_kind, 'cue') = 'cue';
begin
  if auth.uid() is null or not exists (select 1 from family_members where user_id = auth.uid() and status = 'active') then return false; end if;
  if not bump_ai_attempt(auth.uid(), 'live_coach') then return false; end if;
  insert into live_coach_usage(user_id, day, count, other_count) values (auth.uid(), current_date, case when cue then 1 else 0 end, case when cue then 0 else 1 end)
  on conflict (user_id, day) do update set count = live_coach_usage.count + case when cue then 1 else 0 end,
                                           other_count = live_coach_usage.other_count + case when cue then 0 else 1 end
  returning case when cue then count else other_count end into n;
  return n <= case when cue then 150 else 100 end;
end $$;
revoke all on function public.bump_live_usage(text) from public, anon;
grant execute on function public.bump_live_usage(text) to authenticated;

/* ---------- 3. Push claims ---------- */

-- One push per (event, row): the key is the row's id, plus what makes a second push legitimate (a pact's version, an
-- ask's answer, a vote's outcome, a homecoming's day). Written only by notify (service role).
create table if not exists public.push_claims (
  event text not null,
  row_key text not null check (char_length(row_key) <= 200),
  claimed_at timestamptz not null default now(),
  primary key (event, row_key)
);
alter table public.push_claims enable row level security;
revoke all on public.push_claims from public, anon, authenticated;
grant all on public.push_claims to service_role;

-- True for the first claim of this (event, key) only.
create or replace function public.claim_push(p_event text, p_key text)
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into push_claims(event, row_key) values (p_event, p_key) on conflict do nothing;
  get diagnostics n = row_count;
  return n > 0;
end $$;
-- Puts a claim back (no push was accepted), so a later call can still announce it.
create or replace function public.release_push_claim(p_event text, p_key text)
returns void language sql security definer set search_path = public as $$
  delete from push_claims where event = p_event and row_key = p_key;
$$;
revoke all on function public.claim_push(text, text) from public, anon, authenticated;
grant execute on function public.claim_push(text, text) to service_role;
revoke all on function public.release_push_claim(text, text) from public, anon, authenticated;
grant execute on function public.release_push_claim(text, text) to service_role;

/* ---------- 4. A family's practices: live links, and past ones for history ---------- */

-- A live link: active and not expired (as pro_linked). Staff list and intake template go by this.
create or replace function public.my_family_linked_to(oid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_members m join family_links l on l.family_id = m.family_id and l.org_id = oid
    where m.user_id = auth.uid() and m.status = 'active'
      and l.status = 'active' and (l.expires_at is null or l.expires_at > now())
  );
$$;
revoke all on function public.my_family_linked_to(uuid) from public, anon;
grant execute on function public.my_family_linked_to(uuid) to authenticated;

-- Any link, ended ones included (the old my_family_linked_to): only for the practice row, which the family's care
-- journey, past messages and reports name.
create or replace function public.my_family_had_link_to(oid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_members m join family_links l on l.family_id = m.family_id and l.org_id = oid
    where m.user_id = auth.uid() and m.status = 'active'
  );
$$;
revoke all on function public.my_family_had_link_to(uuid) from public, anon;
grant execute on function public.my_family_had_link_to(uuid) to authenticated;

-- As in 20261126000000, with the family branch on my_family_had_link_to (unchanged rows).
drop policy if exists org_read on public.organizations;
create policy org_read on public.organizations for select to authenticated using (
  public.is_org_staff(id)
  or public.my_family_had_link_to(id)
  or exists (select 1 from public.org_staff s where s.org_id = organizations.id and s.user_id = auth.uid())
  or public.is_app_admin());

-- staff_read (20261126000000) and intake_templates_read (20261124000000) keep their text and now see the live-link
-- my_family_linked_to above: a family that disconnected no longer reads the practice's staff or intake.
