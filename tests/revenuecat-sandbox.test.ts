// Sandbox (TestFlight, App Review) RevenueCat events are test money on real accounts: they may start an entitlement or
// move it to a later date, never shorten, cancel or end one, never take over or stop a Square subscription, and grant
// an SOS credit only where REVENUECAT_SANDBOX_CREDITS is 'true'.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;
const U = '00000000-0000-0000-0000-0000000000bb';
const U2 = '00000000-0000-0000-0000-0000000000cc';
const F = 'fam-1';
const CRISIS = 'com.familybridgeapp.app.crisis_moderation_daily';
const PLUS = 'com.familybridgeapp.app.family_monthly';
const SOLO = 'com.familybridgeapp.app.provider_monthly_v2';
const DAY = 864e5;
const iso = (ms: number) => new Date(ms).toISOString();

function makeDb(tables: Record<string, Row[]>, fail: (t: string, op: string) => boolean | string) {
  const key: Record<string, string> = { plus_subscribers: 'user_id', family_subscriptions: 'family_id', crisis_credits: 'transaction_id' };
  const writes: string[] = [];
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let op = 'select', val: Row = {}, one = false, lim = 0;
    const run = () => {
      const rows = (tables[t] ??= []);
      const hit = fail(t, op); // true, or the error code to answer with
      if (hit) return { data: null, error: { message: `${t}.${op} failed`, code: typeof hit === 'string' ? hit : '57014' } };
      if (op !== 'select') writes.push(`${op} ${t}`);
      const match = rows.filter((r) => f.every((fn) => fn(r)));
      if (op === 'update') { match.forEach((r) => Object.assign(r, val)); return { data: match, error: null }; }
      if (op === 'upsert') { const k = key[t] ?? 'id'; const ex = rows.find((r) => r[k] === val[k]); if (ex) Object.assign(ex, val); else rows.push({ ...val }); return { data: null, error: null }; }
      const out = lim ? match.slice(0, lim) : match;
      return { data: one ? out[0] ?? null : out, error: null };
    };
    const q: any = {
      select: () => q, order: () => q,
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
      not: (c: string, o: string, v: unknown) => (f.push((r) => (r[c] ?? null) !== v), q),
      gt: () => q, is: (c: string, v: unknown) => (f.push((r) => (r[c] ?? null) === v), q),
      in: (c: string, vs: unknown[]) => (f.push((r) => vs.includes(r[c])), q),
      limit: (n: number) => ((lim = n), q),
      update: (v: Row) => ((op = 'update'), (val = v), q),
      upsert: (v: Row) => ((op = 'upsert'), (val = v), q),
      delete: () => ((op = 'delete'), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      then: (res: any, rej: any) => { try { res(run()); } catch (e) { rej(e); } },
    };
    return q;
  };
  return { db: { from, rpc: async () => ({ data: null, error: null }) }, writes };
}


function load(tables: Record<string, Row[]>, env: Record<string, string> = {}) {
  const { db, writes } = makeDb(tables, () => false);
  const cancels: string[] = [];
  const logged: unknown[][] = [];
  let handler: any;
  const allEnv: Record<string, string> = { REVENUECAT_WEBHOOK_SECRET: 's', SUPABASE_URL: 'https://x', SUPABASE_SERVICE_ROLE_KEY: 'k', ...env };
  const keep = (lines: string[]) => lines;
  loadModule('supabase/functions/revenuecat-webhook/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/square.ts': {
      cancelSquareSubscription: async (_a: unknown, org: string) => { cancels.push(org); return true; }, paidThrough: (x: string) => x,
      sq: async () => ({}), SQUARE_CANCEL_FAILED_NOTE: 'n', addNote: () => keep, withoutNotes: () => keep, editNote: async () => {},
    },
  }, {
    Deno: { env: { get: (k: string) => allEnv[k] }, serve: (h: any) => { handler = h; } },
    console: { ...console, log: (...a: unknown[]) => logged.push(a), error: (...a: unknown[]) => logged.push(a) },
  });
  const send = async (event: Row) => {
    const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 's' }, body: JSON.stringify({ event }) }));
    return { status: r.status, text: await r.text() };
  };
  return { send, writes, tables, cancels, logged };
}

