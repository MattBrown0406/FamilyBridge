-- Whole-app bug audit, November 20 (round 1 findings):
--   * Helpers' daily check-in notes reached the person in recovery's phone (hidden only on screen, though the app says
--     "the person in recovery doesn't see it"). A note-carrying check-in by someone else is no longer readable by the
--     person in recovery at all (their own stay theirs). Fixed in the database, so it holds for apps already installed.
--   * FamilyBridge's admins couldn't read the name, practice or kind behind a listing or review they were approving.
--   * A check-out added after someone took back (or ended) their release still reached the practice.
--   * A licensed practice couldn't correct a drug test logged by a teammate (the edit rule ignored the licence).
--   * report_review could be repeated without limit; now once per person per review.
--   * A practice owner could relabel the practice's kind (e.g. a treatment program as "coach") before listing.
--   * Admins' directory decisions (approve / turn down a listing, hide / show a review) are recorded in admin_audit.

/* ---------- Helpers' check-in notes stay with the helpers ---------- */
drop policy if exists checkins_read on public.check_ins;
create policy checkins_read on public.check_ins for select using (
  public.is_family_member(family_id)
  and (
    not public.i_am_recovery(family_id)
    or member_id = public.my_member_id(family_id)
    or coalesce(btrim(note, E' \t\r\n'), '') = ''
  ));

/* ---------- Admins can see who is behind a listing or review ---------- */
drop policy if exists org_read on public.organizations;
create policy org_read on public.organizations for select to authenticated using (
  public.is_org_staff(id)
  or public.my_family_linked_to(id)
  or exists (select 1 from public.org_staff s where s.org_id = organizations.id and s.user_id = auth.uid())
  or public.is_app_admin());

drop policy if exists staff_read on public.org_staff;
create policy staff_read on public.org_staff for select to authenticated using (
  public.is_org_staff(org_id)
  or user_id = auth.uid()
  or (status = 'active' and public.my_family_linked_to(org_id))
  or public.is_app_admin());

/* ---------- A check-out after a release ended isn't the practice's ---------- */
drop policy if exists location_checkins_pro_read on public.location_checkins;
create policy location_checkins_pro_read on public.location_checkins for select using (
  public.pro_member_released(family_id, member_id, at)
  and (out_at is null or public.pro_member_released(family_id, member_id, out_at)));

/* ---------- A licensed practice can fix its own drug test entries ---------- */
create or replace function public.pro_org_can_view(fid uuid, oid uuid, scope text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_links l join org_staff s on s.org_id = l.org_id
    where l.family_id = fid and l.org_id = oid and l.status = 'active' and (l.expires_at is null or l.expires_at > now())
      and s.user_id = auth.uid() and s.status = 'active'
      and (scope is null or scope_on(l.scopes, scope)
           -- A practice on a paid plan with an ongoing link sees every family-wide area (its switches are saved off); a
           -- person's own things (chat, medications) stay with their release, as in pro_can_view.
           or (scope in ('money', 'meetings', 'appointments', 'tests', 'plan', 'checkins')
               and coalesce(l.kind, 'ongoing') = 'ongoing' and org_plan_active(l.org_id)))
  );
$$;
revoke all on function public.pro_org_can_view(uuid, uuid, text) from public, anon;
grant execute on function public.pro_org_can_view(uuid, uuid, text) to authenticated, service_role;

/* ---------- One report per person per review ---------- */
create table if not exists public.review_reports (
  review_id uuid not null references public.pro_reviews(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now(),
  primary key (review_id, user_id)
);
alter table public.review_reports enable row level security;
revoke all on public.review_reports from anon, authenticated;
grant all on public.review_reports to service_role;

create or replace function public.report_review(p_review uuid)
returns void language plpgsql security definer set search_path = public as $$
declare added int;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from pro_reviews where id = p_review) then raise exception 'no such review'; end if;
  insert into review_reports (review_id, user_id) values (p_review, auth.uid()) on conflict do nothing;
  get diagnostics added = row_count;
  if added > 0 then
    update pro_reviews set reports = reports + 1, last_reported_at = now() where id = p_review;
  end if;
end $$;
revoke all on function public.report_review(uuid) from public, anon;
grant execute on function public.report_review(uuid) to authenticated;

