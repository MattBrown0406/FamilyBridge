import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// remove_member keeps the row (status as it was, user_id null, left_at set). The admin portal's families list doesn't
// count such rows, and the family page returns leftAt on each member so the portal can mark them.
type Row = Record<string, any>;
const MEMBERS: Row[] = [
  { id: 'm1', family_id: 'f1', name: 'Dad', role: 'parent', relation: 'father', status: 'active', user_id: 'u1', left_at: null, created_at: '2026-01-01' },
  { id: 'm2', family_id: 'f1', name: 'Mom', role: 'parent', relation: 'mother', status: 'active', user_id: null, left_at: '2026-09-02T00:00:00Z', created_at: '2026-01-02' },
  { id: 'm3', family_id: 'f1', name: 'Asking', role: 'sibling', relation: 'aunt', status: 'pending', user_id: 'u3', left_at: null, created_at: '2026-01-03' },
  { id: 'm4', family_id: 'f1', name: 'Withdrawn', role: 'sibling', relation: 'cousin', status: 'pending', user_id: null, left_at: '2026-09-03T00:00:00Z', created_at: '2026-01-04' },
];

function setup() {
  const selects: Record<string, string[]> = {};
  const from = (t: string) => {
    const q: any = {
      select: (cols: string) => ((selects[t] ??= []).push(cols), q),
      eq: () => q, gt: () => q, is: () => q, ilike: () => q, order: () => q, limit: () => q,
      single: async () => ({ data: t === 'families' ? { id: 'f1', name: 'Fam', invite_code: 'X', created_at: '2026-01-01', recovery_start_day: null } : null, error: null }),
      maybeSingle: async () => ({ data: t === 'app_admins' ? { user_id: 'a1', email: 'a@x.com' } : null, error: null }),
      then: (res: any) => {
        const cols = selects[t]?.at(-1) ?? '';
        const pick = (m: Row) => Object.fromEntries(Object.entries(m).filter(([k]) => cols.includes(k)));
        if (t === 'families') return res({ data: [{ id: 'f1', name: 'Fam', created_at: '2026-01-01', family_members: MEMBERS.map((m) => pick({ id: m.id, status: m.status, left_at: m.left_at })), family_links: [], family_subscriptions: [] }], error: null });
        if (t === 'family_members') return res({ data: MEMBERS.map(pick), error: null });
        return res({ data: [], error: null, count: 0 });
      },
    };
    return q;
  };
  const db = { from, rpc: async () => ({ data: false, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'a1' } } }), admin: { getUserById: async () => ({ data: { user: null } }) } } };
  let handler: any;
  loadModule('supabase/functions/admin/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/deleteAccount.ts': { deleteAccount: async () => ({ status: 200, body: {} }), removeFolder: async () => {}, removeOwnReceipts: async () => {} },
    '../_shared/square.ts': {},
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
  const call = async (body: Row) => {
    const e = console.error; console.error = () => {};
    try { return await (await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }))).json(); } finally { console.error = e; }
  };
  return { call };
}

test('admin families: removed members are not counted as members or pending', async () => {
  const [f] = await setup().call({ action: 'families' });
  assert.equal(f.members, 1);
  assert.equal(f.pending, 1);
});

test('admin family: each member carries leftAt (null for current members)', async () => {
  const f = await setup().call({ action: 'family', id: 'f1' });
  assert.deepEqual(f.members.map((m: Row) => [m.id, m.leftAt]), [['m1', null], ['m2', '2026-09-02T00:00:00Z'], ['m3', null], ['m4', '2026-09-03T00:00:00Z']]);
});
