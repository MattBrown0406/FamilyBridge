import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// Round-4 audit: finalizeCheckout (a paid Square checkout → an active plan with renewal) must not report success when
// its reads or writes fail, and a retry must finish a checkout whose plan was turned on but whose renewal wasn't saved.
// The real shared billing code and square-webhook run against an in-memory database and a fake Square API.

const O = 'org-1', CK = '11111111-1111-1111-1111-111111111111';
const DAY = 864e5;
type Row = Record<string, any>;

// forgetKeys: Square no longer honours an idempotency key on a later call (it publishes no retention period).
// noCustomer: the payment has no Square customer, so the first attempt creates one (laterNoCustomer: the same for checkout B).
// laterCustomer: B's payment carries this customer instead (Square reusing a returning buyer's profile); set its id later.
// oldServer: a database from before 20261202000700 (a checkout doesn't record its plan step, and the two functions
// that write the plan in one statement aren't there).
function harness(o: { billing?: Row; planUntil?: number; forgetKeys?: boolean; noCustomer?: boolean; laterNoCustomer?: boolean; laterCustomer?: { id?: string }; oldServer?: boolean } = {}) {
  // Square's customer search can lag behind a new customer (set true to find none yet).
  let customerSearchLag = false;
  // A hook can answer (or delay) one Square call before the fake does.
  let hook: ((path: string, body: Row) => Promise<Response | void>) | undefined;
  const tables: Record<string, Row[]> = {
    practice_checkouts: [{ id: CK, org_id: O, plan: 'solo', period: 'monthly', amount_cents: 14900, square_order_id: 'ORD', status: 'pending', completed_at: null, ...(o.oldServer ? {} : { plan_applied_at: null, renewal_start: null }) }],
    organizations: [{ id: O, name: 'Practice', plan: 'solo', plan_until: new Date(o.planUntil ?? Date.now() + 10 * DAY).toISOString(), billing_period: 'monthly' }],
    practice_billing: o.billing ? [{ org_id: O, note: null, ...o.billing }] : [], // the column is always there (null when empty)
    square_plan_variations: [{ plan: 'solo', period: 'monthly', amount_cents: 14900, variation_id: 'VAR' }, { plan: 'practice', period: 'monthly', amount_cents: 39900, variation_id: 'VARP' }],
  };
  // fail(table, op, n) → true makes the n-th (1-based) call of that table/op fail.
  let fail: ((t: string, op: string, n: number) => boolean) | undefined;
  const calls: Record<string, number> = {};
  const key: Record<string, string> = { practice_billing: 'org_id', square_plan_variations: 'variation_id' };
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let op = 'select', val: Row = {}, one = false, thr = false, returning = false;
    let sort: { c: string; asc: boolean } | undefined, max: number | undefined;
    const run = () => {
      const rows = (tables[t] ??= []);
      const n = (calls[`${t}.${op}`] = (calls[`${t}.${op}`] ?? 0) + 1);
      if (fail?.(t, op, n)) { const error = { message: `${t}.${op} failed`, code: '08006' }; if (thr) throw error; return { data: null, error }; }
      let match = rows.filter((r) => f.every((fn) => fn(r)));
      if (op === 'select' && sort) {
        const { c, asc } = sort;
        match = [...match].sort((a, b) => (a[c] ?? '') < (b[c] ?? '') ? (asc ? -1 : 1) : (a[c] ?? '') > (b[c] ?? '') ? (asc ? 1 : -1) : 0);
      }
      if (op === 'select' && max !== undefined) match = match.slice(0, max);
      if (op === 'update') { match.forEach((r) => Object.assign(r, val)); return { data: returning ? match : null, error: null }; }
      if (op === 'upsert') { const k = key[t] ?? 'id'; const ex = rows.find((r) => r[k] === val[k]); if (ex) Object.assign(ex, val); else rows.push({ ...val }); return { data: null, error: null }; }
      if (op === 'insert') {
        // square_plan_variations' primary key is (plan, period).
        if (t === 'square_plan_variations' && rows.some((r) => r.plan === val.plan && r.period === val.period)) return { data: null, error: { message: 'duplicate key', code: '23505' } };
        rows.push({ ...val });
        return { data: returning ? [structuredClone(val)] : null, error: null };
      }
      // Copies, like PostgREST: a row read earlier doesn't change when the table does.
      return { data: structuredClone(one ? match[0] ?? null : match), error: null };
    };
    const q: any = {
      select: () => { if (op !== 'select') returning = true; return q; },
      order: (c: string, opt?: { ascending?: boolean }) => ((sort = { c, asc: opt?.ascending !== false }), q),
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
      is: (c: string, v: unknown) => (f.push((r) => (r[c] ?? null) === v), q),
      in: (c: string, vs: unknown[]) => (f.push((r) => vs.includes(r[c])), q),
      gt: (c: string, v: string) => (f.push((r) => r[c] != null && new Date(r[c]).getTime() > new Date(v).getTime()), q),
      limit: (n: number) => ((max = n), q),
      update: (v: Row) => ((op = 'update'), (val = v), q),
      upsert: (v: Row) => ((op = 'upsert'), (val = v), q),
      insert: (v: Row) => ((op = 'insert'), (val = v), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      throwOnError: () => ((thr = true), q),
      then: (res: any, rej: any) => { try { res(run()); } catch (e) { rej(e); } },
    };
    return q;
  };
  // apply_checkout_plan and extend_practice_plan (20261202000700), as the database runs them: each one statement. The
  // plan write inside them counts (and can be failed) as an organizations update, as when it was one.
  // A test can hold a checkout's plan write back (it lands when the returned promise settles).
  let beforePlanWrite: (() => Promise<void> | void) | undefined;
  const rpc = async (name: string, a: Row) => {
    const missing = { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${name} in the schema cache` } };
    if (o.oldServer) return missing;
    if (name === 'apply_checkout_plan') {
      const c = tables.practice_checkouts.find((r) => r.id === a.p_checkout);
      if (!c || c.status !== 'paid' || c.completed_at !== a.p_claimed_at) return { data: { outcome: 'lost' }, error: null };
      await beforePlanWrite?.();
      if (c.plan_applied_at) return { data: { outcome: 'already', renewal_start: c.renewal_start ?? null }, error: null };
      const n = (calls['organizations.update'] = (calls['organizations.update'] ?? 0) + 1);
      if (fail?.('organizations', 'update', n)) return { data: null, error: { message: 'organizations.update failed', code: '08006' } };
      const org = tables.organizations.find((r) => r.id === c.org_id);
      const same = (x: unknown, y: unknown) => (x ?? null) === (y ?? null);
      if (!org || !same(org.plan, a.p_expect_plan) || !same(org.plan_until, a.p_expect_until)) return { data: { outcome: 'changed' }, error: null };
      Object.assign(org, { plan: a.p_plan ?? org.plan, plan_until: a.p_plan_until, ...(a.p_plan ? { billing_period: a.p_billing_period } : {}) });
      Object.assign(c, { plan_applied_at: new Date().toISOString(), renewal_start: a.p_renewal_start });
      return { data: { outcome: 'applied', renewal_start: a.p_renewal_start }, error: null };
    }
    if (name === 'extend_practice_plan') {
      const n = (calls['organizations.update'] = (calls['organizations.update'] ?? 0) + 1);
      if (fail?.('organizations', 'update', n)) return { data: null, error: { message: 'organizations.update failed', code: '08006' } };
      const org = tables.organizations.find((r) => r.id === a.p_org);
      if (!org) return { data: null, error: null };
      if (!org.plan_until || new Date(a.p_until).getTime() > new Date(org.plan_until).getTime()) org.plan_until = a.p_until;
      return { data: { plan: org.plan, plan_until: org.plan_until }, error: null };
    }
    return missing;
  };
  const db = { from, rpc };

  const square: string[] = [];
  const subs: Record<string, Row> = {
    OLD: { id: 'OLD', status: 'ACTIVE', customer_id: 'CUST', location_id: 'LOC', plan_variation_id: 'VAR', start_date: '2026-01-01', created_at: new Date(Date.now() - 40 * DAY).toISOString() },
  };
  const created: Record<string, string> = {}; // idempotency key → id
  let made = 0;
  const customers: Row[] = [];
  const once = (k: string, make: () => string) => (o.forgetKeys ? make() : (created[k] ??= make()));
  const fetch = async (url: string, init: { method?: string; body?: string }) => {
    const path = new URL(url).pathname;
    const method = init.method ?? 'GET';
    square.push(`${method} ${path}`);
    const hooked = await hook?.(path, init.body ? JSON.parse(init.body) : {});
    if (hooked) return hooked;
    const body = init.body ? JSON.parse(init.body) : {};
    // Checkout CK pays order ORD with PAY; a second checkout B (Practice plan) pays ORDB with PAYB.
    if (path === '/v2/orders/ORD') return Response.json({ order: { tenders: [{ payment_id: 'PAY' }] } });
    if (path === '/v2/orders/ORDB') return Response.json({ order: { tenders: [{ payment_id: 'PAYB' }] } });
    if (path === '/v2/payments/PAY') return Response.json({ payment: { id: 'PAY', order_id: 'ORD', status: 'COMPLETED', amount_money: { amount: 14900 }, customer_id: o.noCustomer ? undefined : 'CUST', location_id: 'LOC' } });
    if (path === '/v2/payments/PAYB') return Response.json({ payment: { id: 'PAYB', order_id: 'ORDB', status: 'COMPLETED', amount_money: { amount: 39900 }, customer_id: o.laterCustomer ? o.laterCustomer.id : o.laterNoCustomer ? undefined : 'CUST', location_id: 'LOC' } });
    if (path === '/v2/customers/search') {
      const ref = body.query?.filter?.reference_id?.exact;
      // While lagging, only customers made long ago are searchable.
      return Response.json({ customers: customers.filter((x) => !customerSearchLag || x.old).filter((x) => x.reference_id === ref) });
    }
    if (path === '/v2/customers') {
      const id = once(body.idempotency_key, () => `CUST${++made}`);
      if (!customers.some((x) => x.id === id)) customers.push({ id, reference_id: body.reference_id, note: body.note, created_at: new Date().toISOString() });
      return Response.json({ customer: { id } });
    }
    if (path === '/v2/cards') return Response.json({ card: { id: once(body.idempotency_key, () => `CARD${++made}`) } });
    if (path === '/v2/subscriptions' && method === 'POST') {
      const id = once(body.idempotency_key, () => `NEW${Object.keys(subs).length}`);
      subs[id] ??= { id, status: 'ACTIVE', customer_id: body.customer_id, location_id: body.location_id, plan_variation_id: body.plan_variation_id, card_id: body.card_id, start_date: body.start_date, created_at: new Date().toISOString() };
      return Response.json({ subscription: subs[id] });
    }
    if (path === '/v2/subscriptions/search' && method === 'POST') {
      // Paged one at a time, to cover the cursor.
      const { customer_ids = [], location_ids = [] } = body.query?.filter ?? {};
      const all = Object.values(subs).filter((x) => customer_ids.includes(x.customer_id) && location_ids.includes(x.location_id));
      const at = Number(body.cursor ?? 0);
      return Response.json({ subscriptions: all.slice(at, at + 1), cursor: at + 1 < all.length ? String(at + 1) : undefined });
    }
    const m = path.match(/^\/v2\/subscriptions\/([^/]+)(\/cancel)?$/);
    if (m && subs[m[1]]) {
      const s = subs[m[1]];
      if (m[2]) {
        if (s.canceled_date) return Response.json({ errors: [{ detail: 'already has a pending cancel' }] }, { status: 400 });
        s.canceled_date = '2026-12-01';
      }
      return Response.json({ subscription: s });
    }
    return Response.json({ errors: [{ detail: `unexpected ${method} ${path}` }] }, { status: 404 });
  };
  const env: Record<string, string> = { SUPABASE_URL: 'https://x', SUPABASE_SERVICE_ROLE_KEY: 'k', SQUARE_WEBHOOK_SIGNATURE_KEY: 'sig', SQUARE_ACCESS_TOKEN: 't', RESEND_API_KEY: 're', EMAIL_FROM: 'x@example.com' };
  let handler: (r: Request) => Promise<Response> = async () => new Response('none');
  const deno = { env: { get: (k: string) => env[k] }, serve: (h: any) => { handler = h; } };
  const shared = loadModule('supabase/functions/_shared/square.ts', {}, { Deno: deno, fetch });
  loadModule('supabase/functions/square-webhook/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/square.ts': shared,
  }, { Deno: deno });
  const errors: unknown[][] = [];
  const webhook = async (ev: Row) => {
    const raw = JSON.stringify(ev);
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode('sig'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('https://x/functions/v1/square-webhook' + raw)));
    const e = console.error;
    console.error = (...a: unknown[]) => { errors.push(a); };
    try {
      return (await handler(new Request('https://x', { method: 'POST', headers: { 'x-square-hmacsha256-signature': btoa(String.fromCharCode(...mac)) }, body: raw }))).status;
    } finally {
      console.error = e;
    }
  };
  const finalize = (by: Row = { checkoutId: CK }) => shared.finalizeCheckout(db, by);
  return {
    tables, square, subs, calls, finalize, webhook, shared, db, errors, customers,
    setCustomerSearchLag: (v: boolean) => { customerSearchLag = v; },
    setHook: (fn?: (path: string, body: Row) => Promise<Response | void>) => { hook = fn; },
    /** A customer an earlier no-customer checkout of this practice made long ago. */
    addOldCustomer: () => { customers.push({ id: 'CUSTOLD', reference_id: O, old: true, created_at: new Date(Date.now() - 60 * DAY).toISOString() }); },
    checkout: () => tables.practice_checkouts[0],
    /** As a call that claimed the checkout and turned its plan on leaves it (the plan itself is the test's to set). */
    markPaid: () => { Object.assign(tables.practice_checkouts[0], { status: 'paid' }, o.oldServer ? {} : { plan_applied_at: new Date().toISOString() }); },
    /** As a call that claimed the checkout and was cut off before its plan step leaves it: paid, with the claim's mark. */
    claimOnly: () => { Object.assign(tables.practice_checkouts[0], { status: 'paid', renewal_start: new Date(Date.now() + 30 * DAY).toISOString() }); },
    /** The database options, for a test that applies the migration (or deploys the functions) part-way through. */
    server: o,
    bill: () => tables.practice_billing[0],
    planUntil: () => new Date(tables.organizations[0].plan_until).getTime(),
    setFail: (fn?: (t: string, op: string, n: number) => boolean) => { fail = fn; },
    setBeforePlanWrite: (fn?: () => Promise<void> | void) => { beforePlanWrite = fn; },
    /** As if the claim was made `ms` ago (the call that made it has long since stopped). */
    ageClaim: (ms: number) => {
      const c = tables.practice_checkouts[0];
      c.completed_at = new Date(Date.now() - ms).toISOString();
      // Its plan step, when done, was done back then too.
      if (c.plan_applied_at) c.plan_applied_at = c.completed_at;
    },
  };
}

const paidEvent = { type: 'payment.updated', data: { object: { payment: { id: 'PAY', status: 'COMPLETED', order_id: 'ORD' } } } };
const quiet = <T>(fn: () => Promise<T>) => { const e = console.error; console.error = () => {}; return fn().finally(() => { console.error = e; }); };

test('finalizeCheckout: a failed renewal save fails the call, and a later retry saves it without extending the plan twice', async () => {
  const h = harness();
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await h.webhook(paidEvent), 500, 'Square sends the event again');
  assert.equal(h.checkout().status, 'paid');
  const extended = h.planUntil();
  assert.ok(extended > Date.now() + 35 * DAY, 'plan turned on for the paid period');
  assert.equal(h.bill(), undefined);
  h.setFail();

  // Right away: the claiming call may still be working, so it isn't redone (the webhook keeps retrying).
  assert.equal((await h.finalize()).pending, true);
  assert.equal(await h.webhook(paidEvent), 500);
  assert.equal(h.bill(), undefined);

  // Later: the retry finishes it.
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook(paidEvent), 200);
  assert.deepEqual([h.bill()?.source, h.bill()?.status, h.bill()?.square_subscription_id], ['square', 'active', 'NEW1']);
  assert.equal(h.planUntil(), extended, 'plan not extended twice');
  // Round 68: plan_until runs a day past the renewal's start (Square charges on start_date in the seller's zone).
  assert.equal(h.subs.NEW1.start_date, new Date(extended - DAY).toISOString().slice(0, 10));
  assert.equal(h.square.filter((x) => x === 'POST /v2/subscriptions').length, 1, 'the first attempt\'s subscription is found, not created again');
  assert.ok(h.square.includes('POST /v2/subscriptions/search'));
  assert.deepEqual(Object.keys(h.subs).sort(), ['NEW1', 'OLD']);
  assert.equal(h.bill().square_card_id, h.subs.NEW1.card_id);

  // Done: later calls just report it.
  const r = await h.finalize();
  assert.deepEqual([r.ok, r.renews], [true, true]);
});

test('finalizeCheckout: a retry after Square forgot the idempotency key still makes only one subscription', async () => {
  const h = harness({ forgetKeys: true, billing: { source: 'square', status: 'active', square_subscription_id: 'OLD', square_customer_id: 'CUST', last_payment_at: new Date(Date.now() - 30 * DAY).toISOString() } });
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await h.webhook(paidEvent), 500);
  h.setFail();
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook(paidEvent), 200);
  assert.equal(await h.webhook(paidEvent), 200);
  const live = Object.values(h.subs).filter((x) => x.id !== 'OLD');
  assert.equal(live.length, 1, 'exactly one new subscription');
  assert.deepEqual([h.bill().square_subscription_id, h.bill().status, h.bill().note], [live[0].id, 'active', null]);
  assert.ok(h.subs.OLD.canceled_date, 'the previous subscription is still stopped');

  // Nothing was made the first time (the renewal set-up itself failed): the retry makes it, once.
  const h2 = harness({ forgetKeys: true });
  h2.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await h2.webhook(paidEvent), 500);
  delete h2.subs.NEW1;
  h2.setFail();
  h2.ageClaim(10 * 60e3);
  assert.equal(await h2.webhook(paidEvent), 200);
  assert.equal(Object.values(h2.subs).filter((x) => x.id !== 'OLD').length, 1);
  assert.equal(h2.bill().status, 'active');
});

test('finalizeCheckout: a retry with no Square customer on the payment finds the customer it made (by its note) and reuses its subscription', async () => {
  const h = harness({ forgetKeys: true, noCustomer: true });
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await h.webhook(paidEvent), 500);
  h.setFail();
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook(paidEvent), 200);
  assert.equal(Object.values(h.subs).filter((x) => x.id !== 'OLD').length, 1, 'no second subscription');
  assert.equal(h.square.filter((x) => x === 'POST /v2/customers').length, 1, 'no second customer');
  assert.deepEqual([h.bill().status, h.bill().square_subscription_id], ['active', 'NEW1']);
});

test('finalizeCheckout: a retry with no Square customer on the payment that can\'t find the customer it made saves the plan as manual instead of a new subscription', async () => {
  const h = harness({ forgetKeys: true, noCustomer: true });
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await h.webhook(paidEvent), 500);
  h.setFail();
  h.setCustomerSearchLag(true);
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook(paidEvent), 200);
  assert.equal(Object.values(h.subs).filter((x) => x.id !== 'OLD').length, 1, 'no second subscription');
  assert.equal(h.square.filter((x) => x === 'POST /v2/customers').length, 1, 'no second customer');
  assert.deepEqual([h.bill().status, h.bill().square_subscription_id], ['manual', null]);
  assert.match(h.bill().note, /check Square/);
});

test('finalizeCheckout: a failed claim update throws instead of calling itself again', async () => {
  const h = harness();
  h.setFail((t, op, n) => t === 'practice_checkouts' && op === 'update' && n <= 3);
  await assert.rejects(quiet(() => h.finalize()));
  assert.equal(h.calls['practice_checkouts.update'], 1);
  assert.equal(h.checkout().status, 'pending');
  h.setFail();
  assert.equal((await h.finalize()).ok, true);
});

test('finalizeCheckout: a failed read of the previous subscription never skips cancelling it', async () => {
  const h = harness({ billing: { source: 'square', status: 'past_due', square_subscription_id: 'OLD', square_customer_id: 'CUST', last_payment_at: new Date(Date.now() - 30 * DAY).toISOString() } });
  h.setFail((t, op) => t === 'practice_billing' && op === 'select');
  assert.equal(await h.webhook(paidEvent), 500);
  assert.equal(h.subs.OLD.canceled_date, undefined);
  assert.equal(h.bill().square_subscription_id, 'OLD', 'the old subscription is still on file');
  h.setFail();
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook(paidEvent), 200);
  assert.ok(h.subs.OLD.canceled_date, 'old subscription cancelled');
  assert.deepEqual([h.bill().square_subscription_id, h.bill().note], ['NEW1', null]);
});

test('finalizeCheckout: an earlier attempt that already cancelled the previous subscription leaves no "couldn\'t cancel" note', async () => {
  const h = harness({ billing: { source: 'square', status: 'active', square_subscription_id: 'OLD', square_customer_id: 'CUST', last_payment_at: new Date(Date.now() - 30 * DAY).toISOString() } });
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await h.webhook(paidEvent), 500);
  assert.ok(h.subs.OLD.canceled_date);
  h.setFail();
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook(paidEvent), 200);
  assert.deepEqual([h.bill().square_subscription_id, h.bill().note, h.bill().status], ['NEW1', null, 'active']);
});

test('finalizeCheckout: a failed checkout read throws (no "not found"), and a failed plan read releases the claim', async () => {
  const h = harness();
  h.setFail((t, op) => t === 'practice_checkouts' && op === 'select');
  await assert.rejects(h.finalize());
  assert.equal(await h.webhook(paidEvent), 500);

  const h2 = harness();
  const before = h2.planUntil();
  h2.setFail((t, op, n) => t === 'organizations' && op === 'select' && n === 1);
  await assert.rejects(quiet(() => h2.finalize()));
  assert.deepEqual([h2.checkout().status, h2.planUntil()], ['pending', before]);
  h2.setFail();
  assert.equal((await h2.finalize()).ok, true);
  assert.ok(h2.planUntil() > before + 25 * DAY, 'same plan: a period is added to what was paid');
});

test('finalizeCheckout: an old paid checkout is reported as it stands, never redone', async () => {
  const h = harness({ billing: { source: 'apple', status: 'active', last_payment_at: new Date(Date.now() - 10 * DAY).toISOString() } });
  h.markPaid();
  h.ageClaim(5 * DAY);
  const r = await h.finalize();
  assert.deepEqual([r.ok, r.renews], [true, false]);
  assert.deepEqual(h.square, []);
  assert.equal(h.bill().source, 'apple');
});

test('finalizeCheckout: an App Store write after the failed save does not count as this checkout\'s record', async () => {
  const h = harness({ forgetKeys: true });
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await h.webhook(paidEvent), 500);
  h.setFail();
  // e.g. a RevenueCat event writes the row after the claim.
  h.tables.practice_billing.push({ org_id: O, source: 'apple', plan: 'solo', period: 'monthly', last_payment_at: new Date().toISOString() });
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook(paidEvent), 200);
  assert.deepEqual([h.bill().source, h.bill().square_subscription_id], ['square', 'NEW1']);
  assert.equal(Object.values(h.subs).filter((x) => x.id !== 'OLD').length, 1);
});

test('unfinishedCheckout: a new checkout waits while a paid one has no renewal record; a later paid checkout is never overwritten', async () => {
  const h = harness();
  assert.equal(await h.shared.unfinishedCheckout(h.db, O), false);
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await h.webhook(paidEvent), 500);
  h.setFail();
  assert.equal(await h.shared.unfinishedCheckout(h.db, O), true, 'paying again now would charge twice');
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook(paidEvent), 200);
  assert.equal(await h.shared.unfinishedCheckout(h.db, O), false);

  // A checkout superseded by a later paid one (e.g. from before this guard) is reported as it stands.
  const h2 = harness();
  h2.markPaid();
  h2.ageClaim(30 * 60e3);
  h2.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'practice', period: 'monthly', status: 'paid', completed_at: new Date(Date.now() - 5 * 60e3).toISOString() });
  h2.tables.practice_billing.push({ org_id: O, source: 'square', plan: 'practice', period: 'monthly', square_subscription_id: 'SUBB', last_payment_at: new Date(Date.now() - 4 * 60e3).toISOString() });
  const r = await h2.finalize();
  assert.equal(r.ok, true);
  assert.ok(!h2.square.some((x) => x === 'POST /v2/subscriptions' || x.endsWith('/cancel')), 'nothing redone or cancelled');
  assert.deepEqual([h2.bill().plan, h2.bill().square_subscription_id], ['practice', 'SUBB']);
});

test('finalizeCheckout: two checkouts opened at once — the later one is saved, the earlier one\'s subscription is stopped', async () => {
  const h = harness({ billing: { source: 'square', status: 'past_due', plan: 'solo', period: 'monthly', square_subscription_id: 'OLD', square_customer_id: 'CUST', last_payment_at: new Date(Date.now() - 30 * DAY).toISOString() } });
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'practice', period: 'monthly', amount_cents: 39900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  // A (CK) is paid: plan on, subscription NEW1 made, its record not saved.
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await h.webhook(paidEvent), 500);
  assert.ok(h.subs.NEW1);
  h.setFail();
  // B is paid and saved (cancelling the row's OLD subscription only).
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await h.finalize({ checkoutId: 'B' })).ok, true);
  assert.deepEqual([h.bill().plan, h.bill().square_subscription_id], ['practice', 'NEW2']);
  assert.ok(h.subs.OLD.canceled_date);
  assert.equal(h.subs.NEW1.canceled_date, undefined, 'A\'s subscription is still live here');

  // The same Square customer also pays for another practice, whose live subscription on A's plan was made in the
  // same window; plus one on another plan, and one made after B: none of them can be A's.
  const inWindow = new Date(Date.now() - 1000).toISOString();
  h.subs.OTHER_ORG = { id: 'OTHER_ORG', status: 'ACTIVE', customer_id: 'CUST', location_id: 'LOC', plan_variation_id: 'VAR', created_at: inWindow };
  h.tables.practice_billing.push({ org_id: 'org-2', source: 'square', square_subscription_id: 'OTHER_ORG' });
  h.subs.OTHER_PLAN = { id: 'OTHER_PLAN', status: 'ACTIVE', customer_id: 'CUST', location_id: 'LOC', plan_variation_id: 'VAR_ORG', created_at: inWindow };
  h.subs.AFTER_B = { id: 'AFTER_B', status: 'ACTIVE', customer_id: 'CUST', location_id: 'LOC', plan_variation_id: 'VAR', created_at: new Date(Date.now() + 3600e3).toISOString() };

  // A's retry: superseded by B, so B's record stays, and NEW1 is cancelled so it can't keep charging.
  assert.equal(await h.webhook(paidEvent), 200);
  for (const id of ['OTHER_ORG', 'OTHER_PLAN', 'AFTER_B']) assert.equal(h.subs[id].canceled_date, undefined, `${id} untouched`);
  assert.ok(h.subs.NEW1.canceled_date, 'stray subscription stopped');
  assert.equal(h.subs.NEW2.canceled_date, undefined, 'the saved one keeps renewing');
  assert.deepEqual([h.bill().plan, h.bill().square_subscription_id, h.bill().note], ['practice', 'NEW2', null]);
  assert.equal(await h.webhook(paidEvent), 200, 'repeat is harmless');
  assert.equal(h.square.filter((x) => x === 'POST /v2/subscriptions/NEW1/cancel').length, 1);
});

test('finalizeCheckout: a superseded checkout waits for the later one\'s record, but never past the resume window', async () => {
  const h = harness();
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await h.webhook(paidEvent), 500);
  // A later checkout was paid but is unfinished too (no record).
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'practice', period: 'monthly', status: 'paid', completed_at: new Date(Date.now() + 1000).toISOString() });
  h.setFail();
  assert.equal((await h.finalize()).pending, true);
  assert.equal(h.subs.NEW1.canceled_date, undefined);
  h.ageClaim(4 * DAY);
  h.tables.practice_checkouts[1].completed_at = new Date(Date.now() - 4 * DAY + 1000).toISOString();
  assert.equal((await h.finalize()).ok, true, 'no permanent block');
});

test("finalizeCheckout: a retry never reuses another practice's subscription of the same Square customer", async () => {
  const h = harness({ forgetKeys: true });
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await h.webhook(paidEvent), 500);
  delete h.subs.NEW1; // nothing of A's own was made
  h.setFail();
  // Another practice paid by the same customer has a live subscription made since A's claim.
  h.subs.OTHER_ORG = { id: 'OTHER_ORG', status: 'ACTIVE', customer_id: 'CUST', location_id: 'LOC', plan_variation_id: 'VAR', created_at: new Date().toISOString() };
  h.tables.practice_billing.push({ org_id: 'org-2', source: 'square', square_subscription_id: 'OTHER_ORG' });
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook(paidEvent), 200);
  const mine = h.tables.practice_billing.find((r) => r.org_id === O);
  assert.notEqual(mine?.square_subscription_id, 'OTHER_ORG');
  assert.ok(mine?.square_subscription_id && h.subs[mine.square_subscription_id], 'A gets its own subscription');
  assert.equal(h.subs.OTHER_ORG.canceled_date, undefined);
});

test('finalizeCheckout: two checkouts on the same plan opened at once — the earlier one\'s subscription is still stopped', async () => {
  const h = harness({ billing: { source: 'square', status: 'past_due', plan: 'solo', period: 'monthly', square_subscription_id: 'OLD', square_customer_id: 'CUST', last_payment_at: new Date(Date.now() - 30 * DAY).toISOString() } });
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'solo', period: 'monthly', amount_cents: 14900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await h.webhook(paidEvent), 500);
  assert.ok(h.subs.NEW1);
  h.setFail();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await h.finalize({ checkoutId: 'B' })).ok, true);
  assert.equal(h.bill().square_subscription_id, 'NEW2');
  // B's record is on the same plan, so it reads as A's too: A's retry must still see it is superseded.
  assert.equal(await h.webhook(paidEvent), 200);
  assert.ok(h.subs.NEW1.canceled_date, 'stray subscription stopped');
  assert.equal(h.subs.NEW2.canceled_date, undefined);
  assert.deepEqual([h.bill().square_subscription_id, h.bill().note], ['NEW2', null]);
});

test('finalizeCheckout: a superseded checkout without a payment customer finds the one it made, and an already settled one leaves no note', async () => {
  const h = harness({ noCustomer: true });
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'solo', period: 'monthly', amount_cents: 14900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await h.webhook(paidEvent), 500);
  const strayId = Object.keys(h.subs).find((k) => k !== 'OLD')!;
  h.setFail();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await h.finalize({ checkoutId: 'B' })).ok, true);
  assert.equal(await h.webhook(paidEvent), 200);
  assert.ok(h.subs[strayId].canceled_date, 'found through the customer made for this practice');
  assert.equal(h.bill().note, null);

  // A recorded normally, then a later checkout: a repeated event for the earlier one changes nothing.
  const h2 = harness({ noCustomer: true });
  assert.equal(await h2.webhook(paidEvent), 200);
  h2.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'solo', period: 'monthly', amount_cents: 14900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await h2.finalize({ checkoutId: 'B' })).ok, true);
  const cancels = h2.square.filter((x) => x.endsWith('/cancel')).length;
  assert.equal(await h2.webhook(paidEvent), 200);
  assert.equal(h2.square.filter((x) => x.endsWith('/cancel')).length, cancels, 'nothing more cancelled');
  assert.equal(h2.bill().note, null);
});

test('square-webhook: a paid FamilyBridge checkout link with no checkout on file is logged; renewals and other sales are not', async () => {
  const h = harness();
  h.tables.practice_checkouts = []; // e.g. the practice (and its checkouts) was deleted, then its link paid
  const note = `FamilyBridge solo monthly · practice ${O} · checkout ${CK}`;
  assert.equal(await h.webhook({ type: 'payment.updated', data: { object: { payment: { id: 'PAYX', status: 'COMPLETED', order_id: 'ORDX', note } } } }), 200);
  const logged = h.errors.filter((a) => JSON.stringify(a).includes('PAYX'));
  assert.equal(logged.length, 1, JSON.stringify(h.errors));
  assert.ok(JSON.stringify(logged).includes('ORDX'));
  assert.doesNotMatch(JSON.stringify(logged), /refund/i);

  // A subscription renewal's payment (and any other sale on the account) also arrives as payment.updated.
  h.errors.length = 0;
  assert.equal(await h.webhook({ type: 'payment.updated', data: { object: { payment: { id: 'PAYR', status: 'COMPLETED', order_id: 'ORDR', application_details: { square_product: 'INVOICES' } } } } }), 200);
  assert.equal(await h.webhook({ type: 'payment.updated', data: { object: { payment: { id: 'PAYS', status: 'COMPLETED', order_id: 'ORDS', note: 'Coaching session' } } } }), 200);
  assert.deepEqual(h.errors, []);
});

test('finalizeCheckout: a superseded checkout whose new customer is not searchable yet retries, then flags it for an admin', async () => {
  const h = harness({ noCustomer: true });
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'solo', period: 'monthly', amount_cents: 14900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await h.webhook(paidEvent), 500);
  const strayId = Object.keys(h.subs).find((k) => k !== 'OLD')!;
  h.setFail();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await h.finalize({ checkoutId: 'B' })).ok, true);
  h.setCustomerSearchLag(true);
  // Right after the claim: not "done" (Square retries).
  assert.equal(await h.webhook(paidEvent), 500);
  assert.equal(h.bill().note, null);
  // Later and still not found: an admin is asked to check Square.
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook(paidEvent), 200);
  assert.match(h.bill().note, /check Square for an extra subscription/);
  assert.equal(await quiet(() => h.shared.settlePaidCheckouts(h.db, O)), false, 'the practice is not deleted with the note');
  // Once searchable, a later retry stops it.
  h.setCustomerSearchLag(false);
  assert.equal(await h.webhook(paidEvent), 200);
  assert.ok(h.subs[strayId].canceled_date);
});

test("finalizeCheckout: an older customer of the practice doesn't count as finding the superseded checkout's own", async () => {
  const h = harness({ noCustomer: true });
  h.addOldCustomer();
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'solo', period: 'monthly', amount_cents: 14900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await h.webhook(paidEvent), 500);
  const strayId = Object.keys(h.subs).find((k) => k !== 'OLD')!;
  h.setFail();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await h.finalize({ checkoutId: 'B' })).ok, true);
  h.setCustomerSearchLag(true); // only CUSTOLD is searchable
  assert.equal(await h.webhook(paidEvent), 500, 'retried, not done');
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook(paidEvent), 200);
  assert.match(h.bill().note, /check Square for an extra subscription/);
  assert.equal(h.subs[strayId].canceled_date, undefined);
  h.setCustomerSearchLag(false);
  assert.equal(await h.webhook(paidEvent), 200);
  assert.ok(h.subs[strayId].canceled_date);
});

test("finalizeCheckout: the later checkout's own new customer doesn't count as finding the superseded checkout's", async () => {
  const h = harness({ noCustomer: true, laterNoCustomer: true });
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'solo', period: 'monthly', amount_cents: 14900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await h.webhook(paidEvent), 500); // CK claimed, its customer and subscription made, record not saved
  const strayId = Object.keys(h.subs).find((k) => k !== 'OLD')!;
  h.setFail();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await h.finalize({ checkoutId: 'B' })).ok, true); // B saved with a new customer of its own
  assert.notEqual(h.bill().square_customer_id, h.subs[strayId].customer_id);
  // Square's search already has B's customer, not yet CK's.
  h.setCustomerSearchLag(true);
  for (const c of h.customers) if (c.id === h.bill().square_customer_id) c.old = true;
  assert.equal(await h.webhook(paidEvent), 500, 'retried, not done');
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook(paidEvent), 200);
  assert.match(h.bill().note, /check Square for an extra subscription/);
  assert.equal(h.subs[strayId].canceled_date, undefined);
  h.setCustomerSearchLag(false);
  assert.equal(await h.webhook(paidEvent), 200);
  assert.ok(h.subs[strayId].canceled_date);
});

test("finalizeCheckout: a superseded checkout's stray is stopped when Square put its new customer on the later payment too", async () => {
  const lc: { id?: string } = {};
  const h = harness({ noCustomer: true, laterCustomer: lc });
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'solo', period: 'monthly', amount_cents: 14900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await h.webhook(paidEvent), 500); // CK claimed, customer X and subscription S made, record not saved
  const strayId = Object.keys(h.subs).find((k) => k !== 'OLD')!;
  lc.id = h.subs[strayId].customer_id; // Square reuses X for the same buyer's later payment
  h.setFail();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await h.finalize({ checkoutId: 'B' })).ok, true);
  assert.equal(h.bill().square_customer_id, lc.id, 'X is on file now');
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook(paidEvent), 200);
  assert.ok(h.subs[strayId].canceled_date, 'S stopped');
  assert.equal(h.subs[h.bill().square_subscription_id].canceled_date, undefined, "B's own subscription kept");
  assert.equal(h.bill().note, null, 'no note needed');
});

test('finalizeCheckout: a checkout already replaced on another plan leaves no false note when its subscription was cancelled', async () => {
  const lc: { id?: string } = {};
  const h = harness({ noCustomer: true, laterCustomer: lc });
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'practice', period: 'monthly', amount_cents: 39900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  assert.equal(await h.webhook(paidEvent), 200); // CK finished normally with customer X
  const first = h.bill().square_subscription_id;
  lc.id = h.bill().square_customer_id;
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await h.finalize({ checkoutId: 'B' })).ok, true); // upgrade on X; CK's subscription is cancelled
  assert.ok(h.subs[first].canceled_date);
  h.ageClaim(10 * 60e3);
  assert.equal(await h.shared.settlePaidCheckouts(h.db, O), true);
  assert.equal(h.bill().note, null, 'healthy practice: no note');
});

test("finalizeCheckout: a superseded checkout never cancels the later checkout's own subscription when neither payment had a customer", async () => {
  const h = harness({ noCustomer: true, laterNoCustomer: true });
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'solo', period: 'monthly', amount_cents: 14900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  await quiet(() => h.webhook(paidEvent)); // CK: customer X, subscription S, record not saved
  const stray = Object.keys(h.subs).find((k) => k !== 'OLD')!;
  await new Promise((r) => setTimeout(r, 5));
  await quiet(() => h.finalize({ checkoutId: 'B' }).catch(() => null)); // B: customer Y, subscription SB, record not saved
  const own = Object.keys(h.subs).find((k) => k !== 'OLD' && k !== stray)!;
  h.setFail();
  const back = (v: string) => new Date(new Date(v).getTime() - 30 * 60e3).toISOString();
  for (const c of h.tables.practice_checkouts) { c.completed_at = back(c.completed_at); if (c.plan_applied_at) c.plan_applied_at = c.completed_at; }
  for (const x of Object.values(h.subs)) if (x.id !== 'OLD') x.created_at = back(x.created_at);
  for (const x of h.customers) x.created_at = back(x.created_at);
  // B resumes for an admin (no customer known); CK, superseded, stops only its own S.
  assert.equal(await quiet(() => h.shared.settlePaidCheckouts(h.db, O)), true);
  assert.ok(h.subs[stray].canceled_date, "CK's S stopped");
  assert.equal(h.subs[own].canceled_date, undefined, "B's SB kept");
});

test("settlePaidCheckouts: before a practice is deleted, a superseded checkout's stray subscription is stopped", async () => {
  const h = harness();
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'solo', period: 'monthly', amount_cents: 14900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await h.webhook(paidEvent), 500); // CK claimed, its subscription made, record not saved
  const strayId = Object.keys(h.subs).find((k) => k !== 'OLD')!;
  h.setFail();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await h.finalize({ checkoutId: 'B' })).ok, true);
  // The owner deletes the practice before CK's webhook retry comes back.
  assert.equal(await h.shared.settlePaidCheckouts(h.db, O), true);
  assert.ok(h.subs[strayId].canceled_date, 'stray stopped while the checkouts still exist');

  // One that can't be settled yet holds the deletion back; one past the resume window never does.
  const h2 = harness();
  h2.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await h2.webhook(paidEvent), 500);
  h2.setFail();
  assert.equal(await h2.shared.settlePaidCheckouts(h2.db, O), false, 'still being finished');
  h2.ageClaim(4 * DAY);
  assert.equal(await h2.shared.settlePaidCheckouts(h2.db, O), true, 'never blocked for good');
});

test('settlePaidCheckouts: a later unfinished checkout is still finished when an earlier one waits on it', async () => {
  const h = harness();
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'practice', period: 'monthly', amount_cents: 39900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  await quiet(() => h.webhook(paidEvent)); // CK claimed, record not saved
  await new Promise((r) => setTimeout(r, 5));
  await quiet(() => h.finalize({ checkoutId: 'B' }).catch(() => null)); // B claimed, record not saved
  h.setFail();
  // Both claims past the finishing window, and Square's retries for B haven't come back.
  for (const c of h.tables.practice_checkouts) { c.completed_at = new Date(new Date(c.completed_at).getTime() - 30 * 60e3).toISOString(); if (c.plan_applied_at) c.plan_applied_at = c.completed_at; }
  // Newest first: B is finished, then CK (which waited on B) settles, in one call.
  assert.equal(await quiet(() => h.shared.settlePaidCheckouts(h.db, O)), true, 'deletion can go ahead');
  assert.equal(h.bill()?.plan, 'practice', "B's renewal saved");
});

test("finalizeCheckout: a replaced checkout whose renewal set-up stopped before a subscription leaves no note on the later record", async () => {
  const h = harness({ noCustomer: true });
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'practice', period: 'monthly', amount_cents: 39900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  // CK's first attempt makes its customer, then the card can't be saved: the plan is on, renewal 'manual'.
  h.setHook(async (path, body) => { if (path === '/v2/cards' && body.idempotency_key === `card-${CK}`) return Response.json({ errors: [{ detail: 'card cannot be saved' }] }, { status: 400 }); });
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  assert.equal(h.bill().status, 'manual');
  h.setHook();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await h.finalize({ checkoutId: 'B' })).ok, true);
  assert.equal(h.bill().note, null);
  // Right after the claim the subscription search may lag: retried.
  assert.equal(await quiet(() => h.webhook(paidEvent)), 500);
  // After that: done, with no false note on B's healthy record.
  h.ageClaim(10 * 60e3);
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  assert.equal(h.bill().note, null);
  assert.equal(await h.shared.settlePaidCheckouts(h.db, O), true);
});

test("finalizeCheckout: a slow first attempt of an earlier checkout leaves the later checkout's record and subscription alone", async () => {
  const h = harness();
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'solo', period: 'monthly', amount_cents: 14900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  let release!: () => void, reached!: () => void;
  const gate = new Promise<void>((r) => { release = r; }), at = new Promise<void>((r) => { reached = r; });
  // CK's first attempt stalls at its subscription; B is paid and saved meanwhile.
  h.setHook(async (path, body) => { if (path === '/v2/subscriptions' && body.idempotency_key === `sub-${CK}`) { reached(); await gate; } });
  const ck = h.webhook(paidEvent);
  await at;
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await h.finalize({ checkoutId: 'B' })).ok, true);
  const bSub = h.bill().square_subscription_id, bRecord = { ...h.bill() };
  release();
  assert.equal(await ck, 500, 'not done: Square comes back once B is settled');
  assert.equal(h.bill().square_subscription_id, bSub, "B's record kept");
  assert.equal(h.bill().last_payment_at, bRecord.last_payment_at);
  assert.equal(h.subs[bSub].canceled_date, undefined, "B's subscription not cancelled");
  const ckSub = Object.keys(h.subs).find((k) => k !== 'OLD' && k !== bSub)!;
  assert.ok(h.subs[ckSub].canceled_date, "CK's own new subscription stopped");
  h.setHook();
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  assert.equal(h.bill().square_subscription_id, bSub);
  assert.equal(h.bill().note, null);
});

test("settlePaidCheckouts: a replaced checkout's stray that can't be cancelled holds the deletion back; the webhook still answers done", async () => {
  const h = harness();
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'solo', period: 'monthly', amount_cents: 14900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  await quiet(() => h.webhook(paidEvent)); // CK: subscription S made, record not saved
  const stray = Object.keys(h.subs).find((k) => k !== 'OLD')!;
  h.setFail();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await h.finalize({ checkoutId: 'B' })).ok, true);
  h.ageClaim(10 * 60e3);
  h.setHook(async (path) => { if (path === `/v2/subscriptions/${stray}/cancel`) return Response.json({ errors: [{ detail: 'service unavailable' }] }, { status: 503 }); });
  assert.equal(await quiet(() => h.shared.settlePaidCheckouts(h.db, O)), false, 'deletion waits');
  assert.match(h.bill().note, /couldn't be cancelled/);
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200, 'the webhook still answers done once an admin is asked');
  // Once Square answers again, the next try settles it.
  h.setHook();
  assert.equal(await quiet(() => h.shared.settlePaidCheckouts(h.db, O)), true);
  assert.ok(h.subs[stray].canceled_date);
});

test('finalizeCheckout: a replaced checkout that never got a Square customer leaves no note and holds no deletion', async () => {
  const h = harness({ noCustomer: true });
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'practice', period: 'monthly', amount_cents: 39900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  h.setHook(async (path, body) => { if (path === '/v2/customers' && body.idempotency_key === `cust-${CK}`) return Response.json({ errors: [{ detail: 'customer cannot be created' }] }, { status: 400 }); }); // refused (a 5xx would be an unknown outcome)
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  assert.equal(h.bill().status, 'manual');
  assert.equal(h.checkout().renewal_setup, 'no_customer');
  h.setHook();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await h.finalize({ checkoutId: 'B' })).ok, true);
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200, 'nothing to wait for, even right after the claim');
  h.ageClaim(10 * 60e3);
  assert.equal(await quiet(() => h.shared.settlePaidCheckouts(h.db, O)), true);
  assert.equal(h.bill().note, null, "no false note on B's record");
});

test("finalizeCheckout: a checkout without that mark (an older database) still finishes, and is flagged as before", async () => {
  const h = harness({ noCustomer: true });
  h.setHook(async (path, body) => { if (path === '/v2/customers' && body.idempotency_key === `cust-${CK}`) return Response.json({ errors: [{ detail: 'customer cannot be created' }] }, { status: 400 }); }); // refused (a 5xx would be an unknown outcome)
  // The claim is the first checkout update; the mark (no such column here) is the second.
  h.setFail((t, op, n) => t === 'practice_checkouts' && op === 'update' && n === 2);
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  assert.equal(h.bill().status, 'manual');
  assert.equal(h.checkout().renewal_setup, undefined);
});

test("finalizeCheckout: an earlier checkout whose plan change lands after a later one's keeps the later plan and adds its time", async () => {
  const h = harness();
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'practice', period: 'monthly', amount_cents: 39900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  // CK's read of the practice stalls until B is paid and saved.
  const orig = h.db.from;
  let release!: () => void, reached!: () => void, armed = true;
  const gate = new Promise<void>((r) => { release = r; }), at = new Promise<void>((r) => { reached = r; });
  (h.db as any).from = (t: string) => {
    const q = orig(t);
    if (t !== 'organizations' || !armed) return q;
    const sel = q.select;
    q.select = (cols: string) => {
      const r = sel(cols);
      if (cols === 'name, plan, plan_until, billing_period' && armed) {
        armed = false;
        const then = r.then;
        r.then = (res: any, rej: any) => { reached(); gate.then(() => then(res, rej)); };
      }
      return r;
    };
    return q;
  };
  const ck = h.webhook(paidEvent);
  await at;
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await h.finalize({ checkoutId: 'B' })).ok, true);
  const afterB = h.planUntil(), bSub = h.bill().square_subscription_id;
  release();
  assert.equal(await ck, 500);
  assert.equal(h.tables.organizations[0].plan, 'practice', "the practice stays on B's plan, which Square bills");
  assert.equal(h.bill().plan, 'practice');
  // CK's month of Solo is added at the Practice rate (149/399 of a month), not as four months of Solo.
  const added = (h.planUntil() - afterB) / DAY;
  assert.ok(added > 10 && added < 12.5, `added ${added} days`);
  h.ageClaim(10 * 60e3);
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  assert.equal(h.tables.organizations[0].plan, 'practice');
  assert.equal(h.bill().square_subscription_id, bSub);
  assert.equal(h.bill().note, null);
});

test("finalizeCheckout: a later checkout that finishes between an earlier one's read and its re-check doesn't lose its paid time", async () => {
  const h = harness();
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'practice', period: 'monthly', amount_cents: 39900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  // CK has read the practice; its re-check for a later checkout stalls until B is done.
  const orig = h.db.from;
  let release!: () => void, reached!: () => void, armed = true;
  const gate = new Promise<void>((r) => { release = r; }), at = new Promise<void>((r) => { reached = r; });
  (h.db as any).from = (t: string) => {
    const q = orig(t);
    if (t !== 'practice_checkouts' || !armed) return q;
    const sel = q.select;
    q.select = (cols?: string) => {
      const r = sel(cols);
      if (cols === 'id' && armed && h.checkout().status === 'paid') {
        const gt = r.gt;
        r.gt = (c: string, v: string) => {
          const rr = gt(c, v);
          armed = false;
          const then = rr.then;
          rr.then = (res: any, rej: any) => { reached(); gate.then(() => then(res, rej)); };
          return rr;
        };
      }
      return r;
    };
    return q;
  };
  const ck = h.webhook(paidEvent);
  await at;
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await h.finalize({ checkoutId: 'B' })).ok, true);
  const afterB = h.planUntil();
  release();
  assert.equal(await ck, 500);
  assert.equal(h.tables.organizations[0].plan, 'practice');
  const added = (h.planUntil() - afterB) / DAY;
  assert.ok(added > 10 && added < 12.5, `B's period kept and CK's month added at the Practice rate (added ${added} days)`);
});

test("finalizeCheckout: an earlier checkout's plan change that lands after a later one's is worked out again, not written over it", async () => {
  const h = harness();
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'practice', period: 'monthly', amount_cents: 39900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  // B claims first and works out its plan change; its write stalls until CK (paid after it) is done.
  let release!: () => void, reached!: () => void, armed = true;
  const gate = new Promise<void>((r) => { release = r; }), at = new Promise<void>((r) => { reached = r; });
  h.setBeforePlanWrite(() => {
    if (!armed) return;
    armed = false;
    reached();
    return gate;
  });
  const b = h.finalize({ checkoutId: 'B' });
  await at;
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(await h.webhook(paidEvent), 200); // CK, the later one, finishes on Solo
  const afterCk = h.planUntil(), ckSub = h.bill().square_subscription_id;
  release();
  assert.equal(((await quiet(() => b)) as Row).ok, false, 'B defers to the later checkout');
  assert.equal(h.tables.organizations[0].plan, 'solo', "the practice stays on CK's plan, which Square bills");
  assert.ok(h.planUntil() > afterCk, "B's payment adds time instead of replacing CK's");
  assert.equal(h.bill().square_subscription_id, ckSub);
});

const ON_OLD = { source: 'square', status: 'active', plan: 'solo', period: 'monthly', square_subscription_id: 'OLD', square_customer_id: 'CUST', last_payment_at: new Date(Date.now() - 30 * DAY).toISOString() };

test('a failed plan-variation read on a repeat checkout changes nothing and is retried; the retry sets up the renewal', async () => {
  const h = harness({ billing: { ...ON_OLD } });
  const before = { bill: structuredClone(h.bill()), until: h.planUntil() };
  h.setFail((t, op, n) => t === 'square_plan_variations' && op === 'select' && n === 1);
  const status = await quiet(() => h.webhook(paidEvent));
  assert.ok(status >= 500, `webhook answered ${status}: Square must retry`);
  assert.equal(h.checkout().status, 'pending', 'no claim is taken');
  assert.equal(h.subs.OLD.canceled_date, undefined, 'the old subscription is not cancelled');
  assert.deepEqual(h.bill(), before.bill, 'billing is unchanged');
  assert.equal(h.planUntil(), before.until, 'the plan is not extended');
  assert.ok(!h.square.some((c) => c === 'POST /v2/subscriptions'), 'no subscription is made');

  h.setFail(undefined);
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  assert.equal(h.checkout().status, 'paid');
  assert.equal(h.bill().status, 'active');
  assert.ok(h.bill().square_subscription_id && h.bill().square_subscription_id !== 'OLD', JSON.stringify(h.bill()));
  assert.equal(h.subs.OLD.canceled_date, '2026-12-01', 'the replaced subscription stops at the end of its period');
});

test('a failed plan-variation read while resuming an interrupted renewal changes nothing and is retried', async () => {
  const h = harness({ billing: { ...ON_OLD } });
  // An earlier call claimed the checkout and turned the plan on, then stopped before saving the renewal.
  h.markPaid();
  h.ageClaim(10 * 60e3);
  const before = structuredClone(h.bill());
  h.setFail((t, op) => t === 'square_plan_variations' && op === 'select');
  const status = await quiet(() => h.webhook(paidEvent));
  assert.ok(status >= 500, `webhook answered ${status}`);
  assert.deepEqual(h.bill(), before, 'billing is unchanged');
  assert.equal(h.subs.OLD.canceled_date, undefined);
  h.setFail(undefined);
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  assert.notEqual(h.bill().square_subscription_id, 'OLD');
});

test("a plan's first purchase: concurrent return page and webhook make one catalog variation, and the renewal uses it", async () => {
  const h = harness();
  h.tables.square_plan_variations.splice(0, h.tables.square_plan_variations.length, ...h.tables.square_plan_variations.filter((v) => v.plan !== 'solo'));
  let made = 0;
  h.setHook(async (path, body) => {
    if (path !== '/v2/catalog/object') return;
    made++;
    await new Promise((r) => setTimeout(r, 5));
    return Response.json({ object: { id: body.object.type === 'SUBSCRIPTION_PLAN' ? `PLAN${made}` : `VARIATION${made}` } });
  });
  await quiet(() => Promise.all([h.finalize().catch(() => null), h.webhook(paidEvent)]));
  assert.equal(made, 2, 'one plan and one variation, made once');
  const saved = h.tables.square_plan_variations.find((v) => v.plan === 'solo');
  assert.ok(saved, 'the variation is saved');
  const sub = h.subs[h.bill()?.square_subscription_id];
  assert.equal(sub?.plan_variation_id, saved!.variation_id, 'the renewal is on the saved variation');
});

test("a plan's first purchase: a failed variation read still changes nothing", async () => {
  const h = harness();
  h.tables.square_plan_variations.splice(0, h.tables.square_plan_variations.length, ...h.tables.square_plan_variations.filter((v) => v.plan !== 'solo'));
  h.setFail((t, op) => t === 'square_plan_variations' && op === 'select');
  const status = await quiet(() => h.webhook(paidEvent));
  assert.ok(status >= 500);
  assert.equal(h.checkout().status, 'pending');
  assert.ok(!h.square.some((c) => c === 'POST /v2/catalog/object'));
});

test('a new paid checkout keeps notes it does not own and clears the ones its payment settles', async () => {
  const stray = "Square charged a subscription FamilyBridge isn't tracking (STRAY) — cancel it in Square if it's a duplicate.";
  const ownerLeft = 'The owner who set up billing deleted their account — confirm who pays.';
  const ownerRemoved = 'The owner who set up billing was removed from the practice — confirm who pays.';
  const h = harness({ billing: { ...ON_OLD, note: ['Admin: call them in May.', stray, 'A renewal payment failed.', ownerLeft, ownerRemoved].join('\n') } });
  assert.equal(((await quiet(() => h.finalize())) as Row).ok, true);
  assert.deepEqual(h.bill().note.split('\n'), ['Admin: call them in May.', stray]);
  assert.equal(h.bill().status, 'active');
});

test("a new paid checkout whose previous subscription can't be cancelled adds that note next to an admin's", async () => {
  const h = harness({ billing: { ...ON_OLD, note: 'Admin: call them in May.' } });
  h.setHook(async (path) => (path === '/v2/subscriptions/OLD/cancel' ? Response.json({ errors: [{ detail: 'down' }] }, { status: 503 }) : undefined));
  assert.equal(((await quiet(() => h.finalize())) as Row).ok, true);
  const note: string[] = h.bill().note.split('\n');
  assert.equal(note[0], 'Admin: call them in May.');
  assert.match(note[1], /previous Square subscription \(OLD\) couldn't be cancelled/);
});

test('a first billing record still gets its own note', async () => {
  const h = harness({ noCustomer: true });
  h.setHook(async (path) => (path === '/v2/customers' ? Response.json({ errors: [{ detail: 'refused' }] }, { status: 400 }) : undefined)); // refused, not a 5xx
  assert.equal(((await quiet(() => h.finalize())) as Row).ok, true);
  assert.match(h.bill().note, /^Paid, but renewal couldn't be set up/);
});

test('finalizeCheckout: a superseded checkout\'s "check Square for an extra subscription" goes next to an admin\'s note', async () => {
  const h = harness({ noCustomer: true });
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'solo', period: 'monthly', amount_cents: 14900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await quiet(() => h.webhook(paidEvent)), 500);
  h.setFail();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(((await quiet(() => h.finalize({ checkoutId: 'B' }))) as Row).ok, true);
  h.bill().note = 'Admin: call them in May.';
  h.setCustomerSearchLag(true);
  h.ageClaim(10 * 60e3);
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  const lines = String(h.bill().note).split('\n');
  assert.equal(lines[0], 'Admin: call them in May.');
  assert.match(lines[1] ?? '', /check Square for an extra subscription/);
});

test('finalizeCheckout: a retry that cancels the previous subscription drops the earlier attempt\'s "couldn\'t be cancelled" for it, keeping others', async () => {
  const older = "The previous Square subscription (OLDER) couldn't be cancelled — cancel it in Square so the card isn't charged twice.";
  const h = harness({ billing: { ...ON_OLD, note: `Admin: call them in May.\n${older}` } });
  let cancelDown = true;
  h.setHook(async (path) => (cancelDown && path === '/v2/subscriptions/OLD/cancel' ? Response.json({ errors: [{ detail: 'down' }] }, { status: 503 }) : undefined));
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await quiet(() => h.webhook(paidEvent)), 500);
  assert.match(String(h.bill().note), /\(OLD\) couldn't be cancelled/);
  h.setFail(); cancelDown = false; h.ageClaim(10 * 60e3);
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  assert.ok(h.subs.OLD.canceled_date);
  assert.deepEqual(String(h.bill().note).split('\n'), ['Admin: call them in May.', older]);
});

test('finalizeCheckout: a subscription POST that Square completes but answers after the timeout is found by the retry, not saved as manual', async () => {
  const h = harness();
  h.setHook(async (path, body) => {
    if (path === '/v2/subscriptions' && body.idempotency_key) {
      // Square makes the subscription, but its answer comes too late: sq() throws TimeoutError.
      h.subs.SLOW = { id: 'SLOW', status: 'ACTIVE', customer_id: body.customer_id, location_id: body.location_id, plan_variation_id: body.plan_variation_id, card_id: body.card_id, start_date: body.start_date, created_at: new Date().toISOString() };
      throw new DOMException('Signal timed out.', 'TimeoutError');
    }
  });
  assert.equal(await h.webhook(paidEvent), 500, 'outcome unknown: Square sends the event again');
  assert.equal(h.checkout().status, 'paid', 'the claim stays');
  assert.notEqual(h.bill()?.status, 'manual');
  h.setHook();
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook(paidEvent), 200);
  assert.equal(h.bill().square_subscription_id, 'SLOW', 'the subscription Square made is the one on file');
  assert.equal(h.bill().status, 'active');
  assert.deepEqual(Object.values(h.subs).filter((s: Row) => s.status === 'ACTIVE' && !s.canceled_date && s.id !== 'OLD').map((s: Row) => s.id), ['SLOW'], 'no second subscription');
});

test('finalizeCheckout: a 2xx subscription answer whose body can\'t be read is an unknown outcome too (retried, not manual)', async () => {
  const h = harness();
  h.setHook(async (path, body) => {
    if (path === '/v2/subscriptions' && body.idempotency_key) {
      h.subs.MADE = { id: 'MADE', status: 'ACTIVE', customer_id: body.customer_id, location_id: body.location_id, plan_variation_id: body.plan_variation_id, card_id: body.card_id, start_date: body.start_date, created_at: new Date().toISOString() };
      return new Response('{"subscription": {"id": "MA', { status: 200 });
    }
  });
  assert.equal(await h.webhook(paidEvent), 500);
  assert.notEqual(h.bill()?.status, 'manual');
  h.setHook();
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook(paidEvent), 200);
  assert.equal(h.bill().square_subscription_id, 'MADE');
});

test('finalizeCheckout: Square refusing the subscription still saves the plan as manual for an admin', async () => {
  const h = harness();
  h.setHook(async (path, body) => {
    if (path === '/v2/subscriptions' && body.idempotency_key) return Response.json({ errors: [{ detail: 'card declined' }] }, { status: 400 });
  });
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  assert.equal(h.bill().status, 'manual');
  assert.match(h.bill().note ?? '', /renewal couldn't be set up/);
});

for (const [what, answer] of [
  ['a 504 HTML page', () => new Response('<html>504 Gateway Time-out</html>', { status: 504, statusText: 'Gateway Timeout' })],
  ['a 500 INTERNAL_SERVER_ERROR', () => Response.json({ errors: [{ category: 'API_ERROR', code: 'INTERNAL_SERVER_ERROR', detail: 'internal' }] }, { status: 500 })],
  ['a 429 RATE_LIMITED', () => Response.json({ errors: [{ category: 'RATE_LIMIT_ERROR', code: 'RATE_LIMITED', detail: 'slow down' }] }, { status: 429 })],
] as const) {
  test(`finalizeCheckout: ${what} on the subscription POST is an unknown outcome: retried, and the retry finds what Square made`, async () => {
    const h = harness();
    h.setHook(async (path, body) => {
      if (path === '/v2/subscriptions' && body.idempotency_key) {
        h.subs.GW = { id: 'GW', status: 'ACTIVE', customer_id: body.customer_id, location_id: body.location_id, plan_variation_id: body.plan_variation_id, card_id: body.card_id, start_date: body.start_date, created_at: new Date().toISOString() };
        return answer();
      }
    });
    assert.equal(await h.webhook(paidEvent), 500, 'Square sends the event again');
    assert.notEqual(h.bill()?.status, 'manual');
    h.setHook();
    h.ageClaim(10 * 60e3);
    assert.equal(await h.webhook(paidEvent), 200);
    assert.deepEqual([h.bill().square_subscription_id, h.bill().status], ['GW', 'active']);
  });
}

test('sq: a 5xx or 429 is SquareUnavailableError (retry later), another 4xx stays SquareError', async () => {
  const answers: Record<string, () => Response> = {
    '/a': () => new Response('<html>bad gateway</html>', { status: 502, statusText: 'Bad Gateway' }),
    '/b': () => Response.json({ errors: [{ detail: 'nope' }] }, { status: 400 }),
    '/c': () => Response.json({ errors: [{ detail: 'slow down' }] }, { status: 429 }),
  };
  const shared = loadModule('supabase/functions/_shared/square.ts', {}, { Deno: { env: { get: (k: string) => (k === 'SQUARE_ACCESS_TOKEN' ? 't' : undefined) } }, fetch: async (u: string) => answers[new URL(u).pathname]() });
  await assert.rejects(shared.sq('/a'), (e: any) => e instanceof shared.SquareUnavailableError && !(e instanceof shared.SquareError) && e.status === 502);
  await assert.rejects(shared.sq('/b'), (e) => e instanceof shared.SquareError);
  await assert.rejects(shared.sq('/c'), (e: any) => e instanceof shared.SquareUnavailableError && !(e instanceof shared.SquareError) && e.status === 429);
});

// Round 60: a failure at the customer POST (the payment has no customer) comes before any card or subscription, so it
// is settled as "renewal couldn't be set up", with the no_customer mark, whatever Square answered: no retry note asking
// to check Square, and a later checkout leaves no "extra subscription" note and holds no deletion.
for (const [what, answer, madeAnyway] of [
  ['a 429 RATE_LIMITED', () => Response.json({ errors: [{ category: 'RATE_LIMIT_ERROR', code: 'RATE_LIMITED', detail: 'slow down' }] }, { status: 429 }), false],
  ['a 503 (nothing made)', () => Response.json({ errors: [{ category: 'API_ERROR', code: 'SERVICE_UNAVAILABLE', detail: 'down' }] }, { status: 503 }), false],
  ['a 503 after Square made the customer anyway', () => Response.json({ errors: [{ category: 'API_ERROR', code: 'SERVICE_UNAVAILABLE', detail: 'down' }] }, { status: 503 }), true],
] as const) {
  test(`finalizeCheckout: ${what} on the customer POST with no payment customer is settled with the no_customer mark`, async () => {
    const h = harness({ noCustomer: true });
    h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'practice', period: 'monthly', amount_cents: 39900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
    h.setHook(async (path, body) => {
      if (path !== '/v2/customers' || body.idempotency_key !== `cust-${CK}`) return;
      if (madeAnyway) h.customers.push({ id: 'CUSTX', reference_id: body.reference_id, note: body.note, created_at: new Date().toISOString() });
      return answer();
    });
    assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
    assert.equal(h.bill().status, 'manual');
    assert.match(h.bill().note, /^Paid, but renewal couldn't be set up/);
    assert.equal(h.checkout().renewal_setup, 'no_customer');
    assert.ok(!h.square.some((x) => x === 'POST /v2/cards' || x === 'POST /v2/subscriptions'), 'no card or subscription tried');
    h.setHook();
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(((await quiet(() => h.finalize({ checkoutId: 'B' }))) as Row).ok, true);
    assert.equal(await quiet(() => h.shared.settlePaidCheckouts(h.db, O)), true, 'nothing to wait for, even right after the claim');
    h.ageClaim(10 * 60e3);
    assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
    assert.equal(await quiet(() => h.shared.settlePaidCheckouts(h.db, O)), true);
    assert.doesNotMatch(String(h.bill().note ?? ''), /check Square|extra subscription/);
  });
}

test('finalizeCheckout: a retry after the customer POST failed (and the record save too) writes no "check Square" note', async () => {
  const h = harness({ noCustomer: true });
  h.setHook(async (path) => (path === '/v2/customers' ? Response.json({ errors: [{ detail: 'slow down' }] }, { status: 429 }) : undefined));
  h.setFail((t, op, n) => t === 'practice_billing' && op === 'upsert' && n === 1);
  assert.equal(await quiet(() => h.webhook(paidEvent)), 500);
  assert.equal(h.checkout().renewal_setup, 'no_customer');
  h.setHook();
  h.setFail();
  h.ageClaim(10 * 60e3);
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  assert.equal(h.bill().status, 'manual');
  assert.match(h.bill().note, /renewal couldn't be set up/);
  assert.doesNotMatch(h.bill().note, /check Square/);
  assert.equal(h.square.filter((x) => x === 'POST /v2/customers').length, 1, 'no new customer on the retry');
});

// Square can't store a card from a wallet payment, so a plan paid that way can never renew.
const cardRefused = async (path: string) => { if (path === '/v2/cards') return Response.json({ errors: [{ detail: 'not a card payment' }] }, { status: 400 }); };
const OLD_ON_FILE = { billing: { source: 'square', status: 'active', plan: 'solo', period: 'monthly', square_subscription_id: 'OLD', square_customer_id: 'CUST' } };

test('createCheckout: Apple Pay and Google Pay are not offered, since a wallet payment can never renew', async () => {
  const h = harness();
  let link: Row | undefined;
  h.setHook(async (path, body) => {
    if (path === '/v2/locations') return Response.json({ locations: [{ id: 'LOC', status: 'ACTIVE' }] });
    if (path === '/v2/online-checkout/payment-links') {
      link = body;
      return Response.json({ payment_link: { id: 'PL', order_id: 'O2', url: 'https://square.link/x' } });
    }
  });
  await quiet(() => h.shared.createCheckout(h.db, { orgId: O, orgName: 'P', plan: 'solo', period: 'monthly', email: 'o@x.test', userId: 'u', returnUrl: 'https://familybridge-app.vercel.app/pro/billing' }));
  assert.deepEqual(link?.checkout_options.accepted_payment_methods, { apple_pay: false, google_pay: false });
});

test("saveRenewal: when the card can't be saved, the previous subscription keeps running and stays on file, and an admin is emailed", async () => {
  const h = harness(OLD_ON_FILE);
  h.tables.app_admins = [{ email: 'admin@example.com' }, { email: null }];
  const emails: Row[] = [];
  h.setHook(async (path, body) => {
    if (path === '/emails/batch') { emails.push(...(body as unknown as Row[])); return Response.json({ data: [{ id: 'e' }] }); }
    return cardRefused(path);
  });
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  assert.equal(h.bill().status, 'manual');
  assert.equal(h.bill().square_subscription_id, 'OLD', 'still tracked: it is what renews');
  assert.equal(h.subs.OLD.canceled_date, undefined, 'the working subscription is not cancelled');
  assert.match(h.bill().note, /\(OLD\) is still running/);
  assert.match(h.bill().note, /renewal couldn't be set up/);
  assert.deepEqual(emails.map((e) => e.to), [['admin@example.com']]);
  assert.match(emails[0].subject, /Renewal needs setting up: Practice/);
  assert.match(emails[0].text, /\(OLD\) is still running/);
  assert.equal((await h.finalize()).renews, true, 'the previous subscription still renews');
});

test('saveRenewal: with no previous subscription the record is manual, says it does not renew, and an admin is emailed', async () => {
  const h = harness();
  h.tables.app_admins = [{ email: 'admin@example.com' }];
  const emails: Row[] = [];
  h.setHook(async (path, body) => {
    if (path === '/emails/batch') { emails.push(...(body as unknown as Row[])); return Response.json({ data: [{ id: 'e' }] }); }
    return cardRefused(path);
  });
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  assert.deepEqual([h.bill().status, h.bill().square_subscription_id], ['manual', null]);
  assert.equal((await h.finalize()).renews, false);
  assert.equal(emails.length, 1);
});

test('saveRenewal: a failed admin email or read never fails the save', async () => {
  const h = harness();
  h.setHook(cardRefused);
  h.setFail((t) => t === 'app_admins');
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  assert.equal(h.bill().status, 'manual');
});

test('saveRenewal: a new subscription still replaces the previous one, and a later success clears the kept note', async () => {
  const h = harness(OLD_ON_FILE);
  h.setHook(cardRefused);
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  assert.match(h.bill().note, /is still running/);
  h.setHook();
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'practice', period: 'monthly', amount_cents: 39900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await h.finalize({ checkoutId: 'B' })).ok, true);
  assert.equal(h.bill().status, 'active');
  assert.notEqual(h.bill().square_subscription_id, 'OLD');
  assert.ok(h.subs.OLD.canceled_date, 'the replaced one is cancelled');
  assert.equal(h.bill().note, null, 'and nothing says it is still running');
});
// Round 61: the "couldn't be set up" note of a checkout whose customer couldn't be made is cleared by a later paid
// checkout's renewal, like this flow's other "couldn't be set up" notes.
test('finalizeCheckout: the resume note of a no_customer checkout is cleared once a later checkout sets up its renewal', async () => {
  const h = harness({ noCustomer: true });
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'practice', period: 'monthly', amount_cents: 39900, square_order_id: 'ORDB', status: 'pending', completed_at: null });
  h.setHook(async (path, body) => (path === '/v2/customers' && body.idempotency_key === `cust-${CK}` ? Response.json({ errors: [{ detail: 'slow down' }] }, { status: 429 }) : undefined));
  h.setFail((t, op, n) => t === 'practice_billing' && op === 'upsert' && n === 1);
  assert.equal(await quiet(() => h.webhook(paidEvent)), 500);
  h.setHook();
  h.setFail();
  h.ageClaim(10 * 60e3);
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  assert.match(h.bill().note, new RegExp(`renewal couldn't be set up.*checkout ${CK}.*set the renewal up in Square`));
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(((await quiet(() => h.finalize({ checkoutId: 'B' }))) as Row).ok, true);
  assert.equal(h.bill().status, 'active');
  assert.equal(h.bill().note, null, 'nothing left for an admin');
});

// Round 61: with no payment customer, an unknown outcome at the card POST (after the customer was made) is retried
// on the customer found by its note, with the same idempotency keys: the renewal is set up, with no "check Square".
for (const [what, answer] of [
  ['a 503', () => Response.json({ errors: [{ detail: 'down' }] }, { status: 503 })],
  ['a 429', () => Response.json({ errors: [{ detail: 'slow down' }] }, { status: 429 })],
] as const) {
  test(`finalizeCheckout: ${what} at the card POST after the customer was made is finished on the retry, on that customer`, async () => {
    const h = harness({ noCustomer: true });
    h.setHook(async (path) => (path === '/v2/cards' ? answer() : undefined));
    assert.equal(await quiet(() => h.webhook(paidEvent)), 500, 'left for a retry');
    assert.equal(h.checkout().renewal_setup, undefined, 'a customer was made: no no_customer mark');
    h.setHook();
    h.ageClaim(10 * 60e3);
    assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
    assert.equal(h.square.filter((x) => x === 'POST /v2/customers').length, 1, 'no second customer');
    const sub = h.bill().square_subscription_id;
    assert.ok(sub && h.subs[sub], 'a subscription is on file');
    assert.equal(h.subs[sub].customer_id, h.customers[0].id, "on the checkout's own customer");
    assert.equal(h.bill().status, 'active');
    assert.doesNotMatch(String(h.bill().note ?? ''), /check Square/);
  });
}

// Round 68: Square first charges the renewal on start_date in the seller's time zone (Pacific, up to 8 hours behind
// UTC), so a plan ending at the checkout time a period on would lapse until the payment lands. plan_until runs, as a
// renewal's paidThrough does, through the start day plus one more.
test('finalizeCheckout: the first period\'s plan_until runs past the renewal\'s first charge day, as a renewal\'s does', async () => {
  const h = harness({ planUntil: Date.now() - DAY });
  assert.equal(await h.webhook(paidEvent), 200);
  const start: string = h.subs.NEW1.start_date;
  const until = new Date(h.planUntil()).toISOString();
  const next = new Date(Date.parse(`${start}T00:00:00Z`) + DAY).toISOString().slice(0, 10);
  assert.equal(until, `${next}T23:59:59.000Z`);
  // The whole Pacific start day (it ends at 08:00Z the next day) and Square's first retry day are covered.
  assert.ok(h.planUntil() >= Date.parse(`${start}T00:00:00Z`) + DAY + 8 * 3600e3);
  // The start is still one period from now.
  const want = new Date(Date.now());
  want.setUTCMonth(want.getUTCMonth() + 1);
  assert.ok(Math.abs(Date.parse(`${start}T00:00:00Z`) - want.getTime()) <= 4 * DAY, start);
});

// December 2 (round 2): a renewal that is paid while the practice has no plan (an admin's "remove plan" from before it
// stopped the Square renewal) used to move plan_until only: the card was charged and the practice stayed on the trial.
const renewalPaid = { type: 'invoice.payment_made', data: { object: { invoice: { subscription_id: 'OLD' } } } };
test('renewal paid: a practice whose plan was taken off gets back the plan the subscription pays for', async () => {
  const h = harness({ billing: { source: 'square', status: 'active', square_subscription_id: 'OLD', plan: 'solo', period: 'quarterly', last_payment_at: null } });
  Object.assign(h.tables.organizations[0], { plan: 'none', plan_until: null, billing_period: null });
  h.subs.OLD.charged_through_date = new Date(Date.now() + 90 * DAY).toISOString().slice(0, 10);
  assert.equal(await h.webhook(renewalPaid), 200, JSON.stringify(h.errors));
  const org = h.tables.organizations[0];
  assert.deepEqual([org.plan, org.billing_period], ['solo', 'quarterly'], 'the payment buys the plan on its billing record');
  assert.ok(new Date(org.plan_until).getTime() > Date.now() + 89 * DAY, 'paid through the new period');
  assert.equal(h.bill().status, 'active');
});

test('renewal paid: a plan the practice already has is left as it is (only its paid-through date moves)', async () => {
  const h = harness({ billing: { source: 'square', status: 'active', square_subscription_id: 'OLD', plan: 'solo', period: 'monthly', last_payment_at: null } });
  // An admin moved the practice up a tier; Square still charges the Solo subscription.
  Object.assign(h.tables.organizations[0], { plan: 'practice', billing_period: 'annual' });
  h.subs.OLD.charged_through_date = new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10);
  assert.equal(await h.webhook(renewalPaid), 200, JSON.stringify(h.errors));
  assert.deepEqual([h.tables.organizations[0].plan, h.tables.organizations[0].billing_period], ['practice', 'annual']);
  assert.ok(h.planUntil() > Date.now() + 29 * DAY);
});

