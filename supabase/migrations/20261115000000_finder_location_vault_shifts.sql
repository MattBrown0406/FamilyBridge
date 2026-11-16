-- Location check-ins (opt-in, one time, never tracked in the background), the family document vault, releases of
-- information, and the state behind pattern-shift alerts. The meeting finder keeps nothing here (functions/meetings).
-- Helpers = active family members who aren't the person in recovery (is_family_helper).

/* ---------- App writes vs the server's own ---------- */
-- The guards below run with definer rights (they read rows the writer can't), so they can't tell who is writing from
-- current_user. A request from the app carries its sign-in; the service role, scheduled jobs and migrations don't.
create or replace function public.is_app_write()
returns boolean language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') in ('authenticated', 'anon');
$$;

/* ---------- 1) Location: who lets the family ask where they are ---------- */
-- A row means "my family may ask me". Only that person adds or removes it. Nothing is ever shared without their tap.
create table if not exists public.location_sharing (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (member_id)
);
create index if not exists location_sharing_family on public.location_sharing (family_id);
alter table public.location_sharing enable row level security;
drop policy if exists location_sharing_read on public.location_sharing;
create policy location_sharing_read on public.location_sharing for select using (public.is_family_member(family_id));
drop policy if exists location_sharing_own on public.location_sharing;
create policy location_sharing_own on public.location_sharing for insert with check (member_id = public.my_member_id(family_id));
drop policy if exists location_sharing_delete on public.location_sharing;
create policy location_sharing_delete on public.location_sharing for delete using (member_id = public.my_member_id(family_id));

/* ---------- 2) Location: "where are you right now?" ---------- */
-- A helper asks one person who has turned sharing on. That person answers once, by sharing where they are at that
-- moment, or by saying not now. Only the two of them ever read the request or its answer: a helper's location is never
-- shown to the person in recovery, and nobody watches anyone else's requests.
create table if not exists public.location_requests (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  requester_id uuid not null references public.family_members(id) on delete cascade,
  target_id uuid not null references public.family_members(id) on delete cascade,
  note text not null default '' check (char_length(note) <= 200),
  status text not null default 'pending' check (status in ('pending', 'shared', 'declined')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '2 hours'),
  responded_at timestamptz,
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  accuracy_m real check (accuracy_m is null or accuracy_m >= 0),
  place text check (place is null or char_length(place) <= 200),
  -- When the ask and the answer were each announced (set by the notify function alone, so each is pushed once).
  notified_at timestamptz,
  answer_notified_at timestamptz,
  check (requester_id <> target_id)
);
create index if not exists location_requests_family_time on public.location_requests (family_id, created_at desc);
create index if not exists location_requests_target on public.location_requests (target_id, created_at desc);
create index if not exists location_requests_requester on public.location_requests (requester_id);
alter table public.location_requests enable row level security;
drop policy if exists location_requests_read on public.location_requests;
create policy location_requests_read on public.location_requests for select using (
  requester_id = public.my_member_id(family_id) or target_id = public.my_member_id(family_id));
drop policy if exists location_requests_insert on public.location_requests;
create policy location_requests_insert on public.location_requests for insert with check (
  requester_id = public.my_member_id(family_id) and public.is_family_helper(family_id));
drop policy if exists location_requests_answer on public.location_requests;
create policy location_requests_answer on public.location_requests for update
  using (target_id = public.my_member_id(family_id)) with check (target_id = public.my_member_id(family_id));
-- The person who asked can take back a request nobody has answered yet.
drop policy if exists location_requests_cancel on public.location_requests;
create policy location_requests_cancel on public.location_requests for delete using (
  requester_id = public.my_member_id(family_id) and status = 'pending');

-- Every ask, kept apart from the requests themselves (server only): taking a request back deletes the request, not the
-- count, so "asked enough for one day" can't be reset by asking and cancelling.
create table if not exists public.location_asks (
  id bigint generated always as identity primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  requester_id uuid not null references public.family_members(id) on delete cascade,
  target_id uuid not null references public.family_members(id) on delete cascade,
  at timestamptz not null default now()
);
create index if not exists location_asks_target_time on public.location_asks (target_id, at desc);
create index if not exists location_asks_requester on public.location_asks (requester_id);
alter table public.location_asks enable row level security;
revoke all on public.location_asks from anon, authenticated;

create or replace function public.guard_location_request()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Only the app's own writes are checked (is_app_write); a merge of two entries for one person moves rows as they are.
  if not is_app_write() or coalesce(current_setting('familybridge.merging', true), '') = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    -- First, before anything below can say a word about anyone: this runs ahead of the insert policy, and with
    -- definer rights, so a refusal here must not tell someone who may not ask whether another person has sharing on,
    -- is being asked, or has been asked today.
    if new.requester_id is distinct from my_member_id(new.family_id) or not is_family_helper(new.family_id) then
      raise exception 'you can only ask as yourself, as one of the family''s helpers';
    end if;
    if not exists (select 1 from family_members m where m.id = new.target_id and m.family_id = new.family_id
                   and m.status = 'active' and m.user_id is not null and m.left_at is null) then
      raise exception 'that person is not in this family';
    end if;
    if not exists (select 1 from location_sharing s where s.member_id = new.target_id and s.family_id = new.family_id) then
      raise exception 'location_off: that person has not turned location sharing on';
    end if;
    if exists (select 1 from location_requests r where r.target_id = new.target_id and r.requester_id = new.requester_id
               and r.status = 'pending' and r.expires_at > now()) then
      raise exception 'location_waiting: you already have a request waiting for an answer';
    end if;
    if (select count(*) from location_asks a where a.target_id = new.target_id and a.at > now() - interval '24 hours') >= 6 then
      raise exception 'location_limit: that person has been asked enough for one day';
    end if;
    insert into location_asks (family_id, requester_id, target_id) values (new.family_id, new.requester_id, new.target_id);
    new.status := 'pending';
    new.created_at := now();
    new.expires_at := now() + interval '2 hours';
    new.responded_at := null;
    new.lat := null; new.lng := null; new.accuracy_m := null; new.place := null;
    new.notified_at := null; new.answer_notified_at := null;
    return new;
  end if;
  -- An answer: once, by the person asked, while the request is still open.
  new.family_id := old.family_id; new.requester_id := old.requester_id; new.target_id := old.target_id;
  new.note := old.note; new.created_at := old.created_at; new.expires_at := old.expires_at;
  new.notified_at := old.notified_at; new.answer_notified_at := old.answer_notified_at;
  if old.status <> 'pending' then raise exception 'location_answered: this request was already answered'; end if;
  if old.expires_at <= now() then raise exception 'location_expired: this request has expired'; end if;
  if new.status = 'shared' then
    if new.lat is null or new.lng is null then raise exception 'a shared answer needs a location'; end if;
  elsif new.status = 'declined' then
    new.lat := null; new.lng := null; new.accuracy_m := null; new.place := null;
  else
    raise exception 'answer by sharing or declining';
  end if;
  new.responded_at := now();
  return new;
end $$;
revoke all on function public.guard_location_request() from public, anon, authenticated;
drop trigger if exists guard_location_request on public.location_requests;
create trigger guard_location_request before insert or update on public.location_requests
  for each row execute function public.guard_location_request();

/* ---------- 3) Location: "I'm here" check-ins (at a meeting, or anywhere) ---------- */
-- Always started by the person themselves, on their own phone. The family's helpers see them; the person in recovery
-- sees only their own, so a helper's whereabouts never reach them. A meeting check-in names the meeting log it
-- belongs to (no foreign key: both rows are saved at the same moment, in either order).
create table if not exists public.location_checkins (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  kind text not null default 'checkin' check (kind in ('checkin', 'meeting')),
  meeting_log_id uuid,
  label text not null default '' check (char_length(label) <= 120),
  at timestamptz not null default now(),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  accuracy_m real check (accuracy_m is null or accuracy_m >= 0),
  place text check (place is null or char_length(place) <= 200),
  out_at timestamptz,
  out_lat double precision check (out_lat between -90 and 90),
  out_lng double precision check (out_lng between -180 and 180),
  out_place text check (out_place is null or char_length(out_place) <= 200)
);
create index if not exists location_checkins_family_time on public.location_checkins (family_id, at desc);
create index if not exists location_checkins_member on public.location_checkins (member_id);
create index if not exists location_checkins_meeting on public.location_checkins (meeting_log_id) where meeting_log_id is not null;
alter table public.location_checkins enable row level security;
drop policy if exists location_checkins_read on public.location_checkins;
create policy location_checkins_read on public.location_checkins for select using (
  member_id = public.my_member_id(family_id) or public.is_family_helper(family_id));
drop policy if exists location_checkins_insert on public.location_checkins;
create policy location_checkins_insert on public.location_checkins for insert with check (member_id = public.my_member_id(family_id));
drop policy if exists location_checkins_checkout on public.location_checkins;
create policy location_checkins_checkout on public.location_checkins for update
  using (member_id = public.my_member_id(family_id)) with check (member_id = public.my_member_id(family_id));
drop policy if exists location_checkins_delete on public.location_checkins;
create policy location_checkins_delete on public.location_checkins for delete using (member_id = public.my_member_id(family_id));

create or replace function public.guard_location_checkin()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not is_app_write() or coalesce(current_setting('familybridge.merging', true), '') = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    if new.lat is null or new.lng is null then raise exception 'a check-in needs a location'; end if;
    -- A meeting check-in belongs to the person's own log. (The log may not be saved yet: the two are saved at the same
    -- moment. One that is there and is someone else's, or another family's, is refused.)
    if new.meeting_log_id is not null and exists (
         select 1 from meeting_logs g where g.id = new.meeting_log_id and (g.member_id <> new.member_id or g.family_id <> new.family_id)) then
      raise exception 'a meeting check-in goes on your own meeting';
    end if;
    -- The server's clock, so a check-in can't be dated to another time.
    new.at := now();
    new.out_at := null; new.out_lat := null; new.out_lng := null; new.out_place := null;
    return new;
  end if;
  -- Afterwards only the check-out is added, once, the same day.
  new.family_id := old.family_id; new.member_id := old.member_id; new.kind := old.kind; new.meeting_log_id := old.meeting_log_id;
  new.label := old.label; new.at := old.at; new.lat := old.lat; new.lng := old.lng; new.accuracy_m := old.accuracy_m; new.place := old.place;
  if old.out_at is not null then
    new.out_at := old.out_at; new.out_lat := old.out_lat; new.out_lng := old.out_lng; new.out_place := old.out_place;
  elsif new.out_lat is not null and new.out_lng is not null then
    if old.at < now() - interval '12 hours' then raise exception 'location_late: too late to check out of this one'; end if;
    new.out_at := now();
  else
    new.out_at := null; new.out_lat := null; new.out_lng := null; new.out_place := null;
  end if;
  return new;
