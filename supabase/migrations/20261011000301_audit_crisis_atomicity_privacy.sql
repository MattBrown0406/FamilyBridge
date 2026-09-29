-- Local audit, 2026-09-29. Generated with `supabase migration new` then renamed
-- ONLY this new, unapplied file to sort after the repository's existing future
-- versions (through 20261011000300). This prefix is ordering, not a deployment date.
-- No historical migrations were edited. Verify applied history before rollout.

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

  -- Serialize the entire check/claim/link/session transition per family. Lock a
  -- row that already exists, not the possibly absent link or included allowance.
  -- A waiting READ COMMITTED caller then sees the committed open session and
  -- returns it without spending a second credit or duplicating the allowance.
  perform 1 from families where id = p_family for update;
  -- Membership may have changed while waiting for the lock.
  if my_member_id(p_family) is null then raise exception 'not a member of this family'; end if;

  select id into oid from organizations where is_crisis_line order by created_at limit 1;
  if oid is null then raise exception 'crisis line not configured'; end if;
  select coalesce((value)::text::boolean, false) into needs_plus from app_config where key = 'crisis_requires_plus';
  if coalesce(needs_plus, false) and not family_is_premium(p_family) then raise exception 'plus required'; end if;

  -- Preserve an already-active practice connection and its explicit consent.
  select id into lid from family_links where family_id = p_family and org_id = oid and status = 'active' and (expires_at is null or expires_at > now());
  if lid is not null then return lid; end if;

  select * into cyc from crisis_cycle(p_family);
  if family_is_premium(p_family)
     and not exists (select 1 from crisis_sessions where family_id = p_family and source = 'included' and started_at >= cyc.cycle_start) then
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
    -- Expired/revoked consent must not be revived by starting a new SOS session.
    set status = 'active', kind = 'crisis', scopes = excluded.scopes,
        expires_at = now() + interval '24 hours', revoked_at = null, ended_by = null, connected_by = excluded.connected_by
  returning id into lid;

  insert into crisis_sessions(family_id, link_id, started_by, ends_at, source, credit_id)
  values (p_family, lid, my_member_id(p_family), now() + interval '24 hours', src, credit);
  return lid;
end $$;

-- Preserve the existing public API boundary explicitly.
revoke all on function public.start_crisis_session(uuid) from public, anon;
grant execute on function public.start_crisis_session(uuid) to authenticated;
