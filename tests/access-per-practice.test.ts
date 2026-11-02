import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as careMap from '../src/store/careMap';
import { loadModule } from './helpers/module';

// Round 77 B1: who opened the family's file was read as the newest 50 rows across all practices, so one busy
// practice filled them and every other practice's page said nobody had opened the file.
const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-11-02' }, '@/store/careMap': careMap });

/** In-memory PostgREST double (rows kept newest first, so order() needs nothing); failing tables answer an error. */
function db(tables: Record<string, any[]>, failing: (t: string, where: Record<string, any>) => boolean = () => false) {
  return {
    from(t: string) {
      let rows = [...(tables[t] ?? [])];
      const where: Record<string, any> = {};
      const q: any = {
        select: () => q,
        eq: (c: string, v: any) => { where[c] = v; rows = rows.filter((r) => r[c] === v); return q; },
        in: (c: string, vs: any[]) => { rows = rows.filter((r) => vs.includes(r[c])); return q; },
        order: () => q, limit: (n: number) => { rows = rows.slice(0, n); return q; }, range: (a: number, b: number) => { rows = rows.slice(a, b + 1); return q; },
        gt: () => q, gte: () => q, lt: () => q, or: () => q,
        then: (ok: any, bad: any) => Promise.resolve(failing(t, where) ? { data: null, error: { message: 'Network request failed' } } : { data: rows, error: null }).then(ok, bad),
      };
      return q;
    },
  } as any;
}
const link = (org: string) => ({ id: `l-${org}`, family_id: 'fam', org_id: org, status: 'active', kind: 'ongoing', scopes: {}, created_at: '2026-10-01T00:00:00Z' });
const open = (org: string, i: number) => ({ id: `${org}-${i}`, family_id: 'fam', org_id: org, staff_id: 's', action: 'viewed', at: new Date(Date.UTC(2026, 10, 2, 12) - i * 60e3).toISOString() });
// The busy practice opened the file 80 times, all after the quiet practice's two opens.
const tables = {
  family_links: [link('busy'), link('quiet')],
  organizations: [{ id: 'busy', name: 'Busy' }, { id: 'quiet', name: 'Quiet' }],
  access_log: [...Array.from({ length: 80 }, (_, i) => open('busy', i)), open('quiet', 100), open('quiet', 101)],
};

test('round 77 B1: each practice\'s page has its own recent opens, however busy another practice is', async () => {
  const care = await sync.loadCare(db(tables), 'fam');
  const of = (org: string) => care.access.filter((a: any) => a.orgId === org).map((a: any) => a.id);
  assert.deepEqual(of('quiet'), ['quiet-100', 'quiet-101']);
  assert.deepEqual(of('busy'), Array.from({ length: 15 }, (_, i) => `busy-${i}`), 'the newest of the busy practice, up to its page\'s 15');
  // Newest first across practices too.
  const at = care.access.map((a: any) => a.at);
  assert.deepEqual(at, [...at].sort().reverse());
});

test('round 77 B1: one practice\'s opens failing to read fails the read (not "nobody opened it")', async () => {
  await assert.rejects(sync.loadCare(db(tables, (t, where) => t === 'access_log' && where.org_id === 'quiet'), 'fam'));
});
