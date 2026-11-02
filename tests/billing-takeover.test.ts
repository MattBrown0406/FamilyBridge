import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// Round-3 audit: an App Store takeover whose Square cancel failed leaves source 'apple' with the Square subscription id
// still on practice_billing. The real webhook / shared billing code runs against an in-memory database and a fake
// Square API.

const O = 'org-1', U = '00000000-0000-0000-0000-0000000000bb';
const DAY = 864e5;
const TAKEOVER_NOTE = 'Moved to the App Store, but the Square subscription could not be cancelled — cancel it in Square.';
const MONTHLY = 'com.familybridgeapp.app.provider_monthly_v2';
type Row = Record<string, any>;

function makeDb(tables: Record<string, Row[]>, fail?: (table: string, op: string) => boolean) {
  const key: Record<string, string> = { practice_billing: 'org_id', plus_subscribers: 'user_id', family_subscriptions: 'family_id' };
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let op = 'select', val: Row = {}, one = false, thr = false, lim = 0;
    const run = () => {
      const rows = (tables[t] ??= []);
      if (fail?.(t, op)) { const error = { message: `${t}.${op} failed`, code: '08006' }; if (thr) throw error; return { data: null, error }; }
      const match = rows.filter((r) => f.every((fn) => fn(r)));
      if (op === 'update') { match.forEach((r) => Object.assign(r, val)); return { data: match, error: null }; }
      if (op === 'delete') { tables[t] = rows.filter((r) => !match.includes(r)); return { data: null, error: null }; }
      if (op === 'upsert') { const k = key[t] ?? 'id'; const ex = rows.find((r) => r[k] === val[k]); if (ex) Object.assign(ex, val); else rows.push({ ...val }); return { data: null, error: null }; }
      const out = lim ? match.slice(0, lim) : match;
      return { data: one ? out[0] ?? null : out, error: null };
    };
    const q: any = {
      select: () => q, order: () => q,
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
      neq: (c: string, v: unknown) => (f.push((r) => r[c] !== v), q),
      not: (c: string, o: string, v: unknown) => (f.push((r) => !(o === 'is' ? (r[c] ?? null) === v : r[c] === v)), q),
      gt: (c: string, v: string) => (f.push((r) => r[c] != null && new Date(r[c]).getTime() > new Date(v).getTime()), q),
      delete: () => ((op = 'delete'), q),
      is: (c: string, v: unknown) => (f.push((r) => (r[c] ?? null) === v), q),
      in: (c: string, vs: unknown[]) => (f.push((r) => vs.includes(r[c])), q),
      limit: (n: number) => ((lim = n), q),
      update: (v: Row) => ((op = 'update'), (val = v), q),
      upsert: (v: Row) => ((op = 'upsert'), (val = v), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      throwOnError: () => ((thr = true), q),
      then: (res: any, rej: any) => { try { res(run()); } catch (e) { rej(e); } },
    };
    return q;
  };
  // move_apple_plan as the migration writes it, as one step (supabase/tests/year-end-audit checks the real one).
  const rpc = async (name: string, a: Row) => {
    if (name !== 'move_apple_plan') return { data: null, error: null };
    if (fail?.('rpc', name)) return { data: null, error: { message: 'move failed' } };
    const b = tables.practice_billing.find((r) => r.org_id === a.p_from_org && r.source === 'apple');
    if (!b) return { data: false, error: null };
    const o = tables.organizations.find((r) => r.id === a.p_from_org)!;
    let t = tables.practice_billing.find((r) => r.org_id === a.p_to_org);
    if (!t) tables.practice_billing.push((t = { org_id: a.p_to_org, note: null }));
    Object.assign(t, { source: 'apple', apple_user_id: a.p_user, status: b.status, plan: b.plan, period: b.period, last_payment_at: b.last_payment_at });
    if (a.p_square_stopped) t.square_subscription_id = null;
    t.note = (t.note ?? '').split('\n').filter((l: string) => l && !a.p_stale_notes.includes(l)).join('\n') || null;
    Object.assign(tables.organizations.find((r) => r.id === a.p_to_org)!, { plan: o.plan, plan_until: o.plan_until, billing_period: o.billing_period });
    o.plan_until = a.p_old_ends;
    Object.assign(b, { apple_user_id: null, status: 'canceled', note: 'The App Store plan moved to another account\'s practice (Restore Purchases).' });
    return { data: true, error: null };
  };
  return { from, rpc };
}

function harness(o: { billing: Row; planUntil: number; chargedThrough?: number; cancelFails?: boolean; sub?: Row; linkStatus?: number; orderPayment?: string; fail?: (t: string, op: string) => boolean; hook?: (path: string, method?: string) => Promise<void>; subs?: Record<string, Row>; invoices?: Record<string, Row | number> }) {
  const tables: Record<string, Row[]> = {
    org_staff: [{ org_id: O, user_id: U, role: 'owner', status: 'active' }],
    organizations: [{ id: O, plan: 'solo', plan_until: new Date(o.planUntil).toISOString(), billing_period: 'monthly' }],
    practice_billing: [{ org_id: O, ...o.billing }],
  };
  let failNow = o.fail;
  const db = makeDb(tables, (t, op) => !!failNow?.(t, op));
  const square: string[] = [];
  let cancelFails = !!o.cancelFails;
  // The Square subscription's state as Square reports it (a successful cancel sets it to cancel at the paid-through date).
  const sub: Row = { status: 'ACTIVE', ...o.sub };
  // Other subscriptions with their own state (`subs`); any other id shares `sub`.
  const subs: Record<string, Row> = { ...o.subs };
  const subOf = (path: string) => subs[path.split('/')[3]] ?? sub;
  const fetch = async (url: string, init: { method?: string }) => {
    const path = new URL(url).pathname;
    square.push(`${init.method} ${path}`);
    // A test's hook runs while this Square call is in flight (e.g. another webhook landing meanwhile).
    if (o.hook) await o.hook(path, init.method);
    const ctd = new Date(o.chargedThrough ?? Date.now() - 30 * DAY).toISOString().slice(0, 10);
    // Order ORD1's payment link: paid (orderPayment = the payment's status) or not.
    if (path === '/v2/orders/ORD1') return Response.json({ order: { id: 'ORD1', tenders: o.orderPayment ? [{ payment_id: 'P1' }] : [] } });
    if (path === '/v2/payments/P1') return Response.json({ payment: { id: 'P1', order_id: 'ORD1', status: o.orderPayment } });
    if (path.startsWith('/v2/online-checkout/payment-links/')) {
      const st = o.linkStatus ?? 200;
      return st === 200 ? Response.json({ id: path.split('/').pop() }) : Response.json({ errors: [{ code: st === 404 ? 'NOT_FOUND' : 'SERVICE_UNAVAILABLE', detail: 'x' }] }, { status: st });
    }
    // Square invoices: a known one, a status code to answer with (404 is NOT_FOUND), or none (an empty answer).
    if (path.startsWith('/v2/invoices/')) {
      const inv = o.invoices?.[decodeURIComponent(path.split('/')[3])];
      if (typeof inv === 'number') return Response.json({ errors: [{ code: inv === 404 ? 'NOT_FOUND' : 'SERVICE_UNAVAILABLE', detail: 'x' }] }, { status: inv });
      return Response.json(inv ? { invoice: inv } : {});
    }
    if (path.endsWith('/cancel')) {
      if (cancelFails) return new Response('{}', { status: 503 });
      const s = subOf(path);
      if (s.canceled_date || s.status !== 'ACTIVE') return Response.json({ errors: [{ detail: 'already canceled' }] }, { status: 400 });
      s.canceled_date = ctd;
      return Response.json({ subscription: { ...s } });
    }
    if (path.startsWith('/v2/subscriptions/')) return Response.json({ subscription: { charged_through_date: ctd, ...subOf(path) } });
    return Response.json({});
  };
  const env: Record<string, string> = { REVENUECAT_WEBHOOK_SECRET: 's', SUPABASE_URL: 'https://x', SUPABASE_SERVICE_ROLE_KEY: 'k', SQUARE_WEBHOOK_SIGNATURE_KEY: 'sig', SQUARE_ACCESS_TOKEN: 't' };
  const handlers: Record<string, (r: Request) => Promise<Response>> = {};
  const deno = (name: string) => ({ env: { get: (k: string) => env[k] }, serve: (h: any) => { handlers[name] = h; } });
  const shared = loadModule('supabase/functions/_shared/square.ts', {}, { Deno: deno('shared'), fetch });
  for (const name of ['revenuecat-webhook', 'square-webhook']) {
    loadModule(`supabase/functions/${name}/index.ts`, {
      'npm:@supabase/supabase-js@2': { createClient: () => db },
      '../_shared/square.ts': shared,
    }, { Deno: deno(name) });
  }
  const rc = async (event: Row) => {
    const r = await handlers['revenuecat-webhook'](new Request('https://x', { method: 'POST', headers: { Authorization: 's' }, body: JSON.stringify({ event: { app_user_id: U, product_id: MONTHLY, ...event } }) }));
    return { status: r.status, text: await r.text() };
  };
  const sqEvent = async (ev: Row) => {
    const raw = JSON.stringify(ev);
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode('sig'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('https://x/functions/v1/square-webhook' + raw)));
    const r = await handlers['square-webhook'](new Request('https://x', { method: 'POST', headers: { 'x-square-hmacsha256-signature': btoa(String.fromCharCode(...mac)) }, body: raw }));
    return r.status;
  };
  return {
    tables, square, shared, rc, sqEvent, db,
    bill: () => tables.practice_billing[0],
    planUntil: () => new Date(tables.organizations[0].plan_until).getTime(),
    setFail: (f?: (t: string, op: string) => boolean) => { failNow = f; },
    setCancelFails: (v: boolean) => { cancelFails = v; }, sub, subs,
  };
}

const lapsedSquare = { source: 'square', square_subscription_id: 'SUB1', square_customer_id: 'C1', status: 'past_due', note: 'A renewal payment failed.' };
const quiet = <T>(fn: () => Promise<T>) => { const e = console.error; console.error = () => {}; return fn().finally(() => { console.error = e; }); };
/** Square's subscription.updated for SUB1, with Square's own state (which the webhook reads back) set to match. */
const subUpdated = (h: ReturnType<typeof harness>, state: Row) => {
  delete h.sub.canceled_date;
  Object.assign(h.sub, state);
  return h.sqEvent({ type: 'subscription.updated', data: { object: { subscription: { id: 'SUB1', ...state } } } });
};

test('takeover whose Square cancel failed: later Square events leave the App Store plan alone', async () => {
  const appleUntil = Date.now() + 30 * DAY;
  const h = harness({ billing: lapsedSquare, planUntil: Date.now() - DAY, cancelFails: true, chargedThrough: Date.now() + 40 * DAY });
  assert.equal((await quiet(() => h.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: appleUntil }))).status, 200);
  assert.equal(h.bill().source, 'apple');
  assert.equal(h.bill().square_subscription_id, 'SUB1');
  assert.equal(h.bill().note, TAKEOVER_NOTE);

  // Square's retry of the failed renewal goes through: double billing, flagged; status and plan_until stay Apple's.
  // (The takeover itself asked Square about SUB1 after its cancel failed; only calls from here on count.)
  const seen = h.square.length;
  assert.equal(await h.sqEvent({ type: 'invoice.payment_made', data: { object: { invoice: { subscription_id: 'SUB1' } } } }), 200);
  assert.equal(h.bill().status, 'active');
  assert.equal(h.planUntil(), appleUntil);
  assert.match(h.bill().note, /double billing/);
  assert.ok(!h.square.slice(seen).some((s) => s.startsWith('GET /v2/subscriptions/SUB1')), 'no Square plan extension');

  // A failed Square charge is not an App Store renewal failure.
  assert.equal(await h.sqEvent({ type: 'invoice.scheduled_charge_failed', data: { object: { invoice: { subscription_id: 'SUB1' } } } }), 200);
  assert.equal(h.bill().status, 'active');
  assert.match(h.bill().note, /double billing/);

  // The App Store plan ends, but Square was paid through a later date: that time is kept.
  assert.equal((await h.rc({ type: 'EXPIRATION', expiration_at_ms: Date.now() })).status, 200);
  assert.equal(h.bill().status, 'canceled');
  const squarePaid = new Date(new Date(Date.now() + 40 * DAY).toISOString().slice(0, 10) + 'T23:59:59Z').getTime() + 2 * DAY;
  assert.equal(h.planUntil(), squarePaid);
});

test('Apple expiration with nothing paid on Square ends the plan now', async () => {
  const h = harness({ billing: { ...lapsedSquare, source: 'apple', status: 'canceling', note: TAKEOVER_NOTE }, planUntil: Date.now() + DAY });
  const before = Date.now();
  assert.equal((await h.rc({ type: 'EXPIRATION', expiration_at_ms: Date.now() })).status, 200);
  assert.ok(h.planUntil() >= before && h.planUntil() <= Date.now());
});