test('renewal paid: a billing record with no plan on it (from before plans were recorded) restores nothing it can\'t name', async () => {
  const h = harness({ billing: { source: 'square', status: 'active', square_subscription_id: 'OLD', plan: null, period: null, last_payment_at: null } });
  Object.assign(h.tables.organizations[0], { plan: 'none', plan_until: null, billing_period: null });
  h.subs.OLD.charged_through_date = new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10);
  assert.equal(await h.webhook(renewalPaid), 200, JSON.stringify(h.errors));
  assert.equal(h.tables.organizations[0].plan, 'none');
});

// December 2 (round 3): the plan is only given back to a subscription that still renews. An admin's "remove plan" now
// stops the renewal first (the row says 'canceling'), and Square sends a renewal's event late or again after a failed
// delivery: it used to hand the removed plan back for the rest of the paid period.
test('renewal paid, late or sent again: a plan removed with its renewal stopped stays removed', async () => {
  const through = new Date(Date.now() + 90 * DAY).toISOString().slice(0, 10);
  const cases: { what: string; status: string; sub: Row; ends: string }[] = [
    // The admin's (or the owner's) stop as the row has it, and as Square has it.
    { what: 'set to cancel', status: 'canceling', sub: { canceled_date: through }, ends: 'canceling' },
    { what: 'cancelled', status: 'canceled', sub: { status: 'CANCELED', canceled_date: through }, ends: 'canceled' },
    { what: 'deactivated', status: 'canceled', sub: { status: 'DEACTIVATED' }, ends: 'canceled' },
    // Square took the cancel but the row's status wasn't saved (cancelSquareSubscription only logs that): Square's word counts.
    { what: 'set to cancel in Square, row not saved', status: 'active', sub: { canceled_date: through }, ends: 'canceling' },
    // The row says stopped and Square (read a moment later) no longer does: the stop as it was read still stands for
    // this event; the status follows Square, so the next renewal is a live subscription's.
    { what: 'row canceling, Square renewing again', status: 'canceling', sub: {}, ends: 'active' },
  ];
  for (const c of cases) {
    const h = harness({ billing: { source: 'square', status: c.status, square_subscription_id: 'OLD', plan: 'solo', period: 'quarterly', last_payment_at: null } });
    Object.assign(h.tables.organizations[0], { plan: 'none', plan_until: null, billing_period: null });
    Object.assign(h.subs.OLD, { charged_through_date: through }, c.sub);
    assert.equal(await h.webhook(renewalPaid), 200, `${c.what}: ${JSON.stringify(h.errors)}`);
    const org = h.tables.organizations[0];
    assert.deepEqual([org.plan, org.billing_period], ['none', null], `${c.what}: the removed plan is not handed back`);
    assert.equal(h.bill().status, c.ends, `${c.what}: the status follows Square, as before`);
    assert.ok(h.bill().last_payment_at, `${c.what}: the payment is still on record`);
    // Sent once more: still nothing (except the last case, whose row now says it renews: that is a live subscription).
    assert.equal(await h.webhook(renewalPaid), 200);
    assert.equal(h.tables.organizations[0].plan, c.ends === 'active' ? 'solo' : 'none', `${c.what}: sent again`);
  }
});

