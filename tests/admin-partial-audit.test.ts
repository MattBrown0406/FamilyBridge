// The admin portal audits a delete that made lasting changes before it failed (payment links closed, a renewal
// cancelled, rows removed), as '<action>.partial' with what was done; a failure before anything changed audits nothing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;

function setup(o: { closeFails?: boolean; cancelFails?: boolean; orgDeleteFails?: boolean; deleteResult?: Row } = {}) {
  const tables: Record<string, Row[]> = { organizations: [{ id: 'o1', name: 'Practice' }], admin_audit: [] };
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let op = 'select', val: Row = {}, one = false;
    const run = () => {
      if (t === 'app_admins') return { data: { user_id: 'a1', email: 'a@x.com' }, error: null };
      const rows = (tables[t] ??= []);
      const match = rows.filter((r) => f.every((fn) => fn(r)));
      if (op === 'delete') {
        if (t === 'organizations' && o.orgDeleteFails) return { data: null, error: { message: 'organizations delete failed' } };
        tables[t] = rows.filter((r) => !match.includes(r));
        return { data: null, error: null };
      }
      if (op === 'insert') { rows.push(val); return { data: null, error: null }; }
      return { data: one ? match[0] ?? null : match, error: null };
    };
    const q: any = {
      select: () => q, order: () => q, limit: () => q,
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
      delete: () => ((op = 'delete'), q), insert: (v: Row) => ((op = 'insert'), (val = v), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      then: (res: any, rej: any) => { try { res(run()); } catch (e) { rej(e); } },
    };
    return q;
  };
  const db = {
    from,
    rpc: async () => ({ data: null, error: null }),
    storage: { from: () => ({ list: async () => ({ data: [], error: null }), remove: async () => ({ error: null }) }) },
    auth: { getUser: async () => ({ data: { user: { id: 'a1' } } }), admin: { getUserById: async (id: string) => ({ data: { user: { id, email: 'p@example.com' } } }) } },
  };
  const square = {
    settlePaidCheckouts: async () => true, unfinishedCheckout: async () => false, paidOpenCheckout: async () => false,
    closeOpenCheckouts: async () => { if (o.closeFails) throw new Error('Square down'); },
    cancelSquareSubscription: async () => { if (o.cancelFails) throw new Error('cancel refused'); },
    OWNER_REMOVED_NOTE: 'x',
  };
  const shared = {
    deleteAccount: async () => o.deleteResult ?? { status: 200, body: { deleted: true } },
    handOnOwnership: async () => {}, ownReceiptPaths: async () => [], removeFolder: async () => {}, removeReceiptPaths: async () => {},
  };
  let handler: any;
  loadModule('supabase/functions/admin/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/deleteAccount.ts': shared,
    '../_shared/square.ts': square,
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const run = async (body: Row) => {
    const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }));
    return r.status;
  };
  return { tables, run, audit: () => tables.admin_audit };
}

const DELETE_PRACTICE = { action: 'practice.delete', id: 'o1', confirm: 'Practice' };

test('admin practice.delete: a failed renewal cancel after the links were closed is audited as partial', async () => {
  const h = setup({ cancelFails: true });
  assert.equal(await h.run(DELETE_PRACTICE), 409);
  assert.equal(h.tables.organizations.length, 1);
  assert.deepEqual(h.audit().map((a) => [a.action, a.target_id, a.detail.payment_links, a.detail.renewal_cancelled, a.detail.deleted]), [['practice.delete.partial', 'o1', 'closed', false, false]]);
  // Closing the links itself failing (some may be closed): audited too.
  const k = setup({ closeFails: true });
  assert.equal(await k.run(DELETE_PRACTICE), 409);
  assert.deepEqual(k.audit().map((a) => [a.action, a.detail.payment_links]), [['practice.delete.partial', 'some may be closed']]);
});

test('admin practice.delete: a failed delete after billing was stopped is audited as partial', async () => {
  const h = setup({ orgDeleteFails: true });
  assert.equal(await h.run(DELETE_PRACTICE), 400);
  assert.deepEqual(h.audit().map((a) => [a.action, a.detail.payment_links, a.detail.renewal_cancelled, a.detail.error]), [['practice.delete.partial', 'closed', true, 'organizations delete failed']]);
  const ok = setup();
  assert.equal(await ok.run(DELETE_PRACTICE), 200);
  assert.deepEqual(ok.audit().map((a) => a.action), ['practice.delete']);
});

test('admin account.delete: a deletion that failed partway is audited as partial with what was done; one that changed nothing is not', async () => {
  const done = { families: 0, members: 1, practices: 1, staff: 0, billing_started: ['o1'], billing_stopped: ['o1'], handed_on: [], owner_notes: [], push_tokens_removed: false };
  const h = setup({ deleteResult: { status: 500, body: { error: 'deletion_failed' }, done } });
  const body = { action: 'account.delete', id: 'u9', confirm: 'p@example.com' };
  assert.equal(await h.run(body), 500);
  const [row] = h.audit();
  assert.equal(row.action, 'account.delete.partial');
  assert.deepEqual([row.target_id, row.detail.email, row.detail.error, row.detail.members, row.detail.practices, row.detail.billing_stopped, row.detail.deleted], ['u9', 'p@example.com', 'deletion_failed', 1, 1, ['o1'], false]);
  const none = setup({ deleteResult: { status: 409, body: { error: 'checkout_finishing' }, done: { ...done, members: 0, practices: 0, billing_started: [], billing_stopped: [] } } });
  assert.equal(await none.run(body), 409);
  assert.equal(none.audit().length, 0);
});