test('the leftover Square subscription is cancelled in Square: note cleared, forgotten once ended, App Store status kept', async () => {
  const h = harness({ billing: { ...lapsedSquare, source: 'apple', status: 'active', note: TAKEOVER_NOTE }, planUntil: Date.now() + 30 * DAY });
  assert.equal(await subUpdated(h, { status: 'ACTIVE', canceled_date: '2026-11-05' }), 200);
  // Only set to cancel: its paid time may still be running, so it stays on file.
  assert.deepEqual([h.bill().square_subscription_id, h.bill().note, h.bill().status], ['SUB1', null, 'active']);
  assert.equal(await subUpdated(h, { status: 'CANCELED', canceled_date: '2026-11-05' }), 200);
  assert.deepEqual([h.bill().square_subscription_id, h.bill().note, h.bill().status], [null, null, 'active']);

  // Another note stays.
  const h2 = harness({ billing: { ...lapsedSquare, source: 'apple', status: 'canceling', note: 'Admin: refund June.' }, planUntil: Date.now() });
  assert.equal(await subUpdated(h2, { status: 'CANCELED' }), 200);
  assert.deepEqual([h2.bill().square_subscription_id, h2.bill().note, h2.bill().status], [null, 'Admin: refund June.', 'canceling']);
});

test('cancelSquareSubscription stops a leftover Square subscription on an App Store row', async () => {
  const h = harness({ billing: { ...lapsedSquare, source: 'apple', status: 'canceling', note: TAKEOVER_NOTE }, planUntil: Date.now() });
  assert.equal(await h.shared.cancelSquareSubscription(h.db, O), true);
  assert.deepEqual(h.square, ['GET /v2/subscriptions/SUB1', 'POST /v2/subscriptions/SUB1/cancel']);
  // Kept on file while it runs to the end of what it paid for.
  assert.deepEqual([h.bill().square_subscription_id, h.bill().note, h.bill().status, h.bill().source], ['SUB1', null, 'canceling', 'apple']);
  // A second call (e.g. a retried deletion) sees it already stopping: no second cancel, no error.
  assert.equal(await h.shared.cancelSquareSubscription(h.db, O), false);
  assert.deepEqual(h.square.slice(2), ['GET /v2/subscriptions/SUB1']);
  // Already ended in Square: forgotten.
  const ended = harness({ billing: { ...lapsedSquare, source: 'apple', status: 'active', note: TAKEOVER_NOTE }, planUntil: Date.now(), sub: { status: 'CANCELED' } });
  assert.equal(await ended.shared.cancelSquareSubscription(ended.db, O), false);
  assert.deepEqual([ended.bill().square_subscription_id, ended.bill().note], [null, null]);
  assert.ok(!ended.square.some((x) => x.endsWith('/cancel')));

  const sq = harness({ billing: { ...lapsedSquare, status: 'active' }, planUntil: Date.now() });
  assert.equal(await sq.shared.cancelSquareSubscription(sq.db, O), true);
  assert.deepEqual([sq.bill().status, sq.bill().square_subscription_id], ['canceling', 'SUB1']);
  const stopping = harness({ billing: { ...lapsedSquare, status: 'canceling' }, planUntil: Date.now() });
  assert.equal(await stopping.shared.cancelSquareSubscription(stopping.db, O), false);
  assert.deepEqual(stopping.square, []);

  // A failed cancel throws, so deletion stops rather than leaving Square charging the card.
  const down = harness({ billing: { ...lapsedSquare, source: 'apple', status: 'active', note: TAKEOVER_NOTE }, planUntil: Date.now(), cancelFails: true });
  await assert.rejects(down.shared.cancelSquareSubscription(down.db, O));
  assert.equal(down.bill().square_subscription_id, 'SUB1');
});

test('a leftover Square subscription set to cancel keeps its paid time when the App Store plan ends', async () => {
  const squareThrough = Date.now() + 40 * DAY;
  const squarePaid = new Date(new Date(squareThrough).toISOString().slice(0, 10) + 'T23:59:59Z').getTime() + 2 * DAY;
  // Cancelled in Square (pending cancel at the end of its paid period), then the App Store plan expires.
  const h = harness({ billing: lapsedSquare, planUntil: Date.now() - DAY, cancelFails: true, chargedThrough: squareThrough });
  await quiet(() => h.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: Date.now() + 5 * DAY }));
  assert.equal(await h.sqEvent({ type: 'invoice.payment_made', data: { object: { invoice: { subscription_id: 'SUB1' } } } }), 200);
  assert.equal(await h.sqEvent({ type: 'subscription.updated', data: { object: { subscription: { id: 'SUB1', status: 'ACTIVE', canceled_date: new Date(squareThrough).toISOString().slice(0, 10) } } } }), 200);
  assert.equal((await h.rc({ type: 'EXPIRATION', expiration_at_ms: Date.now() })).status, 200);
  assert.equal(h.planUntil(), squarePaid);

  // Cancelled from the app (cancelSquareSubscription), then the App Store plan expires.
  const h2 = harness({ billing: { ...lapsedSquare, source: 'apple', status: 'active', note: null }, planUntil: Date.now() + 5 * DAY, chargedThrough: squareThrough });
  assert.equal(await h2.shared.cancelSquareSubscription(h2.db, O), true);
  assert.equal((await h2.rc({ type: 'EXPIRATION', expiration_at_ms: Date.now() })).status, 200);
  assert.equal(h2.planUntil(), squarePaid);
});

test('deleting a practice whose leftover Square subscription is already set to cancel goes ahead (no 409 on retry)', async () => {
  const h = harness({ billing: { ...lapsedSquare, source: 'apple', status: 'active', note: null }, planUntil: Date.now() + 5 * DAY, sub: { canceled_date: '2026-12-01' } });
  const { deleteAccount } = loadModule('supabase/functions/_shared/deleteAccount.ts', { './square.ts': h.shared });
  const client = {
    ...h.db,
    storage: { from: () => ({ list: async () => ({ data: [], error: null }), remove: async () => ({ error: null }) }) },
    auth: { admin: { deleteUser: async () => ({ error: null }) } },
  };
  const r = await deleteAccount(client, U);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(!h.square.some((x) => x.endsWith('/cancel')), 'no second cancel');
  assert.equal(h.tables.organizations.length, 0);
});

test('deleting a practice waits (409) while a paid checkout is still being finished', async () => {
  const h = harness({ billing: { source: 'square', status: 'active', square_subscription_id: 'SUB1', square_customer_id: 'C1', plan: 'solo', period: 'monthly', last_payment_at: new Date(Date.now() - 30 * DAY).toISOString() }, planUntil: Date.now() + 30 * DAY });
  // Claimed 10 minutes ago; its renewal record was never saved (practice_billing is older than the claim).
  h.tables.practice_checkouts = [{ id: 'ck', org_id: O, plan: 'solo', period: 'monthly', status: 'paid', completed_at: new Date(Date.now() - 10 * 60e3).toISOString() }];
  const { deleteAccount } = loadModule('supabase/functions/_shared/deleteAccount.ts', { './square.ts': h.shared });
  const client = {
    ...h.db,
    storage: { from: () => ({ list: async () => ({ data: [], error: null }), remove: async () => ({ error: null }) }) },
    auth: { admin: { deleteUser: async () => ({ error: null }) } },
  };
  const r = await deleteAccount(client, U);
  assert.deepEqual([r.status, r.body.error], [409, 'checkout_finishing']);
  assert.equal(h.tables.organizations.length, 1);
  assert.ok(!h.square.some((x) => x.endsWith('/cancel') || x.startsWith('DELETE')), 'nothing cancelled either');

  // Once it is finished (record saved after the claim), deletion goes ahead.
  Object.assign(h.bill(), { last_payment_at: new Date().toISOString() });
  assert.equal((await deleteAccount(client, U)).status, 200);
  assert.equal(h.tables.organizations.length, 0);
});

test('admin practice.delete waits (409) while a paid checkout is still being finished', async () => {
  let handler: any;
  let deleted = 0, cancelled = 0;
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: 'admin1' } } }) },
    from: (t: string) => {
      let op = 'select';
      const q: any = {
        select: () => q, eq: () => q, maybeSingle: () => q, single: () => q, insert: () => ((op = 'insert'), q), delete: () => ((op = 'delete'), q),
        then: (res: any) => {
          if (op === 'delete' && t === 'organizations') deleted++;
          if (t === 'app_admins') return res({ data: { user_id: 'admin1', email: 'a@x.test' }, error: null });
          if (t === 'organizations') return res({ data: { name: 'Practice' }, error: null });
          return res({ data: null, error: null });
        },
      };
      return q;
    },
    storage: { from: () => ({ list: async () => ({ data: [], error: null }), remove: async () => ({ error: null }) }) },
  };
  let unfinished = true;
  loadModule('supabase/functions/admin/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/deleteAccount.ts': { deleteAccount: async () => ({ status: 200, body: {} }), removeFolder: async () => {} },
    '../_shared/square.ts': { unfinishedCheckout: async () => unfinished, paidOpenCheckout: async () => false, settlePaidCheckouts: async () => true, closeOpenCheckouts: async () => {}, cancelSquareSubscription: async () => (cancelled++, true) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
  const call = async () => {
    const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ action: 'practice.delete', id: O, confirm: 'Practice' }) }));
    return { status: r.status, body: await r.json() };
  };
  const r = await call();
  assert.equal(r.status, 409);
  assert.match(r.body.error, /still being set up/);
  assert.deepEqual([deleted, cancelled], [0, 0]);
  unfinished = false;
  assert.equal((await call()).status, 200);
  assert.deepEqual([deleted, cancelled], [1, 1]);
});

function deletion(h: ReturnType<typeof harness>) {
  const { deleteAccount } = loadModule('supabase/functions/_shared/deleteAccount.ts', { './square.ts': h.shared });
  const rpcs: string[] = [];
  const client = {
    ...h.db,
    rpc: (name: string) => { rpcs.push(name); const r = { data: name === 'delete_account_membership' ? 'member' : null, error: null }; return { then: (f: any) => Promise.resolve(r).then(f), throwOnError: () => Promise.resolve(r) }; },
    storage: { from: () => ({ list: async () => ({ data: [], error: null }), remove: async () => ({ error: null }) }) },
    auth: { admin: { deleteUser: async () => ({ error: null }) } },
  };
  return { rpcs, run: (): Promise<{ status: number; body: Row }> => deleteAccount(client, U) };
}

test('deleting a practice closes its open Square payment links first; a link that can\'t be closed stops the deletion', async () => {
  const open = { id: 'ck-open', org_id: O, status: 'pending', square_payment_link_id: 'LINK1' };
  const h = harness({ billing: { source: 'apple', status: 'active' }, planUntil: Date.now() });
  h.tables.practice_checkouts = [{ ...open }, { id: 'ck-new', org_id: O, status: 'pending', square_payment_link_id: null }];
  assert.equal((await deletion(h).run()).status, 200);
  assert.deepEqual(h.square, ['DELETE /v2/online-checkout/payment-links/LINK1']);
  assert.equal(h.tables.organizations.length, 0);

  // Already gone in Square: fine.
  const gone = harness({ billing: { source: 'apple', status: 'active' }, planUntil: Date.now(), linkStatus: 404 });
  gone.tables.practice_checkouts = [{ ...open }];
  assert.equal((await quiet(() => deletion(gone).run())).status, 200);

  // Square down: nothing deleted, the account flow's existing "couldn't cancel billing" answer.
  const down = harness({ billing: { source: 'apple', status: 'active' }, planUntil: Date.now(), linkStatus: 503 });
  down.tables.practice_checkouts = [{ ...open }];
  const r = await quiet(() => deletion(down).run());
  assert.deepEqual([r.status, r.body.error], [409, 'billing_cancel_failed']);
  assert.equal(down.tables.organizations.length, 1);
});

test('deleting a practice waits while a payment link was paid but not processed yet; an unpaid one is closed', async () => {
  for (const status of ['COMPLETED', 'APPROVED'] as const) {
    const h = harness({ billing: { source: 'apple', status: 'active' }, planUntil: Date.now(), orderPayment: status });
    h.tables.practice_checkouts = [{ id: 'ck', org_id: O, status: 'pending', square_order_id: 'ORD1', square_payment_link_id: 'LINK1' }];
    const r = await deletion(h).run();
    assert.deepEqual([r.status, r.body.error], [409, 'checkout_finishing'], status);
    assert.equal(h.tables.organizations.length, 1);
    assert.ok(!h.square.some((x) => x.startsWith('DELETE')), 'link not closed');
  }
  const unpaid = harness({ billing: { source: 'apple', status: 'active' }, planUntil: Date.now() });
  unpaid.tables.practice_checkouts = [{ id: 'ck', org_id: O, status: 'pending', square_order_id: 'ORD1', square_payment_link_id: 'LINK1' }];
  assert.equal((await deletion(unpaid).run()).status, 200);
  assert.ok(unpaid.square.includes('DELETE /v2/online-checkout/payment-links/LINK1'));
  const failed = harness({ billing: { source: 'apple', status: 'active' }, planUntil: Date.now(), orderPayment: 'FAILED' });
  failed.tables.practice_checkouts = [{ id: 'ck', org_id: O, status: 'pending', square_order_id: 'ORD1', square_payment_link_id: 'LINK1' }];
  assert.equal((await deletion(failed).run()).status, 200, 'a failed payment took no money');
});

