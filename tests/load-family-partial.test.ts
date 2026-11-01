import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as careMap from '../src/store/careMap';
import { loadModule } from './helpers/module';

// Whole-app audit round 14: loadFamily's insights and lab reads. A failed read throws like every other part of the
// read (so the screen keeps its copy and warns, and a practice keeps the family's last copy); only a server that
// doesn't have the table or function yet reads as none.

const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/store/careMap': careMap });
const local = { coach: [], chatBlockedCount: 0 };

function stub(failing: Map<string, { code?: string; message: string }>) {
  const q = (table: string) => {
    const res = () => {
      const error = failing.get(table);
      if (error) return { data: null, error };
      if (table === 'families') return { data: { id: 'f', name: 'F', invite_code: 'X' }, error: null };
      if (table === 'family_insights') return { data: [{ id: 'i1', created_at: new Date().toISOString(), trigger: 't', data: { window: { state: 'open' }, coaching: [] } }], error: null };
      if (table === 'rpc:active_labs') return { data: [{ id: 'lab1', name: 'Lab', kit_kinds: ['urine'] }], error: null };
      return { data: [], error: null };
    };
    const chain: any = { select: () => chain, eq: () => chain, order: () => chain, limit: () => chain, range: () => chain, in: () => chain, single: () => chain, then: (a: any, b: any) => Promise.resolve(res()).then(a, b) };
    return chain;
  };
  return { from: q, rpc: (name: string) => q(`rpc:${name}`) };
}
const network = { message: 'Network request failed' };

test('round 14 L: a failed insights, labs or lab kits read fails the family read instead of showing none', async () => {
  const ok = await sync.loadFamily(stub(new Map()), 'f', 'u', local, { care: false });
  assert.equal(ok.insights.length, 1);
  assert.equal(ok.labs.length, 1);
  for (const part of ['family_insights', 'rpc:active_labs', 'lab_kits']) {
    await assert.rejects(sync.loadFamily(stub(new Map([[part, network]])), 'f', 'u', local, { care: false }), (e: any) => e.message === 'Network request failed', part);
    await assert.rejects(sync.loadFamily(stub(new Map([[part, network]])), 'f', 'u', local, { care: false, asPro: true }), (e: any) => e.message === 'Network request failed', `${part} (practice)`);
  }
});

test('round 14 L: a server without the insights or lab tables and functions still reads as none', async () => {
  const missing = new Map([
    ['family_insights', { code: '42P01', message: 'relation "family_insights" does not exist' }],
    ['lab_kits', { code: 'PGRST205', message: "Could not find the table 'public.lab_kits'" }],
    ['rpc:active_labs', { code: 'PGRST202', message: 'Could not find the function public.active_labs' }],
  ]);
  const old = await sync.loadFamily(stub(missing), 'f', 'u', local, { care: false });
  assert.deepEqual([old.insights.length, old.labs.length, old.labKits.length], [0, 0, 0]);
  const oldFn = await sync.loadFamily(stub(new Map([['rpc:active_labs', { code: '42883', message: 'function active_labs() does not exist' }]])), 'f', 'u', local, { care: false });
  assert.equal(oldFn.labs.length, 0);
  assert.equal(oldFn.insights.length, 1);
});

test('round 15 L: alignment_map — its refusal and an older server read as no map; any other failure fails the read', async () => {
  const refused = { code: 'P0001', message: 'not allowed' };
  for (const asPro of [false, true]) {
    const opts = { care: false, asPro };
    const ok = await sync.loadFamily(stub(new Map()), 'f', 'u', local, opts);
    assert.deepEqual(ok.alignmentMap, [], 'a map with no rounds yet');
    assert.equal((await sync.loadFamily(stub(new Map([['rpc:alignment_map', refused]])), 'f', 'u', local, opts)).alignmentMap, undefined, 'refused');
    for (const code of ['PGRST202', '42883']) {
      assert.equal((await sync.loadFamily(stub(new Map([['rpc:alignment_map', { code, message: 'function alignment_map does not exist' }]])), 'f', 'u', local, opts)).alignmentMap, undefined, code);
    }
    for (const error of [network, { code: '', message: 'AbortError: Network request failed' }, { code: '57014', message: 'canceling statement due to statement timeout' }, { code: 'P0001', message: 'something else' }]) {
      await assert.rejects(sync.loadFamily(stub(new Map([['rpc:alignment_map', error]])), 'f', 'u', local, opts), (e: any) => e.message === error.message, `${error.message}${asPro ? ' (practice)' : ''}`);
    }
  }
});
