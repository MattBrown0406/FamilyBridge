import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// The admin portal's practice view lists every connected family (a read returns at most 1000 rows), and its account
// search reads past the newest 4000 accounts, saying so when it stops at its bound.
type Row = Record<string, any>;

function setup(o: { links?: number; users?: number }) {
  const links: Row[] = Array.from({ length: o.links ?? 0 }, (_, i) => ({
    id: `l${String(i).padStart(5, '0')}`, org_id: 'o1', family_id: `f${i}`, kind: 'crisis', status: 'active', expires_at: null,
    created_at: new Date(Date.UTC(2026, 0, 1) + Math.floor(i / 3) * 60e3).toISOString(), families: { name: `F${i}` },
  }));
  // Newest first, as the auth admin API lists them.
  const users = Array.from({ length: o.users ?? 0 }, (_, i) => ({ id: `u${i}`, email: i === (o.users ?? 0) - 1 ? 'oldest@example.com' : `user${i}@example.com`, created_at: '2026-01-01' }));
  let listCalls = 0;
  const db: any = {
    auth: {
      getUser: async () => ({ data: { user: { id: 'admin1' } } }),
      admin: {
        listUsers: async ({ page, perPage }: { page: number; perPage: number }) => (listCalls++, { data: { users: users.slice((page - 1) * perPage, page * perPage) }, error: null }),
        getUserById: async () => ({ data: { user: null } }),
      },
    },
    from: (t: string) => {
      let range: [number, number] | null = null, one = false;
      const orders: [string, boolean][] = [];
      const q: any = {
        select: () => q, eq: () => q, in: () => q, maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
        order: (c: string, opt?: { ascending?: boolean }) => (orders.push([c, opt?.ascending !== false]), q),
        range: (a: number, b: number) => ((range = [a, b]), q),
        then: (res: any) => {
          if (t === 'app_admins') { const a = { user_id: 'admin1', email: 'a@x.test' }; return res({ data: one ? a : [a], error: null }); }
          if (t === 'organizations') return res({ data: { id: 'o1', name: 'Crisis line' }, error: null });
          if (t === 'family_links') {
            const sorted = [...links].sort((a, b) => {
              for (const [c, asc] of orders) { if (a[c] !== b[c]) return (a[c] < b[c] ? -1 : 1) * (asc ? 1 : -1); }
              return 0;
            });
            // Like PostgREST: never more than 1000 rows in one read.
            const [a, b] = range ?? [0, 999];
            return res({ data: sorted.slice(a, Math.min(b + 1, a + 1000)), error: null });
          }
          return res({ data: [], error: null });
        },
      };
      return q;
    },
  };
  let handler: any;
  loadModule('supabase/functions/admin/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/deleteAccount.ts': { deleteAccount: async () => ({ status: 200, body: {} }), removeFolder: async () => {} },
    '../_shared/square.ts': {},
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
  const call = async (body: Row) => {
    const e = console.error;
    console.error = () => {};
    try {
      const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }));
      return { status: r.status, body: await r.json() };
    } finally {
      console.error = e;
    }
  };
  return { call, listCalls: () => listCalls };
}

test('admin practice: every connected family is listed, newest first, none repeated', async () => {
  const h = setup({ links: 2500 });
  const r = await h.call({ action: 'practice', id: 'o1' });
  assert.equal(r.status, 200);
  assert.equal(r.body.families.length, 2500);
  assert.equal(new Set(r.body.families.map((f: Row) => f.linkId)).size, 2500);
  const at = r.body.families.map((f: Row) => f.createdAt);
  assert.ok(at.every((x: string, i: number) => i === 0 || at[i - 1] >= x), 'newest first');
});

test('admin account search reads past the newest 4000 accounts and reports when it stops at its bound', async () => {
  const h = setup({ users: 5000 });
  const r = await h.call({ action: 'accounts', q: 'oldest@' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.map((a: Row) => a.email), ['oldest@example.com'], 'the oldest account is found');
  // The plain list stays the default; withMeta adds the truncated flag.
  const meta = await h.call({ action: 'accounts', q: 'oldest@', withMeta: true });
  assert.deepEqual([meta.body.accounts.length, meta.body.truncated], [1, false]);
  // An empty search stops as soon as it has 100.
  const before = h.listCalls();
  assert.equal((await h.call({ action: 'accounts', q: '' })).body.length, 100);
  assert.equal(h.listCalls() - before, 1);
  // Past the bound (250 pages of 200): truncated.
  const big = setup({ users: 250 * 200 + 1 });
  const far = await big.call({ action: 'accounts', q: 'oldest@', withMeta: true });
  assert.deepEqual([far.body.accounts.length, far.body.truncated], [0, true]);
});
