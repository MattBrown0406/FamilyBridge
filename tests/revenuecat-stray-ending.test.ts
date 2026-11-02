// An App Store subscription on file for no practice only starts a plan by the owner seat: its refund, cancellation,
// failed renewal or expiration leaves alone a plan another owner pays for, or one an admin comped. A legacy App Store
// row from before the buyer was recorded still ends.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

const O = 'org-1', U = '00000000-0000-0000-0000-0000000000bb';
const DAY = 864e5;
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
  return { from, rpc: async () => ({ data: null, error: null }) };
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

const quiet = <T>(fn: () => Promise<T>) => { const e = console.error, l = console.log; console.error = () => {}; console.log = () => {}; return fn().finally(() => { console.error = e; console.log = l; }); };

const C = '00000000-0000-0000-0000-0000000000cc';
// U co-owns O, whose plan co-owner C pays for in the App Store. U's own App Store subscription is on file for no
// practice (e.g. the practice it paid for was deleted).
const paidByOther = () => {
  const h = harness({ billing: { source: 'apple', apple_user_id: C, status: 'active', plan: 'practice', period: 'monthly', updated_at: new Date(Date.now() - 5 * DAY).toISOString(), note: null }, planUntil: Date.now() + 25 * DAY });
  h.tables.org_staff = [{ org_id: O, user_id: U, role: 'owner', status: 'active' }, { org_id: O, user_id: C, role: 'owner', status: 'active' }];
  return h;
};
const snapshot = (h: ReturnType<typeof harness>) => JSON.stringify([h.tables.practice_billing, h.tables.organizations]);

test('a refund of a subscription on file for no practice leaves the plan another owner pays for', async () => {
  const h = paidByOther();
  const before = snapshot(h);
  const r = await quiet(() => h.rc({ type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT', purchased_at_ms: Date.now() - 3 * DAY, expiration_at_ms: Date.now() + 27 * DAY }));
  assert.deepEqual([r.status, r.text], [200, 'not on file']);
  assert.equal(snapshot(h), before);
});

test('a cancellation then expiration of a subscription on file for no practice leaves the plan another owner pays for', async () => {
  const h = paidByOther();
  const before = snapshot(h);
  const c = await quiet(() => h.rc({ type: 'CANCELLATION', cancel_reason: 'UNSUBSCRIBE', purchased_at_ms: Date.now() - 3 * DAY, expiration_at_ms: Date.now() + 27 * DAY }));
  const e = await quiet(() => h.rc({ type: 'EXPIRATION', purchased_at_ms: Date.now() - 3 * DAY, expiration_at_ms: Date.now() - 1000 }));
  assert.deepEqual([c.text, e.text], ['not on file', 'not on file']);
  assert.equal(snapshot(h), before);
  assert.deepEqual([h.bill().apple_user_id, h.bill().status], [C, 'active']);
});

test('a practice an admin comped (no billing row) ignores a stray failed renewal and expiration', async () => {
  const h = paidByOther();
  h.tables.practice_billing = [];
  const before = snapshot(h);
  const b = await quiet(() => h.rc({ type: 'BILLING_ISSUE', purchased_at_ms: Date.now() - 3 * DAY }));
  const e = await quiet(() => h.rc({ type: 'EXPIRATION', purchased_at_ms: Date.now() - 3 * DAY, expiration_at_ms: Date.now() - 1000 }));
  assert.deepEqual([b.text, e.text], ['not on file', 'not on file']);
  assert.equal(snapshot(h), before);
  assert.ok(h.planUntil() > Date.now() + 20 * DAY);
});

test('a legacy App Store row with no buyer recorded still ends by the owner seat', async () => {
  const h = harness({ billing: { source: 'apple', apple_user_id: null, status: 'active', plan: 'solo', period: 'monthly', updated_at: new Date(Date.now() - 5 * DAY).toISOString(), note: null }, planUntil: Date.now() + 25 * DAY });
  const r = await quiet(() => h.rc({ type: 'EXPIRATION', purchased_at_ms: Date.now() - 30 * DAY, expiration_at_ms: Date.now() - 1000 }));
  assert.equal(r.text, 'ok');
  assert.deepEqual([h.bill().status, h.bill().apple_user_id], ['canceled', U]);
  assert.ok(h.planUntil() <= Date.now());
});

test('a new purchase on file for no practice still starts a plan by the owner seat', async () => {
  const h = harness({ billing: { source: 'apple', apple_user_id: C, status: 'canceled', plan: 'solo', period: 'monthly', updated_at: new Date(Date.now() - 40 * DAY).toISOString(), note: null }, planUntil: Date.now() - 10 * DAY });
  const r = await quiet(() => h.rc({ type: 'RENEWAL', purchased_at_ms: Date.now() - 1000, expiration_at_ms: Date.now() + 30 * DAY }));
  assert.equal(r.text, 'ok');
  assert.deepEqual([h.bill().status, h.bill().apple_user_id], ['active', U]);
  assert.ok(h.planUntil() > Date.now() + 29 * DAY);
});