test('renewal paid: a plan that was never removed is untouched by a stopped subscription\'s late event (only its date moves)', async () => {
  const h = harness({ billing: { source: 'square', status: 'canceling', square_subscription_id: 'OLD', plan: 'solo', period: 'monthly', last_payment_at: null } });
  // The owner cancelled: the plan runs to the end of what is paid.
  Object.assign(h.subs.OLD, { canceled_date: '2026-12-31', charged_through_date: new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10) });
  assert.equal(await h.webhook(renewalPaid), 200, JSON.stringify(h.errors));
  assert.deepEqual([h.tables.organizations[0].plan, h.tables.organizations[0].billing_period], ['solo', 'monthly']);
  assert.ok(h.planUntil() > Date.now() + 29 * DAY, 'paid through, as before');
  assert.equal(h.bill().status, 'canceling');
});

// December 2 (round 3): a paid checkout could end with no plan. The claim (status 'paid') and the plan write were two
// statements with a Square call between them; a call cut off after the claim left a paid checkout whose plan was never
// written, and the retry took 'paid' to mean "the plan is on": it set up the renewal and answered ok. The plan step now
// records itself on the checkout in the same statement (apply_checkout_plan), and a retry redoes it when it is missing.
const untilPaid = (h: ReturnType<typeof harness>) => (async () => { for (let i = 0; i < 200 && h.checkout().status !== 'paid'; i++) await new Promise((r) => setTimeout(r, 1)); })();
/** The practice's first purchase of Solo: the plan's catalog variation has to be made (the Square call after the claim). */
const firstPurchase = (o: Parameters<typeof harness>[0] = {}) => {
  const h = harness(o);
  h.tables.square_plan_variations.splice(0, h.tables.square_plan_variations.length, ...h.tables.square_plan_variations.filter((v) => v.plan !== 'solo'));
  Object.assign(h.tables.organizations[0], { plan: 'none', plan_until: null, billing_period: null });
  return h;
};
const catalog = async (path: string, body: Row) => (path === '/v2/catalog/object' ? Response.json({ object: { id: body.object.type === 'SUBSCRIPTION_PLAN' ? 'PLAN1' : 'VARIATION1' } }) : undefined);