const member = () => [{ id: 'm1', family_id: F, user_id: U, status: 'active', created_at: '2026-01-01' }];

test('a SANDBOX SOS purchase grants no credit by default (logged, 200); with REVENUECAT_SANDBOX_CREDITS=true it does', async () => {
  const off = load({ family_members: member(), crisis_credits: [] });
  const r = await off.send({ type: 'NON_RENEWING_PURCHASE', environment: 'SANDBOX', app_user_id: U, product_id: CRISIS, transaction_id: 'SBX1' });
  assert.equal(r.status, 200);
  assert.deepEqual(off.tables.crisis_credits, []);
  assert.ok(off.logged.some((a) => JSON.stringify(a).includes('SBX1')), 'the transaction is logged');
  const on = load({ family_members: member(), crisis_credits: [] }, { REVENUECAT_SANDBOX_CREDITS: 'true' });
  assert.equal((await on.send({ type: 'NON_RENEWING_PURCHASE', environment: 'SANDBOX', app_user_id: U, product_id: CRISIS, transaction_id: 'SBX2' })).status, 200);
  assert.equal(on.tables.crisis_credits.length, 1);
  const prod = load({ family_members: member(), crisis_credits: [] });
  await prod.send({ type: 'NON_RENEWING_PURCHASE', environment: 'PRODUCTION', app_user_id: U, product_id: CRISIS, transaction_id: 'P1' });
  assert.equal(prod.tables.crisis_credits.length, 1, 'a real purchase still grants one');
});