end $$;
revoke all on function public.guard_location_checkin() from public, anon, authenticated;
drop trigger if exists guard_location_checkin on public.location_checkins;
create trigger guard_location_checkin before insert or update on public.location_checkins
  for each row execute function public.guard_location_checkin();

-- A meeting log that is deleted takes its location with it.
create or replace function public.drop_meeting_checkins()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from location_checkins c using gone g where c.meeting_log_id = g.id and c.family_id = g.family_id;
  return null;
end $$;
revoke all on function public.drop_meeting_checkins() from public, anon, authenticated;
drop trigger if exists drop_meeting_checkins on public.meeting_logs;
create trigger drop_meeting_checkins after delete on public.meeting_logs referencing old table as gone
  for each statement execute function public.drop_meeting_checkins();

-- Coordinates are kept 90 days; the place name and the time stay as the record.
create or replace function public.clear_old_locations()
returns void language sql security definer set search_path = public as $$
  update location_checkins set lat = null, lng = null, accuracy_m = null, out_lat = null, out_lng = null
   where at < now() - interval '90 days' and (lat is not null or out_lat is not null);
  update location_requests set lat = null, lng = null, accuracy_m = null
   where created_at < now() - interval '90 days' and lat is not null;
  -- The day's count of asks is only ever read a day back.
  delete from location_asks where at < now() - interval '2 days';
