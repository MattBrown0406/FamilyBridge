import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// A failed practice_billing read must not skip the apple_active / already_on_plan guards and start a Square checkout.
type Row = Record<string, any>;
const DAY = 86400_000;

function setup(billFails: boolean) {
  const checkouts: Row[] = [];
  const tables: Record<string, Row | null> = {
    org_staff: { role: 'owner', status: 'active' },
    organizations: { id: 'o1', name: 'P', plan: 'practice', plan_until: new Date(Date.now() + 30 * DAY).toISOString(), billing_period: 'month' },
    practice_billing: { source: 'apple', status: 'active', plan: 'practice', period: 'month', note: null },
  };
  const from = (t: string) => {
    const res = () => (t === 'practice_billing' && billFails ? { data: null, error: { message: 'timeout' } } : { data: tables[t] ?? null, error: null });
    const q: any = { select: () => q, eq: () => q, maybeSingle: async () => res(), single: async () => res() };
    return q;
  };
  const db = { from, auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'o@example.com' } } }) } };
  let handler: any;
  loadModule('supabase/functions/practice-billing/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/square.ts': {
      cancelSquareSubscription: async () => true,
      createCheckout: async (_db: unknown, o: Row) => (checkouts.push(o), { url: 'https://square.example/pay' }),
      finalizeCheckout: async () => ({ ok: true }),
      isPeriod: () => true,
      isPlan: () => true,
      SquareError: class extends Error {},
      squareConfigured: () => true,
      unfinishedCheckout: async () => false,
    },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const call = async () => {
    const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ action: 'checkout', orgId: 'o1', plan: 'practice', period: 'month' }) }));
    return { status: r.status, body: await r.json() };
  };
  return { call, checkouts };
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
