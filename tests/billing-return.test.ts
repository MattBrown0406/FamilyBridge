import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// Round-5 audit: after paying, the practice owner must never be told "That didn't go through" while the charge went
// through and the webhook will finish the checkout, or they pay twice.
type Row = Record<string, any>;

function clientLib(invoke: () => Promise<{ data: unknown; error: unknown }>) {
  return loadModule('src/lib/practiceBilling.ts', { '@/lib/supabase': { supabase: { functions: { invoke } } } });
}
const http = (status: number, body: Row) => ({ data: null, error: { context: new Response(JSON.stringify(body), { status }) } });

test('return page: a server error is retried and ends as "still processing", never as a failure', async () => {
  let n = 0;
  const lib = clientLib(async () => (n++, http(502, { error: 'Something went wrong. Please try again.' })));
  const r = await lib.finishCheckout('ck', { waitMs: 0 });
  assert.equal(n, 6, 'every attempt made');
  assert.deepEqual([r.ok, r.pending], [false, true]);

  // An error, then the webhook finished it: the plan shows.
  let m = 0;
  const lib2 = clientLib(async () => (m++ === 0 ? http(502, {}) : { data: { ok: true, plan: 'solo', period: 'monthly', until: '2026-12-01', renews: true }, error: null }));
  assert.equal((await lib2.finishCheckout('ck', { waitMs: 0 })).ok, true);

  // A definite failure is final at once.
  let k = 0;
  const lib3 = clientLib(async () => (k++, { data: { ok: false, error: 'Checkout not found.' }, error: null }));
  const r3 = await lib3.finishCheckout('ck', { waitMs: 0 });
  assert.deepEqual([k, r3.ok, !!r3.pending], [1, false, false]);

  // Cancelled (the page closed): no answer.
  assert.equal(await lib.finishCheckout('ck', { waitMs: 0, cancelled: () => true }), null);
});

test('return page uses the retrying check (no catch that turns an error into a failure)', () => {
  const path = 'app/billing-complete.tsx';
  const src = process.env.AUDIT_BASELINE ? execFileSync('git', ['show', `${process.env.AUDIT_BASELINE}:${path}`], { encoding: 'utf8' }) : readFileSync(path, 'utf8');
  assert.match(src, /finishCheckout\(checkout/);
  assert.doesNotMatch(src, /catch\(\(\): FinalizeResult => \(\{ ok: false, error: '' \}\)\)/);
});

function practiceBilling(shared: Row, tables: Record<string, Row[]> = {}) {
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    const q: any = {
      select: () => q, eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
      maybeSingle: () => q, single: () => q,
      then: (res: any) => res({ data: (tables[t] ?? []).find((r) => f.every((fn) => fn(r))) ?? null, error: null }),
    };
    return q;
  };
  const db = { from, auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'o@x.test' } } }) } };
  let handler: any;
  loadModule('supabase/functions/practice-billing/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/square.ts': { SquareError: class extends Error {}, squareConfigured: () => true, isPlan: () => true, isPeriod: () => true, ...shared },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
  return async (body: Row) => {
    const e = console.error;
    console.error = () => {};
    try {
      const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }));
      return { status: r.status, body: await r.json() };
    } finally {
      console.error = e;
    }
  };
}

test('practice-billing finalize: a failure after payment answers "still processing" (200), not a 502', async () => {
  const call = practiceBilling({ finalizeCheckout: async () => { throw new Error('practice_billing upsert failed'); } });
  const r = await call({ action: 'finalize', checkoutId: '11111111-1111-1111-1111-111111111111' });
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.ok, r.body.pending], [false, true]);
});

test('practice-billing checkout: no new checkout while an earlier paid one is still being finished', async () => {
  let created = 0;
  const tables = {
    org_staff: [{ org_id: 'o1', user_id: 'u1', role: 'owner', status: 'active' }],
    organizations: [{ id: 'o1', name: 'P', plan: 'solo', plan_until: new Date(Date.now() + 30 * 864e5).toISOString(), billing_period: 'monthly' }],
    practice_billing: [{ org_id: 'o1', source: 'square', status: 'past_due', plan: 'solo', period: 'monthly' }],
  };
  const call = (unfinished: boolean) => practiceBilling({ unfinishedCheckout: async () => unfinished, createCheckout: async () => (created++, { id: 'c', url: 'https://square.link/x' }) }, tables);
  const r = await call(true)({ action: 'checkout', orgId: 'o1', plan: 'solo', period: 'monthly' });
  assert.deepEqual([r.status, r.body.error, created], [409, 'checkout_finishing', 0]);
  const ok = await call(false)({ action: 'checkout', orgId: 'o1', plan: 'solo', period: 'monthly' });
  assert.deepEqual([ok.status, created], [200, 1]);
});

test('starting a checkout while the last payment is still being set up says so in both languages', () => {
  const page = readFileSync('app/pro/billing.tsx', 'utf8');
  assert.match(page, /code === 'checkout_finishing' \? t\('billing\.finishing'\)/);
  for (const lng of ['en', 'es']) {
    const pro = JSON.parse(readFileSync(`src/locales/${lng}/pro.json`, 'utf8'));
    assert.equal(typeof pro.billing.finishing, 'string', `${lng} billing.finishing`);
  }
});

test('deleting a practice or account while a payment is being set up says so in both languages', () => {
  assert.match(readFileSync('src/components/AccountSection.tsx', 'utf8'), /f\.error === 'checkout_finishing' \? t\('delete\.checkoutFinishing'\)/);
  const admin = readFileSync('src/lib/adminApi.ts', 'utf8');
  assert.match(admin, /\[\/still being set up\/i, 'admin:errors\.checkoutFinishing'\]/);
  assert.match(admin, /\[\/\^checkout_finishing\$\/, 'account:delete\.checkoutFinishing'\]/);
  assert.match(readFileSync('supabase/functions/admin/index.ts', 'utf8'), /still being set up/);
  for (const lng of ['en', 'es']) {
    assert.equal(typeof JSON.parse(readFileSync(`src/locales/${lng}/account.json`, 'utf8')).delete.checkoutFinishing, 'string');
    assert.equal(typeof JSON.parse(readFileSync(`src/locales/${lng}/admin.json`, 'utf8')).errors.checkoutFinishing, 'string');
  }
});

test('practice-billing: the production web host is an allowed return address; a look-alike is not', async () => {
  const used: string[] = [];
  const tables = {
    org_staff: [{ org_id: 'o1', user_id: 'u1', role: 'owner', status: 'active' }],
    organizations: [{ id: 'o1', name: 'P', plan: 'solo', plan_until: new Date(Date.now() - 864e5).toISOString(), billing_period: 'monthly' }],
    practice_billing: [],
  };
  const call = practiceBilling({ unfinishedCheckout: async () => false, createCheckout: async (_db: unknown, o: Row) => (used.push(o.returnUrl), { id: 'c', url: 'https://square.link/x' }) }, tables);
  for (const returnUrl of ['https://familybridge-app.vercel.app/pro/billing', 'https://familybridge-app.vercel.app.evil.com/x', 'https://evil-familybridge-app.vercel.app/x']) {
    assert.equal((await call({ action: 'checkout', orgId: 'o1', plan: 'solo', period: 'monthly', returnUrl })).status, 200);
  }
  assert.equal(used[0], 'https://familybridge-app.vercel.app/pro/billing');
  assert.equal(used[1], 'x', 'not the look-alike (the test environment has every setting as x, so the default is x)');
  assert.equal(used[2], 'x');
});
