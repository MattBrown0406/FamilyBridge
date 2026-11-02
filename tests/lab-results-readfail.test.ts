import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { failDb } from './helpers/faildb';
import { loadModule } from './helpers/module';

// A failed lab_partners lookup must ask the lab to retry (503), never answer "bad key" (401), or the result is lost.
type Row = Record<string, any>;
const KEY = 'lab-key-0123456789abcdefghij';

function setup(o: { failLookup?: boolean; active?: boolean; fail?: (t: string, op: string, n: number) => boolean | string; testId?: string | null } = {}) {
  const tables: Record<string, Row[]> = {
    lab_partners: [{ id: 'lab1', name: 'Lab', slug: 'generic', active: o.active ?? true, key_hash: createHash('sha256').update(KEY).digest('hex') }],
    lab_kits: [{ id: 'k1', family_id: 'f1', member_id: 'm1', lab_id: 'lab1', kit_code: 'KIT-1234', status: 'registered', test_id: o.testId ?? null }],
    drug_tests: o.testId ? [{ id: o.testId, lab_id: 'lab1', external_ref: 'KIT-1234', family_id: 'f1', member_id: 'm1', result: 'negative' }] : [], family_members: [{ id: 'm1', family_id: 'f1', user_id: null, name: 'Sam', status: 'active', left_at: null }], push_tokens: [],
  };
  const d = failDb(tables, (t, op, n) => (o.failLookup && t === 'lab_partners') || (o.fail?.(t, op, n) ?? false));
  let handler: any;
  const labs = loadModule('supabase/functions/_shared/labs.ts', {});
  loadModule('supabase/functions/lab-results/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => ({ from: d.from }) },
    '../_shared/labs.ts': labs,
    '../_shared/push.ts': { sendPush: async () => ({ sent: 0, failed: 0 }) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
  const call = async (payload: Row = { kit_code: 'KIT-1234', status: 'collected' }) => {
    const r = await handler(new Request('https://x', { method: 'POST', headers: { 'x-lab-key': KEY }, body: JSON.stringify(payload) }));
    return { status: r.status, body: await r.json() };
  };
  return { call, tables };
}

test('lab-results: a failed lab_partners read answers 503 (retry), not 401', async () => {
  const h = setup({ failLookup: true });
  const r = await h.call();
  assert.equal(r.status, 503);
  assert.match(r.body.error, /retry/);
});

test('lab-results: an inactive lab key still answers 401', async () => {
  const h = setup({ active: false });
  assert.equal((await h.call()).status, 401);
});

const RESULT = { kit_code: 'KIT-1234', status: 'resulted', result: 'positive' };
const TEMP = 'temporary error, please retry';

test('lab-results: a transient failure saving a new result says "temporary error, please retry"', async () => {
  const h = setup({ fail: (t, op) => t === 'drug_tests' && op === 'insert' });
  const r = await h.call(RESULT);
  assert.equal(r.status, 207);
  assert.equal(r.body.results[0].error, TEMP);
});

test('lab-results: a transient failure saving a correction says "temporary error, please retry"', async () => {
  const h = setup({ testId: 't1', fail: (t, op) => t === 'drug_tests' && op === 'update' });
  const r = await h.call(RESULT);
  assert.equal(r.body.results[0].error, TEMP);
});

test('lab-results: a saved-but-unlinked result whose lookup fails says "temporary error, please retry"', async () => {
  const h = setup({ fail: (t, op) => (t === 'drug_tests' && op === 'insert' ? '23505' : t === 'drug_tests' && op === 'select') });
  const r = await h.call(RESULT);
  assert.equal(r.body.results[0].error, TEMP);
});

test('lab-results: data the database can never accept gets a clear permanent message', async () => {
  for (const code of ['22007', '22P02', '23514']) {
    const h = setup({ fail: (t, op) => (t === 'drug_tests' && op === 'insert' ? code : false) });
    const r = await h.call(RESULT);
    assert.match(r.body.results[0].error, /^invalid result data/, code);
  }
});

test("lab-results: a result under this kit code that belongs to another kit is a permanent refusal", async () => {
  const h = setup({ fail: (t, op) => (t === 'drug_tests' && op === 'insert' ? '23505' : false) });
  h.tables.drug_tests.push({ id: 'other', lab_id: 'lab1', external_ref: 'KIT-1234', family_id: 'f-other', member_id: 'm-other' });
  const r = await h.call(RESULT);
  assert.equal(r.body.results[0].error, 'a result with this kit code belongs to another kit');
});

test('lab-results: a null entry in a batch is that entry\'s error, and the valid kit is still saved', async () => {
  const h = setup();
  const r = await h.call({ results: [{ kit_code: 'KIT-1234', status: 'resulted', result: 'negative' }, null] });
  assert.equal(r.status, 207);
  assert.deepEqual(r.body.results.map((x: Row) => [x.ok, x.error ?? null]), [[true, null], [false, 'invalid entry']]);
  assert.equal(h.tables.drug_tests.length, 1);
});

test('lab-results: a null analyte refuses that kit only, without saving a result for it', async () => {
  const h = setup();
  const r = await h.call({ results: [{ kit_code: 'KIT-1234', status: 'resulted', analytes: [null, { name: 'THC', result: 'positive' }] }] });
  assert.equal(r.status, 207);
  assert.equal(r.body.results[0].kit_code, 'KIT-1234');
  assert.match(r.body.results[0].error, /^invalid entry/);
  assert.equal(h.tables.drug_tests.length, 0);
});

test('lab-results: a body that is not a JSON object is never answered with a 5xx', async () => {
  const h = setup();
  for (const body of [null, 5, 'x']) {
    const r = await h.call(body as any);
    assert.ok([400, 207].includes(r.status), `${JSON.stringify(body)} -> ${r.status}`);
  }
});

test('lab adapters: every entry is read without throwing', () => {
  const labs = loadModule('supabase/functions/_shared/labs.ts', {}) as any;
  for (const p of [{ results: [null] }, { results: [5, 'x', []] }, { kit_code: 'K', analytes: [null] }, { kit_code: 'K', analytes: ['THC'] }]) {
    const out = labs.parseLabPayload('generic', p);
    assert.ok(out.every((r: Row) => r.invalid), JSON.stringify(p));
  }
});

test('lab-results: a failed check of whether a saved result is linked says "temporary error, please retry"', async () => {
  const h = setup({ fail: (t, op, n) => (t === 'drug_tests' && op === 'insert' ? '23505' : t === 'lab_kits' && op === 'select' && n === 2) });
  h.tables.drug_tests.push({ id: 'saved', lab_id: 'lab1', external_ref: 'KIT-1234', family_id: 'f1', member_id: 'm1' });
  const r = await h.call(RESULT);
  assert.equal(r.body.results[0].error, TEMP);
  assert.equal(h.tables.lab_kits[0].test_id, null);
});

// Round 62: the read of the tested person (whether they left) failing is a temporary error, never a save.
test('lab-results: a failed read of the tested person says "temporary error, please retry" and saves nothing', async () => {
  const h = setup({ fail: (t, op) => t === 'family_members' && op === 'select' });
  const r = await h.call({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative' });
  assert.equal(r.status, 207);
  assert.deepEqual(r.body.results, [{ kit_code: 'KIT-1234', ok: false, error: 'temporary error, please retry' }]);
  assert.deepEqual(h.tables.drug_tests, []);
});

// Round 73: who to tell is read before the kit is linked. A failed read of the family's members or push tokens asks
// the lab to resend and leaves the kit unlinked; the resend links the saved result (found again by its kit code) and
// tells the family exactly once.
for (const [what, failing] of [['members', ['family_members', 2]], ['push tokens', ['push_tokens', 1]]] as const) {
  test(`lab-results: a failed ${what} read leaves the kit unlinked; the resend tells the family exactly once`, async () => {
    const tables: Record<string, Row[]> = {
      lab_partners: [{ id: 'lab1', name: 'Lab', slug: 'generic', active: true, key_hash: createHash('sha256').update(KEY).digest('hex') }],
      lab_kits: [{ id: 'k1', family_id: 'f1', member_id: 'm1', lab_id: 'lab1', kit_code: 'KIT-1234', status: 'registered', test_id: null }],
      drug_tests: [],
      family_members: [{ id: 'm1', family_id: 'f1', user_id: 'u1', name: 'Sam', role: 'parent', status: 'active', left_at: null }],
      push_tokens: [{ user_id: 'u1', token: 'ExponentPushToken[a]', locale: 'en' }],
    };
    // The saved result's unique kit code: a second insert is refused (23505), as in the database.
    const d = failDb(tables, (t, op, n) => (t === failing[0] && op === 'select' && n === failing[1]) || (t === 'drug_tests' && op === 'insert' && n > 1 ? '23505' : false));
    let handler: any;
    const pushed: Row[] = [];
    const labs = loadModule('supabase/functions/_shared/labs.ts', {});
    loadModule('supabase/functions/lab-results/index.ts', {
      'npm:@supabase/supabase-js@2': { createClient: () => ({ from: d.from }) },
      '../_shared/labs.ts': labs,
      '../_shared/push.ts': { sendPush: async (_a: unknown, m: Row[]) => (pushed.push(...m), { sent: m.length, failed: 0 }) },
    }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
    const call = async () => {
      const r = await handler(new Request('https://x', { method: 'POST', headers: { 'x-lab-key': KEY }, body: JSON.stringify(RESULT) }));
      return { status: r.status, body: await r.json() };
    };
    const r1 = await call();
    assert.deepEqual([r1.status, r1.body.results[0].error], [207, TEMP]);
    assert.equal(tables.lab_kits[0].test_id, null, 'left unlinked for the resend');
    assert.equal(pushed.length, 0);
    const r2 = await call();
    assert.deepEqual([r2.status, r2.body.results[0].ok], [200, true]);
    assert.equal(tables.drug_tests.length, 1, 'the saved result is reused');
    assert.equal(tables.lab_kits[0].test_id, tables.drug_tests[0].id);
    assert.equal(pushed.length, 1);
    assert.equal(pushed[0].title, 'Lab result ready');
    // A third send (a repeat) is a correction: nobody is told again.
    await call();
    assert.equal(pushed.length, 1);
  });
}
