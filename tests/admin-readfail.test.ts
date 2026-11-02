import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failDb } from './helpers/faildb';
import { loadModule } from './helpers/module';

// admin: a failed read is an error, never shown as "no members / no billing", and member.remove deletes nothing
// when the member's row (needed to find their receipts) can't be read.
type Row = Record<string, any>;

function setup(fail: (t: string, op: string, n: number) => boolean) {
  const tables: Record<string, Row[]> = {
    app_admins: [{ user_id: 'a1', email: 'a@x.test' }],
    families: [{ id: 'f1', name: 'Fam' }],
    family_members: [{ id: 'm1', family_id: 'f1', name: 'Mom', role: 'parent', status: 'active', user_id: null }],
    family_links: [], family_subscriptions: [], crisis_sessions: [], crisis_credits: [],
    organizations: [{ id: 'o1', name: 'P' }],
    org_staff: [{ id: 's1', org_id: 'o1', name: 'Pat', role: 'owner', status: 'active', user_id: null }],
    practice_billing: [{ org_id: 'o1', source: 'square', status: 'active' }],
    finance_requests: [{ id: 'r1', family_id: 'f1', requester_id: 'm1', receipt_path: 'f1/r1-1.jpg' }],
    chat_messages: [{ id: 'c1', member_id: 'm1' }], care_messages: [], admin_audit: [],
  };
  const d = failDb(tables, fail);
  const removed: string[] = [];
  const db = {
    from: d.from,
    // admin_remove_member deletes the member row (as the RPC does, with their chat lines); the others answer false.
    rpc: async (name: string, args: Row) => {
      if (name !== 'admin_remove_member') return { data: false, error: null };
      tables.family_members = tables.family_members.filter((m) => m.id !== args.p_member);
      tables.chat_messages = tables.chat_messages.filter((c) => c.member_id !== args.p_member);
      return { data: 'removed', error: null };
    },
    auth: { getUser: async () => ({ data: { user: { id: 'a1' } } }), admin: { getUserById: async () => ({ data: { user: null }, error: null }) } },
    storage: { from: () => ({ remove: async (p: string[]) => (removed.push(...p), { error: null }), list: async () => ({ data: [], error: null }) }) },
  };
  let handler: any;
  const shared = loadModule('supabase/functions/_shared/deleteAccount.ts', { './square.ts': {} });
  loadModule('supabase/functions/admin/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/deleteAccount.ts': shared,
    '../_shared/square.ts': {},
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const call = async (body: Row) => {
    const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }));
    return { status: r.status, body: await r.json() };
  };
  return { call, tables, writes: d.writes, removed };
}

test('admin member.remove: a failed read of the member row deletes nothing (receipts not orphaned)', async () => {
  const h = setup((t, op) => t === 'family_members' && op === 'select');
  const r = await h.call({ action: 'member.remove', id: 'm1' });
  assert.ok(r.status >= 400, String(r.status));
  assert.deepEqual(h.writes.filter((w) => w.startsWith('delete')), []);
  assert.equal(h.tables.family_members.length, 1);
});

test('admin member.remove: with the read working, receipts go before the row', async () => {
  const h = setup(() => false);
  const r = await h.call({ action: 'member.remove', id: 'm1' });
  assert.equal(r.status, 200);
  assert.deepEqual(h.removed, ['f1/r1-1.jpg']);
  assert.equal(h.tables.family_members.length, 0);
});

for (const t of ['family_members', 'family_links', 'family_subscriptions', 'crisis_sessions', 'crisis_credits']) {
  test(`admin family view: a failed ${t} read is an error, not an empty list`, async () => {
    const h = setup((tb, op) => tb === t && op === 'select');
    const r = await h.call({ action: 'family', id: 'f1' });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /connection lost/);
  });
}

for (const t of ['org_staff', 'practice_billing']) {
  test(`admin practice view: a failed ${t} read is an error, not an empty one`, async () => {
    const h = setup((tb, op) => tb === t && op === 'select');
    const r = await h.call({ action: 'practice', id: 'o1' });
    assert.equal(r.status, 400);
  });
}

test('admin family and practice views: with reads working, they answer 200', async () => {
  const h = setup(() => false);
  assert.equal((await h.call({ action: 'family', id: 'f1' })).status, 200);
  const p = await h.call({ action: 'practice', id: 'o1' });
  assert.equal(p.status, 200);
  assert.equal(p.body.billing.source, 'square');
});

test('admin member.remove: a member already gone answers ok and deletes nothing', async () => {
  const h = setup(() => false);
  const r = await h.call({ action: 'member.remove', id: 'gone' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.deepEqual(h.writes.filter((w) => w.startsWith('delete')), []);
  assert.equal(h.tables.family_members.length, 1);
});

// Round 61: a failed read of app_admins is busy (503), not "Admins only" (403), and nothing runs.
test('admin: a failed app_admins read answers 503 busy, not 403, and does nothing', async () => {
  const h = setup((t, op) => t === 'app_admins' && op === 'select');
  const r = await h.call({ action: 'member.remove', id: 'm1' });
  assert.equal(r.status, 503);
  assert.match(r.body.error, /busy/);
  assert.deepEqual(h.writes, []);
  assert.equal(h.tables.family_members.length, 1);
  const ok = setup(() => false);
  assert.equal((await ok.call({ action: 'overview' })).status === 403, false, 'an admin still gets in');
});

test('admin: a signed-in account that is not an admin still gets 403', async () => {
  const h = setup(() => false);
  h.tables.app_admins = [];
  const r = await h.call({ action: 'overview' });
  assert.equal(r.status, 403);
});
