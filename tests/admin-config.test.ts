import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// config.set stores only values the app can read: a bad value is refused with a 400, not stored.
type Row = Record<string, any>;
function setup() {
  const stored: Row[] = [];
  const from = (t: string) => {
    const q: any = {
      select: () => q, eq: () => q,
      maybeSingle: async () => ({ data: t === 'app_admins' ? { user_id: 'a1', email: 'a@x.com' } : null, error: null }),
      upsert: async (row: Row) => (t === 'app_config' && stored.push(row), { error: null }),
      insert: async () => ({ error: null }),
    };
    return q;
  };
  const db = { from, auth: { getUser: async () => ({ data: { user: { id: 'a1' } } }) } };
  let handler: any;
  const mod = loadModule('supabase/functions/admin/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/deleteAccount.ts': { deleteAccount: async () => ({ status: 200, body: {} }), removeFolder: async () => {} },
    '../_shared/square.ts': {},
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
  const set = async (key: string, value: unknown) => {
    const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ action: 'config.set', key, value }) }));
    return r.status;
  };
  return { set, stored, mod };
}

test('admin config.set: crisis_requires_plus takes only a JSON boolean', async () => {
  const h = setup();
  for (const bad of ['true', 1, null, {}, []]) assert.equal(await h.set('crisis_requires_plus', bad), 400, JSON.stringify(bad));
  assert.equal(h.stored.length, 0);
  assert.equal(await h.set('crisis_requires_plus', true), 200);
  assert.equal(await h.set('crisis_requires_plus', false), 200);
  assert.deepEqual(h.stored.map((r) => r.value), [true, false]);
  assert.equal(await h.set('something_else', true), 400, 'unknown keys are still refused');
});

test('admin configValueError: free_ai_limits must be an object of whole numbers 0 to 999999', () => {
  const { configValueError } = setup().mod;
  assert.equal(configValueError('free_ai_limits', { coach: 3, outreach: 0, insights: 999999 }), null);
  assert.equal(configValueError('free_ai_limits', { coach: 3 }), null, 'absent kinds are fine');
  for (const bad of [null, [], 3, '{"coach":3}', { coach: -1 }, { outreach: 1.5 }, { insights: 1_000_000 }, { coach: '3' }]) {
    assert.ok(configValueError('free_ai_limits', bad), JSON.stringify(bad));
  }
  assert.equal(configValueError('other_key', 'anything'), null, 'other keys are not checked');
});
