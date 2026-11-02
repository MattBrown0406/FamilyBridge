// RevenueCat retries a webhook only on a 5xx: a failed read must answer 500, never be taken as "nothing there"
// (a crisis credit never granted, a renewal not applied, a transfer skipped or misapplied).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;
const U = '00000000-0000-0000-0000-0000000000bb';
const F = 'fam-1';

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

function load(failing: (t: string, op: string, n: number) => boolean | string) {
  const seen: Record<string, number> = {};
  const fail = (t: string, op: string) => failing(t, op, (seen[`${t}.${op}`] = (seen[`${t}.${op}`] ?? 0) + 1));
  const tables: Record<string, Row[]> = {
    family_members: [{ family_id: F, user_id: U, status: 'active', created_at: '2026-01-01' }],
    plus_subscribers: [], family_subscriptions: [{ family_id: F, subscriber_user_id: U, active_until: '2026-11-02T00:00:00Z' }], crisis_credits: [],
  };
  const { db, writes } = makeDb(tables, fail);
  let handler: any;
  const env: Record<string, string> = { REVENUECAT_WEBHOOK_SECRET: 's', SUPABASE_URL: 'https://x', SUPABASE_SERVICE_ROLE_KEY: 'k' };
  loadModule('supabase/functions/revenuecat-webhook/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/square.ts': { cancelSquareSubscription: async () => true, paidThrough: (x: string) => x, sq: async () => ({}), SQUARE_CANCEL_FAILED_NOTE: 'n' },
  }, { Deno: { env: { get: (k: string) => env[k] }, serve: (h: any) => { handler = h; } } });
  const rc = async (event: Row) => {
    const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 's' }, body: JSON.stringify({ event: { app_user_id: U, ...event } }) }));
    return { status: r.status, text: await r.text() };
  };
  return { rc, tables, writes };
}

const CRISIS = 'com.familybridgeapp.app.crisis_moderation_daily';
const PLUS = 'com.familybridgeapp.app.plus_monthly';
const OTHER = '00000000-0000-0000-0000-0000000000aa';
const quiet = async <T>(fn: () => Promise<T>) => { const e = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = e; } };

test('crisis credit purchase: a failed family read answers 500 (RevenueCat retries), and the retry grants it', async () => {
  let down = true;
  const h = load((t, op) => down && t === 'family_members' && op === 'select');
  const r = await quiet(() => h.rc({ type: 'NON_RENEWING_PURCHASE', product_id: CRISIS, transaction_id: 'T1' }));
  assert.equal(r.status, 500);
  assert.equal(h.tables.crisis_credits.length, 0);
  down = false;
  const again = await h.rc({ type: 'NON_RENEWING_PURCHASE', product_id: CRISIS, transaction_id: 'T1' });
  assert.deepEqual([again.status, again.text], [200, 'credit granted']);
  assert.equal(h.tables.crisis_credits.length, 1);
});

for (const [name, failing] of [
  ['the family read', (t: string, op: string) => t === 'family_members' && op === 'select'],
  ['the members read of the family', (t: string, op: string, n: number) => t === 'family_members' && op === 'select' && n === 2],
  ['the best-subscription read', (t: string, op: string) => t === 'plus_subscribers' && op === 'select'],
] as const) {
  test(`Plus renewal: ${name} failing in recompute answers 500 and leaves the family's end date for the retry`, async () => {
    const h = load(failing);
    const r = await quiet(() => h.rc({ type: 'RENEWAL', product_id: PLUS, expiration_at_ms: Date.now() + 30 * 864e5, purchased_at_ms: Date.now() }));
    assert.equal(r.status, 500);
    assert.equal(h.tables.family_subscriptions[0].active_until, '2026-11-02T00:00:00Z');
  });
}

