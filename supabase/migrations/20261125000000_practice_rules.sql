-- Practice rules (Matt, November 20):
--   * A practice whose plan lapses has 3 days to renew: everything keeps working through them (its families keep Family
--     Plus, the licence, the directory and its AI). After that its families are asked to find a new professional or
--     subscribe to Family Plus themselves (the app says so).
--   * A practice at its plan's family limit can't take new families: its listings drop out of the directory (referrals
--     paused) until a slot opens or it upgrades, an accept is refused with "upgrade", and the owner is told once.
--   * Once a listing is approved, its professional changes it without a new approval; FamilyBridge's admins get an email.
--   * The family members who use the app (not only the person in recovery) see the reports made about their family.
--   * Someone can block a reviewer: that person's reviews no longer show to them (App Store rule for user content).
--   * The directory entry shows only once at least one professional is listed.

/* ---------- 3 days to renew ---------- */
create or replace function public.org_plan_active(oid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from organizations where id = oid and plan <> 'none' and plan_until + interval '3 days' > now());
$$;

create or replace function public.org_family_limit(oid uuid)
returns integer language sql stable security definer set search_path = public as $$
  select case when o.plan <> 'none' and o.plan_until + interval '3 days' > now() then
           case o.plan when 'solo' then 15 when 'practice' then 50 else null end
         else 3 end
  from organizations o where o.id = oid;
$$;

-- Family Plus from a practice lasts through its 3 days to renew (and, as before, 14 days after care ends).
create or replace function public.family_sponsor(fid uuid)
returns table (org_id uuid, org_name text, until timestamptz) language sql stable security definer set search_path = public as $$
  select o.id, coalesce(o.brand_name, o.name),
         case when l.kind = 'ongoing' and l.status = 'active' then o.plan_until + interval '3 days'
              else least(o.plan_until + interval '3 days', case when l.kind = 'ongoing' then l.revoked_at else l.care_ended_at end + interval '14 days') end
  from family_links l join organizations o on o.id = l.org_id
  where l.family_id = fid and o.plan <> 'none' and o.plan_until + interval '3 days' > now()
    and ((l.kind = 'ongoing' and (l.status = 'active' or (l.status = 'revoked' and l.revoked_at > now() - interval '14 days')))
         or (l.kind = 'crisis' and l.care_ended_at > now() - interval '14 days'))
  order by (l.kind = 'ongoing' and l.status = 'active') desc, 3 desc
  limit 1;
$$;

