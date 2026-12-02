-- Round 3 billing + SOS fixes (2026-12-02). Additive and safe to run twice. Safe for the live builds 6.2 - 7.0: two
-- new columns and two new server-only functions that only the Edge Functions call (they fall back to the earlier
-- statements on a server without them), and start_crisis_session keeps its signature, its answers and its errors.
--
-- 1) MEDIUM (money). A paid Square checkout could end with no plan. finalizeCheckout (_shared/square.ts) claims the
--    checkout (status 'paid') in one statement and turns the plan on in another, with a Square call between them. A
--    call cut off after the claim left a 'paid' checkout whose plan was never written, and the retry took 'paid' to
--    mean "the plan is on": it set up the renewal and answered ok, with the practice still on 'none' (or on its old
--    plan and date). The plan step is now one statement that also records itself on the checkout (plan_applied_at,
--    and where the renewal starts), so a retry redoes it when it is missing and never does it twice.
-- 2) LOW. A paid renewal extended plan_until from a date read a moment before (square-webhook): a period a checkout
--    added in between was written over. extend_practice_plan does it in one statement (greatest).
-- 3) LOW. start_crisis_session refused "plus required" before looking for a credit when crisis_requires_plus is on,
--    so a session the family had already paid for (or was given) couldn't be used once its Plus lapsed. A credit is
--    used first; "plus required" is only what a family with neither is told.
--
-- crisis_cycle (20261101000000) is NOT changed: it reads family_subscriptions, whose primary key is family_id, so a
-- family has at most one row and the cycle is the same on every call (the webhook copies the longest-running Plus of a
-- family's subscribers into that row). supabase/tests/billing-sos/billing_sos_fixes.test.sql holds it to that.

/* ---------- 1. A checkout records its plan step ---------- */
-- Checkouts paid before this are taken as applied (that is what 'paid' meant); only when the column is first added,
-- so a second run never marks a checkout that was claimed and cut off since.
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'practice_checkouts' and column_name = 'plan_applied_at') then
    alter table public.practice_checkouts add column plan_applied_at timestamptz;
    update public.practice_checkouts set plan_applied_at = coalesce(completed_at, now()) where status = 'paid';
  end if;
end $$;
-- Where the period this checkout paid for ends: the renewal's start_date, for a retry that sets the renewal up.
alter table public.practice_checkouts add column if not exists renewal_start timestamptz;