test('TRANSFER: a failed read of the moved or the receiving subscription answers 500 and changes nothing', async () => {
  for (const nth of [1, 2]) {
    const h = load((t, op, n) => t === 'plus_subscribers' && op === 'select' && n === nth);
    h.tables.plus_subscribers.push({ user_id: OTHER, active_until: new Date(Date.now() + 20 * 864e5).toISOString(), product_id: 'p' });
    const r = await quiet(() => h.rc({ type: 'TRANSFER', app_user_id: undefined, transferred_from: [OTHER], transferred_to: [U] }));
    assert.equal(r.status, 500, `read ${nth}`);
    assert.deepEqual(h.tables.plus_subscribers.map((s) => s.user_id), [OTHER], 'nothing moved or deleted');
    assert.deepEqual(h.writes, []);
  }
});

test('TRANSFER: with reads working, Plus moves to the receiving account', async () => {
  const h = load(() => false);
  h.tables.plus_subscribers.push({ user_id: OTHER, active_until: new Date(Date.now() + 20 * 864e5).toISOString(), product_id: 'p' });
  const r = await h.rc({ type: 'TRANSFER', app_user_id: undefined, transferred_from: [OTHER], transferred_to: [U] });
  assert.deepEqual([r.status, r.text], [200, 'transferred']);
  assert.ok(h.tables.plus_subscribers.some((s) => s.user_id === U));
});

test('TRANSFER to a deleted account (23503): the old subscription is still removed, families recomputed, answer 200', async () => {
  const h = load((t, op) => (t === 'plus_subscribers' && op === 'upsert' ? '23503' : false));
  h.tables.plus_subscribers.push({ user_id: OTHER, active_until: new Date(Date.now() + 20 * 864e5).toISOString(), product_id: 'p' });
  const r = await quiet(() => h.rc({ type: 'TRANSFER', app_user_id: undefined, transferred_from: [OTHER], transferred_to: [U] }));
  assert.equal(r.status, 200, r.text);
  assert.ok(h.writes.includes('delete plus_subscribers'), h.writes.join(', '));
  assert.ok(!h.tables.plus_subscribers.some((s) => s.user_id === U), 'nothing written for the deleted account');
});

test('TRANSFER: any other failed upsert still answers 500 and deletes nothing', async () => {
  const h = load((t, op) => t === 'plus_subscribers' && op === 'upsert');
  h.tables.plus_subscribers.push({ user_id: OTHER, active_until: new Date(Date.now() + 20 * 864e5).toISOString(), product_id: 'p' });
  const r = await quiet(() => h.rc({ type: 'TRANSFER', app_user_id: undefined, transferred_from: [OTHER], transferred_to: [U] }));
  assert.equal(r.status, 500);
  assert.ok(!h.writes.includes('delete plus_subscribers'));
});

test('a late ending never cuts off a period bought since; an ending of the current purchase still ends it', async () => {
  const later = new Date(Date.now() + 300 * 864e5).toISOString();
  const bought = Date.parse('2026-10-25T00:00:00Z');
  const withSub = () => {
    const h = load(() => false);
    h.tables.plus_subscribers.push({ user_id: U, active_until: later, period_start: new Date(bought).toISOString(), product_id: PLUS });
    return h;
  };
  const old = withSub();
  const r = await old.rc({ type: 'EXPIRATION', product_id: PLUS, purchased_at_ms: bought - 30 * 864e5, expiration_at_ms: bought - 864e5 });
  assert.deepEqual([r.status, r.text], [200, 'a newer purchase is on file']);
  assert.equal(old.tables.plus_subscribers[0].active_until, later);
  const current = withSub();
  await current.rc({ type: 'EXPIRATION', product_id: PLUS, purchased_at_ms: bought, expiration_at_ms: Date.now() });
  assert.notEqual(current.tables.plus_subscribers[0].active_until, later);
  // A failed read isn't "nothing on file": RevenueCat tries again.
  const down = load((t, op) => t === 'plus_subscribers' && op === 'select');
  const fail = await quiet(() => down.rc({ type: 'EXPIRATION', product_id: PLUS, purchased_at_ms: bought }));
  assert.equal(fail.status, 500);
});
