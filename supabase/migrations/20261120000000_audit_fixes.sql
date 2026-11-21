-- Audit, November 20: four small holes the app can't close on its own.
-- Each function is its last definition with only the change described above it.

-- 1) A request to join a practice team could not be taken back: someone with the wrong staff code (or an owner who
--    never answers) sat on "Waiting for approval" with deleting the account as the only way out. "Cancel request"
--    now withdraws a waiting team request too, as it already did a waiting family request.
create or replace function public.cancel_pending_request()
returns int language plpgsql security definer set search_path = public as $$
declare n int; m int;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  delete from family_members where user_id = auth.uid() and status = 'pending';
  get diagnostics n = row_count;
  delete from org_staff where user_id = auth.uid() and status = 'pending';
  get diagnostics m = row_count;
  return n + m;
end $$;
revoke all on function public.cancel_pending_request() from public, anon;
grant execute on function public.cancel_pending_request() to authenticated;

-- 2) One family or one practice team per account, never both. An onboarding screen left open on a second device could
--    join a second family (a seat the person could never open), or put a family helper on a practice (waiting, or as
--    the owner of a new one), which then took the place of their family on every device. All four ways in check both,
--    under one lock per account. A retry for the same family or team still goes through (it adds nothing).
create or replace function public.create_family(p_name text, p_member_name text, p_role text, p_relation text)
returns uuid language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  perform pg_advisory_xact_lock(hashtext('create_family:' || auth.uid()::text));
  if exists (select 1 from family_members where user_id = auth.uid()) then raise exception 'already a member of a family'; end if;
  if exists (select 1 from org_staff where user_id = auth.uid()) then raise exception 'already on a practice team'; end if;
  insert into families(name) values (p_name) returning id into fid;
  insert into family_members(family_id, user_id, name, role, relation) values (fid, auth.uid(), p_member_name, p_role, p_relation);
  -- The person in recovery starts their own family: it's already in recovery, not "still using".
  if p_role = 'recovery' then update families set stage = 'recovery' where id = fid; end if;
  return fid;
end $$;

create or replace function public.create_org(p_name text, p_kind text, p_staff_name text, p_title text)
returns uuid language plpgsql security definer set search_path = public as $$
declare oid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  -- The same lock as the other three, so a create and a join for one account wait for each other.
  perform pg_advisory_xact_lock(hashtext('create_family:' || auth.uid()::text));
  if exists (select 1 from org_staff where user_id = auth.uid()) then raise exception 'already on a practice team'; end if;
  if exists (select 1 from family_members where user_id = auth.uid()) then raise exception 'already a member of a family'; end if;
  insert into organizations(name, kind) values (p_name, p_kind) returning id into oid;
  insert into org_staff(org_id, user_id, name, title, role, status) values (oid, auth.uid(), p_staff_name, p_title, 'owner', 'active');
  return oid;
end $$;
revoke all on function public.create_family(text, text, text, text) from public, anon;
grant execute on function public.create_family(text, text, text, text) to authenticated;
revoke all on function public.create_org(text, text, text, text) from public, anon;
grant execute on function public.create_org(text, text, text, text) to authenticated;

create or replace function public.join_family(p_code text, p_member_name text, p_role text, p_relation text)
returns uuid language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select id into fid from families where invite_code = upper(trim(p_code));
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

create or replace function public.join_org(p_code text, p_staff_name text, p_title text)
returns uuid language plpgsql security definer set search_path = public as $$
declare oid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select id into oid from organizations where staff_code = upper(trim(p_code));
  if oid is null then raise exception 'invalid staff code'; end if;
  perform pg_advisory_xact_lock(hashtext('create_family:' || auth.uid()::text));
  if exists (select 1 from org_staff where user_id = auth.uid() and org_id <> oid) then raise exception 'already on a practice team'; end if;
  if exists (select 1 from family_members where user_id = auth.uid()) then raise exception 'already a member of a family'; end if;
  insert into org_staff(org_id, user_id, name, title, role, status) values (oid, auth.uid(), p_staff_name, p_title, 'staff', 'pending')
  on conflict (org_id, user_id) do nothing;
  return oid;
end $$;
revoke all on function public.join_family(text, text, text, text) from public, anon;
grant execute on function public.join_family(text, text, text, text) to authenticated;
revoke all on function public.join_org(text, text, text) from public, anon;
grant execute on function public.join_org(text, text, text) to authenticated;

