import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as serverClock from '../src/lib/serverClock';
import { loadModule } from './helpers/module';

// Round 50: a phone clock 25 h fast ended a fresh 24 h SOS session at once (the family looped back to the same
// session and couldn't message the crisis team), and a staff phone with a fast clock dropped SOS families from the
// caseload. Expiry is now compared with the server's clock, read with each family and practice load (server_now()).
const careMap = loadModule('src/store/careMap.ts', { '@/lib/serverClock': serverClock });
const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-11-01' }, '@/store/careMap': careMap });
const H = 3600e3;
const FAST = 25 * H; // this device's clock runs 25 hours ahead
const serverNow = () => new Date(Date.now() - FAST).toISOString();
const sosLink = () => ({ id: 'l', familyId: 'f', orgId: 'o', status: 'active', kind: 'crisis', scopes: {}, guidance: '', createdAt: serverNow(), expiresAt: new Date(Date.now() - FAST + 24 * H).toISOString() });

function table(rows: Record<string, any[]>, rpc: (name: string) => any, calls: string[] = []) {
  return {
    rpc: async (name: string) => { calls.push(name); return rpc(name); },
    from(t: string) {
      const data = () => rows[t] ?? [];
      const q: any = new Proxy({}, { get: (_o, k) => {
        if (k === 'then') return (ok: any, bad: any) => Promise.resolve({ data: data(), error: null }).then(ok, bad);
        if (k === 'single' || k === 'maybeSingle') return async () => ({ data: data()[0] ?? null, error: null });
        return () => q;
      } });
      return q;
    },
  } as any;
}
const answer = (name: string) => (name === 'server_now' ? { data: serverNow(), error: null } : { data: [], error: null });

test('round 50: a family load reads the server clock once, and a fresh SOS session stays live on a fast phone', async (t) => {
  t.after(() => serverClock.setClockOffset(0));
  const link = sosLink();
  assert.equal(careMap.isLinkLive(link), false, 'by the device clock alone the fresh session has ended');
  const calls: string[] = [];
  await sync.loadFamily(table({ families: [{ id: 'f', name: 'F' }], family_members: [{ id: 'm', name: 'A', role: 'parent', status: 'active', user_id: 'u' }] }, answer, calls), 'f', 'u', { coach: [], chatBlockedCount: 0 }, { care: false });
  assert.equal(calls.filter((c) => c === 'server_now').length, 1);
  assert.ok(Math.abs(serverClock.clockOffset() + FAST) < 5000, `offset ${serverClock.clockOffset()}`);
  assert.equal(careMap.isLinkLive(link), true, 'live by the server clock');
  assert.equal(careMap.isLinkLive({ ...link, expiresAt: new Date(Date.now() - FAST - H).toISOString() }), false, 'one that ended by the server clock has ended');
  // A professional's per-family reads don't read it again (the practice load does, once).
  calls.length = 0;
  await sync.loadFamily(table({ families: [{ id: 'f', name: 'F' }] }, (n) => (n === 'pro_family' ? { data: { id: 'f', name: 'F' }, error: null } : answer(n)), calls), 'f', 'u', { coach: [], chatBlockedCount: 0 }, { asPro: true });
  assert.ok(!calls.includes('server_now'));
});

