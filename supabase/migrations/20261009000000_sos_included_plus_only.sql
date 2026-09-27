-- SOS: the included 24-hour session each billing cycle is a Family Plus benefit. Free families can still start
-- a session by buying one (in-app purchase → crisis_credits). Replaces the "one free session a month for everyone" rule.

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
  select id into oid from organizations where is_crisis_line order by created_at limit 1;
  if oid is null then raise exception 'crisis line not configured'; end if;
  select coalesce((value)::text::boolean, false) into needs_plus from app_config where key = 'crisis_requires_plus';
  if coalesce(needs_plus, false) and not family_is_premium(p_family) then raise exception 'plus required'; end if;

  -- Already this practice's family (or a session is open): use that connection, no charge.
  select id into lid from family_links where family_id = p_family and org_id = oid and status = 'active' and (expires_at is null or expires_at > now());
  if lid is not null then return lid; end if;

  select * into cyc from crisis_cycle(p_family);
  -- Family Plus (own, or included by a paid practice) includes one session per billing cycle; free families buy one.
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
    set status = 'active', kind = 'crisis', expires_at = now() + interval '24 hours', revoked_at = null, ended_by = null, connected_by = excluded.connected_by
  returning id into lid;

  insert into crisis_sessions(family_id, link_id, started_by, ends_at, source, credit_id)
  values (p_family, lid, my_member_id(p_family), now() + interval '24 hours', src, credit);
  return lid;
end $$;

create or replace function public.crisis_line_status(p_family uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare cyc record;
begin
  if my_member_id(p_family) is null then return null; end if;
  select * into cyc from crisis_cycle(p_family);
  return jsonb_build_object(
    'configured', exists (select 1 from organizations where is_crisis_line),
    'requires_plus', coalesce((select (value)::text::boolean from app_config where key = 'crisis_requires_plus'), false),
    'premium', family_is_premium(p_family),
    'included_remaining', case
      when not family_is_premium(p_family) then 0
      when exists (select 1 from crisis_sessions where family_id = p_family and source = 'included' and started_at >= cyc.cycle_start) then 0
      else 1 end,
    'credits', (select count(*) from crisis_credits where family_id = p_family and used_at is null and refunded_at is null),
    'cycle_ends_at', cyc.cycle_end);
end $$;
