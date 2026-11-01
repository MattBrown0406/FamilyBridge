import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { failDb } from './helpers/faildb';
import { loadModule } from './helpers/module';

// A failed lab_partners lookup must ask the lab to retry (503), never answer "bad key" (401), or the result is lost.
type Row = Record<string, any>;
const KEY = 'lab-key-0123456789abcdefghij';

function setup(o: { failLookup?: boolean; active?: boolean } = {}) {
  const tables: Record<string, Row[]> = {
    lab_partners: [{ id: 'lab1', name: 'Lab', slug: 'generic', active: o.active ?? true, key_hash: createHash('sha256').update(KEY).digest('hex') }],
    lab_kits: [{ id: 'k1', family_id: 'f1', member_id: 'm1', lab_id: 'lab1', kit_code: 'KIT-1234', status: 'registered', test_id: null }],
    drug_tests: [], family_members: [], push_tokens: [],
  };
  const d = failDb(tables, (t) => !!o.failLookup && t === 'lab_partners');
  let handler: any;
  const labs = loadModule('supabase/functions/_shared/labs.ts', {});
  loadModule('supabase/functions/lab-results/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => ({ from: d.from }) },
    '../_shared/labs.ts': labs,
    '../_shared/push.ts': { sendPush: async () => ({ sent: 0, failed: 0 }) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
  const call = async () => {
    const r = await handler(new Request('https://x', { method: 'POST', headers: { 'x-lab-key': KEY }, body: JSON.stringify({ kit_code: 'KIT-1234', status: 'collected' }) }));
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
