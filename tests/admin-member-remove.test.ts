import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// Removing a member in the admin portal deletes their row (and with it their money requests): their receipt photos
// go too, before the row, and nobody else's.
type Row = Record<string, any>;
test('admin member.remove: the member\'s receipt photos and own messages are removed before the row is deleted', async () => {
  const tables: Record<string, Row[]> = {
    family_members: [{ id: 'm1', family_id: 'f1', name: 'Mom' }],
    finance_requests: [
      { family_id: 'f1', requester_id: 'm1', receipt_path: 'f1/r1-1.jpg' },
      { family_id: 'f1', requester_id: 'm1', receipt_path: null },
      { family_id: 'f1', requester_id: 'm2', receipt_path: 'f1/r2-1.jpg' },
    ],
  };
  const events: string[] = [];
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let op = 'select';
    const del: string[] = [];
    const rows = () => (tables[t] ?? []).filter((r) => f.every((fn) => fn(r)));
    const q: any = {
      select: () => q, delete: () => ((op = 'delete'), q), insert: async () => ({ error: null }),
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), del.push(`${c}=${v}`), q),
      single: async () => ({ data: rows()[0] ?? null, error: null }),
      maybeSingle: async () => ({ data: t === 'app_admins' ? { user_id: 'a1', email: 'a@x.com' } : rows()[0] ?? null, error: null }),
      then: (res: any) => { if (op === 'delete') events.push(`${t}.delete ${del.join(',')}`); return res({ data: op === 'select' ? rows() : null, error: null }); },
    };
    return q;
  };
  const db = {
    from, auth: { getUser: async () => ({ data: { user: { id: 'a1' } } }) },
    storage: { from: (b: string) => ({ remove: async (p: string[]) => (events.push(`${b}.remove ${p.join(',')}`), { error: null }), list: async () => ({ data: [], error: null }) }) },
  };
  let handler: any;
  const shared = loadModule('supabase/functions/_shared/deleteAccount.ts', { './square.ts': {} });
  loadModule('supabase/functions/admin/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/deleteAccount.ts': shared,
    '../_shared/square.ts': {},
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
  const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ action: 'member.remove', id: 'm1' }) }));
  assert.equal(r.status, 200);
  assert.deepEqual(events, [
    'receipts.remove f1/r1-1.jpg',
    'chat_messages.delete member_id=m1', // their own words leave with them, as in delete_account_membership
    'care_messages.delete sender_member_id=m1',
    'family_members.delete id=m1',
  ]);
});
