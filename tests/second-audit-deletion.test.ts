import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

function deletionHarness(fail?: string, practice = false) {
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
    rpc: (name: string) => {
      const op = name === 'delete_account_membership' ? 'membership' : 'promote';
      writes.push(op);
      const result = { data: op === 'membership' ? 'member' : null, error: fail === op ? new Error(`cannot ${op}`) : null };
      return { then: (r: any) => Promise.resolve(result).then(r), throwOnError: () => result.error ? Promise.reject(result.error) : Promise.resolve(result) };
    },
    storage: { from: () => ({ list: async () => ({ data: [], error: null }), remove: async () => ({ error: null }) }) },
  };
  // The routine shared by the app's "Delete account" and the admin portal.
  const mod = loadModule('supabase/functions/_shared/deleteAccount.ts', {
    './square.ts': { cancelSquareSubscription: async () => { writes.push('billing.cancel'); } },
  });
  return { writes, run: async () => {
    const r = await mod.deleteAccount(client, 'test-user');
    return new Response(JSON.stringify(r.body), { status: r.status });
  } };
}

// (Whether the family goes on is decided by delete_account_membership under its lock, not by a read here.)
for (const failing of ['org_staff.select', 'family_members.select.1']) {
  test(`second audit deletion: ${failing} failure must not be treated as an empty household`, async () => {
    const h = deletionHarness(failing);
    const response = await h.run();
    assert.equal(response.status, 500);
    assert.deepEqual(h.writes, []);
  });
}
for (const failing of ['membership', 'push_tokens.delete']) {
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