$$;
revoke all on function public.clear_old_locations() from public, anon, authenticated;
grant execute on function public.clear_old_locations() to service_role;

/* ---------- 4) Document vault ---------- */
-- Files live in the private "documents" bucket, one folder per family; this row says what each file is and who in
-- the family may open it: everyone, the helpers only, or only the person who added it.
create table if not exists public.family_documents (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  uploaded_by uuid not null references public.family_members(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  category text not null default 'other' check (category in ('release', 'treatment', 'medical', 'insurance', 'legal', 'other')),
  path text not null unique check (char_length(path) <= 300),
  mime text not null check (mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  size_bytes integer not null check (size_bytes between 1 and 10485760),
  audience text not null default 'helpers' check (audience in ('family', 'helpers', 'mine')),
  share_pro boolean not null default false,
  created_at timestamptz not null default now(),
  -- The file is directly in this family's own folder (no folders inside it), and nothing in the path reads as an address.
  check (path like family_id::text || '/%' and path ~ '^[^/]+/[^/]+$' and path !~ '(\.\.|\\|:)')
);
create index if not exists family_documents_family_time on public.family_documents (family_id, created_at desc);
create index if not exists family_documents_uploader on public.family_documents (uploaded_by);
alter table public.family_documents enable row level security;
drop policy if exists documents_read on public.family_documents;
create policy documents_read on public.family_documents for select using (
  uploaded_by = public.my_member_id(family_id)
  or (audience = 'family' and public.is_family_member(family_id))
  or (audience = 'helpers' and public.is_family_helper(family_id))
  or (share_pro and audience <> 'mine' and public.pro_has_ongoing_link(family_id)));
drop policy if exists documents_insert on public.family_documents;
create policy documents_insert on public.family_documents for insert with check (
  uploaded_by = public.my_member_id(family_id)
  and (audience <> 'helpers' or public.is_family_helper(family_id)));
drop policy if exists documents_update on public.family_documents;
create policy documents_update on public.family_documents for update
  using (uploaded_by = public.my_member_id(family_id))
  with check (uploaded_by = public.my_member_id(family_id) and (audience <> 'helpers' or public.is_family_helper(family_id)));
-- Whoever added it removes it; a parent or partner can also remove one shared with the family or the helpers.
drop policy if exists documents_delete on public.family_documents;
create policy documents_delete on public.family_documents for delete using (
  uploaded_by = public.my_member_id(family_id)
  or (audience <> 'mine' and public.is_family_approver(family_id)));

create or replace function public.guard_family_document()
returns trigger language plpgsql set search_path = public as $$  -- runs as the caller, so it can tell app writes apart
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  -- What the file is stays what was uploaded; its title, category and who may open it can change.
  new.family_id := old.family_id; new.uploaded_by := old.uploaded_by; new.path := old.path;
  new.mime := old.mime; new.size_bytes := old.size_bytes; new.created_at := old.created_at;
  return new;
end $$;
drop trigger if exists guard_family_document on public.family_documents;
create trigger guard_family_document before update on public.family_documents
  for each row execute function public.guard_family_document();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- A file opens only for someone who can read its row (the subquery runs under the reader's own row security).
drop policy if exists documents_file_read on storage.objects;
create policy documents_file_read on storage.objects for select to authenticated
  using (bucket_id = 'documents' and exists (select 1 from public.family_documents d where d.path = storage.objects.name));
drop policy if exists documents_file_insert on storage.objects;
create policy documents_file_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and array_length(storage.foldername(name), 1) = 1
              and public.is_family_member(((storage.foldername(name))[1])::uuid));
-- Removed by whoever may remove its row (the app removes the file first, then the row).
drop policy if exists documents_file_delete on storage.objects;
create policy documents_file_delete on storage.objects for delete to authenticated
  using (bucket_id = 'documents' and exists (
    select 1 from public.family_documents d where d.path = storage.objects.name
       and (d.uploaded_by = public.my_member_id(d.family_id)
            or (d.audience <> 'mine' and public.is_family_approver(d.family_id)))));

/* ---------- 5) Releases of information ---------- */
-- One person's signed permission for a named provider to talk with named family members. Signed by that person on
-- their own account; never edited afterwards; they can revoke it at any time. Read by the signer, the family members
-- it names, and the practice it names (while that practice is connected to the family).
create table if not exists public.info_releases (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  signer_id uuid not null references public.family_members(id) on delete cascade,
  org_id uuid references public.organizations(id) on delete set null,
  provider text not null check (char_length(btrim(provider)) between 1 and 160),
  recipients uuid[] not null check (cardinality(recipients) between 1 and 12),
  recipient_names text not null check (char_length(recipient_names) between 1 and 600),
  info text[] not null check (cardinality(info) between 1 and 8
    and info <@ array['attendance', 'progress', 'tests', 'medications', 'discharge', 'appointments', 'billing', 'substance_use']),
  purpose text not null default '' check (char_length(purpose) <= 300),
  expires_on date not null,
  signed_name text not null check (char_length(btrim(signed_name)) between 2 and 120),
  signed_at timestamptz not null default now(),
  revoked_at timestamptz,
  form_version integer not null default 1
);
create index if not exists info_releases_family_time on public.info_releases (family_id, signed_at desc);
create index if not exists info_releases_signer on public.info_releases (signer_id);
create index if not exists info_releases_org on public.info_releases (org_id) where org_id is not null;
alter table public.info_releases enable row level security;
drop policy if exists releases_read on public.info_releases;
create policy releases_read on public.info_releases for select using (
  signer_id = public.my_member_id(family_id)
  or public.my_member_id(family_id) = any (recipients)
  or (org_id is not null and public.pro_linked(family_id, org_id)));
drop policy if exists releases_sign on public.info_releases;
create policy releases_sign on public.info_releases for insert with check (signer_id = public.my_member_id(family_id));
drop policy if exists releases_revoke on public.info_releases;
create policy releases_revoke on public.info_releases for update
  using (signer_id = public.my_member_id(family_id)) with check (signer_id = public.my_member_id(family_id));

create or replace function public.guard_info_release()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  revoking boolean;
  unlinking boolean;
begin
  if not is_app_write() or coalesce(current_setting('familybridge.merging', true), '') = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    -- First (this runs ahead of the insert policy, with definer rights): only for yourself, so the checks below can't
    -- tell anyone else who is in a family or which practice it works with.
    if new.signer_id is distinct from my_member_id(new.family_id) then
      raise exception 'you can only sign a release for yourself';
    end if;
    -- Everyone it names is in this family now, and a named practice is one the family works with now (not an SOS
    -- session, and not a connection that has ended).
    if exists (select 1 from unnest(new.recipients) r where not exists (
                 select 1 from family_members m where m.id = r and m.family_id = new.family_id and m.status = 'active' and m.left_at is null)) then
      raise exception 'a release can only name people in this family';
    end if;
    if new.org_id is not null and not exists (
         select 1 from family_links l where l.family_id = new.family_id and l.org_id = new.org_id and l.status = 'active'
            and coalesce(l.kind, 'ongoing') <> 'crisis' and (l.expires_at is null or l.expires_at > now())) then
      raise exception 'that practice is not connected to this family';
    end if;
    if new.expires_on <= current_date or new.expires_on > current_date + 731 then
      raise exception 'release_dates: a release ends on a date within the next two years';
    end if;
    new.signed_at := now();
    new.revoked_at := null;
    return new;
  end if;
  -- Signed is signed: the only change is its signer revoking it, once.
  revoking := old.revoked_at is null and new.revoked_at is not null;
  -- A practice that is deleted takes its name off the release (the foreign key's "set null"), nothing more.
  unlinking := old.org_id is not null and new.org_id is null;
  new := old;
  if revoking then new.revoked_at := now(); end if;
  if unlinking then new.org_id := null; end if;
  return new;
end $$;
revoke all on function public.guard_info_release() from public, anon, authenticated;
drop trigger if exists guard_info_release on public.info_releases;
create trigger guard_info_release before insert or update on public.info_releases
  for each row execute function public.guard_info_release();

/* ---------- 5b) When someone is removed from the family ---------- */
-- remove_member keeps the person's row (left_at set, no account) so the family's history stays. What only they could
-- manage must not be left standing with nobody able to manage it: asking them is off, requests still waiting are
-- withdrawn, a release they signed is revoked (nobody else can revoke it for them), and the documents only they
-- could open are removed (their files by the purge-documents function, as SQL can't remove a stored file).
create or replace function public.tidy_after_member_left()
returns trigger language plpgsql security definer set search_path = public as $$
declare gone text[];
begin
  if new.left_at is null or old.left_at is not null then return null; end if;
  delete from location_sharing where member_id = new.id;
  delete from location_requests where status = 'pending' and (requester_id = new.id or target_id = new.id);
  update info_releases set revoked_at = now() where signer_id = new.id and revoked_at is null;
  with removed as (delete from family_documents where uploaded_by = new.id and audience = 'mine' returning path)
  select array_agg(path) into gone from removed;
  if gone is not null then perform call_edge('purge-documents', jsonb_build_object('paths', to_jsonb(gone))); end if;
  return null;
end $$;
revoke all on function public.tidy_after_member_left() from public, anon, authenticated;
drop trigger if exists tidy_after_member_left on public.family_members;
create trigger tidy_after_member_left after update of left_at on public.family_members
  for each row execute function public.tidy_after_member_left();

/* ---------- 6) Pattern-shift alerts: what the server last told each family ---------- */
-- Server only (no policies): the daily check writes here so a family hears about a shift once, not every day.
create table if not exists public.family_shift_alerts (
  family_id uuid primary key references public.families(id) on delete cascade,
  checked_at timestamptz,
  alerted_at timestamptz,
  alerted_keys text[] not null default '{}'
);
alter table public.family_shift_alerts enable row level security;
revoke all on public.family_shift_alerts from anon, authenticated;

-- Families the daily check hasn't read in the last 20 hours, oldest first, that have something recent to read and a
-- helper with an account to tell. Claims them as it picks them, so two runs don't read one family twice.
create or replace function public.families_due_shift_check(p_limit int default 60)
returns table (family_id uuid) language sql volatile security definer set search_path = public as $$
  with picked as materialized (
    select f.id, a.checked_at from families f
      left join family_shift_alerts a on a.family_id = f.id
     where (a.checked_at is null or a.checked_at < now() - interval '20 hours')
       and exists (select 1 from family_members m where m.family_id = f.id and m.status = 'active' and m.role <> 'recovery'
                   and m.user_id is not null and m.left_at is null)
       and (exists (select 1 from check_ins k where k.family_id = f.id and k.day >= current_date - 14)
         or exists (select 1 from meeting_logs g where g.family_id = f.id and g.date >= current_date - 14)
         or exists (select 1 from chat_messages c where c.family_id = f.id and c.at >= now() - interval '14 days')
         or exists (select 1 from dose_logs d where d.family_id = f.id and d.day >= current_date - 14)
         or exists (select 1 from appointments a where a.family_id = f.id and a.at between now() - interval '14 days' and now())
         or exists (select 1 from finance_requests r where r.family_id = f.id and r.created_at >= now() - interval '14 days'))
     order by a.checked_at nulls first, f.id
     limit greatest(1, least(p_limit, 200))),
  claimed as (
    insert into family_shift_alerts (family_id, checked_at) select p.id, now() from picked p
    on conflict (family_id) do update set checked_at = now()
      where family_shift_alerts.checked_at is null or family_shift_alerts.checked_at < now() - interval '20 hours'
    returning family_shift_alerts.family_id)
  select c.family_id from claimed c;
$$;
revoke all on function public.families_due_shift_check(int) from public, anon, authenticated;
grant execute on function public.families_due_shift_check(int) to service_role;
grant all on public.family_shift_alerts, public.location_asks to service_role;
-- The functions that act for the server (notify, purge-documents, account deletion) read and stamp these. Production
-- grants the service role every new table by default; said here so it never depends on that.
grant all on public.location_sharing, public.location_requests, public.location_checkins, public.family_documents, public.info_releases to service_role;

/* ---------- A practice's one-request family read learns the new tables (each still under its own row security) ---------- */
create or replace function public.load_family_bundle(fid uuid)
returns jsonb language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'family_members', (select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at, t.id), '[]'::jsonb) from family_members t where t.family_id = fid),
    'family_insights', (select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc, t.id), '[]'::jsonb)
                          from (select i.id, i.created_at, i.trigger, i.data from family_insights i where i.family_id = fid order by i.created_at desc, i.id limit 5) t),
    'lab_kits', (select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc, t.id), '[]'::jsonb) from lab_kits t where t.family_id = fid),
    'finance_requests', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from finance_requests t where t.family_id = fid),
    'meeting_logs', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from meeting_logs t where t.family_id = fid),
    'appointments', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from appointments t where t.family_id = fid),
    'medications', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from medications t where t.family_id = fid),
    'dose_logs', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from dose_logs t where t.family_id = fid),
    'chat_messages', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from chat_messages t where t.family_id = fid),
    'boundaries', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from boundaries t where t.family_id = fid),
    'goals', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from goals t where t.family_id = fid),
    'agenda_items', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from agenda_items t where t.family_id = fid),
    'wins', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from wins t where t.family_id = fid),
    'check_ins', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from check_ins t where t.family_id = fid),
    'care_contacts', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from care_contacts t where t.family_id = fid),
    'drug_tests', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from drug_tests t where t.family_id = fid),
    'intervention_letters', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from intervention_letters t where t.family_id = fid),
    'conversation_logs', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from conversation_logs t where t.family_id = fid),
    'alignment_responses', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from alignment_responses t where t.family_id = fid),
    'asks', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from asks t where t.family_id = fid),
    'family_pacts', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from family_pacts t where t.family_id = fid),
    'pact_signatures', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from pact_signatures t where t.family_id = fid),
    'family_scripts', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from family_scripts t where t.family_id = fid),
    'treatment_plans', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from treatment_plans t where t.family_id = fid),
    'trust_steps', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from trust_steps t where t.family_id = fid),
    'program_progress', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from program_progress t where t.family_id = fid),
    'family_meetings', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from family_meetings t where t.family_id = fid),
    'family_moments', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from family_moments t where t.family_id = fid),
    'outreach_messages', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from outreach_messages t where t.family_id = fid),
    'warning_observations', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from warning_observations t where t.family_id = fid),
    'naloxone_kits', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from naloxone_kits t where t.family_id = fid),
    'safety_training', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from safety_training t where t.family_id = fid),
    'location_sharing', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from location_sharing t where t.family_id = fid),
    'location_requests', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from location_requests t where t.family_id = fid),
    'location_checkins', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from location_checkins t where t.family_id = fid),
    'family_documents', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from family_documents t where t.family_id = fid),
    'info_releases', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from info_releases t where t.family_id = fid)
  );