/* ---------- The practice's kind is set when it's created; only FamilyBridge changes it after ---------- */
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
    new.billing_period := old.billing_period;
    new.trial_ai_used := old.trial_ai_used;
    -- The directory lists only some kinds of practice (never treatment programs): the kind can't be relabelled.
    new.kind := old.kind;
  end if;
  if new.brand_logo_path is not null and new.brand_logo_path not like new.id::text || '/%' then
    raise exception 'logo must live in the practice''s own folder';
  end if;
  return new;
end $$;

/* ---------- Admins' directory decisions are on the record ---------- */
-- One function per table: PL/pgSQL resolves NEW's fields on the table that fired, so a shared one can't name both.
create or replace function public.audit_listing_decision()
returns trigger language plpgsql security definer set search_path = public as $$
declare who uuid := auth.uid();
begin
  -- An admin's review decision (review_listing sets reviewed_at), not an admin pausing or editing their own listing.
  if who is null or not is_app_admin() or new.reviewed_at is null or new.reviewed_at is not distinct from old.reviewed_at then return new; end if;
  insert into admin_audit (admin_user_id, admin_email, action, target_type, target_id, detail)
  values (who, (select email from app_admins where user_id = who), 'listing.' || new.status, 'listing', new.id::text,
          jsonb_build_object('from', old.status, 'to', new.status, 'note', new.review_note));
  return new;
end $$;
revoke all on function public.audit_listing_decision() from public, anon, authenticated;

create or replace function public.audit_review_decision()
returns trigger language plpgsql security definer set search_path = public as $$
declare who uuid := auth.uid();
begin
  if who is null or not is_app_admin() or (new.hidden is not distinct from old.hidden and new.hidden_note is not distinct from old.hidden_note) then return new; end if;
  insert into admin_audit (admin_user_id, admin_email, action, target_type, target_id, detail)
  values (who, (select email from app_admins where user_id = who), case when new.hidden then 'review.hide' else 'review.show' end,
          'review', new.id::text, jsonb_build_object('note', new.hidden_note));
  return new;
end $$;
revoke all on function public.audit_review_decision() from public, anon, authenticated;

drop trigger if exists audit_listing_decision on public.pro_listings;
create trigger audit_listing_decision after update of status, reviewed_at on public.pro_listings
  for each row execute function public.audit_listing_decision();
drop trigger if exists audit_review_decision on public.pro_reviews;
create trigger audit_review_decision after update of hidden, hidden_note on public.pro_reviews
  for each row execute function public.audit_review_decision();

/* ---------- Reviews open for the people who actually worked with the family ---------- */
-- Also the family's responsible person, and a professional who posted in the family chat (where a practice that pays
-- for a family mostly works), not only an attended session or a care message.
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
  select s.id, s.name, s.title, o.id, coalesce(nullif(trim(o.brand_name), ''), o.name), r.id, r.rating, r.body, r.state
    from links l
    join org_staff s on s.org_id = l.org_id and s.user_id is not null
    join organizations o on o.id = l.org_id
    left join pro_reviews r on r.staff_id = s.id and r.member_id = (select id from me)
   where not exists (select 1 from org_staff x where x.org_id = l.org_id and x.user_id = auth.uid())
     and (l.lead_staff_id = s.id
          or exists (select 1 from care_sessions c where c.family_id = p_family and c.staff_id = s.id and c.status = 'attended')
          or exists (select 1 from care_messages m where m.family_id = p_family and m.sender_staff_id = s.id)
          or exists (select 1 from chat_messages m where m.family_id = p_family and m.sender_staff_id = s.id))
$$;
revoke all on function public.reviewable_professionals(uuid) from public, anon;
grant execute on function public.reviewable_professionals(uuid) to authenticated;

/* ---------- A parent or partner can withdraw any of the family's waiting requests ---------- */
-- So a request from someone who has since left the family doesn't hold one of its three waiting places forever.
create or replace function public.withdraw_directory_request(p_request uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update directory_requests set status = 'withdrawn', answered_at = now()
   where id = p_request and status = 'sent'
     and (member_id = my_member_id(family_id) or is_family_approver(family_id));
  if not found then raise exception 'nothing to withdraw'; end if;
end $$;
revoke all on function public.withdraw_directory_request(uuid) from public, anon;
grant execute on function public.withdraw_directory_request(uuid) to authenticated;
