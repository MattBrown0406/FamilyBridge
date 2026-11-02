import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// The admin portal's staff.remove keeps deleteAccount's safeguards: the last active member can't be removed, and the
// last active owner hands the practice on to the next active member (with "confirm who pays" for an admin).
type Row = Record<string, any>;
// The account still exists: the note says the owner was removed, not that they deleted their account.
const OWNER_REMOVED = 'The owner who set up billing was removed from the practice — confirm who pays.';

function setup(staff: Row[], billing: Row | null = { org_id: 'o1', note: null }, env: Record<string, string | undefined> = {}) {
  const tables: Record<string, Row[]> = { org_staff: staff.map((s) => ({ org_id: 'o1', ...s })), practice_billing: billing ? [billing] : [], admin_audit: [] };
  const rpcs: Row[] = [];
  const hooks: { beforeRpc?: () => void; failDelete?: (t: string) => boolean; rpcError?: (name: string) => Row | null } = {};
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let op = 'select', val: Row = {}, one = false, thr = false;
    const run = () => {
      const rows = (tables[t] ??= []);
      const match = rows.filter((r) => f.every((fn) => fn(r)));
      if (op === 'update') { match.forEach((r) => Object.assign(r, val)); return { data: match, error: null }; }
      if (op === 'delete' && hooks.failDelete?.(t)) return { data: null, error: { message: `${t} delete failed` } };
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
      not: (c: string, o: string, v: unknown) => (f.push((r) => (o === 'is' ? (r[c] ?? null) !== v : r[c] !== v)), q),
      limit: () => q,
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
    hooks.beforeRpc?.();
    let r: Row = { data: null, error: null };
    const injected = hooks.rpcError?.(name);
    if (injected) r = { data: null, error: injected };
    else if (name === 'admin_set_staff') {
      // As the RPC does: the only active owner is not demoted or set back to pending (raises last_owner).
      const t = tables.org_staff.find((s) => s.id === args.p_staff);
      const stops = t && t.role === 'owner' && t.status === 'active' && ((args.p_role ?? t.role) !== 'owner' || (args.p_status ?? t.status) !== 'active');
      if (stops && !tables.org_staff.some((s) => s.org_id === t.org_id && s.id !== t.id && s.role === 'owner' && s.status === 'active')) {
        r = { data: null, error: { message: 'last_owner', hint: 'This is the practice\'s only active owner: make another active member owner first.' } };
      } else if (t) { if (args.p_role) t.role = args.p_role; if (args.p_status) t.status = args.p_status; }
    }
    if (name === 'admin_remove_member') {
      // As the RPC does, under the family's lock: 'gone', refused as the last active account, or removed with its rows.
      const m = (tables.family_members ?? []).find((x) => x.id === args.p_member);
      if (!m) r = { data: 'gone', error: null };
      else if (m.status === 'active' && m.user_id && !tables.family_members.some((x) => x.family_id === m.family_id && x.id !== m.id && x.user_id && x.status === 'active')) {
        r = { data: null, error: { message: 'last_account' } };
      } else {
        tables.family_members = tables.family_members.filter((x) => x !== m);
        r = { data: 'removed', error: null };
      }
    }
    return { then: (f: any) => Promise.resolve(r).then(f), throwOnError: () => (r.error ? Promise.reject(r.error) : Promise.resolve(r)) };
  };
  const resets: Row[] = [];
  const db = { from, rpc, auth: {
    getUser: async () => ({ data: { user: { id: 'a1' } } }),
    admin: { getUserById: async (id: string) => ({ data: { user: { id, email: `${id}@example.com` } } }) },
    resetPasswordForEmail: async (email: string, opts?: Row) => (resets.push({ email, ...opts }), { error: null }),
  } };
  const square = loadModule('supabase/functions/_shared/square.ts', {}, { Deno: { env: { get: () => 'x' } } });
  const shared = loadModule('supabase/functions/_shared/deleteAccount.ts', { './square.ts': square });
  let handler: any;
  loadModule('supabase/functions/admin/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/deleteAccount.ts': shared,
    '../_shared/square.ts': square,
  }, { Deno: { env: { get: (k: string) => (k in env ? env[k] : 'x') }, serve: (h: any) => { handler = h; } } });
  const run = async (body: Row) => {
    const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }));
    return { status: r.status, body: await r.json() };
  };
  const remove = (id: string) => run({ action: 'staff.remove', id });
  return { tables, rpcs, hooks, resets, run, remove, staff: () => tables.org_staff, note: () => tables.practice_billing[0]?.note ?? null };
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
  assert.deepEqual(String(h.note()).split('\n'), ['Admin: call them in May.', OWNER_REMOVED]);
  // Removing a member while another owner remains changes no roles and adds no note.
  const k = setup([{ id: 's1', role: 'owner', status: 'active', created_at: '1' }, { id: 's2', role: 'owner', status: 'active', created_at: '2' }, { id: 's3', role: 'staff', status: 'active', created_at: '3' }]);
  assert.equal((await k.remove('s1')).status, 200);
  assert.deepEqual([k.rpcs, k.note()], [[], null]);
  assert.equal((await k.remove('s3')).status, 200);
  assert.deepEqual(k.staff().map((s) => s.id), ['s2']);
});

