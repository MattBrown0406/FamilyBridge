-- "Find a professional" (Matt, November 20): a directory of professionals at paying practices, found through a short
-- questionnaire, with reviews from the families they work with.
--   * Who is listed: interventionists, family coaches (most interventionists are both), therapists, and drug and alcohol
--     counselors (LCDC or CADC, by the state's credential). Never treatment programs, detox or sober living.
--   * A family whose loved one is in treatment or early recovery is never referred to other treatment: it is shown
--     help for the family (family coaches and therapists) only.
--   * Each professional has their own listing (credentials and state licenses are a person's). Someone with a
--     state-regulated credential (a therapist's license, LCDC, CADC) is shown only to families in the states they are
--     licensed in.
--   * Listing requires confirming no payment from any treatment program for placements, and FamilyBridge's admin
--     approves each listing (checking the license with the state board) before families see it. Any change goes back
--     for approval.
--   * Only paying practices are listed; a practice whose plan lapses drops out until it pays again.
--   * Reviews: family helpers (not the person in recovery), once connected two weeks or once care has ended, about a
--     professional who actually worked with them (their responsible person, a session, or a message). One per person per
--     professional, editable. Shown with a first name and state; an average only from 3 reviews.

create or replace function public.us_states()
returns text[] language sql immutable as $$
  select array['AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA',
               'MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX',
               'UT','VT','VA','WA','WV','WI','WY','PR']
$$;

/* ---------- Listings ---------- */
create table if not exists public.pro_listings (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null unique references public.org_staff(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  roles text[] not null check (cardinality(roles) between 1 and 4 and roles <@ array['interventionist', 'family_coach', 'therapist', 'counselor']),
  credentials text not null default '' check (char_length(credentials) <= 200),
  license_number text check (license_number is null or char_length(license_number) <= 60),
  licensed_states text[] not null default '{}' check (licensed_states <@ public.us_states()),
  serves_states text[] not null default '{}' check (serves_states <@ public.us_states()),
  telehealth boolean not null default true,
  in_person boolean not null default false,
  city text check (city is null or char_length(city) <= 80),
  languages text[] not null default '{en}' check (cardinality(languages) >= 1 and languages <@ array['en', 'es']),
  insurance boolean not null default false,
  fee_note text check (fee_note is null or char_length(fee_note) <= 200),
  bio text not null default '' check (char_length(bio) <= 1200),
  no_kickbacks_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'paused')),
  review_note text check (review_note is null or char_length(review_note) <= 500),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- A state-regulated credential needs its number and the states it's valid in.
  check (not (roles && array['therapist', 'counselor']) or (btrim(coalesce(license_number, '')) <> '' and cardinality(licensed_states) > 0)),
  -- Somewhere to be found: by video, or in person in at least one state.
  check (telehealth or (in_person and cardinality(serves_states) + cardinality(licensed_states) > 0))
);
create index if not exists pro_listings_org on public.pro_listings (org_id);
alter table public.pro_listings enable row level security;
drop policy if exists listings_read on public.pro_listings;
-- The professional, their practice's owner, and the app's admins. Families see listings only through directory_search.
create policy listings_read on public.pro_listings for select to authenticated using (
  public.is_my_staff_id(staff_id) or public.is_org_owner(org_id) or public.is_app_admin());
revoke all on public.pro_listings from anon;
revoke insert, update, delete, truncate on public.pro_listings from authenticated;
grant select on public.pro_listings to authenticated;
grant all on public.pro_listings to service_role;

-- A listing a family may be shown: approved, the person still active with an account, and their practice paying.
-- Practices that can list: never a treatment center, outpatient/IOP program or sober living home.
create or replace function public.org_can_list(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from organizations where id = p_org and kind in ('interventionist', 'therapist', 'coach', 'other'))
$$;
revoke all on function public.org_can_list(uuid) from public, anon, authenticated;

create or replace function public.listing_live(l public.pro_listings)
returns boolean language sql stable security definer set search_path = public as $$
  select l.status = 'approved' and org_plan_active(l.org_id) and org_can_list(l.org_id)
     and exists (select 1 from org_staff s where s.id = l.staff_id and s.org_id = l.org_id and s.status = 'active' and s.user_id is not null)
$$;
revoke all on function public.listing_live(public.pro_listings) from public, anon, authenticated;

-- Whether a listing may be shown to a family in this state: someone with a state-regulated credential only where licensed;
-- otherwise where they serve in person, or anywhere by video.
create or replace function public.listing_serves_state(l public.pro_listings, p_state text)
returns boolean language sql immutable as $$
  select case when l.roles && array['therapist', 'counselor'] then p_state = any(l.licensed_states)
              else l.telehealth or p_state = any(l.serves_states) or p_state = any(l.licensed_states) end
$$;

-- A professional at a paying practice writes their own listing. Every save goes back for approval.
create or replace function public.save_my_listing(
  p_roles text[], p_credentials text, p_license_number text, p_licensed_states text[], p_serves_states text[],
  p_telehealth boolean, p_in_person boolean, p_city text, p_languages text[], p_insurance boolean, p_fee_note text,
  p_bio text, p_no_kickbacks boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare s org_staff; lid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select * into s from org_staff where user_id = auth.uid() and status = 'active' order by created_at limit 1;
  if s.id is null then raise exception 'not on a practice team'; end if;
  if not org_plan_active(s.org_id) then raise exception 'directory listings are part of paid plans'; end if;
  if not org_can_list(s.org_id) then raise exception 'treatment programs are not listed in the directory'; end if;
  if p_no_kickbacks is not true then raise exception 'listing requires confirming no payment from treatment programs for placements'; end if;
  if chat_is_abusive(coalesce(p_bio, '') || ' ' || coalesce(p_fee_note, '')) then raise exception 'blocked by the family respect filter'; end if;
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
    fee_note = excluded.fee_note, bio = excluded.bio, no_kickbacks_at = now(), status = 'pending', review_note = null,
    reviewed_at = null, reviewed_by = null, updated_at = now()
  returning id into lid;
  perform call_edge('notify', jsonb_build_object('event', 'listing_pending', 'id', lid, 'internal', true));
  return lid;
end $$;
revoke all on function public.save_my_listing(text[], text, text, text[], text[], boolean, boolean, text, text[], boolean, text, text, boolean) from public, anon;
grant execute on function public.save_my_listing(text[], text, text, text[], text[], boolean, boolean, text, text[], boolean, text, text, boolean) to authenticated;

-- Hide an approved listing for a while (away, full) and bring it back, without a new approval.
create or replace function public.set_my_listing_paused(p_paused boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  update pro_listings l set status = case when p_paused then 'paused' else 'approved' end
   where l.staff_id in (select id from org_staff where user_id = auth.uid() and status = 'active')
     and l.status = case when p_paused then 'approved' else 'paused' end;
end $$;
revoke all on function public.set_my_listing_paused(boolean) from public, anon;
grant execute on function public.set_my_listing_paused(boolean) to authenticated;

-- The admin approves (after checking the license with the state board) or turns a listing down, with a note.
-- p_seen: the listing's updated_at as the admin read it. A listing changed since then is refused (read it again), so
-- an approval never publishes an edit the admin didn't see.
create or replace function public.review_listing(p_listing uuid, p_approve boolean, p_note text, p_seen timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare cur timestamptz;
begin
  if not is_app_admin() then raise exception 'admins only'; end if;
  select updated_at into cur from pro_listings where id = p_listing for update;
  if cur is null then raise exception 'no such listing'; end if;
  if p_seen is null or cur <> p_seen then raise exception 'this listing changed since you opened it; read it again'; end if;
  update pro_listings set status = case when p_approve then 'approved' else 'rejected' end,
         review_note = nullif(left(btrim(coalesce(p_note, '')), 500), ''), reviewed_at = now(), reviewed_by = auth.uid()
   where id = p_listing;
end $$;
revoke all on function public.review_listing(uuid, boolean, text, timestamptz) from public, anon;
grant execute on function public.review_listing(uuid, boolean, text, timestamptz) to authenticated;

/* ---------- Reviews ---------- */
create table if not exists public.pro_reviews (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.org_staff(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  rating int not null check (rating between 1 and 5),
  body text not null default '' check (char_length(body) <= 1000),
  display_name text not null check (char_length(display_name) between 1 and 40),
  state text check (state is null or state = any(public.us_states())),
  hidden boolean not null default false,
  hidden_note text check (hidden_note is null or char_length(hidden_note) <= 300),
  reply text check (reply is null or char_length(reply) <= 1000),
  replied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (member_id, staff_id)
);
create index if not exists pro_reviews_staff on public.pro_reviews (staff_id);
alter table public.pro_reviews enable row level security;
drop policy if exists reviews_read on public.pro_reviews;
-- The reviewer and the admins. The practice reads its own through my_listing_reviews and everyone else through
-- directory_reviews (never the family's id).
create policy reviews_read on public.pro_reviews for select to authenticated using (
  member_id = public.my_member_id(family_id) or public.is_app_admin());
-- Anyone signed in can report a review or a reply (App Store user content): the admin's list shows reported ones first.
alter table public.pro_reviews add column if not exists reports int not null default 0;
alter table public.pro_reviews add column if not exists last_reported_at timestamptz;
revoke all on public.pro_reviews from anon;
revoke insert, update, delete, truncate on public.pro_reviews from authenticated;
grant select on public.pro_reviews to authenticated;
grant all on public.pro_reviews to service_role;

-- The professionals someone in this family may review now: a helper (not the person in recovery, not a professional the
-- family added as a member), about someone who worked with the family at a practice it has been connected to for two
-- weeks or whose care has ended.
create or replace function public.reviewable_professionals(p_family uuid)
returns table (staff_id uuid, staff_name text, staff_title text, org_id uuid, org_name text, review_id uuid, rating int, body text, state text)
language sql stable security definer set search_path = public as $$
  with me as (
    select m.* from family_members m where m.id = my_member_id(p_family) and m.role not in ('recovery', 'professional')
  ),
  -- Connected two weeks (now, or for two weeks before it ended).
  links as (
    select l.* from family_links l, me
     where l.family_id = p_family and coalesce(l.kind, 'ongoing') = 'ongoing'
       and ((l.status = 'active' and coalesce(l.connected_at, l.created_at) <= now() - interval '14 days')
            or (l.status = 'revoked' and l.revoked_at - coalesce(l.connected_at, l.created_at) >= interval '14 days'))
  )
  -- Someone who actually worked with the family (a session, or a message to it), and never a reviewer who is on that
  -- practice's own staff.
  select s.id, s.name, s.title, o.id, coalesce(nullif(trim(o.brand_name), ''), o.name), r.id, r.rating, r.body, r.state
    from links l
    join org_staff s on s.org_id = l.org_id and s.user_id is not null
    join organizations o on o.id = l.org_id
    left join pro_reviews r on r.staff_id = s.id and r.member_id = (select id from me)
   where not exists (select 1 from org_staff x where x.org_id = l.org_id and x.user_id = auth.uid())
     and (exists (select 1 from care_sessions c where c.family_id = p_family and c.staff_id = s.id and c.status = 'attended')
          or exists (select 1 from care_messages m where m.family_id = p_family and m.sender_staff_id = s.id))
$$;
revoke all on function public.reviewable_professionals(uuid) from public, anon;
grant execute on function public.reviewable_professionals(uuid) to authenticated;

create or replace function public.save_review(p_family uuid, p_staff uuid, p_rating int, p_body text, p_state text)
returns uuid language plpgsql security definer set search_path = public as $$
declare m family_members; s org_staff; rid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from reviewable_professionals(p_family) x where x.staff_id = p_staff) then
    raise exception 'you can review a professional who has worked with your family for two weeks, or whose care has ended';
  end if;
  select * into m from family_members where id = my_member_id(p_family);
  select * into s from org_staff where id = p_staff;
  if p_rating is null or p_rating < 1 or p_rating > 5 then raise exception 'a rating is 1 to 5 stars'; end if;
  if chat_is_abusive(coalesce(p_body, '')) then raise exception 'blocked by the family respect filter'; end if;
  insert into pro_reviews (staff_id, org_id, family_id, member_id, rating, body, display_name, state)
  values (s.id, s.org_id, p_family, m.id, p_rating, left(btrim(coalesce(p_body, '')), 1000),
          left(coalesce(nullif(split_part(btrim(m.name), ' ', 1), ''), 'A family member'), 40),
          case when upper(btrim(coalesce(p_state, ''))) = any(us_states()) then upper(btrim(p_state)) end)
  on conflict (member_id, staff_id) do update set rating = excluded.rating, body = excluded.body, state = excluded.state,
    display_name = excluded.display_name, updated_at = now()
  returning id into rid;
  return rid;
end $$;
revoke all on function public.save_review(uuid, uuid, int, text, text) from public, anon;
grant execute on function public.save_review(uuid, uuid, int, text, text) to authenticated;

-- The professional reviewed, or their practice's owner, may answer publicly (never about anyone's care: the app says so).
create or replace function public.reply_review(p_review uuid, p_reply text)
returns void language plpgsql security definer set search_path = public as $$
declare r pro_reviews;
begin
  select * into r from pro_reviews where id = p_review;
  if r.id is null or not (is_my_staff_id(r.staff_id) or is_org_owner(r.org_id)) then raise exception 'not your review to answer'; end if;
  if chat_is_abusive(coalesce(p_reply, '')) then raise exception 'blocked by the family respect filter'; end if;
  update pro_reviews set reply = nullif(left(btrim(coalesce(p_reply, '')), 1000), ''),
         replied_at = case when btrim(coalesce(p_reply, '')) = '' then null else now() end
   where id = p_review;
end $$;
revoke all on function public.reply_review(uuid, text) from public, anon;
grant execute on function public.reply_review(uuid, text) to authenticated;

-- The admin hides a review that names someone, shares private details or is abusive (never for being negative).
create or replace function public.hide_review(p_review uuid, p_hidden boolean, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_app_admin() then raise exception 'admins only'; end if;
  update pro_reviews set hidden = coalesce(p_hidden, true), hidden_note = nullif(left(btrim(coalesce(p_note, '')), 300), '') where id = p_review;
end $$;
revoke all on function public.hide_review(uuid, boolean, text) from public, anon;
grant execute on function public.hide_review(uuid, boolean, text) to authenticated;

-- A professional's reviews for them and their practice's owner: the text and reply, never who the family is.
create or replace function public.my_listing_reviews(p_staff uuid)
returns table (id uuid, rating int, body text, display_name text, state text, created_at timestamptz, reply text, replied_at timestamptz, hidden boolean)
language sql stable security definer set search_path = public as $$
  select r.id, r.rating, r.body, r.display_name, r.state, r.created_at, r.reply, r.replied_at, r.hidden
    from pro_reviews r
   where r.staff_id = p_staff and (is_my_staff_id(r.staff_id) or is_org_owner(r.org_id))
   order by r.created_at desc limit 200
$$;
revoke all on function public.my_listing_reviews(uuid) from public, anon;
grant execute on function public.my_listing_reviews(uuid) to authenticated;

create or replace function public.report_review(p_review uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  update pro_reviews set reports = reports + 1, last_reported_at = now() where id = p_review;
end $$;
revoke all on function public.report_review(uuid) from public, anon;
grant execute on function public.report_review(uuid) to authenticated;

create or replace function public.directory_reviews(p_staff uuid)
returns table (id uuid, rating int, body text, display_name text, state text, created_at timestamptz, reply text, replied_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, r.rating, r.body, r.display_name, r.state, r.created_at, r.reply, r.replied_at
    from pro_reviews r join pro_listings l on l.staff_id = r.staff_id
   where r.staff_id = p_staff and not r.hidden and listing_live(l) and auth.uid() is not null
   order by r.created_at desc limit 50
$$;
revoke all on function public.directory_reviews(uuid) from public, anon;
grant execute on function public.directory_reviews(uuid) to authenticated;

/* ---------- Search ---------- */
-- The questionnaire's answers in, matching listings out. p_stage: still_using, considering, in_treatment, early_recovery,
-- long_recovery, unsure. p_help: intervention, coaching, therapy, counseling. A loved one in treatment or early recovery
-- is never referred to other treatment: only coaching and therapy for the family remain. Order: most of the help asked
-- for first, then a shuffle that changes daily (nobody, the app's founder included, is ranked first for owning a listing).
create or replace function public.directory_matches(p_state text, p_stage text, p_help text[], p_telehealth boolean, p_in_person boolean, p_spanish boolean, p_insurance boolean)
returns table (staff_id uuid, name text, title text, org_name text, roles text[], credentials text, license_number text,
               licensed_states text[], serves_states text[], telehealth boolean, in_person boolean, city text, languages text[],
               insurance boolean, fee_note text, bio text, rating numeric, reviews int)
language sql stable security definer set search_path = public as $$
  with asked as (
    select array(
      select distinct x from unnest(coalesce(p_help, '{}')) x
       where x in ('intervention', 'coaching', 'therapy', 'counseling')
         and (coalesce(p_stage, 'unsure') not in ('in_treatment', 'early_recovery') or x in ('coaching', 'therapy'))
    ) as help
  ),
  wanted as (
    select array(select distinct r from asked, unnest(asked.help) h,
      lateral (values (case h when 'intervention' then 'interventionist' when 'coaching' then 'family_coach'
                              when 'therapy' then 'therapist' when 'counseling' then 'counselor' end)) v(r)) as roles
  ),
  hits as (
    select l.*, s.name as staff_name, s.title as staff_title, coalesce(nullif(trim(o.brand_name), ''), o.name) as org_display,
           (select count(*) from unnest(l.roles) r, wanted where r = any(wanted.roles)) as fit
      from pro_listings l join org_staff s on s.id = l.staff_id join organizations o on o.id = l.org_id, wanted
     where auth.uid() is not null and upper(btrim(coalesce(p_state, ''))) = any(us_states())
       and listing_live(l) and l.roles && wanted.roles
       and listing_serves_state(l, upper(btrim(p_state)))
       and (not coalesce(p_telehealth, false) or coalesce(p_in_person, false) or l.telehealth)
       and (not coalesce(p_in_person, false) or coalesce(p_telehealth, false)
            or (l.in_person and (upper(btrim(p_state)) = any(l.serves_states) or upper(btrim(p_state)) = any(l.licensed_states))))
       and (not coalesce(p_spanish, false) or 'es' = any(l.languages))
       and (not coalesce(p_insurance, false) or l.insurance)
  )
  select h.staff_id, h.staff_name, h.staff_title, h.org_display, h.roles, h.credentials, h.license_number, h.licensed_states,
         h.serves_states, h.telehealth, h.in_person, h.city, h.languages, h.insurance, h.fee_note, h.bio,
         case when count(r.id) >= 3 then round(avg(r.rating)::numeric, 1) end, count(r.id)::int
    from hits h left join pro_reviews r on r.staff_id = h.staff_id and not r.hidden
   group by h.staff_id, h.staff_name, h.staff_title, h.org_display, h.roles, h.credentials, h.license_number, h.licensed_states,
            h.serves_states, h.telehealth, h.in_person, h.city, h.languages, h.insurance, h.fee_note, h.bio, h.fit, h.id
   order by h.fit desc, md5(h.id::text || current_date::text)
   limit 50
$$;
revoke all on function public.directory_matches(text, text, text[], boolean, boolean, boolean, boolean) from public, anon, authenticated;

-- Each time a professional is shown to a family in its search results: one count per person searching per day (so
-- searching again doesn't inflate it). Only the monthly totals leave the server (pro_monthly_items).
create table if not exists public.listing_views (
  staff_id uuid not null references public.org_staff(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  viewer uuid not null references auth.users(id) on delete cascade,
  day date not null default current_date,
  primary key (staff_id, viewer, day)
);
create index if not exists listing_views_org_day on public.listing_views (org_id, day);
alter table public.listing_views enable row level security;
revoke all on public.listing_views from anon, authenticated;
grant all on public.listing_views to service_role;

-- The search families call: the matches, and a view counted for each professional shown.
create or replace function public.directory_search(p_state text, p_stage text, p_help text[], p_telehealth boolean, p_in_person boolean, p_spanish boolean, p_insurance boolean)
returns table (staff_id uuid, name text, title text, org_name text, roles text[], credentials text, license_number text,
               licensed_states text[], serves_states text[], telehealth boolean, in_person boolean, city text, languages text[],
               insurance boolean, fee_note text, bio text, rating numeric, reviews int)
language plpgsql volatile security definer set search_path = public as $$
#variable_conflict use_column
begin
  return query select * from directory_matches(p_state, p_stage, p_help, p_telehealth, p_in_person, p_spanish, p_insurance);
  if auth.uid() is not null then
    insert into listing_views (staff_id, org_id, viewer, day)
    select m.staff_id, s.org_id, auth.uid(), current_date
      from directory_matches(p_state, p_stage, p_help, p_telehealth, p_in_person, p_spanish, p_insurance) m
      join org_staff s on s.id = m.staff_id
    on conflict do nothing;
  end if;
end $$;
revoke all on function public.directory_search(text, text, text[], boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public.directory_search(text, text, text[], boolean, boolean, boolean, boolean) to authenticated;

/* ---------- Requests ---------- */
create table if not exists public.directory_requests (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  staff_id uuid not null references public.org_staff(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  answers jsonb not null default '{}'::jsonb check (pg_column_size(answers) <= 4000),
  message text not null default '' check (char_length(message) <= 1000),
  state text not null check (state = any(public.us_states())),
  -- What the family agreed to share as it asked: its name and the asker's first name.
  family_name text not null default '' check (char_length(family_name) <= 120),
  asker_name text not null default '' check (char_length(asker_name) <= 40),
  -- Who was asked, as the listing showed them (a family can't read the staff of a practice it isn't connected to).
  pro_name text not null default '' check (char_length(pro_name) <= 120),
  org_name text not null default '' check (char_length(org_name) <= 200),
  status text not null default 'sent' check (status in ('sent', 'accepted', 'declined', 'withdrawn')),
  -- The practice's connect code, given to the family once the professional accepts.
  connect_code text,
  answer_note text check (answer_note is null or char_length(answer_note) <= 500),
  created_at timestamptz not null default now(),
  answered_at timestamptz
);
create index if not exists directory_requests_family on public.directory_requests (family_id);
create index if not exists directory_requests_org on public.directory_requests (org_id);
alter table public.directory_requests enable row level security;
drop policy if exists requests_read on public.directory_requests;
-- The family's helpers (they describe the loved one, so never the person in recovery or a professional the family added
-- as a member), and the practice asked.
create policy requests_read on public.directory_requests for select to authenticated using (
  (public.is_family_helper(family_id) and not public.i_am_family_professional(family_id)) or public.is_org_staff(org_id));
revoke all on public.directory_requests from anon;
revoke insert, update, delete, truncate on public.directory_requests from authenticated;
grant select on public.directory_requests to authenticated;
grant all on public.directory_requests to service_role;
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'directory_requests') then
    alter publication supabase_realtime add table public.directory_requests;
  end if;
end $$;

-- A family asks a listed professional for help: the listing must still be live and serve the family's state, at most 3
-- requests waiting at once, one at a time to the same person. What's shared: the asker's first name, the family's name,
-- the questionnaire's answers and the message (the app says so before sending).
create or replace function public.send_directory_request(p_family uuid, p_staff uuid, p_state text, p_answers jsonb, p_message text)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid; l pro_listings; rid uuid; st text := upper(btrim(coalesce(p_state, '')));
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  me := my_member_id(p_family);
  if me is null then raise exception 'you can only ask for your own family'; end if;
  if not is_family_helper(p_family) or i_am_family_professional(p_family) then raise exception 'only family helpers can ask for help here'; end if;
  perform pg_advisory_xact_lock(hashtext('directory_request:' || p_family::text));
  select * into l from pro_listings where staff_id = p_staff;
  if l.id is null or not listing_live(l) or not (st = any(us_states())) or not listing_serves_state(l, st) then
    raise exception 'this professional is not available for your state';
  end if;
  -- A loved one in treatment or early recovery: only someone who offers help for the family (coaching or therapy).
  if p_answers->>'stage' in ('in_treatment', 'early_recovery') and not (l.roles && array['family_coach', 'therapist']) then
    raise exception 'this professional does not offer help for your family at this stage';
  end if;
  if exists (select 1 from directory_requests where family_id = p_family and staff_id = p_staff and status = 'sent') then
    raise exception 'you already asked this professional; they will answer here';
  end if;
  if exists (select 1 from directory_requests where family_id = p_family and staff_id = p_staff and status = 'declined' and answered_at > now() - interval '30 days') then
    raise exception 'this professional answered recently; try someone else for now';
  end if;
  if (select count(*) from directory_requests where family_id = p_family and status = 'sent') >= 3 then
    raise exception 'three requests are waiting already; withdraw one or wait for an answer';
  end if;
  if (select count(*) from directory_requests where family_id = p_family and created_at > now() - interval '1 day') >= 6 then
    raise exception 'that is a lot of requests for one day; try again tomorrow';
  end if;
  if chat_is_abusive(coalesce(p_message, '')) then raise exception 'blocked by the family respect filter'; end if;
  insert into directory_requests (family_id, member_id, staff_id, org_id, answers, message, state, family_name, asker_name, pro_name, org_name)
  values (p_family, me, l.staff_id, l.org_id,
          jsonb_strip_nulls(jsonb_build_object(
            'stage', case when p_answers->>'stage' in ('still_using', 'considering', 'in_treatment', 'early_recovery', 'long_recovery', 'unsure') then p_answers->>'stage' end,
            'help', (select jsonb_agg(h) from jsonb_array_elements_text(case when jsonb_typeof(p_answers->'help') = 'array' then p_answers->'help' else '[]'::jsonb end) h
                      where h in ('intervention', 'coaching', 'therapy', 'counseling')),
            'state', st,
            'telehealth', case when jsonb_typeof(p_answers->'telehealth') = 'boolean' then p_answers->'telehealth' end,
            'inPerson', case when jsonb_typeof(p_answers->'inPerson') = 'boolean' then p_answers->'inPerson' end,
            'spanish', case when jsonb_typeof(p_answers->'spanish') = 'boolean' then p_answers->'spanish' end,
            'insurance', case when jsonb_typeof(p_answers->'insurance') = 'boolean' then p_answers->'insurance' end)),
          left(btrim(coalesce(p_message, '')), 1000), st,
          left(coalesce((select name from families where id = p_family), ''), 120),
          left(coalesce(nullif(split_part(btrim((select name from family_members where id = me)), ' ', 1), ''), ''), 40),
          left(coalesce((select name from org_staff where id = l.staff_id), ''), 120),
          left(coalesce((select coalesce(nullif(trim(brand_name), ''), name) from organizations where id = l.org_id), ''), 200))
  returning id into rid;
  perform call_edge('notify', jsonb_build_object('event', 'directory_request', 'id', rid, 'internal', true));
  return rid;
end $$;
revoke all on function public.send_directory_request(uuid, uuid, text, jsonb, text) from public, anon;
grant execute on function public.send_directory_request(uuid, uuid, text, jsonb, text) to authenticated;

create or replace function public.withdraw_directory_request(p_request uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update directory_requests set status = 'withdrawn', answered_at = now()
   where id = p_request and status = 'sent' and member_id = my_member_id(family_id);
  if not found then raise exception 'nothing to withdraw'; end if;
end $$;
revoke all on function public.withdraw_directory_request(uuid) from public, anon;
grant execute on function public.withdraw_directory_request(uuid) to authenticated;

-- The professional asked (or their practice's owner) answers. Accepting gives the family the practice's connect code;
-- the family still chooses to connect.
create or replace function public.answer_directory_request(p_request uuid, p_accept boolean, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare r directory_requests;
begin
  select * into r from directory_requests where id = p_request for update;
  if r.id is null or not (is_my_staff_id(r.staff_id) or is_org_owner(r.org_id)) then raise exception 'not your request to answer'; end if;
  if r.status <> 'sent' then raise exception 'this request was already answered or withdrawn'; end if;
  if chat_is_abusive(coalesce(p_note, '')) then raise exception 'blocked by the family respect filter'; end if;
  update directory_requests set status = case when p_accept then 'accepted' else 'declined' end, answered_at = now(),
         answer_note = nullif(left(btrim(coalesce(p_note, '')), 500), ''),
         connect_code = case when p_accept then (select connect_code from organizations where id = r.org_id) end
   where id = p_request;
  perform call_edge('notify', jsonb_build_object('event', 'directory_answer', 'id', p_request, 'internal', true));
end $$;
revoke all on function public.answer_directory_request(uuid, boolean, text) from public, anon;
grant execute on function public.answer_directory_request(uuid, boolean, text) to authenticated;

/* ---------- The monthly email ---------- */
-- The monthly email to each practice (pro-monthly, 1st of the month): per professional with a listing, how many times
-- they were shown to families, how many families asked them for help, and how many they accepted. Server only.
create table if not exists public.pro_monthly_sent (
  org_id uuid not null references public.organizations(id) on delete cascade,
  month date not null,
  sent_at timestamptz not null default now(),
  primary key (org_id, month)
);
alter table public.pro_monthly_sent enable row level security;
revoke all on public.pro_monthly_sent from anon, authenticated;
grant all on public.pro_monthly_sent to service_role;

create or replace function public.pro_monthly_items(p_from date, p_to date)
returns table (org_id uuid, org_name text, staff_id uuid, staff_name text, views int, families int, accepted int)
language sql stable security definer set search_path = public as $$
  select l.org_id, coalesce(nullif(trim(o.brand_name), ''), o.name), l.staff_id, s.name,
         (select count(*) from listing_views v where v.staff_id = l.staff_id and v.day >= p_from and v.day < p_to)::int,
         (select count(distinct r.family_id) from directory_requests r where r.staff_id = l.staff_id and r.created_at >= p_from and r.created_at < p_to)::int,
         (select count(distinct r.family_id) from directory_requests r where r.staff_id = l.staff_id and r.created_at >= p_from and r.created_at < p_to and r.status = 'accepted')::int
    from pro_listings l join organizations o on o.id = l.org_id join org_staff s on s.id = l.staff_id
$$;
revoke all on function public.pro_monthly_items(date, date) from public, anon, authenticated;
grant execute on function public.pro_monthly_items(date, date) to service_role;

do $$
begin
  if to_regclass('cron.job') is null then return; end if;
  if exists (select 1 from cron.job where jobname = 'pro-monthly') then perform cron.unschedule('pro-monthly'); end if;
  -- The 1st of each month, 16:00 UTC (8 or 9 AM Pacific), for the month before; a second run picks up anyone missed.
  perform cron.schedule('pro-monthly', '0,30 16 1 * *', $cron$ select public.call_edge('pro-monthly', '{}'::jsonb) $cron$);
end $$;
