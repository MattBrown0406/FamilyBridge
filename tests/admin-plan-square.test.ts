import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { failDb } from './helpers/faildb';
import { loadModule } from './helpers/module';

// December 2 (round 2, admin): an admin's "Remove plan" left a Square subscription charging a practice with no plan,
// and the Overview showed a failed count as 0. The real admin function and the real shared Square code run against an
// in-memory database and a fake Square API.
type Row = Record<string, any>;
const DAY = 864e5;

function setup(o: { billing?: Row | null; squareDown?: boolean; fail?: (t: string, op: string, n: number) => boolean } = {}) {
  const tables: Record<string, Row[]> = {
    app_admins: [{ user_id: 'a1', email: 'a@x.com' }],
    organizations: [{ id: 'o1', name: 'Harbor', plan: 'solo', plan_until: new Date(Date.now() + 10 * DAY).toISOString(), billing_period: 'monthly', is_crisis_line: false }],
    practice_billing: o.billing === null ? [] : [{ org_id: 'o1', source: 'square', status: 'active', square_subscription_id: 'SUB', plan: 'solo', period: 'monthly', note: null, ...o.billing }],
    admin_audit: [],
    app_config: [{ key: 'crisis_requires_plus', value: true }],
    families: [{ id: 'f1' }], family_members: [], org_staff: [], family_links: [], family_subscriptions: [],
  };
  const d = failDb(tables, o.fail);
  const square: string[] = [];
  const sub: Row = { id: 'SUB', status: 'ACTIVE' };
  const fetch = async (url: string, init: { method?: string } = {}) => {
    const path = new URL(url).pathname;
    square.push(`${init.method ?? 'GET'} ${path}`);
    if (o.squareDown) return Response.json({ errors: [{ detail: 'Service unavailable' }] }, { status: 503 });
    if (path === '/v2/subscriptions/SUB/cancel') { sub.canceled_date = '2027-01-01'; return Response.json({ subscription: sub }); }
    if (path === '/v2/subscriptions/SUB') return Response.json({ subscription: sub });
    return Response.json({ errors: [{ detail: `unexpected ${path}` }] }, { status: 404 });
  };
  const logged: unknown[][] = [];
  let handler: any;
  const deno = { env: { get: (k: string) => (k === 'SQUARE_ENVIRONMENT' ? undefined : 'x') }, serve: (h: any) => { handler = h; } };
  const quietConsole = { ...console, error: (...a: unknown[]) => logged.push(a) };
  const shared = loadModule('supabase/functions/_shared/square.ts', {}, { Deno: deno, fetch, console: quietConsole });
  const db = { from: d.from, rpc: async () => ({ data: null, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'a1' } } }), admin: { listUsers: async () => ({ data: { users: [], total: 3 }, error: null }) } } };
  loadModule('supabase/functions/admin/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/deleteAccount.ts': { deleteAccount: async () => ({ status: 200, body: {} }), removeFolder: async () => {} },
    '../_shared/square.ts': shared,
  }, { Deno: deno, console: quietConsole });
  const call = async (body: Row) => {
    const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }));
    return { status: r.status, body: await r.json() };
  };
  return { call, tables, square, logged, org: () => tables.organizations[0], bill: () => tables.practice_billing[0] };
}
const removePlan = { action: 'practice.plan', id: 'o1', plan: 'none', until: null, period: null };

for (const status of ['active', 'past_due']) {
  test(`admin remove plan: a Square renewal that is ${status} is stopped before the plan comes off`, async () => {
    const h = setup({ billing: { status } });
    const r = await h.call(removePlan);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(h.square, ['POST /v2/subscriptions/SUB/cancel']);
    assert.deepEqual([h.org().plan, h.org().plan_until, h.org().billing_period], ['none', null, null]);
    assert.equal(h.bill().status, 'canceling', 'the billing record no longer reads as renewing');
    assert.deepEqual(h.tables.admin_audit.map((a) => [a.action, a.detail.plan, a.detail.squareStopped]), [['practice.plan', 'none', true]]);
  });
}

test('admin remove plan: when Square can\'t be reached the plan stays, nothing is audited, and the admin is told why', async () => {
  const h = setup({ squareDown: true });
  const r = await h.call(removePlan);
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.match(r.body.error, /Square renewal, so the plan wasn't removed/);
  assert.equal(h.org().plan, 'solo', 'still on its plan');
  assert.ok(new Date(h.org().plan_until).getTime() > Date.now());
  assert.equal(h.bill().status, 'active');
  assert.equal(h.tables.admin_audit.length, 0);
  // The portal says it in the admin's language (not the delete's "wasn't deleted").
  const api = loadModule('src/lib/adminApi.ts', {
    '@/i18n': { __esModule: true, default: { t: (k: string) => k } }, '@/data/proSeed': { seedPractice: () => ({}) }, '@/data/seed': { seedFamily: () => ({}) },
    '@/lib/errors': { functionFailure: async () => ({ status: 409, error: r.body.error, code: null }) },
    '@/lib/supabase': { supabase: { functions: { invoke: async () => ({ data: null, error: new Error('x') }) } } },
  });
  await assert.rejects(api.liveAdmin.run(removePlan), { message: 'admin:errors.squareCancelPlan' });
  for (const l of ['en', 'es']) {
    const a = JSON.parse(readFileSync(`src/locales/${l}/admin.json`, 'utf8'));
    assert.ok(a.errors.squareCancelPlan, l);
    assert.match(a.confirm.removePlan, /Square/, `${l}: the confirmation says the Square renewal is stopped`);
  }
});

test('admin remove plan: nothing is asked of Square for a plan it doesn\'t renew', async () => {
  // A plan the admin granted (no billing record), and a renewal the owner already stopped.
  for (const billing of [null, { status: 'canceling' }, { status: 'canceled' }]) {
    const h = setup({ billing });
    const r = await h.call(removePlan);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(h.square, [], JSON.stringify(billing));
    assert.equal(h.org().plan, 'none');
    assert.equal(h.tables.admin_audit[0].detail.squareStopped, undefined);
  }
});

test('admin remove plan: a practice that is gone answers 404 before Square is asked; a grant or an extension never cancels', async () => {
  const gone = setup();
  assert.equal((await gone.call({ ...removePlan, id: 'nope' })).status, 404);
  assert.deepEqual(gone.square, []);
  const h = setup();
  const r = await h.call({ action: 'practice.plan', id: 'o1', plan: 'practice', until: '2027-06-01', period: 'annual' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(h.square, []);
  assert.equal(h.org().plan, 'practice');
  assert.equal(h.bill().status, 'active');
});

test('admin overview: a count or the settings that couldn\'t be read is an error, never 0 or "off"', async () => {
  const ok = await setup().call({ action: 'overview' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual([ok.body.accounts, ok.body.families, ok.body.practices, ok.body.crisisLines, ok.body.config.crisis_requires_plus], [3, 1, 1, 0, true]);
  for (const t of ['organizations', 'family_members', 'family_links', 'app_config']) {
    const r = await setup({ fail: (table, op) => table === t && op === 'select' }).call({ action: 'overview' });
    assert.equal(r.status, 400, `${t}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.crisisLines, undefined, `${t}: no "there is no crisis line" from a failed read`);
    assert.ok(r.body.error, t);
  }
});