for (const why of ['checkout_finishing', 'billing_cancel_failed'] as const) {
  test(`account deletion refused (${why}) for a later practice changes nothing in an earlier one`, async () => {
    const h = harness({ billing: { source: 'square', status: 'active', square_subscription_id: 'SUB1', square_customer_id: 'C1', plan: 'solo', period: 'monthly', last_payment_at: new Date(Date.now() - 30 * DAY).toISOString(), note: null }, planUntil: Date.now() + 30 * DAY, cancelFails: why === 'billing_cancel_failed' });
    // Practice A comes first and has other staff (ownership would be handed on); the user is alone in practice O.
    h.tables.organizations.push({ id: 'A', plan: 'none' });
    h.tables.practice_billing.push({ org_id: 'A', source: 'square', note: null });
    h.tables.org_staff = [
      { id: 'sA', org_id: 'A', user_id: U, role: 'owner', status: 'active', created_at: '1' },
      { id: 'sA2', org_id: 'A', user_id: 'someone', role: 'staff', status: 'active', created_at: '2' },
      { id: 'sO', org_id: O, user_id: U, role: 'owner', status: 'active', created_at: '3' },
    ];
    if (why === 'checkout_finishing') h.tables.practice_checkouts = [{ id: 'ck', org_id: O, plan: 'solo', period: 'monthly', status: 'paid', completed_at: new Date(Date.now() - 10 * 60e3).toISOString() }];
    const d = deletion(h);
    const r = await quiet(() => d.run());
    assert.deepEqual([r.status, r.body.error], [409, why]);
    assert.deepEqual(h.tables.org_staff.map((x) => x.id), ['sA', 'sA2', 'sO'], 'no staff row removed');
    assert.deepEqual(d.rpcs, [], 'ownership not handed on');
    assert.equal(h.tables.practice_billing.find((x) => x.org_id === 'A')?.note, null, 'no "confirm who pays" note');
    assert.equal(h.tables.organizations.length, 2);
  });
}

test('a failed practice_billing write on takeover returns 500 and leaves the plan for the retry', async () => {
  const h = harness({ billing: lapsedSquare, planUntil: Date.now() - DAY, fail: (t, op) => t === 'practice_billing' && op === 'upsert' });
  const appleUntil = Date.now() + 30 * DAY;
  assert.equal((await h.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: appleUntil })).status, 500);
  assert.equal(h.bill().source, 'square');
  assert.ok(h.planUntil() < Date.now(), 'organizations not updated before practice_billing');
  h.setFail();
  assert.equal((await h.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: appleUntil })).status, 200);
  assert.deepEqual([h.bill().source, h.bill().status, h.bill().square_subscription_id, h.bill().note], ['apple', 'active', null, null]);
  assert.equal(h.planUntil(), appleUntil);

  // organizations failing after practice_billing: 500, then the retry converges too.
  const h2 = harness({ billing: lapsedSquare, planUntil: Date.now() - DAY, fail: (t, op) => t === 'organizations' && op === 'update' });
  assert.equal((await h2.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: appleUntil })).status, 500);
  h2.setFail();
  assert.equal((await h2.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: appleUntil })).status, 200);
  assert.deepEqual([h2.bill().source, h2.bill().square_subscription_id, h2.bill().note], ['apple', null, null]);
  assert.equal(h2.planUntil(), appleUntil);
});