test('admin staff.update: the only active owner can\'t be demoted or set back to pending; with another active owner they can', async () => {
  const update = async (h: ReturnType<typeof setup>, id: string, change: Row) => {
    return h.run({ action: 'staff.update', id, ...change });
  };
  const h = setup([
    { id: 's1', role: 'owner', status: 'active', created_at: '1' },
    { id: 's2', role: 'owner', status: 'pending', created_at: '2' },
    { id: 's3', role: 'staff', status: 'active', created_at: '3' },
  ]);
  for (const change of [{ role: 'staff' }, { status: 'pending' }, { role: 'staff', status: 'active' }]) {
    const r = await update(h, 's1', change);
    assert.deepEqual([r.status, r.body.error], [409, 'last_owner'], JSON.stringify(change));
  }
  assert.deepEqual(h.rpcs, []);
  // Other changes still go through: promoting someone, changing a non-owner, a no-op "owner, active" on the owner.
  assert.equal((await update(h, 's3', { role: 'owner' })).status, 200);
  // Now there are two active owners: either may step down.
  assert.equal((await update(h, 's1', { role: 'staff' })).status, 200);
  assert.deepEqual(h.staff().map((s) => [s.id, s.role]), [['s1', 'staff'], ['s2', 'owner'], ['s3', 'owner']]);
  assert.deepEqual([(await update(h, 's3', { status: 'pending' })).body.error], ['last_owner'], 'a pending owner doesn\'t count');
  assert.equal((await update(h, 's3', { role: 'owner', status: 'active' })).status, 200);
});

test('admin staff.update: when the other owner goes between the check and the change, admin_set_staff\'s last_owner answers 409 last_owner', async () => {
  const h = setup([
    { id: 's1', role: 'owner', status: 'active', created_at: '1' },
    { id: 's2', role: 'owner', status: 'active', created_at: '2' },
  ]);
  // Another admin demotes s2 after this call's check saw two active owners.
  h.hooks.beforeRpc = () => { h.staff()[1].role = 'staff'; };
  const r = await h.run({ action: 'staff.update', id: 's1', role: 'staff' });
  assert.deepEqual([r.status, r.body], [409, { error: 'last_owner' }]);
  assert.deepEqual(h.staff().map((s) => [s.id, s.role]), [['s1', 'owner'], ['s2', 'staff']]);
  assert.equal(h.tables.admin_audit.length, 0);
});

test('admin staff.remove: under admin_set_staff\'s last_owner guard, the hand-on promotes first and the owner is still removed', async () => {
  const h = setup([
    { id: 's1', role: 'owner', status: 'active', created_at: '1' },
    { id: 's2', role: 'staff', status: 'active', created_at: '2' },
  ]);
  const r = await h.remove('s1');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(h.staff().map((s) => [s.id, s.role, s.status]), [['s2', 'owner', 'active']]);
  assert.deepEqual(h.rpcs.map((x) => [x.name, x.p_staff, x.p_role]), [['admin_set_staff', 's2', 'owner']]);
});