/* ---------- Full practices ---------- */
create or replace function public.org_at_capacity(oid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(org_family_count(oid) >= org_family_limit(oid), false)
$$;
revoke all on function public.org_at_capacity(uuid) from public, anon;
grant execute on function public.org_at_capacity(uuid) to authenticated, service_role;

create or replace function public.listing_live(l public.pro_listings)
returns boolean language sql stable security definer set search_path = public as $$
  select l.status = 'approved' and org_plan_active(l.org_id) and org_can_list(l.org_id) and not org_at_capacity(l.org_id)
     and exists (select 1 from org_staff s where s.id = l.staff_id and s.org_id = l.org_id and s.status = 'active' and s.user_id is not null)
$$;

-- Accepting a family the practice has no room for is refused, with the way forward.
create or replace function public.answer_directory_request(p_request uuid, p_accept boolean, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare r directory_requests;
begin
  select * into r from directory_requests where id = p_request for update;
  if r.id is null or not (is_my_staff_id(r.staff_id) or is_org_owner(r.org_id)) then raise exception 'not your request to answer'; end if;
  if r.status <> 'sent' then raise exception 'this request was already answered or withdrawn'; end if;
  if p_accept and org_at_capacity(r.org_id) then
    raise exception 'your practice is at its plan''s family limit; upgrade to accept more families';
  end if;
  if chat_is_abusive(coalesce(p_note, '')) then raise exception 'blocked by the family respect filter'; end if;
  update directory_requests set status = case when p_accept then 'accepted' else 'declined' end, answered_at = now(),
         answer_note = nullif(left(btrim(coalesce(p_note, '')), 500), ''),
         connect_code = case when p_accept then (select connect_code from organizations where id = r.org_id) end
   where id = p_request;
  perform call_edge('notify', jsonb_build_object('event', 'directory_answer', 'id', p_request, 'internal', true));
end $$;
revoke all on function public.answer_directory_request(uuid, boolean, text) from public, anon;
grant execute on function public.answer_directory_request(uuid, boolean, text) to authenticated;

-- The owner hears once when the practice fills up (again only after it had room since).
alter table public.organizations add column if not exists full_notified_at timestamptz;
create or replace function public.note_practice_full()
returns trigger language plpgsql security definer set search_path = public as $$
declare o uuid := coalesce(new.org_id, old.org_id); is_full boolean;
begin
  is_full := org_at_capacity(o);
  if is_full and (select full_notified_at from organizations where id = o) is null then
    update organizations set full_notified_at = now() where id = o;
    if org_plan_active(o) and exists (select 1 from pro_listings where org_id = o and status in ('approved', 'paused')) then
      perform call_edge('notify', jsonb_build_object('event', 'practice_full', 'id', o, 'internal', true));
    end if;
  elsif not is_full then
    update organizations set full_notified_at = null where id = o and full_notified_at is not null;
  end if;
  return null;
end $$;
revoke all on function public.note_practice_full() from public, anon, authenticated;
drop trigger if exists note_practice_full on public.family_links;
create trigger note_practice_full after insert or delete or update of status, org_id on public.family_links
  for each row execute function public.note_practice_full();

/* ---------- Approved listings change without a new approval (the admins hear) ---------- */
create or replace function public.save_my_listing(
  p_roles text[], p_credentials text, p_license_number text, p_licensed_states text[], p_serves_states text[],
  p_telehealth boolean, p_in_person boolean, p_city text, p_languages text[], p_insurance boolean, p_fee_note text,
  p_bio text, p_no_kickbacks boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare s org_staff; lid uuid; was text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select * into s from org_staff where user_id = auth.uid() and status = 'active' order by created_at limit 1;
  if s.id is null then raise exception 'not on a practice team'; end if;
  if not org_plan_active(s.org_id) then raise exception 'directory listings are part of paid plans'; end if;
  if not org_can_list(s.org_id) then raise exception 'treatment programs are not listed in the directory'; end if;
  if p_no_kickbacks is not true then raise exception 'listing requires confirming no payment from treatment programs for placements'; end if;
  if chat_is_abusive(coalesce(p_bio, '') || ' ' || coalesce(p_fee_note, '')) then raise exception 'blocked by the family respect filter'; end if;
  select status into was from pro_listings where staff_id = s.id;
  insert into pro_listings (staff_id, org_id, roles, credentials, license_number, licensed_states, serves_states, telehealth, in_person,
                            city, languages, insurance, fee_note, bio, no_kickbacks_at, status, review_note, reviewed_at, reviewed_by)
  values (s.id, s.org_id, coalesce(p_roles, '{}'), left(btrim(coalesce(p_credentials, '')), 200), nullif(left(btrim(coalesce(p_license_number, '')), 60), ''),
          coalesce(p_licensed_states, '{}'), coalesce(p_serves_states, '{}'), coalesce(p_telehealth, true), coalesce(p_in_person, false),
          nullif(left(btrim(coalesce(p_city, '')), 80), ''), coalesce(p_languages, '{en}'), coalesce(p_insurance, false),
          nullif(left(btrim(coalesce(p_fee_note, '')), 200), ''), left(btrim(coalesce(p_bio, '')), 1200), now(), 'pending', null, null, null)
  on conflict (staff_id) do update set
    org_id = excluded.org_id, roles = excluded.roles, credentials = excluded.credentials, license_number = excluded.license_number,
    licensed_states = excluded.licensed_states, serves_states = excluded.serves_states, telehealth = excluded.telehealth,
    in_person = excluded.in_person, city = excluded.city, languages = excluded.languages, insurance = excluded.insurance,
    fee_note = excluded.fee_note, bio = excluded.bio, no_kickbacks_at = now(),
    -- Approved (or paused) once: it stays so. Pending or turned down: back for review.
    status = case when pro_listings.status in ('approved', 'paused') then pro_listings.status else 'pending' end,
    review_note = case when pro_listings.status in ('approved', 'paused') then pro_listings.review_note end,
    reviewed_at = case when pro_listings.status in ('approved', 'paused') then pro_listings.reviewed_at end,
    reviewed_by = case when pro_listings.status in ('approved', 'paused') then pro_listings.reviewed_by end,
    updated_at = now()
  returning id into lid;
  perform call_edge('notify', jsonb_build_object('event', case when was in ('approved', 'paused') then 'listing_changed' else 'listing_pending' end, 'id', lid, 'internal', true));
  return lid;
end $$;
revoke all on function public.save_my_listing(text[], text, text, text[], text[], boolean, boolean, text, text[], boolean, text, text, boolean) from public, anon;
grant execute on function public.save_my_listing(text[], text, text, text[], text[], boolean, boolean, text, text[], boolean, text, text, boolean) to authenticated;

/* ---------- Reports: the family's app users see them ---------- */
drop policy if exists report_log_read on public.report_log;
create policy report_log_read on public.report_log for select to authenticated using (
  public.is_family_member(family_id) or public.is_org_staff(org_id));

/* ---------- Blocking a reviewer ---------- */
create table if not exists public.review_blocks (
  user_id uuid not null references auth.users(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, member_id)
);
alter table public.review_blocks enable row level security;
revoke all on public.review_blocks from anon, authenticated;
grant all on public.review_blocks to service_role;

-- Block whoever wrote this review: their reviews no longer show to the caller (they never learn who it was).
create or replace function public.block_review_author(p_review uuid)
returns void language plpgsql security definer set search_path = public as $$
declare m uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select member_id into m from pro_reviews where id = p_review;
  if m is null then raise exception 'no such review'; end if;
  insert into review_blocks (user_id, member_id) values (auth.uid(), m) on conflict do nothing;
end $$;
revoke all on function public.block_review_author(uuid) from public, anon;
grant execute on function public.block_review_author(uuid) to authenticated;

create or replace function public.unblock_review_authors()
returns void language sql security definer set search_path = public as $$
  delete from review_blocks where user_id = auth.uid()
$$;
revoke all on function public.unblock_review_authors() from public, anon;
grant execute on function public.unblock_review_authors() to authenticated;

create or replace function public.directory_reviews(p_staff uuid)
returns table (id uuid, rating int, body text, display_name text, state text, created_at timestamptz, reply text, replied_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, r.rating, r.body, r.display_name, r.state, r.created_at, r.reply, r.replied_at
    from pro_reviews r join pro_listings l on l.staff_id = r.staff_id
   where r.staff_id = p_staff and not r.hidden and listing_live(l) and auth.uid() is not null
     and not exists (select 1 from review_blocks b where b.user_id = auth.uid() and b.member_id = r.member_id)
   order by r.created_at desc limit 50
$$;

/* ---------- Whether anyone is listed yet ---------- */
create or replace function public.directory_has_listings()
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from pro_listings l where listing_live(l))
$$;
revoke all on function public.directory_has_listings() from public, anon;
grant execute on function public.directory_has_listings() to authenticated;