for (const [type, extra] of [['CANCELLATION', {}], ['BILLING_ISSUE', {}], ['EXPIRATION', {}], ['refund', {}]] as const) {
  test(`App Store ${type}: a failed write returns 500 so RevenueCat retries`, async () => {
    const h = harness({ billing: { source: 'apple', status: 'active', note: null }, planUntil: Date.now() + DAY, fail: (t, op) => t === 'practice_billing' && op !== 'select' });
    const ev = type === 'refund' ? { type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT', expiration_at_ms: Date.now() - 1000 } : { type, expiration_at_ms: Date.now() + DAY, ...extra };
    assert.equal((await h.rc(ev)).status, 500);
  });
}

for (const [name, ev, failing] of [
  ['renewal paid: plan read', { type: 'invoice.payment_made', data: { object: { invoice: { subscription_id: 'SUB1' } } } }, ['organizations', 'select']],
  ['renewal paid: billing update', { type: 'invoice.payment_made', data: { object: { invoice: { subscription_id: 'SUB1' } } } }, ['practice_billing', 'update']],
  ['renewal failed', { type: 'invoice.scheduled_charge_failed', data: { object: { invoice: { subscription_id: 'SUB1' } } } }, ['practice_billing', 'update']],
  ['subscription cancelled', { type: 'subscription.updated', data: { object: { subscription: { id: 'SUB1', status: 'CANCELED' } } } }, ['practice_billing', 'update']],
  ['subscription set to cancel', { type: 'subscription.updated', data: { object: { subscription: { id: 'SUB1', status: 'ACTIVE', canceled_date: '2026-12-01' } } } }, ['practice_billing', 'update']],
  ['untracked subscription charged', { type: 'invoice.payment_made', data: { object: { invoice: { subscription_id: 'OTHER', primary_recipient: { customer_id: 'C1' } } } } }, ['practice_billing', 'update']],
] as const) {
  test(`Square-paid practice, ${name}: a failed ${failing.join(' ')} returns 500 so Square retries, and the retry applies it`, async () => {
    const chargedThrough = Date.now() + 30 * DAY;
    const h = harness({ billing: { source: 'square', status: 'active', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: null }, planUntil: Date.now() + DAY, chargedThrough, fail: (t, op) => t === failing[0] && op === failing[1] });
    // The webhook reads the subscription back from Square: Square's state matches the event.
    if (ev.type === 'subscription.updated') Object.assign(h.sub, ev.data.object.subscription);
    assert.equal(await quiet(() => h.sqEvent(ev)), 500);
    h.setFail();
    assert.equal(await h.sqEvent(ev), 200);
    assert.equal(await h.sqEvent(ev), 200, 'safe to repeat');
    const expected: Record<string, unknown[]> = {
      'renewal paid: plan read': ['active', null], 'renewal paid: billing update': ['active', null],
      'renewal failed': ['past_due', 'A renewal payment failed.'], 'subscription cancelled': ['canceled', null], 'subscription set to cancel': ['canceling', null],
    };
    if (name in expected) assert.deepEqual([h.bill().status, h.bill().note], expected[name]);
    else assert.match(h.bill().note, /isn't tracking \(OTHER\)/);
    if (name.startsWith('renewal paid')) assert.ok(h.planUntil() > Date.now() + 30 * DAY, 'plan extended');
  });
}

test('SOS credit refund: a failed update returns 500', async () => {
  const h = harness({ billing: { source: 'apple' }, planUntil: Date.now(), fail: (t) => t === 'crisis_credits' });
  assert.equal((await h.rc({ type: 'CANCELLATION', product_id: 'com.familybridgeapp.app.crisis_moderation_daily', transaction_id: 't1' })).status, 500);
});

test('notes: refunds, double-billing renewals and untracked charges go next to another note, never in its place', async () => {
  const nl = (n: string | null | undefined) => (n ?? '').split('\n').filter(Boolean);
  const h = harness({ billing: { source: 'apple', status: 'active', note: TAKEOVER_NOTE, square_subscription_id: 'SUB1' }, planUntil: Date.now() + DAY });
  assert.equal((await h.rc({ type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT', expiration_at_ms: Date.now() - 1000 })).status, 200);
  assert.deepEqual([h.bill().status, nl(h.bill().note)], ['canceled', [TAKEOVER_NOTE, 'Refunded through the App Store.']]);
  const fresh = harness({ billing: { source: 'apple', status: 'active', note: null }, planUntil: Date.now() + DAY });
  await fresh.rc({ type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT', expiration_at_ms: Date.now() - 1000 });
  assert.equal(fresh.bill().note, 'Refunded through the App Store.');

  const sq = harness({ billing: { source: 'square', status: 'active', note: 'Admin: comped through March.', square_subscription_id: 'SUB1', square_customer_id: 'C1' }, planUntil: Date.now() + 10 * DAY });
  assert.equal((await sq.rc({ type: 'RENEWAL', expiration_at_ms: Date.now() + 30 * DAY })).text, 'square active');
  assert.deepEqual(nl(sq.bill().note), ['Admin: comped through March.', `Also bought ${MONTHLY} in the App Store — check for double billing.`]);
  // The same renewal again doesn't add it twice.
  await sq.rc({ type: 'RENEWAL', expiration_at_ms: Date.now() + 30 * DAY });
  assert.equal(nl(sq.bill().note).length, 2);
  assert.equal(await sq.sqEvent({ type: 'invoice.payment_made', data: { object: { invoice: { subscription_id: 'OTHER', primary_recipient: { customer_id: 'C1' } } } } }), 200);
  assert.equal(nl(sq.bill().note)[0], 'Admin: comped through March.');
  assert.match(nl(sq.bill().note)[2], /isn't tracking \(OTHER\)/);
});

test('live coach reads STATE: <crisis> and STATE: [crisis] as crisis', async () => {
  for (const [line, state] of [['STATE: <crisis>', 'crisis'], ['STATE: [crisis]', 'crisis'], ['**STATE: escalating**', 'escalating'], ['no state', 'tense']]) {
    let handler: any;
    class Anthropic {
      static RateLimitError = class extends Error {};
      static APIError = class extends Error {};
      messages = { create: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: `${line}\nCall 911 now.` }] }) };
    }
    const sb = {
      auth: { getUser: async () => ({ data: { user: { id: 'u', user_metadata: { ai_consent_at: '2026-01-01' } } } }) },
      rpc: async () => ({ data: true, error: null }),
      from: () => { const q: any = { select: () => q, eq: () => q, in: () => q, neq: () => q, then: (r: any) => r({ data: [] }) }; return q; },
    };
    loadModule('supabase/functions/live-coach/index.ts', {
      'npm:@anthropic-ai/sdk@0.137.0': { __esModule: true, default: Anthropic },
      'npm:@supabase/supabase-js@2': { createClient: () => sb },
      '../_shared/plus.ts': { plusRequired: () => new Response('plus', { status: 402 }) },
    }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
    const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ transcript: 'hello' }) }));
    const body = await r.json();
    assert.equal(body.state, state, line);
    if (state !== 'tense') assert.equal(body.cue, 'Call 911 now.');
  }
});

test('a reversed App Store refund turns the practice plan back on to its expiration and clears the refund note', async () => {
  const h = harness({ billing: { source: 'apple', status: 'active', note: null }, planUntil: Date.now() + 20 * DAY });
  await h.rc({ type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT', expiration_at_ms: Date.now() - 1000 });
  assert.deepEqual([h.bill().status, h.bill().note], ['canceled', 'Refunded through the App Store.']);
  const until = Date.now() + 20 * DAY;
  assert.equal((await h.rc({ type: 'REFUND_REVERSED', expiration_at_ms: until })).status, 200);
  assert.deepEqual([h.bill().status, h.bill().note], ['active', null]);
  assert.equal(h.planUntil(), until);
  // Another note (e.g. an admin's) stays; one without an expiration is ignored rather than taken as lifetime.
  const other = harness({ billing: { source: 'apple', status: 'canceled', note: 'Admin: call them.' }, planUntil: Date.now() });
  await other.rc({ type: 'REFUND_REVERSED', expiration_at_ms: until });
  assert.equal(other.bill().note, 'Admin: call them.');
  const none = harness({ billing: { source: 'apple', status: 'canceled', note: null }, planUntil: Date.now() - 1000 });
  assert.match((await none.rc({ type: 'REFUND_REVERSED' })).text, /ignored/);
  assert.equal(none.bill().status, 'canceled');
});

test('a reversed App Store refund gives the family Plus back and makes an SOS credit usable again', async () => {
  const PLUS = 'com.familybridgeapp.app.plus_monthly';
  const h = harness({ billing: { source: 'apple' }, planUntil: Date.now() });
  h.tables.family_members = [{ family_id: 'f1', user_id: U, status: 'active' }];
  await h.rc({ type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT', product_id: PLUS, expiration_at_ms: Date.now() - 1000 });
  assert.ok(new Date(h.tables.family_subscriptions[0].active_until).getTime() <= Date.now());
  const until = Date.now() + 25 * DAY;
  assert.equal((await h.rc({ type: 'REFUND_REVERSED', product_id: PLUS, expiration_at_ms: until })).status, 200);
  assert.equal(new Date(h.tables.plus_subscribers[0].active_until).getTime(), until);
  assert.equal(new Date(h.tables.family_subscriptions[0].active_until).getTime(), until);

  const CRISIS = 'com.familybridgeapp.app.crisis_moderation_daily';
  h.tables.crisis_credits = [{ id: 'c1', transaction_id: 't1', used_at: null, refunded_at: null }, { id: 'c2', transaction_id: 't2', used_at: null, refunded_at: '2026-10-01T00:00:00Z' }];
  await h.rc({ type: 'CANCELLATION', product_id: CRISIS, transaction_id: 't1' });
  assert.ok(h.tables.crisis_credits[0].refunded_at);
  assert.equal((await h.rc({ type: 'REFUND_REVERSED', product_id: CRISIS, transaction_id: 't1' })).text, 'credit restored');
  assert.equal(h.tables.crisis_credits[0].refunded_at, null);
  assert.equal(h.tables.crisis_credits[1].refunded_at, '2026-10-01T00:00:00Z', 'only that transaction');
});

test('a reversed refund of an older purchase never cuts short a newer one (Plus or practice plan)', async () => {
  const PLUS = 'com.familybridgeapp.app.plus_monthly';
  const h = harness({ billing: { source: 'apple' }, planUntil: Date.now() });
  h.tables.family_members = [{ family_id: 'f1', user_id: U, status: 'active' }];
  const newer = Date.now() + 16 * DAY, start = Date.now() - 14 * DAY;
  await h.rc({ type: 'INITIAL_PURCHASE', product_id: PLUS, expiration_at_ms: newer, purchased_at_ms: start });
  // Apple reverses the refund of the first purchase, which ran to an earlier date.
  assert.equal((await h.rc({ type: 'REFUND_REVERSED', product_id: PLUS, expiration_at_ms: Date.now() + 10 * DAY, purchased_at_ms: Date.now() - 20 * DAY })).text, 'already paid through');
  assert.equal(new Date(h.tables.plus_subscribers[0].active_until).getTime(), newer);
  assert.equal(new Date(h.tables.family_subscriptions[0].active_until).getTime(), newer);
  // One that runs longer extends, keeping the current billing cycle.
  const longer = Date.now() + 40 * DAY;
  await h.rc({ type: 'REFUND_REVERSED', product_id: PLUS, expiration_at_ms: longer, purchased_at_ms: Date.now() - 20 * DAY });
  assert.equal(new Date(h.tables.plus_subscribers[0].active_until).getTime(), longer);
  assert.equal(new Date(h.tables.plus_subscribers[0].period_start).getTime(), start);

  const paidAt = new Date(Date.now() - 6 * DAY).toISOString();
  const p = harness({ billing: { source: 'apple', status: 'active', last_payment_at: paidAt, note: null }, planUntil: newer });
  assert.equal((await p.rc({ type: 'REFUND_REVERSED', expiration_at_ms: Date.now() + 10 * DAY })).text, 'already paid through');
  assert.equal(p.planUntil(), newer);
  // Extending records no new payment.
  await p.rc({ type: 'REFUND_REVERSED', expiration_at_ms: longer });
  assert.deepEqual([p.planUntil(), p.bill().status, p.bill().last_payment_at], [longer, 'active', paidAt]);
});

test('a reversed refund whose period has ended, or of a practice now on Square, changes nothing', async () => {
  const lapsed = harness({ billing: { source: 'square', status: 'past_due', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: null }, planUntil: Date.now() - DAY, chargedThrough: Date.now() - DAY });
  assert.match((await lapsed.rc({ type: 'REFUND_REVERSED', expiration_at_ms: Date.now() - 40 * DAY })).text, /ignored/);
  // Even one still running doesn't take a lapsed Square practice over.
  assert.equal((await lapsed.rc({ type: 'REFUND_REVERSED', expiration_at_ms: Date.now() + 10 * DAY })).text, 'square owns this plan');
  assert.deepEqual([lapsed.bill().source, lapsed.bill().status, lapsed.bill().square_subscription_id], ['square', 'past_due', 'SUB1']);
  assert.ok(!lapsed.square.some((x) => x.endsWith('/cancel')), 'Square subscription not cancelled');
  assert.ok(lapsed.planUntil() < Date.now());
  // While Square is paid: no double-billing note.
  const paid = harness({ billing: { source: 'square', status: 'active', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: null }, planUntil: Date.now() + 10 * DAY });
  await paid.rc({ type: 'REFUND_REVERSED', expiration_at_ms: Date.now() + 20 * DAY });
  assert.equal(paid.bill().note, null);
  // An SOS credit is still restored, whatever the event carries.
  const sos = harness({ billing: { source: 'apple' }, planUntil: Date.now() });
  sos.tables.crisis_credits = [{ id: 'c1', transaction_id: 't1', used_at: null, refunded_at: '2026-10-01T00:00:00Z' }];
  assert.equal((await sos.rc({ type: 'REFUND_REVERSED', product_id: 'com.familybridgeapp.app.crisis_moderation_daily', transaction_id: 't1', expiration_at_ms: Date.now() - DAY })).text, 'credit restored');
  assert.equal(sos.tables.crisis_credits[0].refunded_at, null);
});

// practice_billing.note holds one message per line: adding one never loses another, clearing one never wipes the rest.
const OWNER_LEFT = 'The owner who set up billing deleted their account — confirm who pays.';
const lines = (n: string | null | undefined) => (n ?? '').split('\n').filter(Boolean);
const ownerLeaves = async (h: ReturnType<typeof harness>) => {
  h.tables.org_staff = [
    { id: 'sO', org_id: O, user_id: U, role: 'owner', status: 'active', created_at: '1' },
    { id: 'sO2', org_id: O, user_id: 'someone', role: 'staff', status: 'active', created_at: '2' },
  ];
  assert.equal((await deletion(h).run()).status, 200);
};
const chargeSub1 = { type: 'invoice.payment_made', data: { object: { invoice: { subscription_id: 'SUB1', primary_recipient: { customer_id: 'C1' } } } } };

test('owner leaving keeps "cancel it in Square"; a later Square charge is still flagged as double billing', async () => {
  const h = harness({ billing: { source: 'apple', status: 'active', note: TAKEOVER_NOTE, square_subscription_id: 'SUB1', square_customer_id: 'C1' }, planUntil: Date.now() + 30 * DAY });
  await ownerLeaves(h);
  assert.deepEqual(lines(h.bill().note), [TAKEOVER_NOTE, OWNER_LEFT]);
  // A retried deletion doesn't add it twice.
  await ownerLeaves(h);
  assert.deepEqual(lines(h.bill().note), [TAKEOVER_NOTE, OWNER_LEFT]);
  assert.equal(await h.sqEvent(chargeSub1), 200);
  const after = lines(h.bill().note);
  assert.ok(after.includes(OWNER_LEFT), after.join(' | '));
  assert.ok(after.some((l) => /double billing/.test(l)), after.join(' | '));
});

test('owner leaving keeps a "previous Square subscription couldn\'t be cancelled" note', async () => {
  const note = "The previous Square subscription (SUB0) couldn't be cancelled — cancel it in Square so the card isn't charged twice.";
  const h = harness({ billing: { source: 'square', status: 'active', note, square_subscription_id: 'SUB1', square_customer_id: 'C1' }, planUntil: Date.now() + 30 * DAY });
  await ownerLeaves(h);
  assert.deepEqual(lines(h.bill().note), [note, OWNER_LEFT]);
});

test('next to "confirm who pays", an untracked charge, a failed renewal and its recovery are still noted and cleared one by one', async () => {
  const h = harness({ billing: { source: 'square', status: 'active', note: OWNER_LEFT, square_subscription_id: 'SUB1', square_customer_id: 'C1' }, planUntil: Date.now() + 10 * DAY, chargedThrough: Date.now() + 40 * DAY });
  // A charge for a subscription nobody tracks is flagged.
  assert.equal(await h.sqEvent({ type: 'invoice.payment_made', data: { object: { invoice: { subscription_id: 'OTHER', primary_recipient: { customer_id: 'C1' } } } } }), 200);
  assert.ok(lines(h.bill().note).some((l) => /isn't tracking \(OTHER\)/.test(l)));
  assert.ok(lines(h.bill().note).includes(OWNER_LEFT));

  const h2 = harness({ billing: { source: 'square', status: 'active', note: OWNER_LEFT, square_subscription_id: 'SUB1', square_customer_id: 'C1' }, planUntil: Date.now() + 10 * DAY, chargedThrough: Date.now() + 40 * DAY });
  assert.equal(await h2.sqEvent({ type: 'invoice.scheduled_charge_failed', data: { object: { invoice: { subscription_id: 'SUB1' } } } }), 200);
  assert.deepEqual(lines(h2.bill().note), [OWNER_LEFT, 'A renewal payment failed.']);
  assert.equal(await h2.sqEvent(chargeSub1), 200);
  assert.deepEqual(lines(h2.bill().note), [OWNER_LEFT], 'the paid renewal clears only its own note');
});

test('a cancelled leftover subscription clears only "cancel it in Square", keeping "confirm who pays"', async () => {
  const h = harness({ billing: { source: 'apple', status: 'active', note: `${TAKEOVER_NOTE}\n${OWNER_LEFT}`, square_subscription_id: 'SUB1', square_customer_id: 'C1' }, planUntil: Date.now() + 30 * DAY });
  assert.equal(await subUpdated(h, { status: 'CANCELED' }), 200);
  assert.equal(h.bill().note, OWNER_LEFT);
  assert.equal(h.bill().square_subscription_id, null);
});

test('an App Store takeover whose Square cancel fails adds "cancel it in Square" next to an admin\'s note', async () => {
  const h = harness({ billing: { ...lapsedSquare, note: 'Admin: comped through March.' }, planUntil: Date.now() - DAY, cancelFails: true });
  assert.equal((await quiet(() => h.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: Date.now() + 30 * DAY }))).status, 200);
  assert.deepEqual(lines(h.bill().note), ['Admin: comped through March.', TAKEOVER_NOTE]);
});

// Round 38: the takeover writes "cancel it in Square" before the record says 'apple'; a retry after that point no longer
// tries the Square cancel, so a note written after it would be lost for good.
test('a takeover whose "cancel it in Square" note fails to save is retried and noted, not left on the App Store without it', async () => {
  const appleUntil = Date.now() + 30 * DAY;
  let n = 0;
  const h = harness({ billing: { ...lapsedSquare, note: null }, planUntil: Date.now() - DAY, cancelFails: true, chargedThrough: Date.now() + 40 * DAY,
    fail: (t, op) => t === 'practice_billing' && op === 'update' && ++n === 1 });
  assert.equal((await quiet(() => h.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: appleUntil }))).status, 500);
  assert.equal(h.bill().source, 'square', 'nothing moved while the warning is unsaved');
  h.setFail();
  assert.equal((await quiet(() => h.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: appleUntil }))).status, 200);
  assert.equal(h.bill().source, 'apple');
  assert.equal(h.bill().square_subscription_id, 'SUB1');
  assert.deepEqual(lines(h.bill().note), [TAKEOVER_NOTE]);
});

test('a takeover retried after its record failed to save clears "cancel it in Square" once the cancel works', async () => {
  const appleUntil = Date.now() + 30 * DAY;
  const h = harness({ billing: { ...lapsedSquare, note: 'Admin: comped through March.' }, planUntil: Date.now() - DAY, cancelFails: true, chargedThrough: Date.now() + 40 * DAY,
    fail: (t, op) => t === 'practice_billing' && op === 'upsert' });
  assert.equal((await quiet(() => h.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: appleUntil }))).status, 500);
  assert.deepEqual(lines(h.bill().note), ['Admin: comped through March.', TAKEOVER_NOTE]);
  h.setFail(); h.setCancelFails(false);
  assert.equal((await quiet(() => h.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: appleUntil }))).status, 200);
  assert.equal(h.bill().source, 'apple');
  assert.equal(h.bill().square_subscription_id, null);
  assert.deepEqual(lines(h.bill().note), ['Admin: comped through March.']);
});

test('the leftover subscription\'s charge after a takeover is flagged as double billing next to an admin or stray note', async () => {
  const stray = "Square charged a subscription FamilyBridge isn't tracking (SUB0) — cancel it in Square if it's a duplicate.";
  const h = harness({ billing: { ...lapsedSquare, note: `Admin: comped through March.\n${stray}` }, planUntil: Date.now() - DAY, cancelFails: true, chargedThrough: Date.now() + 40 * DAY });
  assert.equal((await quiet(() => h.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: Date.now() + 30 * DAY }))).status, 200);
  assert.deepEqual(lines(h.bill().note), ['Admin: comped through March.', stray, TAKEOVER_NOTE]);
  assert.equal(await h.sqEvent(chargeSub1), 200);
  const after = lines(h.bill().note);
  assert.deepEqual(after.slice(0, 2), ['Admin: comped through March.', stray]);
  assert.equal(after.length, 3, after.join(' | '));
  assert.match(after[2], /\(SUB1\).*double billing/, 'the double-billing line takes the place of "cancel it in Square"');
  // Square's next charge doesn't add it twice.
  assert.equal(await h.sqEvent(chargeSub1), 200);
  assert.deepEqual(lines(h.bill().note), after);
});