test('a call cut off after the claim: the retry turns the plan on (the practice paid for it), and only once', async () => {
  const h = firstPurchase();
  // The first call claims the checkout and never comes back from Square (it was cut off there).
  h.setHook(async (path) => { if (path === '/v2/catalog/object') return new Promise<Response>(() => {}); });
  void h.finalize().catch(() => null);
  await untilPaid(h);
  assert.deepEqual([h.checkout().status, h.checkout().plan_applied_at, h.tables.organizations[0].plan], ['paid', null, 'none'], 'claimed, and nothing else');
  h.setHook(catalog);
  // Right away the claiming call may still be working: nothing is redone yet.
  assert.equal((await h.finalize()).pending, true);
  assert.equal(h.tables.organizations[0].plan, 'none');
  // Later (Square sends the payment again): the plan it paid for is on, with its renewal.
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook(paidEvent), 200, JSON.stringify(h.errors));
  const org = h.tables.organizations[0];
  assert.deepEqual([org.plan, org.billing_period], ['solo', 'monthly']);
  assert.ok(new Date(org.plan_until).getTime() > Date.now() + 29 * DAY, 'paid through the period');
  assert.ok(h.checkout().plan_applied_at && h.checkout().renewal_start, 'the checkout records its plan step');
  assert.deepEqual([h.bill().source, h.bill().status, h.bill().plan], ['square', 'active', 'solo']);
  assert.equal(h.subs[h.bill().square_subscription_id].start_date, String(h.checkout().renewal_start).slice(0, 10), 'the renewal starts where the paid period ends');
  assert.equal(h.square.filter((x) => x === 'POST /v2/subscriptions').length, 1);
  // Asked again: reported, the plan not extended a second time.
  const until = org.plan_until;
  const r = await h.finalize();
  assert.deepEqual([r.ok, r.renews], [true, true]);
  assert.equal(h.tables.organizations[0].plan_until, until);
});

