import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

function deletionHarness(fail?: string, practice = false) {
  let handler!: (req: Request) => Promise<Response>;
  const writes: string[] = [];
  const reads: Record<string, number> = {};
  const client: any = {
    auth: { getUser: async () => ({ data: { user: { id: 'test-user' } } }), admin: {
      deleteUser: async () => { writes.push('auth.delete'); return { error: null }; },
    } },
    from: (table: string) => {
      let operation = 'select';
      let throwing = false;
      const q: any = new Proxy({}, { get: (_, key) => {
        if (key === 'then') return (resolve: any, reject: any) => {
          const name = `${table}.${operation}`;
          if (operation !== 'select') writes.push(name);
          const n = reads[name] = (reads[name] ?? 0) + 1;
          const error = fail === name || fail === `${name}.${n}` ? new Error('database unavailable') : null;
          let data: any[] = [];
          if (table === 'org_staff' && operation === 'select' && practice) data = n === 1
            ? [{ id: 'self', org_id: 'org', role: 'owner', organizations: { is_crisis_line: false } }]
            : [{ id: 'successor', role: 'staff', status: 'active' }];
          if (table === 'family_members' && operation === 'select' && !practice) data = n === 1
            ? [{ id: 'self', family_id: 'family' }] : [{ id: 'other' }];
          return (throwing && error ? Promise.reject(error) : Promise.resolve({ data: error ? null : data, error })).then(resolve, reject);
        };
        return (..._args: any[]) => {
          if (['delete', 'update', 'select'].includes(String(key))) operation = String(key);
          if (key === 'throwOnError') throwing = true;
          return q;
        };
      } });
      return q;
    },
    rpc: () => {
      writes.push('promote');
      const result = { error: fail === 'promote' ? new Error('cannot promote') : null };
      return { then: (r: any) => Promise.resolve(result).then(r), throwOnError: () => result.error ? Promise.reject(result.error) : Promise.resolve(result) };
    },
    storage: { from: () => ({ list: async () => ({ data: [], error: null }), remove: async () => ({ error: null }) }) },
  };
  loadModule('supabase/functions/delete-account/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => client },
    '../_shared/square.ts': { cancelSquareSubscription: async () => { writes.push('billing.cancel'); } },
  }, { Deno: { serve: (fn: typeof handler) => { handler = fn; }, env: { get: () => 'test-only' } } });
  return { writes, run: () => handler(new Request('https://test.invalid/delete-account', { method: 'POST', body: JSON.stringify({ confirm: 'DELETE' }) })) };
}

for (const failing of ['org_staff.select', 'family_members.select.1', 'family_members.select.2']) {
  test(`second audit deletion: ${failing} failure must not be treated as an empty household`, async () => {
    const h = deletionHarness(failing);
    const response = await h.run();
    assert.equal(response.status, 500);
    assert.deepEqual(h.writes, []);
  });
}
for (const failing of ['chat_messages.delete', 'care_messages.delete', 'push_tokens.delete']) {
  test(`second audit deletion: ${failing} failure stops before deleting Auth identity`, async () => {
    const h = deletionHarness(failing);
    const response = await h.run();
    assert.equal(response.status, 500);
    assert.ok(!h.writes.includes('auth.delete'));
  });
}
for (const failing of ['org_staff.select.2', 'promote', 'org_staff.delete']) {
  test(`second audit deletion: ${failing} failure preserves owner identity`, async () => {
    const h = deletionHarness(failing, true);
    const response = await h.run();
    assert.equal(response.status, 500);
    assert.ok(!h.writes.includes('auth.delete'));
    assert.ok(!h.writes.includes('organizations.delete'));
    if (failing === 'promote') assert.ok(!h.writes.includes('org_staff.delete'));
  });
}
test('second audit deletion: successful member deletion still completes', async () => {
  const h = deletionHarness();
  const response = await h.run();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).deleted, true);
  assert.equal(h.writes.at(-1), 'auth.delete');
});