test('a failed Square or App Store renewal is noted next to an admin\'s note', async () => {
  const admin = 'Admin: call them in May.';
  const h = harness({ billing: { source: 'square', status: 'active', note: admin, square_subscription_id: 'SUB1', square_customer_id: 'C1' }, planUntil: Date.now() + 10 * DAY });
  assert.equal(await h.sqEvent({ type: 'invoice.scheduled_charge_failed', data: { object: { invoice: { subscription_id: 'SUB1' } } } }), 200);
  assert.deepEqual(lines(h.bill().note), [admin, 'A renewal payment failed.']);
  const a = harness({ billing: { source: 'apple', status: 'active', note: admin }, planUntil: Date.now() + 10 * DAY });
  assert.equal((await a.rc({ type: 'BILLING_ISSUE', expiration_at_ms: Date.now() + 10 * DAY })).status, 200);
  assert.deepEqual(lines(a.bill().note), [admin, 'App Store renewal payment failed.']);
});

test('owner leaving: a failed "confirm who pays" write is retried, not skipped because the next owner was already named', async () => {
  const h = harness({ billing: { source: 'square', status: 'active', note: null, square_subscription_id: 'SUB1', square_customer_id: 'C1' }, planUntil: Date.now() + 30 * DAY });
  h.tables.org_staff = [
    { id: 'sO', org_id: O, user_id: U, role: 'owner', status: 'active', created_at: '1' },
    { id: 'sO2', org_id: O, user_id: 'someone', role: 'staff', status: 'active', created_at: '2' },
  ];
  const { deleteAccount } = loadModule('supabase/functions/_shared/deleteAccount.ts', { './square.ts': h.shared });
  // admin_set_staff really names the next owner here.
  const client: Row = {
    ...h.db,
    rpc: (name: string, args: Row) => {
      if (name === 'admin_set_staff') h.tables.org_staff.filter((x) => x.id === args.p_staff).forEach((x) => { x.role = args.p_role; });
      const r = { data: name === 'delete_account_membership' ? 'member' : null, error: null };
      return { then: (f: any) => Promise.resolve(r).then(f), throwOnError: () => Promise.resolve(r) };
    },
    storage: { from: () => ({ list: async () => ({ data: [], error: null }), remove: async () => ({ error: null }) }) },
    auth: { admin: { deleteUser: async () => ({ error: null }) } },
  };
  let n = 0;
  h.setFail((t, op) => t === 'practice_billing' && op === 'update' && ++n === 1);
  assert.equal(((await quiet(() => deleteAccount(client, U))) as Row).status, 500);
  h.setFail();
  assert.equal(((await quiet(() => deleteAccount(client, U))) as Row).status, 200);
  assert.deepEqual(lines(h.bill().note), [OWNER_LEFT]);
  assert.equal(h.tables.org_staff.find((x) => x.id === 'sO2')?.role, 'owner');
});

// Round 39: a Square subscription already set to cancel is never treated as one that can't be cancelled.
const failedCharge = { type: 'invoice.scheduled_charge_failed', data: { object: { invoice: { subscription_id: 'SUB1' } } } };
test('a late "charge failed" event keeps a cancelled-to-period-end subscription canceling; deletion still goes ahead', async () => {
  const h = harness({ billing: { source: 'square', status: 'active', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: null }, planUntil: Date.now() + 10 * DAY, chargedThrough: Date.now() + 8 * DAY });
  assert.equal(await h.shared.cancelSquareSubscription(h.db, O), true);
  assert.equal(h.bill().status, 'canceling');
  assert.equal(await h.sqEvent(failedCharge), 200);
  assert.equal(h.bill().status, 'canceling');
  assert.equal(await h.sqEvent(chargeSub1), 200);
  assert.equal(h.bill().status, 'canceling');
  assert.equal((await quiet(() => deletion(h).run())).status, 200);
  assert.equal(h.square.filter((x) => x.endsWith('/cancel')).length, 1, 'no second cancel');
});

test('cancelling a Square row whose status lost "canceling" asks Square, records it and counts it as stopped', async () => {
  const stopping = () => harness({ billing: { source: 'square', status: 'past_due', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: null }, planUntil: Date.now() + 10 * DAY, chargedThrough: Date.now() + 8 * DAY, sub: { canceled_date: '2026-11-09' } });
  const h = stopping();
  assert.equal(await quiet(() => h.shared.cancelSquareSubscription(h.db, O)), false);
  assert.equal(h.bill().status, 'canceling');
  // Account deletion is no longer refused with billing_cancel_failed.
  const d = stopping();
  assert.equal((await quiet(() => deletion(d).run())).status, 200);
  // An ended one is recorded as canceled.
  const ended = harness({ billing: { source: 'square', status: 'active', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: null }, planUntil: Date.now() + 10 * DAY, sub: { status: 'CANCELED' } });
  assert.equal(await quiet(() => ended.shared.cancelSquareSubscription(ended.db, O)), false);
  assert.equal(ended.bill().status, 'canceled');
  // A takeover of a lapsed practice whose subscription is already stopping writes no "could not be cancelled" note.
  const t = harness({ billing: { ...lapsedSquare, note: null }, planUntil: Date.now() - DAY, sub: { canceled_date: '2026-11-09' } });
  assert.equal((await quiet(() => t.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: Date.now() + 30 * DAY }))).status, 200);
  assert.equal(t.bill().source, 'apple');
  assert.equal(t.bill().note, null);
  // A cancel Square really can't do (it is still active) still throws.
  const live = harness({ billing: { source: 'square', status: 'active', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: null }, planUntil: Date.now() + 10 * DAY, cancelFails: true });
  await assert.rejects(quiet(() => live.shared.cancelSquareSubscription(live.db, O)));
});

test('a takeover that wrote "cancel it in Square" but never saved leaves no false note once Square is paid again', async () => {
  const appleUntil = Date.now() + 30 * DAY;
  const h = harness({ billing: { ...lapsedSquare }, planUntil: Date.now() - DAY, cancelFails: true, chargedThrough: Date.now() + 30 * DAY,
    fail: (t, op) => t === 'practice_billing' && op === 'upsert' });
  assert.equal((await quiet(() => h.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: appleUntil }))).status, 500);
  assert.ok(lines(h.bill().note).includes(TAKEOVER_NOTE));
  h.setFail(); h.setCancelFails(false);
  // Square's own retry of the failed renewal then goes through: Square owns the plan again.
  // (a) Square's renewal lands first: it clears the false note.
  const a = harness({ billing: { ...h.bill() }, planUntil: Date.now() - DAY, chargedThrough: Date.now() + 30 * DAY });
  assert.equal(await a.sqEvent(chargeSub1), 200);
  assert.equal(a.bill().source, 'square');
  assert.deepEqual(lines(a.bill().note), []);
  // (b) RevenueCat's retry finds Square paid before Square's event is processed: "Also bought" takes the place of
  // "cancel it in Square" (the failed-renewal line is Square's event to clear).
  const b = harness({ billing: { ...h.bill(), status: 'active' }, planUntil: Date.now() + 20 * DAY });
  assert.equal((await quiet(() => b.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: appleUntil }))).text, 'square active');
  assert.deepEqual(lines(b.bill().note), ['A renewal payment failed.', `Also bought ${MONTHLY} in the App Store — check for double billing.`]);
});

test('a takeover retried after its clean-up failed still clears Square\'s failed-renewal note from the App Store row', async () => {
  const appleUntil = Date.now() + 30 * DAY;
  let n = 0;
  // Update #1 is "cancel it in Square", #2 the clean-up after the record is saved.
  const h = harness({ billing: { ...lapsedSquare }, planUntil: Date.now() - DAY, cancelFails: true, chargedThrough: Date.now() + 40 * DAY,
    fail: (t, op) => t === 'practice_billing' && op === 'update' && ++n === 2 });
  assert.equal((await quiet(() => h.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: appleUntil }))).status, 500);
  assert.equal(h.bill().source, 'apple');
  h.setFail();
  assert.equal((await quiet(() => h.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: appleUntil }))).status, 200);
  assert.deepEqual(lines(h.bill().note), [TAKEOVER_NOTE]);
  // A later App Store renewal keeps it that way.
  assert.equal((await quiet(() => h.rc({ type: 'RENEWAL', expiration_at_ms: appleUntil + 30 * DAY }))).status, 200);
  assert.deepEqual(lines(h.bill().note), [TAKEOVER_NOTE]);
});

// Round 40: a cancel removed again in Square makes the row renewing again, so a later cancel or deletion still stops it.
test('a Square cancel undone in Square moves the row back to active; deletion then cancels it', async () => {
  const h = harness({ billing: { source: 'square', status: 'active', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: null }, planUntil: Date.now() + 10 * DAY, chargedThrough: Date.now() + 8 * DAY });
  assert.equal(await h.shared.cancelSquareSubscription(h.db, O), true);
  assert.equal(h.bill().status, 'canceling');
  delete h.sub.canceled_date;
  assert.equal(await h.sqEvent({ type: 'subscription.updated', data: { object: { subscription: { id: 'SUB1', status: 'ACTIVE' } } } }), 200);
  assert.equal(h.bill().status, 'active');
  const before = h.square.length;
  assert.equal((await quiet(() => deletion(h).run())).status, 200);
  assert.ok(h.square.slice(before).some((x) => x === 'POST /v2/subscriptions/SUB1/cancel'), 'the deletion cancels it');
  assert.ok(h.sub.canceled_date);
});

test('a paid renewal takes its status from the subscription Square reports, not the row', async () => {
  // The undo's subscription.updated was missed: the renewal itself shows it renews.
  const h = harness({ billing: { source: 'square', status: 'canceling', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: null }, planUntil: Date.now() + 10 * DAY, chargedThrough: Date.now() + 38 * DAY });
  assert.equal(await h.sqEvent(chargeSub1), 200);
  assert.equal(h.bill().status, 'active');
  // Still set to cancel in Square: stays canceling.
  const c = harness({ billing: { source: 'square', status: 'active', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: null }, planUntil: Date.now() + 10 * DAY, chargedThrough: Date.now() + 38 * DAY, sub: { canceled_date: '2026-12-09' } });
  assert.equal(await c.sqEvent(chargeSub1), 200);
  assert.equal(c.bill().status, 'canceling');
});

test('subscription.updated never changes an App Store row\'s status or a row now on another subscription', async () => {
  const apple = harness({ billing: { source: 'apple', status: 'canceling', square_subscription_id: 'SUB1', note: null }, planUntil: Date.now() + 10 * DAY });
  assert.equal(await apple.sqEvent({ type: 'subscription.updated', data: { object: { subscription: { id: 'SUB1', status: 'ACTIVE' } } } }), 200);
  assert.equal(apple.bill().status, 'canceling');
  // Read as SUB1's row, but a checkout moved it to SUB2 before the write.
  const moved = harness({ billing: { source: 'square', status: 'canceling', square_subscription_id: 'SUB1', note: null }, planUntil: Date.now() + 10 * DAY });
  const realFrom = moved.db.from;
  let swapped = false;
  (moved.db as any).from = (t: string) => {
    if (t === 'practice_billing' && !swapped) { swapped = true; const q = realFrom(t); const then = q.then; q.then = (res: any, rej: any) => then((r: any) => { moved.bill().square_subscription_id = 'SUB2'; res(r); }, rej); return q; }
    return realFrom(t);
  };
  assert.equal(await moved.sqEvent({ type: 'subscription.updated', data: { object: { subscription: { id: 'SUB1', status: 'ACTIVE' } } } }), 200);
  assert.deepEqual([moved.bill().status, moved.bill().square_subscription_id], ['canceling', 'SUB2']);
});

test('a Square renewal racing an App Store takeover leaves the App Store row and its "cancel it in Square" alone', async () => {
  const appleUntil = Date.now() + 30 * DAY;
  const opts: Parameters<typeof harness>[0] = { billing: { ...lapsedSquare }, planUntil: Date.now() - DAY, cancelFails: true, chargedThrough: Date.now() + 30 * DAY };
  const h = harness(opts);
  let fired = false;
  // The takeover lands while the renewal webhook is fetching SUB1 from Square.
  opts.hook = async (path, method) => {
    if (!fired && method === 'GET' && path === '/v2/subscriptions/SUB1') {
      fired = true;
      assert.equal((await quiet(() => h.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: appleUntil }))).status, 200);
    }
  };
  assert.equal(await h.sqEvent(chargeSub1), 200);
  assert.ok(fired);
  assert.deepEqual([h.bill().source, h.bill().square_subscription_id, h.bill().status], ['apple', 'SUB1', 'active']);
  assert.deepEqual(lines(h.bill().note), [TAKEOVER_NOTE]);
});

test('a cancel racing an App Store takeover never writes "canceling" over the App Store row', async () => {
  const appleUntil = Date.now() + 30 * DAY;
  const opts: Parameters<typeof harness>[0] = { billing: { ...lapsedSquare }, planUntil: Date.now() - DAY, chargedThrough: Date.now() - DAY };
  const h = harness(opts);
  let fired = false;
  // The in-app cancel's POST is in flight when the takeover runs (its own cancel goes through first).
  opts.hook = async (path, method) => {
    if (!fired && method === 'POST' && path.endsWith('/cancel')) {
      fired = true;
      assert.equal((await quiet(() => h.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: appleUntil }))).status, 200);
    }
  };
  assert.equal(await quiet(() => h.shared.cancelSquareSubscription(h.db, O)), false);
  assert.deepEqual([h.bill().source, h.bill().status, h.bill().square_subscription_id], ['apple', 'active', null]);
});

