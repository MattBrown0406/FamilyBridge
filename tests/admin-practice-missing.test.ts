import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failDb } from './helpers/faildb';
import { loadModule } from './helpers/module';

// An admin change to a practice that no longer exists (0 rows) answers 404 and writes no audit row; a failed audit
// write is logged rather than ignored.
type Row = Record<string, any>;
function setup(o: { failAudit?: boolean } = {}) {
  const tables: Record<string, Row[]> = {
    app_admins: [{ user_id: 'a1', email: 'a@x.com' }],
    organizations: [{ id: 'o1', name: 'Here', plan: 'none' }],
    admin_audit: [],
  };
  const d = failDb(tables, (t, op) => !!o.failAudit && t === 'admin_audit' && op === 'insert');
  const rpcs: string[] = [];
  const db = { from: d.from, rpc: async (name: string) => (rpcs.push(name), { data: null, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'a1' } } }) } };
  const logged: unknown[][] = [];
  let handler: any;
  loadModule('supabase/functions/admin/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/deleteAccount.ts': { deleteAccount: async () => ({ status: 200, body: {} }), removeFolder: async () => {} },
    '../_shared/square.ts': {},
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: (...a: unknown[]) => logged.push(a) } });
  const call = async (body: Row) => {
    const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }));
    return { status: r.status, body: await r.json() };
  };
  return { call, tables, rpcs, logged };
}

const actions = (id: string): Row[] => [
  { action: 'practice.crisisLine', id, value: true },
  { action: 'practice.plan', id, plan: 'solo', until: '2027-01-01', period: 'monthly' },
  { action: 'practice.whiteLabel', id, until: '2027-01-01' },
  { action: 'practice.regenerateCodes', id },
];

test('admin: a change to a practice that no longer exists answers 404 and writes no audit row', async () => {
  for (const body of actions('gone')) {
    const h = setup();
    const r = await h.call(body);
    assert.equal(r.status, 404, `${body.action}: ${JSON.stringify(r.body)}`);
    assert.equal(h.tables.admin_audit.length, 0, body.action);
    assert.ok(!h.rpcs.includes('admin_regenerate_codes'), body.action);
  }
});

test('admin: a change to a practice that exists still answers ok with its audit row', async () => {
  for (const body of actions('o1')) {
    const h = setup();
    const r = await h.call(body);
    assert.equal(r.status, 200, `${body.action}: ${JSON.stringify(r.body)}`);
    assert.deepEqual(h.tables.admin_audit.map((a) => a.action), [body.action]);
  }
});

test('admin: a failed audit write is logged, and the change it records still answers ok', async () => {
  const h = setup({ failAudit: true });
  const r = await h.call({ action: 'practice.crisisLine', id: 'o1', value: true });
  assert.equal(r.status, 200);
  assert.ok(h.logged.some((a) => String(a[0]).includes('admin audit not saved')), JSON.stringify(h.logged));
});
