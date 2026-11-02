import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// A failed practice_billing read must not skip the apple_active / already_on_plan guards and start a Square checkout.
type Row = Record<string, any>;
const DAY = 86400_000;

class BillingChangedError extends Error {}

function setup(billFails: boolean, cancel: (...a: unknown[]) => Promise<boolean> = async () => true, failing: string[] = []) {
  const checkouts: Row[] = [];
  const tables: Record<string, Row | null> = {
    org_staff: { role: 'owner', status: 'active' },
    organizations: { id: 'o1', name: 'P', plan: 'practice', plan_until: new Date(Date.now() + 30 * DAY).toISOString(), billing_period: 'month' },
    practice_billing: { source: 'apple', status: 'active', plan: 'practice', period: 'month', note: null },
  };
  const from = (t: string) => {
    const res = () => ((t === 'practice_billing' && billFails) || failing.includes(t) ? { data: null, error: { message: 'timeout' } } : { data: tables[t] ?? null, error: null });
    const q: any = { select: () => q, eq: () => q, maybeSingle: async () => res(), single: async () => res() };
    return q;
  };
  const db = { from, auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'o@example.com' } } }) } };
  let handler: any;
  loadModule('supabase/functions/practice-billing/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/square.ts': {
      BillingChangedError,
      cancelSquareSubscription: cancel,
      createCheckout: async (_db: unknown, o: Row) => (checkouts.push(o), { url: 'https://square.example/pay' }),
      finalizeCheckout: async () => ({ ok: true }),
      isPeriod: () => true,
      isPlan: () => true,
      SquareError: class extends Error {},
      squareConfigured: () => true,
      unfinishedCheckout: async () => false,
    },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const call = async (body: Row = { action: 'checkout', orgId: 'o1', plan: 'practice', period: 'month' }) => {
    const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }));
    return { status: r.status, body: await r.json() };
  };
  return { call, checkouts, tables };
}

test('practice checkout: a failed practice_billing read answers 502 and starts no Square checkout', async () => {
  const h = setup(true);
  const r = await h.call();
  assert.equal(r.status, 502);
  assert.equal(h.checkouts.length, 0);
});

test('practice checkout: an active App Store plan still answers apple_active', async () => {
  const h = setup(false);
  const r = await h.call();
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'apple_active');
  assert.equal(h.checkouts.length, 0);
});

test('practice cancel: the owner\'s Cancel leaves a newer plan alone and answers billing_changed when billing moved meanwhile', async () => {
  const seen: unknown[][] = [];
  const h = setup(false, async (...a) => { seen.push(a); throw new BillingChangedError(); });
  const r = await h.call({ action: 'cancel', orgId: 'o1' });
  assert.deepEqual([r.status, r.body.error], [409, 'billing_changed']);
  assert.deepEqual(seen[0]?.slice(1), ['o1', { followNewer: false }]);
});

for (const t of ['org_staff', 'organizations']) {
  test(`practice billing: a failed ${t} read answers 502 "try again", not "only the owner" or "not found"`, async () => {
    const h = setup(false, async () => true, [t]);
    const r = await h.call({ action: 'status', orgId: 'o1' });
    assert.equal(r.status, 502, JSON.stringify(r.body));
    assert.equal(h.checkouts.length, 0);
  });
}

test('practice billing: a practice that really isn\'t there still answers 404', async () => {
  const h = setup(false);
  h.tables.organizations = null;
  assert.equal((await h.call({ action: 'status', orgId: 'o1' })).status, 404);
});

// Round 65: only a live App Store plan holds a Square checkout; a canceled one doesn't, unless it still holds a
// Square subscription.
test('practice checkout: a canceled App Store plan no longer answers apple_active; one still holding a Square subscription does', async () => {
  for (const status of ['active', 'canceling', 'past_due']) {
    const h = setup(false);
    h.tables.practice_billing = { source: 'apple', status, plan: 'practice', period: 'month', note: null, square_subscription_id: null };
    assert.deepEqual([(await h.call()).body.error, h.checkouts.length], ['apple_active', 0], status);
  }
  const canceled = setup(false);
  canceled.tables.practice_billing = { source: 'apple', status: 'canceled', plan: 'practice', period: 'month', note: null, square_subscription_id: null };
  const r = await canceled.call();
  assert.deepEqual([r.status, r.body], [200, { url: 'https://square.example/pay' }]);
  assert.equal(canceled.checkouts.length, 1);
  const leftover = setup(false);
  leftover.tables.practice_billing = { source: 'apple', status: 'canceled', plan: 'practice', period: 'month', note: null, square_subscription_id: 'SQ1' };
  assert.deepEqual([(await leftover.call()).body.error, leftover.checkouts.length], ['apple_active', 0]);
  // The status the app shows says the same, so its Apple notice matches the checkout's answer.
  assert.equal((await canceled.call({ action: 'status', orgId: 'o1' })).body.appleActive, false);
  assert.equal((await leftover.call({ action: 'status', orgId: 'o1' })).body.appleActive, true);
  assert.equal((await setup(false).call({ action: 'status', orgId: 'o1' })).body.appleActive, true);
});