test('a cancel whose row moved to a newer Square subscription meanwhile stops that one too', async () => {
  const opts: Parameters<typeof harness>[0] = { billing: { source: 'square', status: 'active', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: null }, planUntil: Date.now() + 10 * DAY, chargedThrough: Date.now() + 8 * DAY };
  const h = harness(opts);
  let fired = false;
  opts.hook = async (path, method) => {
    // A plan change saves SUB2 while SUB1's cancel is in flight.
    if (!fired && method === 'POST' && path === '/v2/subscriptions/SUB1/cancel') { fired = true; h.bill().square_subscription_id = 'SUB2'; }
  };
  assert.equal(await quiet(() => h.shared.cancelSquareSubscription(h.db, O)), true);
  assert.ok(h.square.includes('POST /v2/subscriptions/SUB2/cancel'), 'the newer subscription is cancelled as well');
  assert.deepEqual([h.bill().square_subscription_id, h.bill().status], ['SUB2', 'canceling']);
  // A row that keeps changing is an error, not a claim that it was stopped.
  const opts2: Parameters<typeof harness>[0] = { ...opts, billing: { ...opts.billing } };
  const k = harness(opts2);
  let n = 0;
  opts2.hook = async (path, method) => { if (method === 'POST' && path.endsWith('/cancel')) k.bill().square_subscription_id = `SUBX${++n}`; };
  await assert.rejects(quiet(() => k.shared.cancelSquareSubscription(k.db, O)), /Billing changed/);
});

// Round 41: subscription.updated goes by Square's current state, not the (possibly stale or retried) event's snapshot.
test('a stale subscription.updated never undoes an in-app cancel, nor a stale "set to cancel" an undo', async () => {
  const h = harness({ billing: { source: 'square', status: 'active', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: null }, planUntil: Date.now() + 10 * DAY, chargedThrough: Date.now() + 8 * DAY });
  const snapshot = (sub: Row) => h.sqEvent({ type: 'subscription.updated', data: { object: { subscription: { id: 'SUB1', ...sub } } } });
  assert.equal(await h.shared.cancelSquareSubscription(h.db, O), true);
  // An older snapshot (no canceled_date), retried by Square after the cancel.
  assert.equal(await snapshot({ status: 'ACTIVE' }), 200);
  assert.equal(h.bill().status, 'canceling');
  // The cancel is removed in Square; then an older "set to cancel" snapshot arrives late.
  delete h.sub.canceled_date;
  assert.equal(await snapshot({ status: 'ACTIVE' }), 200);
  assert.equal(h.bill().status, 'active');
  assert.equal(await snapshot({ status: 'ACTIVE', canceled_date: '2026-11-09' }), 200);
  assert.equal(h.bill().status, 'active');
});

test('subscription.updated answers 500 (Square retries) when Square can\'t be read', async () => {
  const opts: Parameters<typeof harness>[0] = { billing: { source: 'square', status: 'canceling', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: null }, planUntil: Date.now() + 10 * DAY };
  const h = harness(opts);
  let down = true;
  opts.hook = async (path, method) => { if (down && method === 'GET' && path === '/v2/subscriptions/SUB1') throw new Error('network down'); };
  assert.equal(await quiet(() => h.sqEvent({ type: 'subscription.updated', data: { object: { subscription: { id: 'SUB1', status: 'ACTIVE' } } } })), 500);
  assert.equal(h.bill().status, 'canceling');
  down = false;
  assert.equal(await h.sqEvent({ type: 'subscription.updated', data: { object: { subscription: { id: 'SUB1', status: 'ACTIVE' } } } }), 200);
  assert.equal(h.bill().status, 'active');
});

test('an in-app cancel while a paid renewal is reading Square keeps canceling; the payment is still recorded', async () => {
  const opts: Parameters<typeof harness>[0] = { billing: { source: 'square', status: 'active', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: null, last_payment_at: null }, planUntil: Date.now() + 10 * DAY, chargedThrough: Date.now() + 38 * DAY };
  const h = harness(opts);
  let fired = false;
  // The renewal's read of SUB1 returns its state from before the cancel.
  opts.hook = async (path, method) => {
    if (!fired && method === 'GET' && path === '/v2/subscriptions/SUB1') {
      fired = true;
      const before = { ...h.sub };
      assert.equal(await h.shared.cancelSquareSubscription(h.db, O), true);
      h.subs.SUB1 = before;
    }
  };
  assert.equal(await h.sqEvent(chargeSub1), 200);
  assert.ok(fired);
  assert.equal(h.bill().status, 'canceling');
  assert.ok(h.bill().last_payment_at);
});

test('the owner\'s Cancel racing a plan change leaves the new subscription alone and says billing changed', async () => {
  const swap = (h: ReturnType<typeof harness>) => async (path: string, method?: string) => {
    if (method === 'POST' && path === '/v2/subscriptions/SUB1/cancel' && h.bill().square_subscription_id === 'SUB1') {
      Object.assign(h.bill(), { square_subscription_id: 'SUB2', plan: 'practice', status: 'active' });
    }
  };
  const base = { billing: { source: 'square', status: 'active', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: null }, planUntil: Date.now() + 10 * DAY, chargedThrough: Date.now() + 8 * DAY };
  const opts: Parameters<typeof harness>[0] = { ...base, billing: { ...base.billing }, subs: { SUB2: { status: 'ACTIVE' } } };
  const h = harness(opts);
  opts.hook = swap(h);
  await assert.rejects(quiet(() => h.shared.cancelSquareSubscription(h.db, O, { followNewer: false })), (e: Error) => e instanceof h.shared.BillingChangedError);
  assert.ok(!h.square.includes('POST /v2/subscriptions/SUB2/cancel'));
  assert.equal(h.subs.SUB2.canceled_date, undefined);
  assert.deepEqual([h.bill().square_subscription_id, h.bill().status], ['SUB2', 'active']);
  // Deletion (the default) still stops every Square subscription.
  const opts2: Parameters<typeof harness>[0] = { ...base, billing: { ...base.billing }, subs: { SUB2: { status: 'ACTIVE' } } };
  const d = harness(opts2);
  opts2.hook = swap(d);
  assert.equal(await quiet(() => d.shared.cancelSquareSubscription(d.db, O)), true);
  assert.ok(d.subs.SUB2.canceled_date);
});

// Round 41: the remaining Square webhook writes act only on the row that still holds that subscription.
// After the handler's first practice_billing read, `change` runs: a concurrent writer saved the row meanwhile.
function afterFirstRead(h: ReturnType<typeof harness>, change: () => void) {
  const realFrom = h.db.from;
  let done = false;
  (h.db as any).from = (t: string) => {
    const q = realFrom(t);
    if (t === 'practice_billing' && !done) {
      done = true;
      const then = q.then;
      q.then = (res: any, rej: any) => then((r: any) => { const snap = { ...r, data: r.data && !Array.isArray(r.data) ? { ...r.data } : r.data }; change(); res(snap); }, rej);
    }
    return q;
  };
}

test('a failed Square charge never marks an App Store row that a takeover saved meanwhile', async () => {
  const h = harness({ billing: { source: 'square', status: 'active', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: null }, planUntil: Date.now() + DAY });
  afterFirstRead(h, () => Object.assign(h.bill(), { source: 'apple', status: 'active', square_subscription_id: null, note: null }));
  assert.equal(await h.sqEvent(failedCharge), 200);
  assert.deepEqual([h.bill().source, h.bill().status, h.bill().note], ['apple', 'active', null]);
});

test('an ended App Store leftover never wipes the subscription id of a new Square checkout saved meanwhile', async () => {
  const opts: Parameters<typeof harness>[0] = { billing: { source: 'apple', status: 'canceled', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: null }, planUntil: Date.now() - DAY, sub: { status: 'CANCELED' } };
  const h = harness(opts);
  afterFirstRead(h, () => Object.assign(h.bill(), { source: 'square', status: 'active', square_subscription_id: 'SUB2', note: TAKEOVER_NOTE }));
  assert.equal(await h.sqEvent({ type: 'subscription.updated', data: { object: { subscription: { id: 'SUB1', status: 'CANCELED' } } } }), 200);
  assert.deepEqual([h.bill().source, h.bill().square_subscription_id, h.bill().note], ['square', 'SUB2', TAKEOVER_NOTE]);
});

// Round 42: forgetting an App Store row's ended leftover never touches a new Square checkout's subscription.
test('an ended App Store leftover is forgotten only while the row still holds it; a newer Square subscription is followed or reported', async () => {
  const race = (followNewer?: boolean) => {
    const opts: Parameters<typeof harness>[0] = { billing: { source: 'apple', status: 'canceled', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: TAKEOVER_NOTE }, planUntil: Date.now() - DAY, subs: { SUB1: { status: 'CANCELED' }, SUB2: { status: 'ACTIVE' } } };
    const h = harness(opts);
    // While Square is asked about SUB1, the owner's new Square checkout saves its record.
    opts.hook = async (path, method) => {
      if (method === 'GET' && path === '/v2/subscriptions/SUB1' && h.bill().source === 'apple') Object.assign(h.bill(), { source: 'square', status: 'active', square_subscription_id: 'SUB2', note: 'Admin: call them in May.' });
    };
    return { h, run: () => h.shared.cancelSquareSubscription(h.db, O, followNewer === undefined ? {} : { followNewer }) };
  };
  // The owner's Cancel: SUB2 is left alone and kept on file, and they're told billing changed.
  const own = race(false);
  await assert.rejects(quiet(own.run), (e: Error) => e instanceof own.h.shared.BillingChangedError);
  assert.deepEqual([own.h.bill().square_subscription_id, own.h.bill().note], ['SUB2', 'Admin: call them in May.']);
  assert.equal(own.h.subs.SUB2.canceled_date, undefined);
  // Deletion: SUB2 is cancelled too, and stays on file as canceling.
  const del = race();
  assert.equal(await quiet(del.run), true, 'a cancel was made');
  assert.ok(del.h.subs.SUB2.canceled_date, 'SUB2 cancelled');
  assert.deepEqual([del.h.bill().square_subscription_id, del.h.bill().status], ['SUB2', 'canceling']);
});

test('an owner\'s Cancel landing while a failed charge is handled stays canceling; the failed invoice is still noted', async () => {
  const h = harness({ billing: { source: 'square', status: 'active', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: null }, planUntil: Date.now() + 10 * DAY });
  afterFirstRead(h, () => { h.bill().status = 'canceling'; });
  assert.equal(await h.sqEvent(failedCharge), 200);
  assert.equal(h.bill().status, 'canceling');
  assert.deepEqual(lines(h.bill().note), ['A renewal payment failed.']);
});

// Round 43: a failed-charge event redelivered after the retry charge was paid changes nothing.
test('a late failed-charge event for an invoice the retry has paid leaves the practice paid', async () => {
  const paidRow = () => ({ billing: { source: 'square', status: 'past_due', square_subscription_id: 'SUB1', square_customer_id: 'C1', note: null }, planUntil: Date.now() + 2 * DAY, chargedThrough: Date.now() + 28 * DAY });
  const late = (createdAt?: string) => ({ type: 'invoice.scheduled_charge_failed', ...(createdAt ? { created_at: createdAt } : {}), data: { object: { invoice: { id: 'INV1', subscription_id: 'SUB1' } } } });
  const before = new Date(Date.now() - 3600e3).toISOString();
  // Square has the invoice as paid.
  const h = harness({ ...paidRow(), invoices: { INV1: { id: 'INV1', status: 'PAID' } } });
  assert.equal(await h.sqEvent(chargeSub1), 200);
  assert.equal(await h.sqEvent(late(before)), 200);
  assert.deepEqual([h.bill().status, h.bill().note], ['active', null]);
  assert.ok(h.square.includes('GET /v2/invoices/INV1'));
  // Still unpaid: the failure stands.
  const u = harness({ ...paidRow(), billing: { ...paidRow().billing, status: 'active' }, invoices: { INV1: { id: 'INV1', status: 'UNPAID' } } });
  assert.equal(await u.sqEvent(late(before)), 200);
  assert.deepEqual([u.bill().status, lines(u.bill().note)], ['past_due', ['A renewal payment failed.']]);
  // Square no longer has it: a payment recorded after the event was sent settles it; one before doesn't.
  const g = harness({ ...paidRow(), invoices: { INV1: 404 } });
  assert.equal(await g.sqEvent(chargeSub1), 200);
  assert.equal(await g.sqEvent(late(before)), 200);
  assert.deepEqual([g.bill().status, g.bill().note], ['active', null]);
  assert.equal(await g.sqEvent(late(new Date(Date.now() + 1000).toISOString())), 200);
  assert.equal(g.bill().status, 'past_due');
  // Square can't be reached: 500, so Square retries the event.
  const d = harness({ ...paidRow(), billing: { ...paidRow().billing, status: 'active' }, invoices: { INV1: 503 } });
  assert.equal(await quiet(() => d.sqEvent(late(before))), 500);
  assert.equal(d.bill().status, 'active');
});