test("a SANDBOX EXPIRATION, refund or earlier expiry never shortens the same user's real Plus", async () => {
  const until = iso(Date.now() + 60 * DAY);
  for (const ev of [
    { type: 'EXPIRATION' },
    { type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT', expiration_at_ms: Date.now() - 1000 }, // a refund
    { type: 'RENEWAL', expiration_at_ms: Date.now() + DAY, purchased_at_ms: Date.now() },
  ]) {
    const h = load({ family_members: member(), plus_subscribers: [{ user_id: U, product_id: PLUS, active_until: until, period_start: '2026-10-15T00:00:00Z' }], family_subscriptions: [{ family_id: F, subscriber_user_id: U, active_until: until }] });
    assert.equal((await h.send({ environment: 'SANDBOX', app_user_id: U, product_id: PLUS, ...ev })).status, 200, ev.type);
    assert.equal(h.tables.plus_subscribers[0].active_until, until, ev.type);
    assert.equal(h.tables.family_subscriptions[0].active_until, until, ev.type);
    assert.deepEqual(h.writes, [], ev.type);
  }
  // A later sandbox date moves it on, keeping the running subscription's billing cycle.
  const later = load({ family_members: member(), plus_subscribers: [{ user_id: U, product_id: PLUS, active_until: until, period_start: '2026-10-15T00:00:00Z' }], family_subscriptions: [] });
  await later.send({ type: 'RENEWAL', environment: 'SANDBOX', app_user_id: U, product_id: PLUS, expiration_at_ms: Date.now() + 90 * DAY, purchased_at_ms: Date.now() });
  assert.ok(new Date(later.tables.plus_subscribers[0].active_until).getTime() > Date.now() + 80 * DAY);
  assert.equal(later.tables.plus_subscribers[0].period_start, '2026-10-15T00:00:00Z');
  // The same EXPIRATION from production still ends it.
  const prod = load({ family_members: member(), plus_subscribers: [{ user_id: U, product_id: PLUS, active_until: until }], family_subscriptions: [] });
  await prod.send({ type: 'EXPIRATION', environment: 'PRODUCTION', app_user_id: U, product_id: PLUS });
  assert.ok(new Date(prod.tables.plus_subscribers[0].active_until).getTime() <= Date.now());
});

test('a SANDBOX purchase unlocks Plus for a family that has none', async () => {
  const h = load({ family_members: member(), plus_subscribers: [], family_subscriptions: [] });
  const exp = Date.now() + 5 * 60e3; // sandbox periods are minutes
  assert.equal((await h.send({ type: 'INITIAL_PURCHASE', environment: 'SANDBOX', app_user_id: U, product_id: PLUS, expiration_at_ms: exp, purchased_at_ms: Date.now() })).status, 200);
  assert.equal(h.tables.plus_subscribers[0].active_until, iso(exp));
  assert.equal(h.tables.family_subscriptions[0]?.family_id, F);
  assert.equal(h.tables.family_subscriptions[0].active_until, iso(exp));
  // One without an expiration isn't taken as open-ended.
  const open = load({ family_members: member(), plus_subscribers: [], family_subscriptions: [] });
  await open.send({ type: 'NON_RENEWING_PURCHASE', environment: 'SANDBOX', app_user_id: U, product_id: PLUS });
  assert.deepEqual(open.tables.plus_subscribers, []);
});

const practice = (bill: Row, planUntil: string | null) => ({
  org_staff: [{ org_id: 'o1', user_id: U, role: 'owner', status: 'active', created_at: '1' }],
  practice_billing: [{ org_id: 'o1', ...bill }],
  organizations: [{ id: 'o1', plan: 'solo', plan_until: planUntil }],
});

test("a SANDBOX expiration, refund, failed renewal or shorter renewal never ends or marks the owner's real App Store plan", async () => {
  const until = iso(Date.now() + 20 * DAY);
  for (const ev of [
    { type: 'EXPIRATION', expiration_at_ms: Date.now() },
    { type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT', expiration_at_ms: Date.now() - 1000 }, // a refund
    { type: 'BILLING_ISSUE' },
    { type: 'RENEWAL', expiration_at_ms: Date.now() + DAY },
  ]) {
    const h = load(practice({ source: 'apple', apple_user_id: U, status: 'active', plan: 'solo', period: 'monthly', updated_at: iso(Date.now() - DAY) }, until));
    assert.equal((await h.send({ environment: 'SANDBOX', app_user_id: U, product_id: SOLO, purchased_at_ms: Date.now() - 3600e3, ...ev })).status, 200, ev.type);
    assert.equal(h.tables.organizations[0].plan_until, until, ev.type);
    assert.equal(h.tables.practice_billing[0].status, 'active', ev.type);
    assert.deepEqual(h.writes, [], ev.type);
  }
});

test('a SANDBOX purchase never takes over or stops a Square subscription, even a lapsed one', async () => {
  for (const planUntil of [iso(Date.now() + 10 * DAY), iso(Date.now() - DAY)]) {
    const h = load(practice({ source: 'square', status: 'active', square_subscription_id: 'SQ1', plan: 'solo', period: 'monthly' }, planUntil));
    assert.equal((await h.send({ type: 'INITIAL_PURCHASE', environment: 'SANDBOX', app_user_id: U, product_id: SOLO, expiration_at_ms: Date.now() + 30 * DAY, purchased_at_ms: Date.now() })).status, 200);
    assert.deepEqual(h.cancels, []);
    assert.equal(h.tables.practice_billing[0].source, 'square');
    assert.equal(h.tables.organizations[0].plan_until, planUntil);
  }
});

test('a SANDBOX purchase unlocks a practice plan for an owner with none', async () => {
  const h = load({ org_staff: [{ org_id: 'o1', user_id: U, role: 'owner', status: 'active', created_at: '1' }], practice_billing: [], organizations: [{ id: 'o1', plan: 'none', plan_until: null }] });
  const exp = Date.now() + 5 * 60e3;
  assert.equal((await h.send({ type: 'INITIAL_PURCHASE', environment: 'SANDBOX', app_user_id: U, product_id: SOLO, expiration_at_ms: exp, purchased_at_ms: Date.now() })).status, 200);
  assert.equal(h.tables.organizations[0].plan, 'solo');
  assert.equal(h.tables.organizations[0].plan_until, iso(exp));
  assert.equal(h.tables.practice_billing[0].source, 'apple');
});

test('a SANDBOX transfer moves and copies nothing (logged, 200)', async () => {
  const until = iso(Date.now() + 300 * DAY);
  const h = load({ family_members: [{ id: 'm2', family_id: 'F2', user_id: U2, status: 'active', created_at: '1' }], plus_subscribers: [{ user_id: U, product_id: PLUS, active_until: until }], practice_billing: [{ org_id: 'o1', source: 'apple', apple_user_id: U }], family_subscriptions: [] });
  assert.equal((await h.send({ type: 'TRANSFER', environment: 'SANDBOX', transferred_from: [U], transferred_to: [U2] })).status, 200);
  assert.deepEqual(h.tables.plus_subscribers, [{ user_id: U, product_id: PLUS, active_until: until }], 'nothing copied to the new account, nothing removed');
  assert.deepEqual(h.tables.family_subscriptions, []);
  assert.equal(h.tables.practice_billing[0].apple_user_id, U);
  assert.deepEqual(h.writes, []);
  assert.ok(h.logged.some((a) => JSON.stringify(a).includes('transfer')));
});

// Round 64: the practice write replaces the whole plan (tier, payer, status), so a sandbox purchase is applied only to
// a practice with no running plan and no live row of another payer.
const PRAC = 'com.familybridgeapp.app.practice_monthly';
const owner = [{ org_id: 'o1', user_id: U, role: 'owner', status: 'active', created_at: '1' }];

test("a SANDBOX Solo purchase on the last day of a real Practice plan doesn't downgrade it", async () => {
  const until = iso(Date.now() + 12 * 3600e3);
  const bill = { org_id: 'o1', source: 'apple', apple_user_id: U, status: 'canceling', plan: 'practice', period: 'monthly', updated_at: iso(Date.now() - 20 * DAY) };
  const h = load({ org_staff: owner, practice_billing: [{ ...bill }], organizations: [{ id: 'o1', plan: 'practice', plan_until: until, billing_period: 'monthly' }] });
  assert.equal((await h.send({ type: 'INITIAL_PURCHASE', environment: 'SANDBOX', app_user_id: U, product_id: SOLO, expiration_at_ms: Date.now() + DAY, purchased_at_ms: Date.now() })).status, 200);
  assert.deepEqual(h.tables.organizations[0], { id: 'o1', plan: 'practice', plan_until: until, billing_period: 'monthly' });
  assert.deepEqual(h.tables.practice_billing[0], bill);
  assert.deepEqual(h.writes, []);
});

test("a SANDBOX purchase doesn't replace an admin-set organization plan", async () => {
  const until = iso(Date.now() + 6 * 3600e3);
  const h = load({ org_staff: owner, practice_billing: [], organizations: [{ id: 'o1', plan: 'organization', plan_until: until, billing_period: 'monthly' }] });
  assert.equal((await h.send({ type: 'INITIAL_PURCHASE', environment: 'SANDBOX', app_user_id: U, product_id: SOLO, expiration_at_ms: Date.now() + DAY, purchased_at_ms: Date.now() })).status, 200);
  assert.equal(h.tables.organizations[0].plan, 'organization');
  assert.equal(h.tables.organizations[0].plan_until, until);
  assert.deepEqual(h.tables.practice_billing, []);
});

test("a SANDBOX purchase by a new owner never takes the plan off its real App Store payer, whose renewal still lands", async () => {
  const X = '00000000-0000-0000-0000-0000000000dd';
  for (const until of [iso(Date.now() + 10 * 3600e3), iso(Date.now() - 3600e3)]) { // running, or just lapsed
    const h = load({
      org_staff: [...owner, { org_id: 'o1', user_id: X, role: 'staff', status: 'active', created_at: '0' }],
      practice_billing: [{ org_id: 'o1', source: 'apple', apple_user_id: X, status: 'active', plan: 'practice', period: 'monthly', updated_at: iso(Date.now() - 20 * DAY) }],
      organizations: [{ id: 'o1', plan: 'practice', plan_until: until, billing_period: 'monthly' }],
    });
    assert.equal((await h.send({ type: 'INITIAL_PURCHASE', environment: 'SANDBOX', app_user_id: U, product_id: SOLO, expiration_at_ms: Date.now() + DAY, purchased_at_ms: Date.now() })).status, 200);
    assert.equal(h.tables.practice_billing[0].apple_user_id, X);
    assert.equal(h.tables.organizations[0].plan, 'practice');
    const exp = Date.now() + 31 * DAY;
    const r = await h.send({ type: 'RENEWAL', environment: 'PRODUCTION', app_user_id: X, product_id: PRAC, expiration_at_ms: exp, purchased_at_ms: Date.now() });
    assert.deepEqual([r.status, r.text], [200, 'ok']);
    assert.equal(h.tables.organizations[0].plan_until, iso(exp));
  }
});

test("a SANDBOX renewal of the same buyer's own lapsed sandbox plan still renews it", async () => {
  const h = load({ org_staff: owner, practice_billing: [], organizations: [{ id: 'o1', plan: 'none', plan_until: null }] });
  await h.send({ type: 'INITIAL_PURCHASE', environment: 'SANDBOX', app_user_id: U, product_id: SOLO, expiration_at_ms: Date.now() - 1000, purchased_at_ms: Date.now() - 5 * 60e3 });
  const exp = Date.now() + 5 * 60e3;
  assert.equal((await h.send({ type: 'RENEWAL', environment: 'SANDBOX', app_user_id: U, product_id: SOLO, expiration_at_ms: exp, purchased_at_ms: Date.now() })).status, 200);
  assert.equal(h.tables.organizations[0].plan_until, iso(exp));
});

test('an event with no Supabase user id is logged with its transaction, product and app user id', async () => {
  const h = load({});
  const r = await h.send({ type: 'INITIAL_PURCHASE', app_user_id: '$RCAnonymousID:abc', product_id: PLUS, transaction_id: 'T9' });
  assert.equal(r.status, 200);
  const line = JSON.stringify(h.logged);
  assert.ok(line.includes('T9') && line.includes(PLUS) && line.includes('$RCAnonymousID:abc'), line);
});

// Round 65: the buyer's own App Store row on the same plan and period may be moved to a later date (their sandbox
// plan renewing before it ends) or set to cancel at its date; a tier change, a shortening, or anything on another
// payer's or a Square row stays blocked.
test("a SANDBOX renewal of the buyer's own running sandbox plan moves it to the later date", async () => {
  const h = load({ org_staff: owner, practice_billing: [], organizations: [{ id: 'o1', plan: 'none', plan_until: null }] });
  const exp1 = Date.now() + 60e3;
  await h.send({ type: 'INITIAL_PURCHASE', environment: 'SANDBOX', app_user_id: U, product_id: SOLO, expiration_at_ms: exp1, purchased_at_ms: Date.now() - 4 * 60e3 });
  assert.equal(h.tables.organizations[0].plan_until, iso(exp1));
  const exp2 = exp1 + 5 * 60e3;
  assert.deepEqual(await h.send({ type: 'RENEWAL', environment: 'SANDBOX', app_user_id: U, product_id: SOLO, expiration_at_ms: exp2, purchased_at_ms: exp1 }), { status: 200, text: 'ok' });
  assert.equal(h.tables.organizations[0].plan_until, iso(exp2));
  // A tier change on it, or an earlier date, is still not applied.
  const before = JSON.stringify(h.tables);
  await h.send({ type: 'RENEWAL', environment: 'SANDBOX', app_user_id: U, product_id: PRAC, expiration_at_ms: exp2 + 60 * 60e3, purchased_at_ms: exp2 });
  await h.send({ type: 'RENEWAL', environment: 'SANDBOX', app_user_id: U, product_id: SOLO, expiration_at_ms: exp2 - 30e3, purchased_at_ms: exp1 });
  assert.equal(JSON.stringify(h.tables), before);
});

test("a SANDBOX cancellation of the buyer's own running plan sets it to cancel at its date; another payer's is left alone", async () => {
  const until = iso(Date.now() + 3 * 60e3);
  const row = (payer: string) => ({ org_id: 'o1', source: 'apple', apple_user_id: payer, status: 'active', plan: 'solo', period: 'monthly', updated_at: iso(Date.now() - 60e3) });
  const h = load({ org_staff: owner, practice_billing: [row(U)], organizations: [{ id: 'o1', plan: 'solo', plan_until: until }] });
  assert.equal((await h.send({ type: 'CANCELLATION', environment: 'SANDBOX', app_user_id: U, product_id: SOLO, expiration_at_ms: Date.now() + 3 * 60e3, purchased_at_ms: Date.now() - 2 * 60e3 })).status, 200);
  assert.equal(h.tables.practice_billing[0].status, 'canceling');
  assert.equal(h.tables.organizations[0].plan_until, until, 'it runs to its date');
  const X = '00000000-0000-0000-0000-0000000000dd';
  const other = load({ org_staff: [...owner, { org_id: 'o1', user_id: X, role: 'staff', status: 'active', created_at: '0' }], practice_billing: [row(X)], organizations: [{ id: 'o1', plan: 'solo', plan_until: until }] });
  await other.send({ type: 'CANCELLATION', environment: 'SANDBOX', app_user_id: U, product_id: SOLO, expiration_at_ms: Date.now() + DAY, purchased_at_ms: Date.now() - 60e3 });
  assert.equal(other.tables.practice_billing[0].status, 'active');
  assert.deepEqual(other.writes, []);
  // Nor on a Square row.
  const sq = load(practice({ source: 'square', status: 'active', square_subscription_id: 'SQ1', plan: 'solo', period: 'monthly' }, until));
  await sq.send({ type: 'CANCELLATION', environment: 'SANDBOX', app_user_id: U, product_id: SOLO, expiration_at_ms: Date.now() + DAY });
  assert.deepEqual(sq.writes, []);
});

// Round 66: a sandbox cancellation is applied only when it is about the subscription on file (it ends when that plan
// does); its undoing (UNCANCELLATION) puts the buyer's own canceling row back to active.
test("a SANDBOX cancellation of another subscription (a TestFlight one) leaves the buyer's real plan active", async () => {
  const until = iso(Date.now() + 20 * DAY);
  const row = { org_id: 'o1', source: 'apple', apple_user_id: U, status: 'active', plan: 'solo', period: 'monthly', updated_at: iso(Date.now() - 10 * DAY) };
  const h = load({ org_staff: owner, practice_billing: [{ ...row }], organizations: [{ id: 'o1', plan: 'solo', plan_until: until }] });
  assert.equal((await h.send({ type: 'CANCELLATION', environment: 'SANDBOX', app_user_id: U, product_id: SOLO, expiration_at_ms: Date.now() + 3 * 60e3, purchased_at_ms: Date.now() - 2 * 60e3 })).status, 200);
  assert.equal(h.tables.practice_billing[0].status, 'active');
  assert.deepEqual(h.writes, []);
});

test("a SANDBOX uncancellation puts the buyer's own canceling plan back to active, and does nothing to an active one", async () => {
  const exp = Date.now() + 3 * 60e3;
  const row = { org_id: 'o1', source: 'apple', apple_user_id: U, status: 'active', plan: 'solo', period: 'monthly', updated_at: iso(Date.now() - 60e3) };
  const h = load({ org_staff: owner, practice_billing: [{ ...row }], organizations: [{ id: 'o1', plan: 'solo', plan_until: iso(exp) }] });
  await h.send({ type: 'CANCELLATION', environment: 'SANDBOX', app_user_id: U, product_id: SOLO, expiration_at_ms: exp, purchased_at_ms: Date.now() - 2 * 60e3 });
  assert.equal(h.tables.practice_billing[0].status, 'canceling');
  assert.equal((await h.send({ type: 'UNCANCELLATION', environment: 'SANDBOX', app_user_id: U, product_id: SOLO, expiration_at_ms: exp, purchased_at_ms: Date.now() - 2 * 60e3 })).text, 'ok');
  assert.equal(h.tables.practice_billing[0].status, 'active');
  assert.equal(h.tables.organizations[0].plan_until, iso(exp));
  const active = load({ org_staff: owner, practice_billing: [{ ...row }], organizations: [{ id: 'o1', plan: 'solo', plan_until: iso(exp) }] });
  await active.send({ type: 'UNCANCELLATION', environment: 'SANDBOX', app_user_id: U, product_id: SOLO, expiration_at_ms: exp, purchased_at_ms: Date.now() - 2 * 60e3 });
  assert.deepEqual(active.writes, []);
  // Another tier's uncancellation is still not applied.
  const tier = load({ org_staff: owner, practice_billing: [{ ...row, status: 'canceling' }], organizations: [{ id: 'o1', plan: 'solo', plan_until: iso(exp) }] });
  await tier.send({ type: 'UNCANCELLATION', environment: 'SANDBOX', app_user_id: U, product_id: PRAC, expiration_at_ms: exp, purchased_at_ms: Date.now() - 2 * 60e3 });
  assert.equal(tier.tables.practice_billing[0].status, 'canceling');
});
