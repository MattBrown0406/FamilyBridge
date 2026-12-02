-- 20261202000700_billing_sos_fixes.sql: a paid checkout's plan step is one statement and records itself (never
-- missing, never twice); a renewal's extension never shortens; an SOS credit works whatever the family's Plus says;
-- and the SOS cycle of a family is one row, the same on every call.
-- Roles are played as PostgREST does (set role + request.jwt.claims). One transaction, rolled back. Local database only:
-- the SOS sessions started here exist only inside this transaction.
begin;
create function pg_temp.ok(cond boolean, what text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', what; end if;
end $$;
create function pg_temp.be(uid uuid) returns void language plpgsql as $$
begin
  reset role;
  if uid is null then
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    return;
  end if;
  perform set_config('request.jwt.claim.sub', uid::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;
-- What a call answers: 'ok', or the error's message.
create function pg_temp.try(q text) returns text language plpgsql as $$
begin
  execute q;
  return 'ok';
exception when others then
  return sqlerrm;
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated, service_role;

\set org '''00000000-0000-0000-0000-0000000870c1'''
\set org2 '''00000000-0000-0000-0000-0000000870c2'''
\set line '''00000000-0000-0000-0000-0000000870c9'''
\set ck1 '''00000000-0000-0000-0000-0000000871a1'''
\set ck2 '''00000000-0000-0000-0000-0000000871a2'''
\set ck3 '''00000000-0000-0000-0000-0000000871a3'''
\set ck4 '''00000000-0000-0000-0000-0000000871a4'''
\set t0 '''2026-12-02 10:00:00.123+00'''
\set f1 '''00000000-0000-0000-0000-0000000872f1'''
\set f2 '''00000000-0000-0000-0000-0000000872f2'''
\set f3 '''00000000-0000-0000-0000-0000000872f3'''
\set f4 '''00000000-0000-0000-0000-0000000872f4'''
\set f5 '''00000000-0000-0000-0000-0000000872f5'''
\set u1 '''00000000-0000-0000-0000-0000000873a1'''
\set u2 '''00000000-0000-0000-0000-0000000873a2'''
\set u3 '''00000000-0000-0000-0000-0000000873a3'''
\set u4 '''00000000-0000-0000-0000-0000000873a4'''
\set u5 '''00000000-0000-0000-0000-0000000873a5'''
\set u6 '''00000000-0000-0000-0000-0000000873a6'''

insert into auth.users(id) values (:u1), (:u2), (:u3), (:u4), (:u5), (:u6);
set local session_replication_role = replica;
insert into organizations(id, name, kind, plan, plan_until) values (:org, 'Paying practice', 'therapist', 'none', null), (:org2, 'On a plan', 'therapist', 'solo', '2027-01-10 00:00:00+00');
insert into practice_checkouts(id, org_id, plan, period, amount_cents, square_order_id, status, completed_at) values
  (:ck1, :org, 'solo', 'monthly', 14900, 'ORD-8701', 'paid', :t0),
  (:ck2, :org, 'solo', 'monthly', 14900, 'ORD-8702', 'pending', null),
  (:ck3, :org, 'practice', 'monthly', 39900, 'ORD-8703', 'paid', '2026-12-02 11:00:00+00'),
  (:ck4, :org2, 'solo', 'monthly', 14900, 'ORD-8704', 'paid', '2026-12-02 12:00:00+00');
insert into families(id, name, invite_code) values (:f1, 'No credit', 'SOS87201'), (:f2, 'Given a credit', 'SOS87202'), (:f3, 'Bought a credit', 'SOS87203'),
  (:f4, 'Has Plus', 'SOS87204'), (:f5, 'Refunded', 'SOS87205');
insert into family_members(id, family_id, user_id, name, role, status) values
  ('00000000-0000-0000-0000-0000000874b1', :f1, :u1, 'Ann', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000874b2', :f2, :u2, 'Bea', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000874b3', :f3, :u3, 'Cal', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000874b4', :f4, :u4, 'Dee', 'parent', 'active'),
  ('00000000-0000-0000-0000-0000000874b6', :f4, :u6, 'Eli', 'spouse', 'active'),
  ('00000000-0000-0000-0000-0000000874b5', :f5, :u5, 'Fay', 'parent', 'active');
set local session_replication_role = origin;

/* ---------- 1. A checkout's plan step: one statement, recorded, never twice ---------- */
-- The two columns are there, and only the server may run the function.
select pg_temp.ok((select count(*) = 2 from information_schema.columns where table_schema = 'public' and table_name = 'practice_checkouts'
                    and column_name in ('plan_applied_at', 'renewal_start')), 'practice_checkouts records its plan step');
select pg_temp.ok(not has_function_privilege('authenticated', 'public.apply_checkout_plan(uuid, timestamptz, text, timestamptz, text, timestamptz, text, timestamptz)', 'execute')
                  and not has_function_privilege('anon', 'public.apply_checkout_plan(uuid, timestamptz, text, timestamptz, text, timestamptz, text, timestamptz)', 'execute')
                  and has_function_privilege('service_role', 'public.apply_checkout_plan(uuid, timestamptz, text, timestamptz, text, timestamptz, text, timestamptz)', 'execute'),
                  'apply_checkout_plan is for the server only');
select pg_temp.ok(not has_function_privilege('authenticated', 'public.extend_practice_plan(uuid, timestamptz)', 'execute')
                  and not has_function_privilege('anon', 'public.extend_practice_plan(uuid, timestamptz)', 'execute')
                  and has_function_privilege('service_role', 'public.extend_practice_plan(uuid, timestamptz)', 'execute'),
                  'extend_practice_plan is for the server only');
set local role service_role;
-- A claim that isn't the caller's (another call's time), a checkout that is pending, one that doesn't exist: nothing.
select pg_temp.ok(apply_checkout_plan(:ck1, '2026-12-02 10:00:01+00', 'none', null, 'solo', '2027-01-03 23:59:59+00', 'monthly', '2027-01-02 10:00:00+00') ->> 'outcome' = 'lost', 'another call''s claim is not applied');
select pg_temp.ok(apply_checkout_plan(:ck2, null, 'none', null, 'solo', '2027-01-03 23:59:59+00', 'monthly', '2027-01-02 10:00:00+00') ->> 'outcome' = 'lost', 'a pending checkout is not applied');
select pg_temp.ok(apply_checkout_plan('00000000-0000-0000-0000-0000000871ff', :t0, 'none', null, 'solo', '2027-01-03 23:59:59+00', 'monthly', '2027-01-02 10:00:00+00') ->> 'outcome' = 'lost', 'no such checkout');
-- The practice is no longer as the caller read it: nothing, and the checkout stays unapplied.
select pg_temp.ok(apply_checkout_plan(:ck1, :t0, 'solo', null, 'solo', '2027-01-03 23:59:59+00', 'monthly', '2027-01-02 10:00:00+00') ->> 'outcome' = 'changed', 'a plan that changed meanwhile is read again');
select pg_temp.ok(apply_checkout_plan(:ck1, :t0, 'none', '2026-12-25 00:00:00+00', 'solo', '2027-01-03 23:59:59+00', 'monthly', '2027-01-02 10:00:00+00') ->> 'outcome' = 'changed', 'so is a date that changed');
reset role;
select pg_temp.ok((select plan = 'none' and plan_until is null from organizations where id = :org), 'nothing was written by those');
select pg_temp.ok((select plan_applied_at is null and renewal_start is null from practice_checkouts where id = :ck1), 'and the checkout still says its plan isn''t on');
-- The claim's own call: the plan is on and the checkout says so, together.
set local role service_role;
select pg_temp.ok(apply_checkout_plan(:ck1, :t0, 'none', null, 'solo', '2027-01-03 23:59:59+00', 'monthly', '2027-01-02 10:00:00+00') ->> 'outcome' = 'applied', 'the plan step is applied');
reset role;
select pg_temp.ok((select plan = 'solo' and plan_until = '2027-01-03 23:59:59+00' and billing_period = 'monthly' from organizations where id = :org), 'the practice is on the plan it paid for');
select pg_temp.ok((select plan_applied_at is not null and renewal_start = '2027-01-02 10:00:00+00' from practice_checkouts where id = :ck1), 'the checkout records it, and where its renewal starts');
-- Asked again (a retry, a second call): not a second period, and the first one's renewal start comes back.
set local role service_role;
select pg_temp.ok(apply_checkout_plan(:ck1, :t0, 'solo', '2027-01-03 23:59:59+00', 'solo', '2027-02-03 23:59:59+00', 'monthly', '2027-02-02 10:00:00+00')
                  = jsonb_build_object('outcome', 'already', 'renewal_start', '2027-01-02 10:00:00+00'::timestamptz), 'a second ask changes nothing and answers the first one''s renewal start');
reset role;
select pg_temp.ok((select plan_until = '2027-01-03 23:59:59+00' from organizations where id = :org), 'the plan is not extended twice for one payment');
-- A checkout a later one overtook: only the date moves (p_plan null keeps the plan and how it is billed).
set local role service_role;
select pg_temp.ok(apply_checkout_plan(:ck3, '2026-12-02 11:00:00+00', 'solo', '2027-01-03 23:59:59+00', null, '2027-01-14 00:00:00+00', null, '2027-01-14 00:00:00+00') ->> 'outcome' = 'applied', 'time added to the plan a later checkout owns');
reset role;
select pg_temp.ok((select plan = 'solo' and billing_period = 'monthly' and plan_until = '2027-01-14 00:00:00+00' from organizations where id = :org), 'plan and billing period kept, date moved');
-- Dates are required (a null would take the plan's date away).
set local role service_role;
select pg_temp.ok(pg_temp.try($q$select apply_checkout_plan('00000000-0000-0000-0000-0000000871a4', '2026-12-02 12:00:00+00', 'solo', '2027-01-10 00:00:00+00', 'solo', null, 'monthly', null)$q$) = 'plan dates required', 'a plan step without dates is refused');
reset role;
select pg_temp.ok((select plan_until = '2027-01-10 00:00:00+00' from organizations where id = :org2) and (select plan_applied_at is null from practice_checkouts where id = :ck4), 'and nothing is written');
-- A checkout paid before the column existed is taken as applied once, when the column is added; a second run of the
-- migration never marks one claimed since (its plan step is still to do).
\ir ../../migrations/20261202000700_billing_sos_fixes.sql
select pg_temp.ok((select plan_applied_at is null from practice_checkouts where id = :ck4), 'running the migration again leaves an unapplied checkout unapplied');

/* ---------- 2. A renewal's extension never shortens ---------- */
set local role service_role;
select pg_temp.ok(extend_practice_plan(:org2, '2026-12-20 00:00:00+00') = jsonb_build_object('plan', 'solo', 'plan_until', '2027-01-10 00:00:00+00'::timestamptz), 'an earlier date leaves the plan''s date');
select pg_temp.ok(extend_practice_plan(:org2, '2027-02-10 23:59:59+00') ->> 'plan' = 'solo', 'a later date is taken');
select pg_temp.ok(extend_practice_plan('00000000-0000-0000-0000-0000000870ff', '2027-02-10 23:59:59+00') is null, 'no such practice answers null');
reset role;
select pg_temp.ok((select plan_until = '2027-02-10 23:59:59+00' from organizations where id = :org2), 'the plan runs to the later date');
update organizations set plan_until = null where id = :org2;
set local role service_role;
select pg_temp.ok((extend_practice_plan(:org2, '2027-03-01 00:00:00+00') ->> 'plan_until')::timestamptz = '2027-03-01 00:00:00+00', 'a plan with no date gets the paid one');
reset role;

/* ---------- 3. An SOS credit works whatever the family's Plus says ---------- */
insert into organizations(id, name, kind, connect_code, is_crisis_line) values (:line, 'Crisis line', 'interventionist', 'SOS87LN', true);
insert into app_config(key, value) values ('crisis_requires_plus', 'true') on conflict (key) do update set value = excluded.value;
insert into crisis_credits(family_id, source) values (:f2, 'admin');
insert into crisis_credits(family_id, source, transaction_id) values (:f3, 'iap', 'tx-8703');
insert into crisis_credits(family_id, source, transaction_id, refunded_at) values (:f5, 'iap', 'tx-8705', now());
insert into family_subscriptions(family_id, subscriber_user_id, product_id, period_start, active_until) values (:f4, :u4, 'plus', now() - interval '10 days', now() + interval '20 days');
-- Plus is required and the family has neither Plus nor a credit: "plus required", as before.
select pg_temp.be(:u1);
select pg_temp.ok(pg_temp.try(format('select start_crisis_session(%L)', :f1)) = 'plus required', 'no Plus and no credit: plus required');
-- A credit an admin gave, and one the family bought, start the session without Plus (they were refused before).
select pg_temp.be(:u2);
select pg_temp.ok(start_crisis_session(:f2) is not null, 'a credit given by an admin starts the session without Plus');
select pg_temp.be(:u3);
select pg_temp.ok(start_crisis_session(:f3) is not null, 'a credit that was paid for starts the session without Plus');
-- A refunded credit is no credit.
select pg_temp.be(:u5);
select pg_temp.ok(pg_temp.try(format('select start_crisis_session(%L)', :f5)) = 'plus required', 'a refunded credit doesn''t count');
-- A family with Plus uses its included session, not a credit.
select pg_temp.be(:u4);
select pg_temp.ok(start_crisis_session(:f4) is not null, 'a family with Plus starts its included session');
select pg_temp.be(null);
select pg_temp.ok((select count(*) = 2 from crisis_sessions where family_id in (:f2, :f3) and source = 'purchased' and credit_id is not null), 'the credits paid for those two sessions');
select pg_temp.ok((select count(*) = 2 from crisis_credits where family_id in (:f2, :f3) and used_at is not null), 'and each is used once');
select pg_temp.ok((select source = 'included' and credit_id is null from crisis_sessions where family_id = :f4), 'Plus used the included session');
select pg_temp.ok(not exists (select 1 from crisis_sessions where family_id in (:f1, :f5)), 'the refused families have no session');
-- With the setting off, a family with nothing is asked to buy one, as before.
update app_config set value = 'false' where key = 'crisis_requires_plus';
select pg_temp.be(:u1);
select pg_temp.ok(pg_temp.try(format('select start_crisis_session(%L)', :f1)) = 'purchase required', 'setting off, no credit: purchase required');
select pg_temp.be(null);

/* ---------- 4. The SOS cycle is one row for a family, the same on every call ---------- */
-- family_subscriptions holds one row per family (its primary key), so crisis_cycle's join can't find two.
select pg_temp.ok((select array_agg(a.attname::text order by a.attname) = array['family_id']
                     from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
                    where i.indrelid = 'public.family_subscriptions'::regclass and i.indisprimary), 'family_subscriptions has one row per family');
-- Two members of the family each with their own Plus (plus_subscribers), on different periods: the cycle is the
-- family's one row, whatever their rows say.
insert into plus_subscribers(user_id, product_id, period_start, active_until) values
  (:u4, 'plus', now() - interval '10 days', now() + interval '20 days'),
  (:u6, 'plus', now() - interval '3 days', now() + interval '27 days');
select pg_temp.ok((select count(*) = 1 from crisis_cycle(:f4)), 'one cycle');
select pg_temp.ok((select c.cycle_start = s.period_start and c.cycle_end = s.active_until from crisis_cycle(:f4) c, family_subscriptions s where s.family_id = :f4), 'the family''s own Plus period');
select pg_temp.ok((select (select c from crisis_cycle(:f4) c) = (select c from crisis_cycle(:f4) c)), 'the same on every call');
-- No Plus period on file: the UTC calendar month, one row.
select pg_temp.ok((select count(*) = 1 and min(cycle_start) = date_trunc('month', now() at time zone 'UTC') at time zone 'UTC' from crisis_cycle(:f1)), 'no Plus period: the UTC month');

select 'billing_sos_fixes: ok';
rollback;