test('a call cut off after the claim on a repeat purchase: the retry adds the period that was paid for', async () => {
  // On Solo with 10 days left; the first call fails to read the practice, and its release fails too (the database
  // was out for both), so the claim stays with no plan step.
  const h = harness({ billing: { ...ON_OLD } });
  const before = h.planUntil();
  h.setFail((t, op, n) => (t === 'organizations' && op === 'select') || (t === 'practice_checkouts' && op === 'update' && n === 2));
  assert.equal(await quiet(() => h.webhook(paidEvent)), 500);
  h.setFail();
  assert.deepEqual([h.checkout().status, h.checkout().plan_applied_at], ['paid', null]);
  assert.equal(h.planUntil(), before, 'nothing added yet');
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook(paidEvent), 200, JSON.stringify(h.errors));
  assert.ok(h.planUntil() > before + 27 * DAY, 'the month it paid for is added to what was left');
  assert.ok(h.checkout().plan_applied_at);
  assert.equal(h.bill().status, 'active');
  assert.notEqual(h.bill().square_subscription_id, 'OLD');
  const after = h.planUntil();
  assert.equal((await h.finalize()).ok, true);
  assert.equal(h.planUntil(), after, 'and not a second time');
});

test('a claim older than the resume window with no plan step is still turned on (nothing was made in Square for it)', async () => {
  const h = firstPurchase();
  h.setHook(catalog);
  h.claimOnly();
  h.ageClaim(5 * DAY);
  const r = await h.finalize();
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(h.tables.organizations[0].plan, 'solo');
  assert.ok(new Date(h.tables.organizations[0].plan_until).getTime() > Date.now() + 29 * DAY);
});

