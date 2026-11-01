import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// The admin portal's staff.remove keeps deleteAccount's safeguards: the last active member can't be removed, and the
// last active owner hands the practice on to the next active member (with "confirm who pays" for an admin).
type Row = Record<string, any>;
const OWNER_LEFT = 'The owner who set up billing deleted their account — confirm who pays.';

function setup(staff: Row[], billing: Row | null = { org_id: 'o1', note: null }) {
  const tables: Record<string, Row[]> = { org_staff: staff.map((s) => ({ org_id: 'o1', ...s })), practice_billing: billing ? [billing] : [], admin_audit: [] };
  const rpcs: Row[] = [];
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let op = 'select', val: Row = {}, one = false, thr = false;
    const run = () => {
      const rows = (tables[t] ??= []);
      const match = rows.filter((r) => f.every((fn) => fn(r)));
      if (op === 'update') { match.forEach((r) => Object.assign(r, val)); return { data: match, error: null }; }
      if (op === 'delete') { tables[t] = rows.filter((r) => !match.includes(r)); return { data: null, error: null }; }
      if (op === 'insert') { rows.push(val); return { data: null, error: null }; }
      if (t === 'app_admins') return { data: { user_id: 'a1', email: 'a@x.com' }, error: null };
      return { data: one ? match[0] ?? null : match, error: null };
    };
    const q: any = {
      select: () => q, order: () => q,
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
      neq: (c: string, v: unknown) => (f.push((r) => r[c] !== v), q),
      is: (c: string, v: unknown) => (f.push((r) => (r[c] ?? null) === v), q),
      update: (v: Row) => ((op = 'update'), (val = v), q),
      delete: () => ((op = 'delete'), q),
      insert: (v: Row) => ((op = 'insert'), (val = v), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      throwOnError: () => ((thr = true), q),
      then: (res: any, rej: any) => { try { const r = run(); if (thr && r.error) throw r.error; res(r); } catch (e) { rej(e); } },
    };
    return q;
  };
  const rpc = (name: string, args: Row) => {
    rpcs.push({ name, ...args });
    if (name === 'admin_set_staff') tables.org_staff.filter((s) => s.id === args.p_staff).forEach((s) => { if (args.p_role) s.role = args.p_role; });
    const r = { data: null, error: null };
    return { then: (f: any) => Promise.resolve(r).then(f), throwOnError: () => Promise.resolve(r) };
  };
  const db = { from, rpc, auth: { getUser: async () => ({ data: { user: { id: 'a1' } } }) } };
  const square = loadModule('supabase/functions/_shared/square.ts', {}, { Deno: { env: { get: () => 'x' } } });
  const shared = loadModule('supabase/functions/_shared/deleteAccount.ts', { './square.ts': square });
  let handler: any;
  loadModule('supabase/functions/admin/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/deleteAccount.ts': shared,
    '../_shared/square.ts': square,
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
  const remove = async (id: string) => {
    const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ action: 'staff.remove', id }) }));
    return { status: r.status, body: await r.json() };
  };
  return { tables, rpcs, remove, staff: () => tables.org_staff, note: () => tables.practice_billing[0]?.note ?? null };
}

test('admin staff.remove: the practice\'s last active member is not removed', async () => {
  const h = setup([{ id: 's1', role: 'owner', status: 'active', created_at: '1' }, { id: 's2', role: 'staff', status: 'pending', created_at: '2' }]);
  const r = await h.remove('s1');
  assert.deepEqual([r.status, r.body.error], [409, 'last_seat']);
  assert.equal(h.staff().length, 2);
  // A pending request is still withdrawn.
  assert.equal((await h.remove('s2')).status, 200);
  assert.deepEqual(h.staff().map((s) => s.id), ['s1']);
});

test('admin staff.remove: the last active owner hands the practice on to the next active member, with "confirm who pays"', async () => {
  const h = setup([
    { id: 's1', role: 'owner', status: 'active', created_at: '1' },
    { id: 's2', role: 'staff', status: 'pending', created_at: '2' },
    { id: 's3', role: 'staff', status: 'active', created_at: '3' },
    { id: 's4', role: 'staff', status: 'active', created_at: '4' },
  ], { org_id: 'o1', note: 'Admin: call them in May.' });
  assert.equal((await h.remove('s1')).status, 200);
  assert.deepEqual(h.staff().map((s) => [s.id, s.role]), [['s2', 'staff'], ['s3', 'owner'], ['s4', 'staff']]);
  assert.deepEqual(String(h.note()).split('\n'), ['Admin: call them in May.', OWNER_LEFT]);
  // Removing a member while another owner remains changes no roles and adds no note.
  const k = setup([{ id: 's1', role: 'owner', status: 'active', created_at: '1' }, { id: 's2', role: 'owner', status: 'active', created_at: '2' }, { id: 's3', role: 'staff', status: 'active', created_at: '3' }]);
  assert.equal((await k.remove('s1')).status, 200);
  assert.deepEqual([k.rpcs, k.note()], [[], null]);
  assert.equal((await k.remove('s3')).status, 200);
  assert.deepEqual(k.staff().map((s) => s.id), ['s2']);
});