test('round 50: a practice load reads the server clock once and keeps a fresh SOS family on a fast staff phone', async (t) => {
  t.after(() => serverClock.setClockOffset(0));
  const realSync = sync;
  const { loadPractice } = loadModule('src/store/proSync.ts', {
    '@/store/careMap': careMap,
    '@/store/sync': { readAll: realSync.readAll, readAllIn: realSync.readAllIn, isFamilyUnavailable: realSync.isFamilyUnavailable, loadFamily: async () => ({ familyName: 'F', members: [] }) },
  });
  const link = sosLink();
  const row = { id: 'l', family_id: 'f', org_id: 'o', status: 'active', kind: 'crisis', scopes: {}, created_at: link.createdAt, expires_at: link.expiresAt };
  const calls: string[] = [];
  const pro = await loadPractice(table({ organizations: [{ id: 'o', name: 'P', kind: 'crisis' }], family_links: [row] }, answer, calls), { orgId: 'o', staffId: 's', status: 'active' }, 'u', { assistant: [] });
  assert.equal(calls.filter((c) => c === 'server_now').length, 1);
  assert.deepEqual(pro.cases.map((c: any) => c.link.familyId), ['f'], 'the SOS family is on the caseload');
  const { useCaseload } = loadModule('src/store/useCaseload.ts', {
    '@/lib/serverClock': serverClock, react: { useMemo: (fn: any) => fn() }, '@/lib/dates': { dayKey: () => '2026-11-01' }, '@/store/ProStore': { usePro: () => ({ pro: { ...pro, org: { id: 'o' }, tasks: [], messages: [], sessions: [], cases: [{ link, family: { members: [], meetings: [], checkIns: [], wins: [] } }] } }) },
    '@/lib/recoveryDays': { daysInRecovery: () => null },
    '@/lib/signals': { awaitingReplySince: () => null, caseStatus: () => 'green', computeSignals: () => [], medianReplyHours: () => null },
  });
  assert.equal(useCaseload().rows.length, 1, 'and stays on it');
});

test('round 50: a server without server_now (or refusing it, or any failure) means no correction', async (t) => {
  t.after(() => serverClock.setClockOffset(0));
  for (const fail of [{ code: 'PGRST202', message: 'Could not find the function public.server_now' }, { code: '42883', message: 'function does not exist' }, { code: '42501', message: 'permission denied' }, { message: 'Network request failed' }]) {
    serverClock.setClockOffset(-FAST);
    await serverClock.syncServerClock({ rpc: async () => ({ data: null, error: fail }) });
    assert.equal(serverClock.clockOffset(), 0, JSON.stringify(fail));
  }
  serverClock.setClockOffset(-FAST);
  await serverClock.syncServerClock({ rpc: async () => { throw new Error('offline'); } });
  assert.equal(serverClock.clockOffset(), 0);
  await serverClock.syncServerClock({ rpc: async () => ({ data: 'not a time', error: null }) });
  assert.equal(serverClock.clockOffset(), 0);
});

test('round 50: the offset is taken at the middle of the request', async (t) => {
  t.after(() => serverClock.setClockOffset(0));
  const at = Date.now();
  // The server stamps the request; its answer takes 200 ms to come back.
  await serverClock.syncServerClock({ rpc: () => new Promise((r) => setTimeout(() => r({ data: new Date(at + 100).toISOString(), error: null }), 200)) });
  assert.ok(Math.abs(serverClock.clockOffset()) < 60, `about 0, not -100: ${serverClock.clockOffset()}`);
});

test('round 50: a plan the server says is current counts on a phone whose clock runs ahead', async (t) => {
  t.after(() => serverClock.setClockOffset(0));
  // family_plan_status returned own_until (an hour after the server's now) because it is still current there.
  const plan = { own_until: new Date(Date.now() - FAST + H).toISOString(), sponsor_org: null, sponsor_until: null };
  const rpc = (n: string) => (n === 'family_plan_status' ? { data: plan, error: null } : answer(n));
  const loaded = await sync.loadFamily(table({ families: [{ id: 'f', name: 'F' }], family_members: [{ id: 'm', name: 'A', role: 'parent', status: 'active', user_id: 'u' }] }, rpc), 'f', 'u', { coach: [], chatBlockedCount: 0 }, { care: false });
  assert.equal(loaded.premium, true);
  // One that ended by the server's clock has ended.
  plan.own_until = new Date(Date.now() - FAST - H).toISOString();
  const ended = await sync.loadFamily(table({ families: [{ id: 'f', name: 'F' }], family_members: [{ id: 'm', name: 'A', role: 'parent', status: 'active', user_id: 'u' }] }, rpc), 'f', 'u', { coach: [], chatBlockedCount: 0 }, { care: false });
  assert.equal(ended.premium, false);
});