-- 3) A document whose file uploaded but whose row was never saved (the connection dropped, then the person closed the
--    sheet) stayed in storage with nothing pointing at it, and nobody could remove it: the delete rule only let a file
--    go while its row was there. The person who uploaded a file with no row can now see and remove it, so the app
--    clears it. "No row" is checked past row security: someone removed from the family no longer sees the family's
--    rows, and their old uploads must not look unclaimed to them.
create or replace function public.document_file_unclaimed(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from family_documents where path = p_name)
$$;
revoke all on function public.document_file_unclaimed(text) from public, anon;
grant execute on function public.document_file_unclaimed(text) to authenticated;

drop policy if exists documents_file_read on storage.objects;
create policy documents_file_read on storage.objects for select to authenticated
  using (bucket_id = 'documents' and (
    exists (select 1 from public.family_documents d where d.path = storage.objects.name)
    or (storage.objects.owner_id = (auth.uid())::text and public.document_file_unclaimed(storage.objects.name))));
drop policy if exists documents_file_delete on storage.objects;
create policy documents_file_delete on storage.objects for delete to authenticated
  using (bucket_id = 'documents' and (
    exists (
      select 1 from public.family_documents d where d.path = storage.objects.name
         and (d.uploaded_by = public.my_member_id(d.family_id)
              or (d.audience <> 'mine' and public.is_family_approver(d.family_id))))
    or (storage.objects.owner_id = (auth.uid())::text and public.document_file_unclaimed(storage.objects.name))));

-- 4) A release naming a family member with no account stopped reaching that person once their account was merged into
--    the entry: the release lists people in an array, which the merge (moving foreign keys only) did not touch.
create or replace function public.merge_placeholder_member(p_from uuid, p_to uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  f family_members;
  t family_members;
  c record;
  r record;
  still boolean;
begin
  select * into f from family_members where id = p_from for update;
  select * into t from family_members where id = p_to for update;
  if f.id is null or t.id is null or f.id = t.id or f.family_id <> t.family_id then raise exception 'those aren''t two people in one family'; end if;
  if not is_family_approver(f.family_id) then raise exception 'only a parent or partner can do this'; end if;
  if f.user_id is not null or f.left_at is not null or f.role <> 'recovery' then raise exception 'only an entry with no account can be merged'; end if;
  if t.user_id is null or t.left_at is not null or t.status <> 'active' or t.role <> 'recovery' then raise exception 'merge into someone in recovery with an account'; end if;
  perform set_config('familybridge.merging', 'on', true);
  for c in
    select con.conrelid::regclass as tbl, a.attname as col
      from pg_constraint con
      join pg_attribute a on a.attrelid = con.conrelid and a.attnum = con.conkey[1]
     where con.contype = 'f' and con.confrelid = 'public.family_members'::regclass and array_length(con.conkey, 1) = 1
  loop
    for r in execute format('select ctid as row_at from %s where %I = $1', c.tbl, c.col) using p_from loop
      begin
        execute format('update %s set %I = $1 where ctid = $2', c.tbl, c.col) using p_to, r.row_at;
      exception when unique_violation then
        execute format('delete from %s where ctid = $1', c.tbl) using r.row_at;
      end;
    end loop;
  end loop;
  -- Releases name the people they reach in a list: the entry's place in it goes to the account (once).
  update info_releases set recipients = array(select x from unnest(array_replace(recipients, p_from, p_to)) with ordinality as u(x, i) group by x order by min(i))
   where family_id = f.family_id and p_from = any(recipients);
  perform set_config('familybridge.merging', 'off', true);
  -- Nothing may still point there: the delete below would take it along, or leave it pointing at nothing.
  for c in
    select con.conrelid::regclass as tbl, a.attname as col
      from pg_constraint con
      join pg_attribute a on a.attrelid = con.conrelid and a.attnum = con.conkey[1]
     where con.contype = 'f' and con.confrelid = 'public.family_members'::regclass and array_length(con.conkey, 1) = 1
  loop
    execute format('select exists (select 1 from %s where %I = $1)', c.tbl, c.col) into still using p_from;
    if still then raise exception 'could not move %.%', c.tbl, c.col; end if;
  end loop;
  -- What's on the entry itself: the account's own stays where it has one.
  update family_members set meeting_goal = case when coalesce(meeting_goal, 0) = 0 then f.meeting_goal else meeting_goal end,
                            relation = coalesce(nullif(trim(relation), ''), f.relation)
   where id = p_to;
  delete from family_members where id = p_from;
end $$;
revoke all on function public.merge_placeholder_member(uuid, uuid) from public, anon;
grant execute on function public.merge_placeholder_member(uuid, uuid) to authenticated;
