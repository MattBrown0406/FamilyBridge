import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// A member who deletes their account leaves a family that goes on: their own requests go with their member row, so
// their receipt photos are removed too (the others could still open them). Nobody else's are touched, and a failed
// cleanup doesn't stop the deletion.
type Row = Record<string, any>;
function harness(o: { readFails?: boolean; removeFails?: boolean; alone?: boolean } = {}) {
  const tables: Record<string, Row[]> = {
    org_staff: [],
    family_members: [
      { id: 'me', family_id: 'f1', user_id: 'uid', status: 'active' },
      ...(o.alone ? [] : [{ id: 'other', family_id: 'f1', user_id: 'u2', status: 'active' }]),
    ],
    finance_requests: [
      { id: 'r1', family_id: 'f1', requester_id: 'me', receipt_path: 'f1/r1-1.jpg' },
      { id: 'r2', family_id: 'f1', requester_id: 'me', receipt_path: null },
      { id: 'r3', family_id: 'f1', requester_id: 'me', receipt_path: 'file:///local/r3.jpg' }, // kept on the phone only
      { id: 'r4', family_id: 'f1', requester_id: 'me', receipt_path: 'f1/r4-1.jpg' },
      { id: 'r5', family_id: 'f1', requester_id: 'me', receipt_path: 'f1/r9-1.jpg' }, // saved before the check: r9's photo
      { id: 'r6', family_id: 'f1', requester_id: 'me', receipt_path: 'f1/r6-1.jpg/../r9-1.jpg' },
      { id: 'r9', family_id: 'f1', requester_id: 'other', receipt_path: 'f1/r9-1.jpg' },
    ],
  };
  const removed: string[][] = [];
  const events: string[] = [];
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let op = 'select';
    const q: any = {
      select: () => q, order: () => q, update: () => ((op = 'update'), q), delete: () => ((op = 'delete'), q), throwOnError: () => q,
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
      neq: (c: string, v: unknown) => (f.push((r) => r[c] !== v), q),
      not: (c: string, _is: string, v: unknown) => (f.push((r) => r[c] !== v && !(v === null && r[c] == null)), q),
      then: (res: any, rej: any) => {
        if (op !== 'select') events.push(`${t}.${op}`);
        if (t === 'finance_requests' && o.readFails) return Promise.resolve({ data: null, error: new Error('read failed') }).then(res, rej);
        return Promise.resolve({ data: op === 'select' ? (tables[t] ?? []).filter((r) => f.every((fn) => fn(r))) : null, error: null }).then(res, rej);
      },
    };
    return q;
  };
  const client: any = {
    from,
    rpc: (name: string) => {
      events.push(name);
      const result = { data: o.alone ? 'family' : 'member', error: null };
      return { then: (r: any) => Promise.resolve(result).then(r), throwOnError: () => Promise.resolve(result) };
    },
    storage: { from: (bucket: string) => ({
      list: async () => ({ data: [], error: null }),
      remove: async (paths: string[]) => (removed.push(paths.map((p) => `${bucket}:${p}`)), events.push('storage.remove'), { error: o.removeFails ? new Error('storage down') : null }),
    }) },
    auth: { admin: { deleteUser: async () => (events.push('auth.delete'), { error: null }) } },
  };
  const mod = loadModule('supabase/functions/_shared/deleteAccount.ts', { './square.ts': {} });
  const run = async () => {
    const e = console.error; console.error = () => {};
    try { return await mod.deleteAccount(client, 'uid'); } finally { console.error = e; }
  };
  return { run, removed, events };
}

test('delete account: a leaving member\'s own receipt photos are removed before they leave; no one else\'s (not even one their own request names)', async () => {
  const h = harness();
  const r = await h.run();
  assert.equal(r.status, 200);
  assert.deepEqual(h.removed, [['receipts:f1/r1-1.jpg', 'receipts:f1/r4-1.jpg']]);
  assert.ok(h.events.indexOf('storage.remove') < h.events.indexOf('delete_account_membership'), 'removed before the member row goes');
  assert.ok(h.events.includes('auth.delete'));
});

for (const fail of ['readFails', 'removeFails'] as const) {
  test(`delete account: a receipt cleanup failure (${fail}) is logged and the deletion goes on`, async () => {
    const h = harness({ [fail]: true });
    const r = await h.run();
    assert.equal(r.status, 200);
    assert.equal(r.body.deleted, true);
    assert.ok(h.events.includes('delete_account_membership') && h.events.includes('auth.delete'));
  });
}