test('the plan step whose answer was lost is not done twice: the next attempt sets up the renewal from where it left the period', async () => {
  const h = harness({ billing: { ...ON_OLD } });
  const before = h.planUntil();
  // The database applies the plan step, but its answer never reaches the function, which gives its claim back.
  const real = h.db.rpc;
  let lost = 0;
  (h.db as any).rpc = async (name: string, a: Row) => {
    const out = await real(name, a);
    if (name === 'apply_checkout_plan' && !lost++) return { data: null, error: { message: 'TypeError: error sending request', code: '' } };
    return out;
  };
  assert.equal(await quiet(() => h.webhook(paidEvent)), 500);
  assert.deepEqual([h.checkout().status, !!h.checkout().plan_applied_at], ['pending', true], 'the plan is on, the claim released');
  const once = h.planUntil();
  assert.ok(once > before + 27 * DAY);
  assert.equal(await h.webhook(paidEvent), 200, JSON.stringify(h.errors));
  assert.equal(h.planUntil(), once, 'one period for one payment');
  assert.equal(h.bill().status, 'active');
  assert.equal(h.subs[h.bill().square_subscription_id].start_date, String(h.checkout().renewal_start).slice(0, 10));
  assert.equal(h.square.filter((x) => x === 'POST /v2/subscriptions').length, 1);
});