$$;
revoke all on function public.load_family_bundle(uuid) from public, anon;
grant execute on function public.load_family_bundle(uuid) to authenticated;

/* ---------- Access: signed-in people only, row by row through the policies above ---------- */
grant select, insert, delete on public.location_sharing to authenticated;
grant select, insert, update, delete on public.location_requests, public.location_checkins, public.family_documents to authenticated;
grant select, insert, update on public.info_releases to authenticated;
revoke all on public.location_sharing, public.location_requests, public.location_checkins, public.family_documents, public.info_releases from anon;

/* ---------- Realtime, and the cue a delete sends (see announce_family_delete) ---------- */
do $$
declare t text;
begin
  foreach t in array array['location_sharing', 'location_requests', 'location_checkins', 'family_documents', 'info_releases'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
    execute format('drop trigger if exists announce_family_delete on public.%I', t);
    execute format('create trigger announce_family_delete after delete on public.%I referencing old table as gone '
                   'for each statement execute function public.announce_family_delete()', t);
  end loop;
end $$;

/* ---------- Scheduled: clear old coordinates nightly; check for pattern shifts each morning (US time) ---------- */
do $$
begin
  if to_regclass('cron.job') is null then return; end if;
  if exists (select 1 from cron.job where jobname = 'location-retention') then perform cron.unschedule('location-retention'); end if;
  perform cron.schedule('location-retention', '20 9 * * *', $cron$ select public.clear_old_locations() $cron$);
  if exists (select 1 from cron.job where jobname = 'pattern-shifts') then perform cron.unschedule('pattern-shifts'); end if;
  -- Three runs of up to 60 families each; a run with nobody due costs nothing.
  perform cron.schedule('pattern-shifts', '0,20,40 16 * * *', $cron$ select public.call_edge('pattern-shifts', '{}'::jsonb) $cron$);
end $$;