test('a buyer who is no longer the practice\'s owner (demoted or removed): their App Store renewals and failures still reach the practice they pay for', async () => {
  for (const who of ['demoted', 'removed']) {
    const h = harness({ billing: { source: 'apple', status: 'active', apple_user_id: U, note: null }, planUntil: Date.now() + DAY });
    h.tables.org_staff = who === 'demoted'
      ? [{ org_id: O, user_id: U, role: 'staff', status: 'active' }, { org_id: O, user_id: 'B', role: 'owner', status: 'active' }]
      : [{ org_id: O, user_id: 'B', role: 'owner', status: 'active' }];
    const until = Date.now() + 31 * DAY;
    const r = await h.rc({ type: 'RENEWAL', expiration_at_ms: until });
    assert.deepEqual([r.status, r.text], [200, 'ok'], who);
    assert.equal(h.planUntil(), until, who);
    assert.deepEqual([h.bill().status, h.bill().apple_user_id], ['active', U], who);
    assert.equal((await h.rc({ type: 'BILLING_ISSUE', expiration_at_ms: until })).text, 'ok', who);
    assert.equal(h.bill().status, 'past_due', who);
    assert.equal((await h.rc({ type: 'CANCELLATION', expiration_at_ms: until })).text, 'ok', who);
    assert.equal(h.bill().status, 'canceling', who);
    assert.equal((await h.rc({ type: 'EXPIRATION', expiration_at_ms: Date.now() })).text, 'ok', who);
    assert.equal(h.bill().status, 'canceled', who);
    assert.ok(h.planUntil() <= Date.now(), who);
  }
});

test('a new App Store purchase by someone who no longer owns the practice they once paid for does not go to it', async () => {
  const h = harness({ billing: { source: 'apple', status: 'canceled', apple_user_id: U, note: null }, planUntil: Date.now() - DAY });
  h.tables.org_staff = [{ org_id: O, user_id: U, role: 'staff', status: 'active' }, { org_id: O, user_id: 'B', role: 'owner', status: 'active' }];
  const r = await h.rc({ type: 'INITIAL_PURCHASE', expiration_at_ms: Date.now() + 31 * DAY });
  assert.deepEqual([r.status, r.text], [200, 'no practice']);
  assert.equal(h.bill().status, 'canceled');
});

test('a lapsed App Store buyer who resubscribes (a RENEWAL) pays for the practice they own now, not the one whose plan ended', async () => {
  const h = harness({ billing: { source: 'apple', status: 'canceled', apple_user_id: U, plan: 'solo', period: 'monthly', note: null }, planUntil: Date.now() - 30 * DAY });
  h.tables.organizations.push({ id: 'org-B', plan: 'trial', plan_until: null, billing_period: null });
  h.tables.org_staff = [{ org_id: O, user_id: 'X', role: 'owner', status: 'active', created_at: '1' }, { org_id: 'org-B', user_id: U, role: 'owner', status: 'active', created_at: '2' }];
  const until = Date.now() + 31 * DAY;
  const r = await h.rc({ type: 'RENEWAL', expiration_at_ms: until });
  assert.deepEqual([r.status, r.text], [200, 'ok']);
  assert.equal(new Date(h.tables.organizations.find((x) => x.id === 'org-B')!.plan_until).getTime(), until);
  assert.ok(h.planUntil() < Date.now(), 'the ended practice stays ended');
  assert.deepEqual(h.tables.practice_billing.map((b) => [b.org_id, b.status]), [[O, 'canceled'], ['org-B', 'active']]);
});

test('with an ended plan on one practice and a live one on another, the buyer\'s App Store events go to the live one', async () => {
  const until = Date.now() + 31 * DAY;
  const h = harness({ billing: { source: 'apple', status: 'canceled', apple_user_id: U, plan: 'solo', period: 'monthly', note: null, updated_at: new Date(Date.now()).toISOString() }, planUntil: Date.now() - DAY });
  h.tables.organizations.push({ id: 'org-B', plan: 'solo', plan_until: new Date(Date.now() + DAY).toISOString(), billing_period: 'monthly' });
  // B's row is older than A's ended one (e.g. A's refund was recorded after B was bought), and U owns neither now.
  h.tables.practice_billing.push({ org_id: 'org-B', source: 'apple', status: 'active', apple_user_id: U, plan: 'solo', period: 'monthly', note: null, updated_at: new Date(Date.now() - 9 * DAY).toISOString() });
  h.tables.org_staff = [{ org_id: O, user_id: 'X', role: 'owner', status: 'active' }, { org_id: 'org-B', user_id: 'Y', role: 'owner', status: 'active' }];
  assert.equal((await h.rc({ type: 'RENEWAL', expiration_at_ms: until })).text, 'ok');
  assert.equal(new Date(h.tables.organizations.find((x) => x.id === 'org-B')!.plan_until).getTime(), until);
  assert.equal(h.bill().status, 'canceled');
  // Two live plans: the one on this event's plan and period, whatever their order.
  const two = harness({ billing: { source: 'apple', status: 'active', apple_user_id: U, plan: 'practice', period: 'monthly', note: null, updated_at: new Date().toISOString() }, planUntil: Date.now() + DAY });
  two.tables.organizations.push({ id: 'org-B', plan: 'solo', plan_until: new Date(Date.now() + DAY).toISOString(), billing_period: 'monthly' });
  two.tables.practice_billing.push({ org_id: 'org-B', source: 'apple', status: 'active', apple_user_id: U, plan: 'solo', period: 'monthly', note: null, updated_at: new Date(Date.now() - 9 * DAY).toISOString() });
  const e = console.error; const logged: unknown[] = []; console.error = (...a: unknown[]) => logged.push(a);
  try { assert.equal((await two.rc({ type: 'RENEWAL', expiration_at_ms: until })).text, 'ok'); } finally { console.error = e; }
  assert.equal(new Date(two.tables.organizations.find((x) => x.id === 'org-B')!.plan_until).getTime(), until);
  assert.ok(two.planUntil() < until);
  assert.equal(logged.length, 1, 'logged once');
});

test('a reversed refund still finds the plan its refund ended, also once the buyer no longer owns the practice', async () => {
  const h = harness({ billing: { source: 'apple', status: 'canceled', apple_user_id: U, plan: 'solo', period: 'monthly', note: 'Refunded through the App Store.' }, planUntil: Date.now() - DAY });
  h.tables.org_staff = [{ org_id: O, user_id: 'X', role: 'owner', status: 'active' }];
  const until = Date.now() + 20 * DAY;
  assert.equal((await h.rc({ type: 'REFUND_REVERSED', expiration_at_ms: until })).text, 'ok');
  assert.equal(h.planUntil(), until);
  assert.equal(h.bill().status, 'active');
});

test('TRANSFER (a restore on another account) moves an App Store practice plan too: its renewals then reach the practice', async () => {
  const V = '00000000-0000-0000-0000-0000000000cc';
  const h = harness({ billing: { source: 'apple', status: 'active', apple_user_id: U, plan: 'solo', period: 'monthly', note: null }, planUntil: Date.now() + DAY });
  h.tables.plus_subscribers = []; h.tables.family_members = [];
  h.tables.organizations.push({ id: 'org-S', plan: 'practice', plan_until: null, billing_period: 'monthly' });
  h.tables.practice_billing.push({ org_id: 'org-S', source: 'square', status: 'active', apple_user_id: U, note: null });
  const t = await h.rc({ type: 'TRANSFER', app_user_id: undefined, product_id: undefined, transferred_from: [U], transferred_to: [V] });
  assert.deepEqual([t.status, t.text], [200, 'transferred']);
  assert.deepEqual(h.tables.practice_billing.map((b) => [b.org_id, b.apple_user_id]), [[O, V], ['org-S', U]], 'only App Store plans move');
  const until = Date.now() + 31 * DAY;
  const r = await h.rc({ type: 'RENEWAL', app_user_id: V, expiration_at_ms: until });
  assert.deepEqual([r.status, r.text], [200, 'ok']);
  assert.equal(h.planUntil(), until);
});

