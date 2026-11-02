// deleteAccount says what it had already done when it fails partway (for the admin portal's audit), without
// putting it in the answer the app gets.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;

test('deleteAccount: a failure after rows were removed reports what was done, outside the body', async () => {
  const tables: Record<string, Row[]> = {
    org_staff: [],
    family_members: [{ id: 'm1', family_id: 'f1', user_id: 'u1', status: 'active' }, { id: 'm2', family_id: 'f1', user_id: 'u2', status: 'active' }],
    finance_requests: [], push_tokens: [{ user_id: 'u1' }],
  };
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let op = 'select';
    const run = () => {
      const match = (tables[t] ?? []).filter((r) => f.every((fn) => fn(r)));
      if (op === 'delete') { tables[t] = (tables[t] ?? []).filter((r) => !match.includes(r)); return { data: null, error: null }; }
      return { data: match, error: null };
    };
    const q: any = {
      select: () => q, order: () => q,
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q), neq: (c: string, v: unknown) => (f.push((r) => r[c] !== v), q),
      not: (c: string, _o: string, v: unknown) => (f.push((r) => (r[c] ?? null) !== v), q),
      delete: () => ((op = 'delete'), q), throwOnError: () => q,
      then: (res: any) => res(run()),
    };
    return q;
  };
  const admin = {
    from,
    rpc: () => ({ throwOnError: async () => ({ data: 'member', error: null }) }),
    storage: { from: () => ({ list: async () => ({ data: [], error: null }), remove: async () => ({ error: null }) }) },
    auth: { admin: { deleteUser: async () => ({ error: { message: 'auth unavailable' } }) } },
  };
  const square = { addNote: () => (l: string[]) => l, editNote: async () => {}, OWNER_LEFT_NOTE: 'x', cancelSquareSubscription: async () => {}, closeOpenCheckouts: async () => {}, paidOpenCheckout: async () => false, settlePaidCheckouts: async () => true, unfinishedCheckout: async () => false };
  const { deleteAccount } = loadModule('supabase/functions/_shared/deleteAccount.ts', { './square.ts': square }, { console: { ...console, error: () => {} } });
  const r = await deleteAccount(admin, 'u1');
  assert.equal(r.status, 500);
  assert.deepEqual(r.body, { error: 'auth unavailable' }, 'the app gets only the error');
  assert.equal(r.done.members, 1);
  assert.equal(r.done.push_tokens_removed, true);
  assert.deepEqual([r.done.practices, r.done.billing_started, r.done.handed_on], [0, [], []]);
});