-- The plan step of a claimed checkout, for the claim that asks (p_claimed_at is the completed_at its claim wrote):
--   'lost'    the checkout is gone, pending again or claimed by another call: nothing is changed;
--   'already' its plan step was done before: nothing is changed, renewal_start is where that put the period's end;
--   'changed' the practice's plan or date is no longer what the caller worked from (p_expect_*): nothing is changed,
--             the caller reads again;
--   'applied' the practice's plan is written and the checkout says so, together.
-- p_plan null keeps the practice's plan and billing period and moves only its date (a later checkout owns the plan).
create or replace function public.apply_checkout_plan(
  p_checkout uuid, p_claimed_at timestamptz, p_expect_plan text, p_expect_until timestamptz,
  p_plan text, p_plan_until timestamptz, p_billing_period text, p_renewal_start timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c practice_checkouts; n int;
begin
  select * into c from practice_checkouts where id = p_checkout for update;
  if c.id is null or c.status <> 'paid' or c.completed_at is distinct from p_claimed_at then
    return jsonb_build_object('outcome', 'lost');
  end if;
  if c.plan_applied_at is not null then
    return jsonb_build_object('outcome', 'already', 'renewal_start', c.renewal_start);
  end if;
  if p_plan_until is null or p_renewal_start is null then raise exception 'plan dates required'; end if;
  update organizations
     set plan = coalesce(p_plan, plan),
         plan_until = p_plan_until,
         billing_period = case when p_plan is null then billing_period else p_billing_period end
   where id = c.org_id and plan is not distinct from p_expect_plan and plan_until is not distinct from p_expect_until;
  get diagnostics n = row_count;
  if n = 0 then return jsonb_build_object('outcome', 'changed'); end if;
  update practice_checkouts set plan_applied_at = now(), renewal_start = p_renewal_start where id = c.id;
  return jsonb_build_object('outcome', 'applied', 'renewal_start', p_renewal_start);
end $$;
revoke all on function public.apply_checkout_plan(uuid, timestamptz, text, timestamptz, text, timestamptz, text, timestamptz) from public, anon, authenticated;
grant execute on function public.apply_checkout_plan(uuid, timestamptz, text, timestamptz, text, timestamptz, text, timestamptz) to service_role;

/* ---------- 2. A paid renewal never shortens, in one statement ---------- */
-- Answers the practice's plan and its date after the write, or null when there is no such practice.
create or replace function public.extend_practice_plan(p_org uuid, p_until timestamptz)
returns jsonb language sql security definer set search_path = public as $$
  with u as (
    update organizations set plan_until = greatest(plan_until, p_until) where id = p_org returning plan, plan_until)
  select jsonb_build_object('plan', u.plan, 'plan_until', u.plan_until) from u;
$$;
revoke all on function public.extend_practice_plan(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.extend_practice_plan(uuid, timestamptz) to service_role;

/* ---------- 3. A credit works whatever the family's Plus says ---------- */
-- As in 20261102000000_year_end_audit.sql, with one change: "plus required" is raised only when there is no credit
-- to use (it was raised before the credit was looked for). Any credit counts, bought or given by an admin: both are
-- a session the family already has.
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
  -- Preserve an already-active practice connection and its explicit consent.
  select id into lid from family_links where family_id = p_family and org_id = oid and status = 'active' and (expires_at is null or expires_at > now());
  if lid is not null then
    -- Someone in recovery asking for help in a session a helper opened joins it. An urgent line in the thread alerts the
    -- crisis line, and makes them who the next answer reaches.
    if i_am_recovery(p_family) and not crisis_link_open_to_me(lid) then
      insert into crisis_participants(link_id, member_id) values (lid, my_member_id(p_family))
      on conflict (link_id, member_id) do update set joined_at = now();
      insert into care_messages(family_id, org_id, sender_member_id, text, urgent)
      values (p_family, oid, my_member_id(p_family), 'Asked for help here. / Pidió ayuda aquí.', true);
    end if;
    return lid;
  end if;

  select coalesce(scope_on(jsonb_build_object('v', value), 'v'), false) into needs_plus from app_config where key = 'crisis_requires_plus';

  select * into cyc from crisis_cycle(p_family);
  if family_is_premium(p_family)
     and not exists (select 1 from crisis_sessions where family_id = p_family and source = 'included' and started_at >= cyc.cycle_start) then
    src := 'included';
  else
    select id into credit from crisis_credits where family_id = p_family and used_at is null and refunded_at is null order by created_at limit 1 for update skip locked;
    if credit is null then
      -- Nothing to start with: "get Plus" where the session is a Plus benefit and the family has none, else "buy one".
      if coalesce(needs_plus, false) and not family_is_premium(p_family) then raise exception 'plus required'; end if;
      raise exception 'purchase required';
    end if;
    src := 'purchased';
    update crisis_credits set used_at = now() where id = credit;
  end if;

  insert into family_links(family_id, org_id, status, kind, scopes, expires_at, connected_by)
  values (p_family, oid, 'active', 'crisis',
          '{"money":false,"meetings":false,"appointments":false,"meds":false,"tests":false,"plan":false,"checkins":false,"chat":false}',
          now() + interval '24 hours', my_member_id(p_family))
  on conflict (family_id, org_id) do update
    -- Expired/revoked consent must not be revived by starting a new SOS session.
    -- Ended ongoing care keeps its end (and an earlier crisis row the one it already carries).
    set status = 'active', kind = 'crisis', scopes = excluded.scopes,
        care_ended_at = case when family_links.kind = 'ongoing' then family_links.revoked_at else family_links.care_ended_at end,
        care_ended_by = case when family_links.kind = 'ongoing' then family_links.ended_by else family_links.care_ended_by end,
        care_end_note = case when family_links.kind = 'ongoing' then family_links.end_note else family_links.care_end_note end,
        expires_at = now() + interval '24 hours', revoked_at = null, ended_by = null, end_note = null, connected_by = excluded.connected_by,
        connected_at = now(), ai_allowed = false
  returning id into lid;

  insert into crisis_sessions(family_id, link_id, started_by, ends_at, source, credit_id)
  values (p_family, lid, my_member_id(p_family), now() + interval '24 hours', src, credit);
  return lid;
end $$;
revoke all on function public.start_crisis_session(uuid) from public, anon;
grant execute on function public.start_crisis_session(uuid) to authenticated;
notify pgrst, 'reload schema';