test('admin account.resetPassword: the emailed link opens the app\'s reset screen', async () => {
  const h = setup([], null, { PASSWORD_RESET_REDIRECT_URL: undefined });
  assert.equal((await h.run({ action: 'account.resetPassword', id: 'u9' })).status, 200);
  assert.deepEqual(h.resets, [{ email: 'u9@example.com', redirectTo: 'familybridge://reset-password' }]);
  const k = setup([], null, { PASSWORD_RESET_REDIRECT_URL: 'https://app.example.com/reset-password' });
  await k.run({ action: 'account.resetPassword', id: 'u9' });
  assert.equal(k.resets[0].redirectTo, 'https://app.example.com/reset-password');
});

test('admin member.remove: a family\'s last active account is not removed (409 last_account), as remove_member refuses', async () => {
  const h = setup([]);
  h.tables.family_members = [
    { id: 'mom', family_id: 'f1', user_id: 'u1', status: 'active', name: 'Mom' },
    { id: 'sam', family_id: 'f1', user_id: null, status: 'active', name: 'Sam' },
    { id: 'req', family_id: 'f1', user_id: 'u3', status: 'pending', name: 'Asking' },
    { id: 'dad', family_id: 'f2', user_id: 'u2', status: 'active', name: 'Dad' },
  ];
  const r = await h.run({ action: 'member.remove', id: 'mom' });
  assert.deepEqual([r.status, r.body.error], [409, 'last_account']);
  assert.equal(h.tables.family_members.length, 4);
  // Someone without an account, or a pending request, can still be removed; with another account the last-but-one can go.
  assert.equal((await h.run({ action: 'member.remove', id: 'sam' })).status, 200);
  assert.equal((await h.run({ action: 'member.remove', id: 'req' })).status, 200);
  h.tables.family_members.push({ id: 'aunt', family_id: 'f1', user_id: 'u4', status: 'active', name: 'Aunt' });
  assert.equal((await h.run({ action: 'member.remove', id: 'mom' })).status, 200);
  assert.deepEqual(h.tables.family_members.map((m) => m.id), ['dad', 'aunt']);
});

// Round 79: a lasting change made before staff.remove fails is audited.
test('admin staff.remove: a removal that fails after the next owner was named is audited as partial, with the promoted staff id', async () => {
  const team = () => [{ id: 's1', role: 'owner', status: 'active', created_at: '1' }, { id: 's3', role: 'staff', status: 'active', created_at: '3' }];
  const h = setup(team());
  h.hooks.failDelete = (t) => t === 'org_staff';
  const r = await h.remove('s1');
  assert.equal(r.status, 400);
  assert.equal(h.staff().find((s) => s.id === 's3')?.role, 'owner', 'the hand-on stays');
  const rows = h.tables.admin_audit;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].action, 'staff.remove.partial');
  assert.equal(rows[0].target_id, 's1');
  assert.deepEqual([rows[0].detail.promoted_staff_id, rows[0].detail.removed, rows[0].detail.owner_note_added], ['s3', false, true]);
  // The hand-on itself failing after the note was saved: audited, with no one promoted.
  const k = setup(team());
  k.hooks.rpcError = (name) => (name === 'admin_set_staff' ? { message: 'timeout' } : null);
  assert.equal((await k.remove('s1')).status, 500);
  assert.equal(k.note(), OWNER_REMOVED);
  assert.deepEqual(k.tables.admin_audit.map((a) => [a.action, a.detail.promoted_staff_id, a.detail.next_owner_id]), [['staff.remove.partial', null, 's3']]);
  // A success names who was promoted too.
  const ok = setup(team());
  assert.equal((await ok.remove('s1')).status, 200);
  assert.deepEqual(ok.tables.admin_audit.map((a) => [a.action, a.detail.promoted_staff_id]), [['staff.remove', 's3']]);
  // A failure before anything changed writes no audit row.
  const none = setup([{ id: 's1', role: 'staff', status: 'active', created_at: '1' }, { id: 's3', role: 'owner', status: 'active', created_at: '3' }]);
  none.hooks.failDelete = (t) => t === 'org_staff';
  assert.equal((await none.remove('s1')).status, 400);
  assert.equal(none.tables.admin_audit.length, 0);
});