for (const kind of ['refund', 'expiration'] as const) {
  test(`a retried App Store ${kind} after a part-way failure still ends the practice it paid for, not the one the buyer owns now`, async () => {
    const h = harness({ billing: { source: 'apple', apple_user_id: U, status: 'active', plan: 'solo', period: 'monthly', updated_at: new Date().toISOString(), note: null }, planUntil: Date.now() + 20 * DAY });
    // U was demoted at O and now owns O2, which an admin comped (no billing row) for 60 more days.
    h.tables.org_staff = [{ org_id: O, user_id: U, role: 'staff', status: 'active' }, { org_id: 'org-2', user_id: U, role: 'owner', status: 'active' }];
    const comp = new Date(Date.now() + 60 * DAY).toISOString();
    h.tables.organizations.push({ id: 'org-2', plan: 'practice', plan_until: comp, billing_period: 'monthly' });
    // As RevenueCat sends them: with the current period's start (purchased_at_ms).
    const ev = kind === 'refund' ? { type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT', purchased_at_ms: Date.now() - 10 * DAY, expiration_at_ms: Date.now() - 1000 } : { type: 'EXPIRATION', purchased_at_ms: Date.now() - 30 * DAY, expiration_at_ms: Date.now() - 1000 };
    h.setFail((t, op) => t === 'organizations' && op === 'update');
    assert.ok((await quiet(() => h.rc(ev))).status >= 500);
    assert.equal(h.bill().status, 'canceled', 'the row was ended before the failure');
    h.setFail(undefined);
    assert.deepEqual(await h.rc(ev), { status: 200, text: 'ok' });
    assert.ok(h.planUntil() <= Date.now(), 'O ends now');
    assert.equal(h.tables.organizations[1].plan_until, comp, 'O2 keeps its comp');
    assert.deepEqual(h.tables.practice_billing.map((b) => b.org_id), [O], 'O2 gets no billing row');
  });
}

test('a later subscription\'s failed renewal and expiration never touch a practice whose plan ended before it began', async () => {
  const comp = Date.now() + 60 * DAY;
  const h = harness({ billing: { source: 'apple', apple_user_id: U, status: 'canceled', plan: 'solo', period: 'monthly', updated_at: new Date(Date.now() - 40 * DAY).toISOString(), note: null }, planUntil: comp });
  // U was demoted at O; O's plan ended 40 days ago and an admin has since comped O for 60 days (organizations only).
  h.tables.org_staff = [{ org_id: O, user_id: U, role: 'staff', status: 'active' }];
  const started = Date.now() - 2 * DAY;
  assert.equal((await h.rc({ type: 'RENEWAL', purchased_at_ms: started, expiration_at_ms: Date.now() + 28 * DAY })).text, 'no practice');
  assert.equal((await h.rc({ type: 'BILLING_ISSUE', purchased_at_ms: started })).text, 'no practice');
  assert.equal((await h.rc({ type: 'CANCELLATION', purchased_at_ms: started, expiration_at_ms: Date.now() + 28 * DAY })).text, 'no practice');
  assert.equal((await h.rc({ type: 'EXPIRATION', purchased_at_ms: started, expiration_at_ms: Date.now() - 1000 })).text, 'no practice');
  assert.deepEqual([h.bill().status, h.bill().note], ['canceled', null]);
  assert.equal(h.planUntil(), comp, 'the comp stays');
  // Without the period's start nothing ties the event to that plan either.
  assert.equal((await h.rc({ type: 'EXPIRATION', expiration_at_ms: Date.now() - 1000 })).text, 'no practice');
  assert.equal(h.planUntil(), comp);
});

const V = '00000000-0000-0000-0000-0000000000cc';
const transferTo = (h: { rc: (e: Row) => Promise<{ status: number; text: string }> }) => h.rc({ type: 'TRANSFER', app_user_id: undefined, product_id: undefined, transferred_from: [U], transferred_to: [V] });
function restored(o: { target?: Row; billing?: Row; staff?: Row[] } = {}) {
  const h = harness({ billing: { source: 'apple', status: 'active', apple_user_id: U, plan: 'practice', period: 'monthly', last_payment_at: 'paid', note: null, ...o.billing }, planUntil: Date.now() + 20 * DAY });
  h.tables.plus_subscribers = []; h.tables.family_members = [];
  h.tables.organizations[0].plan = 'practice';
  h.tables.org_staff.push(...(o.staff ?? [{ org_id: 'org-V', user_id: V, role: 'owner', status: 'active' }]));
  h.tables.organizations.push({ id: 'org-V', plan: 'none', plan_until: null, billing_period: null, ...o.target });
  return h;
}
const org = (h: { tables: Record<string, Row[]> }, id: string) => h.tables.organizations.find((r) => r.id === id)!;
const billOf = (h: { tables: Record<string, Row[]> }, id: string) => h.tables.practice_billing.find((r) => r.org_id === id);

test('TRANSFER: a practice owner restoring on their new account gets the plan on the practice they own; renewals reach it', async () => {
  const h = restored();
  const until = org(h, O).plan_until;
  const t = await transferTo(h);
  assert.deepEqual([t.status, t.text], [200, 'transferred']);
  assert.deepEqual([org(h, 'org-V').plan, org(h, 'org-V').plan_until, org(h, 'org-V').billing_period], ['practice', until, 'monthly'], 'the plan is on the new practice');
  assert.deepEqual([billOf(h, 'org-V')?.source, billOf(h, 'org-V')?.apple_user_id, billOf(h, 'org-V')?.status], ['apple', V, 'active']);
  assert.ok(new Date(org(h, O).plan_until).getTime() <= Date.now(), 'the old practice no longer has it');
  assert.deepEqual([billOf(h, O)?.status, billOf(h, O)?.apple_user_id], ['canceled', null]);
  assert.match(billOf(h, O)?.note, /moved to another account/);
  const later = Date.now() + 40 * DAY;
  const r = await h.rc({ type: 'RENEWAL', app_user_id: V, expiration_at_ms: later });
  assert.deepEqual([r.status, new Date(org(h, 'org-V').plan_until).getTime()], [200, later], 'renewals follow');
  assert.ok(new Date(org(h, O).plan_until).getTime() <= Date.now(), 'and not to the old practice');
  // The same event again changes nothing.
  const again = await transferTo(h);
  assert.equal(again.status, 200);
  assert.equal(new Date(org(h, 'org-V').plan_until).getTime(), later);
});

test('TRANSFER: a failed move answers 500 and changes nothing, and the retry finishes it', async () => {
  const h = restored();
  const until = org(h, O).plan_until;
  h.setFail((t) => t === 'rpc');
  assert.equal((await quiet(() => transferTo(h))).status, 500);
  assert.deepEqual([org(h, O).plan_until, billOf(h, O)?.apple_user_id, org(h, 'org-V').plan], [until, U, 'none']);
  h.setFail();
  assert.equal((await transferTo(h)).status, 200);
  assert.equal(org(h, 'org-V').plan_until, until);
});

for (const t of ['org_staff', 'organizations'] as const) {
  test(`TRANSFER: a failed ${t} read answers 500 and moves nothing`, async () => {
    const h = restored();
    h.setFail((x, op) => x === t && op === 'select');
    assert.equal((await quiet(() => transferTo(h))).status, 500);
    assert.equal(billOf(h, O)?.apple_user_id, U);
  });
}

test('TRANSFER: the plan stays put for a colleague with no practice, or an owner of the practice already paying', async () => {
  const colleague = restored({ staff: [{ org_id: O, user_id: V, role: 'staff', status: 'active' }] });
  await transferTo(colleague);
  assert.deepEqual([billOf(colleague, O)?.apple_user_id, billOf(colleague, O)?.status, billOf(colleague, 'org-V')], [V, 'active', undefined]);
  const sameOwner = restored({ staff: [{ org_id: O, user_id: V, role: 'owner', status: 'active' }] });
  await transferTo(sameOwner);
  assert.deepEqual([billOf(sameOwner, O)?.apple_user_id, billOf(sameOwner, O)?.status], [V, 'active']);
});

test('TRANSFER: a practice paid for longer keeps its plan; an ended plan has nothing to carry', async () => {
  const comp = new Date(Date.now() + 60 * DAY).toISOString();
  const longer = restored({ target: { plan: 'solo', plan_until: comp } });
  await transferTo(longer);
  assert.deepEqual([org(longer, 'org-V').plan, org(longer, 'org-V').plan_until], ['solo', comp]);
  assert.equal(billOf(longer, O)?.apple_user_id, V, 'the purchase still follows the account');
  const ended = restored({ billing: { status: 'canceled' } });
  await transferTo(ended);
  assert.equal(org(ended, 'org-V').plan, 'none');
});

test('TRANSFER: a practice Square is paying for keeps Square, with a note; a lapsed one is taken over and its renewal stopped', async () => {
  const paid = restored({ target: { plan: 'solo', plan_until: new Date(Date.now() + 5 * DAY).toISOString() } });
  paid.tables.practice_billing.push({ org_id: 'org-V', source: 'square', status: 'active', square_subscription_id: 'SUB1', note: null });
  await transferTo(paid);
  assert.equal(billOf(paid, 'org-V')?.source, 'square');
  assert.match(billOf(paid, 'org-V')?.note, /check for double billing/);
  const lapsed = restored({ target: { plan: 'solo', plan_until: new Date(Date.now() - 5 * DAY).toISOString() } });
  lapsed.tables.practice_billing.push({ org_id: 'org-V', source: 'square', status: 'past_due', square_subscription_id: 'SUB1', note: 'A renewal payment failed.' });
  await transferTo(lapsed);
  assert.deepEqual([billOf(lapsed, 'org-V')?.source, billOf(lapsed, 'org-V')?.square_subscription_id, billOf(lapsed, 'org-V')?.note], ['apple', null, null]);
  assert.ok(lapsed.square.some((c) => c.endsWith('/v2/subscriptions/SUB1/cancel')), 'its renewal is stopped');
  assert.equal(org(lapsed, 'org-V').plan, 'practice');
});

test('admin practice.delete: a failed Square billing check answers a fixed text and deletes nothing', async () => {
  let handler: any;
  let deleted = 0;
  const logged: unknown[][] = [];
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: 'admin1' } } }) },
    from: (t: string) => {
      let op = 'select';
      const q: any = {
        select: () => q, eq: () => q, maybeSingle: () => q, single: () => q, insert: () => ((op = 'insert'), q), delete: () => ((op = 'delete'), q),
        then: (res: any) => {
          if (op === 'delete' && t === 'organizations') deleted++;
          if (t === 'app_admins') return res({ data: { user_id: 'admin1', email: 'a@x.test' }, error: null });
          if (t === 'organizations') return res({ data: { name: 'Practice' }, error: null });
          return res({ data: null, error: null });
        },
      };
      return q;
    },
    storage: { from: () => ({ list: async () => ({ data: [], error: null }), remove: async () => ({ error: null }) }) },
  };
  const refusal = Object.assign(new Error('Square: Merchant M9 location L2 token sq0_secret is not allowed'), { detail: [{ code: 'FORBIDDEN' }] });
  loadModule('supabase/functions/admin/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/deleteAccount.ts': { deleteAccount: async () => ({ status: 200, body: {} }), removeFolder: async () => {} },
    '../_shared/square.ts': { unfinishedCheckout: async () => false, paidOpenCheckout: async () => { throw refusal; }, settlePaidCheckouts: async () => true, closeOpenCheckouts: async () => {}, cancelSquareSubscription: async () => true },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: (...a: unknown[]) => { logged.push(a); } } });
  const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ action: 'practice.delete', id: O, confirm: 'Practice' }) }));
  const body = await r.json();
  assert.equal(r.status, 502);
  assert.doesNotMatch(JSON.stringify(body), /Merchant|sq0_|Square:/);
  assert.match(body.error, /wasn't deleted/);
  assert.equal(deleted, 0);
  assert.match(JSON.stringify(logged), /sq0_secret/);
});

// Round 69: a refund is told by RevenueCat's cancel_reason (CUSTOMER_SUPPORT), not by an expiration in the past. A plain
// auto-renew-off cancellation (or a billing-error one) delivered or retried after its expiration is not a refund: no
// refund note and the plan isn't ended now; its EXPIRATION ends it as usual.
test('App Store CANCELLATION: a late UNSUBSCRIBE or BILLING_ERROR is not a refund; CUSTOMER_SUPPORT still is', async () => {
  for (const reason of ['UNSUBSCRIBE', 'BILLING_ERROR', undefined]) {
    const h = harness({ billing: { source: 'apple', status: 'active', note: null }, planUntil: Date.now() + DAY });
    const before = h.planUntil();
    assert.equal((await h.rc({ type: 'CANCELLATION', cancel_reason: reason, expiration_at_ms: Date.now() - 1000 })).status, 200, String(reason));
    assert.deepEqual([h.bill().status, h.bill().note ?? null], ['canceling', null], String(reason));
    assert.equal(h.planUntil(), before, String(reason));
  }
  const refund = harness({ billing: { source: 'apple', status: 'active', note: null }, planUntil: Date.now() + 20 * DAY });
  assert.equal((await refund.rc({ type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT', expiration_at_ms: Date.now() + 5 * DAY })).status, 200);
  assert.deepEqual([refund.bill().status, refund.bill().note], ['canceled', 'Refunded through the App Store.']);
  assert.ok(refund.planUntil() <= Date.now());

  // Plus: a late plain cancellation leaves the subscriber's paid time alone; a refund ends it now.
  const PLUS = 'com.familybridgeapp.app.plus_monthly';
  const plus = harness({ billing: { source: 'apple' }, planUntil: Date.now() });
  plus.tables.family_members = [{ family_id: 'f1', user_id: U, status: 'active' }];
  const paid = Date.now() + 10 * DAY;
  await plus.rc({ type: 'RENEWAL', product_id: PLUS, expiration_at_ms: paid });
  assert.match((await plus.rc({ type: 'CANCELLATION', cancel_reason: 'UNSUBSCRIBE', product_id: PLUS, expiration_at_ms: Date.now() - 1000 })).text, /ignored/);
  assert.equal(new Date(plus.tables.plus_subscribers[0].active_until).getTime(), paid);
  await plus.rc({ type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT', product_id: PLUS, expiration_at_ms: Date.now() - 1000 });
  assert.ok(new Date(plus.tables.plus_subscribers[0].active_until).getTime() <= Date.now());
});

// Round 70: a late or retried plain cancellation after the plan's EXPIRATION leaves the ended plan ended (no
// 'canceling', which reads as live); the Plus side writes nothing for it either.
test('App Store: EXPIRATION, then a late UNSUBSCRIBE CANCELLATION of the same period, leaves the plan canceled', async () => {
  const start = Date.now() - 30 * DAY;
  const h = harness({ billing: { source: 'apple', status: 'active', note: null, apple_user_id: U, plan: 'solo', period: 'monthly', updated_at: new Date(start).toISOString() }, planUntil: Date.now() - 1000 });
  const exp = Date.now() - 1000;
  assert.equal((await h.rc({ type: 'EXPIRATION', purchased_at_ms: start, expiration_at_ms: exp })).status, 200);
  assert.equal(h.bill().status, 'canceled');
  const ended = h.planUntil();
  const r = await h.rc({ type: 'CANCELLATION', cancel_reason: 'UNSUBSCRIBE', purchased_at_ms: start, expiration_at_ms: exp });
  assert.deepEqual([r.status, r.text], [200, 'ignored: already ended']);
  assert.deepEqual([h.bill().status, h.bill().note ?? null], ['canceled', null]);
  assert.equal(h.planUntil(), ended);
  // A cancellation of a live plan still sets it to cancel at the end of the period.
  const live = harness({ billing: { source: 'apple', status: 'active', note: null, apple_user_id: U, plan: 'solo', period: 'monthly', updated_at: new Date(start).toISOString() }, planUntil: Date.now() + 5 * DAY });
  await live.rc({ type: 'CANCELLATION', cancel_reason: 'UNSUBSCRIBE', purchased_at_ms: start, expiration_at_ms: Date.now() + 5 * DAY });
  assert.equal(live.bill().status, 'canceling');
});

test('App Store: a late ending of an older purchase leaves a plan paid since; the current purchase\'s still ends it', async () => {
  const bought = Date.now() - 5 * DAY;
  const until = bought + 30 * DAY;
  const start = () => harness({ billing: { source: 'apple', status: 'active', apple_user_id: U, plan: 'solo', period: 'monthly', note: null, purchased_at: new Date(bought).toISOString() }, planUntil: until });
  for (const late of [
    { type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT', purchased_at_ms: bought - 30 * DAY, expiration_at_ms: bought },
    { type: 'EXPIRATION', purchased_at_ms: bought - 30 * DAY, expiration_at_ms: bought },
  ]) {
    const h = start();
    const r = await h.rc(late);
    assert.deepEqual([r.status, r.text], [200, 'a newer purchase is on file'], late.type);
    assert.equal(h.bill().status, 'active');
    assert.equal(h.planUntil(), until);
    assert.equal(h.bill().note, null);
  }
  const refund = start();
  await refund.rc({ type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT', purchased_at_ms: bought, expiration_at_ms: Date.now() });
  assert.equal(refund.bill().status, 'canceled', 'a refund of the purchase on file ends it');
  // Before any purchase time is on file (plans from before this): as it always was.
  const older = harness({ billing: { source: 'apple', status: 'active', apple_user_id: U, plan: 'solo', period: 'monthly', note: null }, planUntil: until });
  await older.rc({ type: 'EXPIRATION', purchased_at_ms: bought - 30 * DAY, expiration_at_ms: bought });
  assert.equal(older.bill().status, 'canceled');
});

test('App Store: a renewal records when it was bought', async () => {
  const bought = Date.now() - 3600e3;
  const h = harness({ billing: { source: 'apple', status: 'active', apple_user_id: U, plan: 'solo', period: 'monthly', note: null }, planUntil: bought });
  await h.rc({ type: 'RENEWAL', product_id: MONTHLY, purchased_at_ms: bought, expiration_at_ms: bought + 30 * DAY });
  assert.equal(h.bill().purchased_at, new Date(bought).toISOString());
});