test('two retries of a cut-off claim at once: one turns the plan on and sets up the renewal, the other waits', async () => {
  const h = firstPurchase();
  h.setHook(catalog);
  h.claimOnly();
  h.ageClaim(10 * 60e3);
  const [a, b] = await Promise.all([h.finalize(), h.finalize()]);
  assert.deepEqual([a.ok, b.ok].sort(), [false, true], JSON.stringify([a, b]));
  assert.equal((a.ok ? b : a).pending, true);
  assert.equal(h.tables.organizations[0].plan, 'solo');
  const until = new Date(h.tables.organizations[0].plan_until).getTime();
  assert.ok(until > Date.now() + 29 * DAY && until < Date.now() + 35 * DAY, 'one period');
  assert.equal(h.square.filter((x) => x === 'POST /v2/subscriptions').length, 1);
});

test('a server from before the plan step is recorded: a checkout is finished as before, and a paid one is never redone', async () => {
  const h = harness({ oldServer: true });
  const before = h.planUntil();
  assert.equal(await h.webhook(paidEvent), 200, JSON.stringify(h.errors));
  assert.ok(h.planUntil() > before + 27 * DAY, 'the plan is written the earlier way');
  assert.equal(h.bill().status, 'active');
  assert.equal('plan_applied_at' in h.checkout(), false);
  // A paid checkout with no renewal record resumes without touching the plan (it can't tell, so it never adds twice).
  const h2 = harness({ oldServer: true });
  h2.markPaid();
  h2.ageClaim(10 * 60e3);
  const was = h2.planUntil();
  assert.equal(await h2.webhook(paidEvent), 200, JSON.stringify(h2.errors));
  assert.equal(h2.planUntil(), was);
  // And its renewal still extends by reading, then writing.
  const h3 = harness({ oldServer: true, billing: { ...ON_OLD } });
  h3.subs.OLD.charged_through_date = new Date(Date.now() + 60 * DAY).toISOString().slice(0, 10);
  assert.equal(await h3.webhook(renewalPaid), 200, JSON.stringify(h3.errors));
  assert.ok(h3.planUntil() > Date.now() + 59 * DAY);
});

// Round 3: a paid renewal moved plan_until from a date read a moment before, so a period a checkout added in between
// was written over. It is one statement now (extend_practice_plan: greatest).
test('renewal paid: the extension is one statement, so time added at the same moment is kept', async () => {
  const h = harness({ billing: { ...ON_OLD } });
  h.subs.OLD.charged_through_date = new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10);
  // A checkout adds a year while the renewal's event is being handled (after Square answered, before the write).
  const far = new Date(Date.now() + 400 * DAY).toISOString();
  const real = h.db.rpc;
  (h.db as any).rpc = async (name: string, a: Row) => {
    if (name === 'extend_practice_plan') h.tables.organizations[0].plan_until = far;
    return real(name, a);
  };
  assert.equal(await h.webhook(renewalPaid), 200, JSON.stringify(h.errors));
  assert.equal(h.tables.organizations[0].plan_until, far, 'not written over with the renewal\'s shorter date');
  assert.equal(h.calls['organizations.select'], undefined, 'no read-then-write of the plan\'s date');
  // And a renewal still extends a plan that ends sooner.
  const h2 = harness({ billing: { ...ON_OLD } });
  h2.subs.OLD.charged_through_date = new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10);
  assert.equal(await h2.webhook(renewalPaid), 200, JSON.stringify(h2.errors));
  assert.ok(h2.planUntil() > Date.now() + 30 * DAY);
});

// Round 3: a plan change whose card couldn't be saved said the previous subscription "is still running and still
// charges the old plan" (and kept it on file as what renews) even when the owner had already stopped it.
test('saveRenewal: a previous subscription that is already stopping is not called "still running", nor kept as what renews', async () => {
  const h = harness({ billing: { ...OLD_ON_FILE.billing, status: 'canceling' } });
  h.subs.OLD.canceled_date = '2026-12-31';
  h.tables.app_admins = [];
  h.setHook(cardRefused);
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  assert.equal(h.bill().status, 'manual');
  assert.equal(h.bill().square_subscription_id, null, 'nothing on file renews');
  assert.doesNotMatch(h.bill().note, /still running/);
  assert.match(h.bill().note, /renewal couldn't be set up/);
  assert.ok(!h.square.some((x) => x.endsWith('/cancel')), 'nothing to cancel');
  assert.equal((await h.finalize()).renews, false);
  // An ended one, and one Square no longer has: the same.
  for (const gone of ['CANCELED', null]) {
    const g = harness(OLD_ON_FILE);
    if (gone) g.subs.OLD.status = gone; else delete g.subs.OLD;
    g.tables.app_admins = [];
    g.setHook(async (path) => (path === '/v2/subscriptions/OLD' && !gone ? Response.json({ errors: [{ code: 'NOT_FOUND', detail: 'gone' }] }, { status: 404 }) : cardRefused(path)));
    assert.equal(await quiet(() => g.webhook(paidEvent)), 200);
    assert.deepEqual([g.bill().status, g.bill().square_subscription_id], ['manual', null], String(gone));
    assert.doesNotMatch(g.bill().note, /still running/);
  }
});

test('saveRenewal: when Square can\'t say whether the previous subscription still charges, it is kept on file unless the record says it was stopped', async () => {
  const down = async (path: string) => (path === '/v2/subscriptions/OLD' ? Response.json({ errors: [{ detail: 'unavailable' }] }, { status: 503 }) : cardRefused(path));
  const live = harness(OLD_ON_FILE);
  live.tables.app_admins = [];
  live.setHook(down);
  assert.equal(await quiet(() => live.webhook(paidEvent)), 200);
  assert.equal(live.bill().square_subscription_id, 'OLD', 'never lost track of');
  assert.match(live.bill().note, /\(OLD\) is still running/);
  const stopped = harness({ billing: { ...OLD_ON_FILE.billing, status: 'canceling' } });
  stopped.tables.app_admins = [];
  stopped.setHook(down);
  assert.equal(await quiet(() => stopped.webhook(paidEvent)), 200);
  assert.equal(stopped.bill().square_subscription_id, null);
  assert.doesNotMatch(stopped.bill().note, /still running/);
});

// Round 3: under a plan whose own renewal couldn't be set up ('manual'), the previous plan's subscription keeps
// charging. The owner can stop it (practice-billing cancel), and its "still running" note goes with it.
test('the owner\'s Cancel stops the previous subscription left running under a manual plan, and clears its "still running" note', async () => {
  const h = harness(OLD_ON_FILE);
  h.tables.app_admins = [];
  h.setHook(cardRefused);
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  assert.deepEqual([h.bill().status, h.bill().square_subscription_id], ['manual', 'OLD']);
  h.setHook();
  assert.equal(await h.shared.cancelSquareSubscription(h.db, O, { followNewer: false }), true);
  assert.ok(h.subs.OLD.canceled_date, 'Square is told to stop it');
  assert.equal(h.bill().status, 'canceling');
  assert.doesNotMatch(h.bill().note ?? '', /still running/);
  assert.match(h.bill().note, /renewal couldn't be set up/, 'the new plan still needs its renewal set up');
});

// Round 4 (2026-12-03): the migration and the functions go out separately, in either order, and neither order may
// cost a practice its plan or hand out a period nobody paid for.
// "Old functions" below are the ones deployed before 20261202000700: they claim, write the plan with their own
// compare-and-set and save the renewal, and know nothing of plan_applied_at. This code does exactly that against a
// database without the columns and the function (oldServer), so that is how their work is made here. They leave the
// same rows whether or not the columns were there while they ran (they never write them), so "the migration was applied
// first" is: their work, then the columns as the migration leaves a checkout paid after it (empty, backfill: false).
const migrate = (h: ReturnType<typeof harness>, o: { backfill: boolean }) => {
  // 20261202000700: the two columns appear; checkouts already paid are taken as applied (only when the column is added).
  for (const c of h.tables.practice_checkouts) {
    if (!('plan_applied_at' in c)) Object.assign(c, { plan_applied_at: o.backfill && c.status === 'paid' ? c.completed_at ?? new Date().toISOString() : null, renewal_start: null });
  }
};
const subscriptionPosts = (h: ReturnType<typeof harness>) => h.square.filter((x) => x === 'POST /v2/subscriptions').length;

test('migration first: a checkout the old functions finished is never given a second period by the new ones', async () => {
  // The migration is in; the old functions are still the deployed ones, and finish a checkout.
  const h = harness({ oldServer: true, billing: { ...ON_OLD } });
  const before = h.planUntil();
  assert.equal(await h.webhook(paidEvent), 200, JSON.stringify(h.errors));
  migrate(h, { backfill: false });
  const once = h.planUntil();
  assert.ok(once > before + 27 * DAY, 'the old functions turned the plan on');
  assert.deepEqual([h.checkout().status, h.checkout().plan_applied_at, h.checkout().renewal_start], ['paid', null, null], 'and recorded nothing on the checkout');
  const sub = h.bill().square_subscription_id;
  assert.equal(h.bill().status, 'active');
  // The new functions are deployed. Square sends the payment again (a fee or refund update, a redelivery), the owner
  // reloads the return page, and the practice's checkouts are settled before a deletion: nothing is added, at any age.
  h.server.oldServer = false;
  for (const age of [10 * 60e3, DAY, 10 * DAY]) {
    h.ageClaim(age);
    h.bill().last_payment_at = new Date(Date.now() - age + 2000).toISOString(); // saved right after the claim
    assert.equal(await h.webhook(paidEvent), 200, JSON.stringify(h.errors));
    assert.equal((await h.finalize()).ok, true);
    assert.equal(await h.shared.settlePaidCheckouts(h.db, O), true);
    assert.equal(h.planUntil(), once, `no second period for one payment (claimed ${age / 60e3} minutes ago)`);
  }
  assert.deepEqual([h.bill().status, h.bill().square_subscription_id], ['active', sub], 'its renewal is left as it was');
  assert.equal(subscriptionPosts(h), 1, 'and nothing more is made in Square');
  assert.equal(h.checkout().plan_applied_at, null);
});

test('migration first: a checkout the old functions left at "manual" (no card saved) is not redone either', async () => {
  const h = harness({ oldServer: true });
  h.setHook(async (path) => (path === '/v2/cards' ? Response.json({ errors: [{ detail: 'Card declined.' }] }, { status: 400 }) : undefined));
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  h.setHook();
  migrate(h, { backfill: false });
  const once = h.planUntil();
  assert.deepEqual([h.checkout().status, h.checkout().plan_applied_at, h.bill().status], ['paid', null, 'manual']);
  h.server.oldServer = false;
  h.ageClaim(DAY);
  h.bill().last_payment_at = new Date(Date.now() - DAY + 2000).toISOString();
  assert.equal(await quiet(() => h.webhook(paidEvent)), 200);
  assert.equal((await h.finalize()).ok, true);
  assert.equal(h.planUntil(), once);
  assert.equal(h.bill().status, 'manual');
  assert.equal(subscriptionPosts(h), 0);
});

test('migration first: a checkout the old functions turned on but whose renewal they never saved gets its renewal, not a second period', async () => {
  const h = harness({ oldServer: true, billing: { ...ON_OLD } });
  // The old functions wrote the plan, then failed to save the renewal record.
  h.setFail((t, op) => t === 'practice_billing' && op === 'upsert');
  assert.equal(await quiet(() => h.webhook(paidEvent)), 500);
  h.setFail();
  migrate(h, { backfill: false });
  const once = h.planUntil();
  assert.deepEqual([h.checkout().status, h.checkout().plan_applied_at, h.bill().square_subscription_id], ['paid', null, 'OLD']);
  // The new functions pick it up on Square's retry: the renewal that attempt made is saved, the plan is not touched.
  h.server.oldServer = false;
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook(paidEvent), 200, JSON.stringify(h.errors));
  assert.equal(h.planUntil(), once, 'one period for one payment');
  assert.equal(h.bill().status, 'active');
  assert.notEqual(h.bill().square_subscription_id, 'OLD');
  assert.equal(subscriptionPosts(h), 1, 'the subscription the first attempt made is reused');
  assert.equal((await h.finalize()).ok, true);
  assert.equal(h.planUntil(), once);
});

test('functions first: a checkout finished before the migration is taken as applied by it, and never redone', async () => {
  const h = harness({ oldServer: true, billing: { ...ON_OLD } });
  const before = h.planUntil();
  assert.equal(await h.webhook(paidEvent), 200, JSON.stringify(h.errors));
  const once = h.planUntil();
  assert.ok(once > before + 27 * DAY);
  migrate(h, { backfill: true });
  h.server.oldServer = false;
  assert.ok(h.checkout().plan_applied_at);
  h.ageClaim(DAY);
  assert.equal(await h.webhook(paidEvent), 200, JSON.stringify(h.errors));
  assert.equal((await h.finalize()).ok, true);
  assert.equal(h.planUntil(), once);
  assert.equal(subscriptionPosts(h), 1);
});

test('functions first: the migration applied between a call\'s claim and its plan step still leaves the plan on, once', async () => {
  // The call read the checkout before the column existed and claimed it; the migration then took the claim for a plan
  // already on (that is what "paid" meant) and added the function, all before the call's plan step.
  const h = harness({ oldServer: true, billing: { ...ON_OLD } });
  const before = h.planUntil();
  let migrated = false;
  h.setFail((t, op) => {
    if (t === 'organizations' && op === 'select' && h.checkout().status === 'paid' && !migrated) {
      migrated = true;
      migrate(h, { backfill: true });
      h.server.oldServer = false;
    }
    return false;
  });
  assert.equal(await h.webhook(paidEvent), 200, JSON.stringify(h.errors));
  h.setFail();
  assert.equal(migrated, true);
  const once = h.planUntil();
  assert.ok(once > before + 27 * DAY && once < before + 33 * DAY, 'the period it paid for is on');
  assert.ok(h.checkout().plan_applied_at, 'and the checkout says so');
  assert.equal(h.bill().status, 'active');
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook(paidEvent), 200, JSON.stringify(h.errors));
  assert.equal(h.planUntil(), once, 'and only once');
  assert.equal(subscriptionPosts(h), 1);
});

