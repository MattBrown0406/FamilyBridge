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
  // The admin function's own wording ships with the PR 14 server changes, not with this client build.
  for (const lng of ['en', 'es']) {
    assert.equal(typeof JSON.parse(readFileSync(`src/locales/${lng}/account.json`, 'utf8')).delete.checkoutFinishing, 'string');
    assert.equal(typeof JSON.parse(readFileSync(`src/locales/${lng}/admin.json`, 'utf8')).errors.checkoutFinishing, 'string');
  }
});
