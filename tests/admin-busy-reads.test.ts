// The admin portal treats a failed read as "busy, try again" (503, nothing changed), not as "not found" or a wrong
// confirmation; PGRST116 (no row) still means not found. The overview gives null for a count it couldn't read, never 0.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;

function setup(o: { readError?: Row; countFails?: string; userError?: Row; noUser?: boolean; configFails?: boolean } = {}) {
  const tables: Record<string, Row[]> = {
    families: [{ id: 'f1', name: 'Home' }], app_config: [{ key: 'crisis_requires_plus', value: true }], organizations: [{ id: 'o1', name: 'Practice', is_crisis_line: true }], admin_audit: [],
  };
  const deleted: string[] = [];
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let op = 'select', one = false, head = false;
    const run = () => {
      if (t === 'app_config' && o.configFails) return { data: null, error: { message: 'canceling statement due to statement timeout' } };
      if (t === 'app_admins') return { data: { user_id: 'a1', email: 'a@x.com' }, error: null };
      const rows = (tables[t] ??= []);
      const match = rows.filter((r) => f.every((fn) => fn(r)));
      if (op === 'delete') { deleted.push(t); tables[t] = rows.filter((r) => !match.includes(r)); return { data: null, error: null }; }
      if (op === 'insert') return { data: null, error: null };
      if (head) return o.countFails === t ? { count: null, error: { message: 'count timed out' } } : { count: match.length, error: null };
      if (one && o.readError) return { data: null, error: o.readError };
      if (one && !match[0]) return { data: null, error: { code: 'PGRST116', message: 'no rows' } };
      return { data: one ? match[0] : match, error: null };
    };
    const q: any = {
      select: (_c?: string, opts?: Row) => ((head = !!opts?.head), q), order: () => q, limit: () => q,
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q), is: () => q, gt: () => q, in: () => q,
      delete: () => ((op = 'delete'), q), insert: () => ((op = 'insert'), q), update: () => ((op = 'update'), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      then: (res: any, rej: any) => { try { res(run()); } catch (e) { rej(e); } },
    };
    return q;
  };
  const getUserById = async (id: string) => {
    if (o.userError) return { data: { user: null }, error: o.userError };
    if (o.noUser) return { data: { user: null }, error: { status: 404, code: 'user_not_found', message: 'User not found' } };
    return { data: { user: { id, email: 'p@example.com' } }, error: null };
  };
  let resetSent = false, accountDeleted = false;
  const db = {
    from,
    rpc: async () => ({ data: null, error: null }),
    storage: { from: () => ({ list: async () => ({ data: [], error: null }), remove: async () => ({ error: null }) }) },
    auth: {
      getUser: async () => ({ data: { user: { id: 'a1' } } }),
      resetPasswordForEmail: async () => { resetSent = true; return { error: null }; },
      admin: { getUserById, listUsers: async () => ({ data: { total: 3 }, error: null }), generateLink: async () => { resetSent = true; return { data: {}, error: null }; } },
    },
  };
  const square = {
    settlePaidCheckouts: async () => true, unfinishedCheckout: async () => false, paidOpenCheckout: async () => false,
    closeOpenCheckouts: async () => {}, cancelSquareSubscription: async () => {}, OWNER_REMOVED_NOTE: 'x',
  };
  const shared = {
    deleteAccount: async () => { accountDeleted = true; return { status: 200, body: { deleted: true } }; },
    handOnOwnership: async () => {}, ownReceiptPaths: async () => [], removeFolder: async () => {}, removeReceiptPaths: async () => {},
  };
  let handler: any;
  loadModule('supabase/functions/admin/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/deleteAccount.ts': shared,
    '../_shared/square.ts': square,
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {}, log: () => {} } });
  const run = async (body: Row) => {
    const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }));
    return { status: r.status, body: await r.json() };
  };
  return { tables, run, deleted, sent: () => resetSent, accountDeleted: () => accountDeleted };
}

const BUSY = 'The admin tools are busy. Try again in a minute.';

test('admin family.delete and practice.delete: a failed name read answers 503 busy and deletes nothing', async () => {
  for (const body of [{ action: 'family.delete', id: 'f1', confirm: 'Home' }, { action: 'practice.delete', id: 'o1', confirm: 'Practice' }]) {
    const h = setup({ readError: { code: '57014', message: 'canceling statement due to statement timeout' } });
    const r = await h.run(body);
    assert.deepEqual([r.status, r.body.error], [503, BUSY], body.action);
    assert.deepEqual(h.deleted, [], body.action);
  }
});

test('admin family.delete and practice.delete: no such row (PGRST116) still asks for the exact name', async () => {
  const h = setup();
  const f = await h.run({ action: 'family.delete', id: 'nope', confirm: 'Home' });
  assert.deepEqual([f.status, f.body.error], [400, 'Type the family name exactly to confirm.']);
  const p = await h.run({ action: 'practice.delete', id: 'nope', confirm: 'Practice' });
  assert.deepEqual([p.status, p.body.error], [400, 'Type the practice name exactly to confirm.']);
});

test('admin account.resetPassword and account.delete: a failed user lookup answers 503 busy; a missing user does not', async () => {
  const fail = { status: 500, message: 'Database error loading user' };
  const a = setup({ userError: fail });
  const reset = await a.run({ action: 'account.resetPassword', id: 'u9' });
  assert.deepEqual([reset.status, reset.body.error, a.sent()], [503, BUSY, false]);
  const del = await a.run({ action: 'account.delete', id: 'u9', confirm: 'p@example.com' });
  assert.deepEqual([del.status, del.body.error, a.accountDeleted()], [503, BUSY, false]);
  const gone = setup({ noUser: true });
  assert.deepEqual((await gone.run({ action: 'account.resetPassword', id: 'u9' })).status, 400);
  const d = await gone.run({ action: 'account.delete', id: 'u9', confirm: 'p@example.com' });
  assert.deepEqual([d.status, d.body.error], [400, 'Type the email exactly to confirm.']);
});

test('admin overview: a count that fails is null, not 0; the others are still counted', async () => {
  const h = setup({ countFails: 'organizations' });
  const r = await h.run({ action: 'overview' });
  assert.equal(r.status, 200);
  assert.equal(r.body.practices, null);
  assert.equal(r.body.crisisLines, null);
  assert.equal(r.body.families, 1);
  const ok = setup();
  assert.equal((await ok.run({ action: 'overview' })).body.crisisLines, 1);
});

test('admin overview: settings that fail to read are null, not {}; the counts are unaffected', async () => {
  const h = setup({ configFails: true });
  const r = await h.run({ action: 'overview' });
  assert.equal(r.status, 200);
  assert.equal(r.body.config, null);
  assert.deepEqual([r.body.families, r.body.practices, r.body.crisisLines], [1, 1, 1]);
  const ok = setup();
  assert.deepEqual((await ok.run({ action: 'overview' })).body.config, { crisis_requires_plus: true });
});