test('the column is there but the function is not found yet (the API has not loaded the migration): nothing is written unrecorded, and the retry turns the plan on exactly once', async () => {
  const h = harness({ billing: { ...ON_OLD } });
  const before = h.planUntil();
  const real = h.db.rpc;
  const notFound = async (name: string) => ({ data: null, error: { code: 'PGRST202', message: `Could not find the function public.${name} in the schema cache` } });
  (h.db as any).rpc = notFound;
  // Square's payment event, the return page, Square again: each fails, and none writes the plan.
  assert.equal(await quiet(() => h.webhook(paidEvent)), 500);
  assert.equal(await quiet(() => h.finalize()).then(() => 'answered', () => 'threw'), 'threw');
  assert.equal(await quiet(() => h.webhook(paidEvent)), 500);
  assert.equal(h.planUntil(), before, 'no plan written without its record');
  assert.deepEqual([h.checkout().status, h.checkout().completed_at, h.checkout().plan_applied_at], ['pending', null, null], 'the claim is given back');
  assert.equal(h.tables.practice_billing[0].square_subscription_id, 'OLD', 'the renewal is untouched');
  assert.equal(subscriptionPosts(h), 0);
  // A claim cut off earlier (marked, no plan step) is not written the unrecorded way either.
  h.claimOnly();
  h.ageClaim(10 * 60e3);
  assert.equal(await quiet(() => h.webhook(paidEvent)), 500);
  assert.equal(h.planUntil(), before);
  // The API has loaded the migration: the next attempt turns the plan on, once.
  (h.db as any).rpc = real;
  assert.equal(await h.webhook(paidEvent), 200, JSON.stringify(h.errors));
  const once = h.planUntil();
  assert.ok(once > before + 27 * DAY && once < before + 33 * DAY, 'one period');
  assert.ok(h.checkout().plan_applied_at);
  assert.equal(h.bill().status, 'active');
  h.ageClaim(DAY);
  assert.equal(await h.webhook(paidEvent), 200, JSON.stringify(h.errors));
  assert.equal((await h.finalize()).ok, true);
  assert.equal(h.planUntil(), once, 'and not again');
  assert.equal(subscriptionPosts(h), 1);
});

test('a claim carries its mark, and only a marked claim with no plan step is redone', async () => {
  // The claim writes renewal_start with it; the plan step then records the real one.
  const h = firstPurchase();
  h.setHook(async (path) => { if (path === '/v2/catalog/object') return new Promise<Response>(() => {}); });
  void h.finalize().catch(() => null);
  await untilPaid(h);
  assert.deepEqual([h.checkout().status, h.checkout().plan_applied_at, !!h.checkout().renewal_start], ['paid', null, true], 'claimed, marked, no plan step yet');
  // A paid checkout with neither a plan step nor a mark was finished by functions that record nothing: left alone.
  const h2 = firstPurchase();
  h2.setHook(catalog);
  Object.assign(h2.checkout(), { status: 'paid' });
  h2.ageClaim(10 * 60e3);
  h2.tables.organizations[0] = { ...h2.tables.organizations[0], plan: 'solo', billing_period: 'monthly', plan_until: new Date(Date.now() + 31 * DAY).toISOString() };
  const was = h2.planUntil();
  assert.equal(await h2.webhook(paidEvent), 200, JSON.stringify(h2.errors));
  assert.equal(h2.planUntil(), was, 'its plan is not written again');
  // A plan step whose answer was lost keeps its recorded renewal start through the next claim (no mark over it).
  const h3 = harness({ billing: { ...ON_OLD } });
  const real = h3.db.rpc;
  let lost = 0;
  (h3.db as any).rpc = async (name: string, a: Row) => {
    const out = await real(name, a);
    return name === 'apply_checkout_plan' && !lost++ ? { data: null, error: { message: 'TypeError: error sending request', code: '' } } : out;
  };
  assert.equal(await quiet(() => h3.webhook(paidEvent)), 500);
  const start = h3.checkout().renewal_start;
  assert.ok(h3.checkout().plan_applied_at && start);
  assert.equal(await h3.webhook(paidEvent), 200, JSON.stringify(h3.errors));
  assert.equal(h3.checkout().renewal_start, start);
  assert.equal(h3.subs[h3.bill().square_subscription_id].start_date, String(start).slice(0, 10));
});

// Round 5 (2026-12-03): a marked claim with no plan step is redone whatever the practice's renewal record says. A
// record saved since the claim is not this checkout's when a later checkout on the same plan saved it, or when the
// subscription the practice already had renewed: round 4 took either for "finished", and the payment bought nothing.
test('two checkouts for the same plan, both paid, the first cut off after its claim: each payment gets its period', async () => {
  const h = harness({ billing: { ...ON_OLD } });
  h.tables.practice_checkouts.push({ id: 'B', org_id: O, plan: 'solo', period: 'monthly', amount_cents: 14900, square_order_id: 'ORDB', status: 'pending', completed_at: null, plan_applied_at: null, renewal_start: null });
  const before = h.planUntil();
  // A (CK) was claimed and cut off before its plan step; B is then paid and finished.
  h.claimOnly();
  h.ageClaim(10 * 60e3);
  assert.equal((await h.finalize({ checkoutId: 'B' })).ok, true);
  const afterB = h.planUntil();
  assert.ok(afterB > before + 27 * DAY && afterB < before + 33 * DAY, 'B\'s period');
  const subB = h.bill().square_subscription_id;
  // Square sends A's payment again: its plan step is done now (its time is added; B's record stays the practice's).
  await quiet(() => h.webhook(paidEvent));
  assert.ok(h.checkout().plan_applied_at, 'A\'s plan step is recorded');
  const afterA = h.planUntil();
  assert.ok(afterA > afterB + 27 * DAY && afterA < afterB + 33 * DAY, 'A\'s period too: two payments, two periods');
  // And it settles: nothing more is added, B's renewal is the one on file, and no other subscription is left charging.
  assert.equal(await h.webhook(paidEvent), 200, JSON.stringify(h.errors));
  assert.equal((await h.finalize()).ok, true);
  assert.equal(await h.shared.settlePaidCheckouts(h.db, O), true);
  assert.equal(h.planUntil(), afterA, 'and only once');
  assert.deepEqual([h.bill().status, h.bill().square_subscription_id], ['active', subB]);
  for (const s of Object.values(h.subs)) if (s.id !== subB) assert.ok(s.canceled_date, `${s.id} is stopped`);
});

test('a claim cut off, then the subscription the practice already had renews before the retry: the checkout\'s period is still added', async () => {
  // Past due on Solo; the owner pays for Solo again and the call is cut off after its claim. Square then collects the
  // old subscription's renewal after all, which writes last_payment_at (after the claim, same plan and period).
  const h = harness({ billing: { ...ON_OLD, status: 'past_due' } });
  const before = h.planUntil();
  h.claimOnly();
  h.ageClaim(10 * 60e3);
  assert.equal(await h.webhook({ type: 'invoice.payment_made', data: { object: { invoice: { id: 'INV', subscription_id: 'OLD' } } } }), 200, JSON.stringify(h.errors));
  assert.ok(new Date(h.bill().last_payment_at).getTime() > new Date(h.checkout().completed_at).getTime(), 'the renewal is on the record, after the claim');
  assert.equal(h.planUntil(), before);
  assert.equal(h.checkout().plan_applied_at, null);
  assert.equal(await h.webhook(paidEvent), 200, JSON.stringify(h.errors));
  const once = h.planUntil();
  assert.ok(once > before + 27 * DAY && once < before + 33 * DAY, 'the month the checkout paid for');
  assert.ok(h.checkout().plan_applied_at);
  assert.equal(h.bill().status, 'active');
  assert.notEqual(h.bill().square_subscription_id, 'OLD');
  assert.ok(h.subs.OLD.canceled_date, 'the old subscription is replaced');
  h.ageClaim(DAY);
  assert.equal(await h.webhook(paidEvent), 200, JSON.stringify(h.errors));
  assert.equal((await h.finalize()).ok, true);
  assert.equal(h.planUntil(), once, 'and not again');
  assert.equal(subscriptionPosts(h), 1);
});

test('a claim given back takes its mark with it, so functions that record nothing can finish the checkout without it being redone', async () => {
  // The plan step fails before anything is written (the practice can't be read): claim and mark go back together.
  const h = harness({ billing: { ...ON_OLD } });
  h.setFail((t, op) => t === 'organizations' && op === 'select');
  assert.equal(await quiet(() => h.webhook(paidEvent)), 500);
  h.setFail();
  assert.deepEqual([h.checkout().status, h.checkout().completed_at, h.checkout().plan_applied_at, h.checkout().renewal_start], ['pending', null, null, null]);
  // Functions from before the column finish it (the migration went first, and they are still deployed for the
  // webhook): claimed with no mark, the plan written with nothing recorded, the renewal not saved yet.
  const before = h.planUntil();
  Object.assign(h.checkout(), { status: 'paid' });
  h.ageClaim(10 * 60e3);
  h.tables.organizations[0].plan_until = new Date(before + 31 * DAY).toISOString();
  const once = h.planUntil();
  assert.equal(await h.webhook(paidEvent), 200, JSON.stringify(h.errors));
  assert.equal(h.planUntil(), once, 'the new functions set up its renewal and leave its plan alone');
  assert.equal(h.checkout().plan_applied_at, null);
  assert.equal(h.bill().status, 'active');
});
