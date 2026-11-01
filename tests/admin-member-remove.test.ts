import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// Removing a member in the admin portal deletes their row (and with it their money requests): their receipt photos
// go too, before the row, and nobody else's. The row, with their own chat and practice messages, is deleted by
// admin_remove_member, in one transaction under the family's lock (plain deletes could deadlock with an account
// deletion or a rule change in the same family).
type Row = Record<string, any>;
function setup(rpcAnswer: { data: unknown; error: { message: string } | null } = { data: 'removed', error: null }) {
  const tables: Record<string, Row[]> = {
    family_members: [{ id: 'm1', family_id: 'f1', name: 'Mom' }],
    finance_requests: [
      { id: 'r1', family_id: 'f1', requester_id: 'm1', receipt_path: 'f1/r1-1.jpg' },
      { id: 'r3', family_id: 'f1', requester_id: 'm1', receipt_path: null },
      // Saved before the database checked receipt paths: names another request's photo, which isn't Mom's to remove.
      { id: 'r5', family_id: 'f1', requester_id: 'm1', receipt_path: 'f1/r2-1.jpg' },
      { id: 'r2', family_id: 'f1', requester_id: 'm2', receipt_path: 'f1/r2-1.jpg' },
    ],
  };
  const events: string[] = [];
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let op = 'select';
    const del: string[] = [];
    const rows = () => (tables[t] ?? []).filter((r) => f.every((fn) => fn(r)));
    const q: any = {
      select: () => q, delete: () => ((op = 'delete'), q), insert: async () => (events.push(`${t}.insert`), { error: null }),
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), del.push(`${c}=${v}`), q),
      single: async () => ({ data: rows()[0] ?? null, error: null }),
      maybeSingle: async () => ({ data: t === 'app_admins' ? { user_id: 'a1', email: 'a@x.com' } : rows()[0] ?? null, error: null }),
      then: (res: any) => { if (op === 'delete') events.push(`${t}.delete ${del.join(',')}`); return res({ data: op === 'select' ? rows() : null, error: null }); },
    };
    return q;
  };
  const db = {
    from, auth: { getUser: async () => ({ data: { user: { id: 'a1' } } }) },
    rpc: async (name: string, args: Row) => (events.push(`rpc ${name} ${args.p_member}`), rpcAnswer),
    storage: { from: (b: string) => ({ remove: async (p: string[]) => (events.push(`${b}.remove ${p.join(',')}`), { error: null }), list: async () => ({ data: [], error: null }) }) },
  };
  let handler: any;
  const shared = loadModule('supabase/functions/_shared/deleteAccount.ts', { './square.ts': {} });
  loadModule('supabase/functions/admin/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/deleteAccount.ts': shared,
    '../_shared/square.ts': {},
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
  const run = async () => {
    const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ action: 'member.remove', id: 'm1' }) }));
    return { status: r.status, body: await r.json() };
  };
  return { run, events };
}

test('admin member.remove: admin_remove_member deletes the row, then the member\'s own receipt photos go; audited', async () => {
  const h = setup();
  const r = await h.run();
  assert.equal(r.status, 200);
  assert.deepEqual(h.events, [
    'rpc admin_remove_member m1', // their chat and care messages, then the row, under the family's lock
    'receipts.remove f1/r1-1.jpg', // not f1/r2-1.jpg: that's r2's photo, though Mom's r5 names it too
    'admin_audit.insert',
  ]);
  assert.ok(!h.events.some((e) => e.includes('.delete')), 'no plain deletes outside the RPC');
});

test('admin member.remove: the RPC refusing the last active account (someone left meanwhile) answers 409 last_account', async () => {
  const h = setup({ data: null, error: { message: 'last_account' } });
  const r = await h.run();
  assert.deepEqual([r.status, r.body.error], [409, 'last_account']);
  assert.ok(!h.events.includes('admin_audit.insert'), 'nothing audited');
  assert.ok(!h.events.some((e) => e.startsWith('receipts.remove')), 'a member who stays keeps their receipt photos');
});

test('admin member.remove: removed by someone else meanwhile (gone) is ok, with nothing audited', async () => {
  const h = setup({ data: 'gone', error: null });
  const r = await h.run();
  assert.equal(r.status, 200);
  assert.ok(!h.events.some((e) => e.startsWith('receipts.remove')), 'not removed here: nothing of theirs is touched');
  assert.ok(!h.events.includes('admin_audit.insert'));
});
