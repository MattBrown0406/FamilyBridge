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

test('round 51: a server without server_now means no correction, and a failed read keeps the last good offset', async (t) => {
  t.after(() => serverClock.setClockOffset(0));
  const fails = [{ code: 'PGRST202', message: 'Could not find the function public.server_now' }, { code: '42883', message: 'function does not exist' }, { code: '42501', message: 'permission denied' }, { message: 'Network request failed' }];
  for (const fail of fails) {
    // Never read: still the device's clock.
    serverClock.setClockOffset(0);
    await serverClock.syncServerClock({ rpc: async () => ({ data: null, error: fail }) });
    assert.equal(serverClock.clockOffset(), 0, JSON.stringify(fail));
    // Read before: one failure doesn't undo it.
    serverClock.setClockOffset(-FAST);
    await serverClock.syncServerClock({ rpc: async () => ({ data: null, error: fail }) });
    assert.equal(serverClock.clockOffset(), -FAST, JSON.stringify(fail));
  }
  await serverClock.syncServerClock({ rpc: async () => { throw new Error('offline'); } });
  assert.equal(serverClock.clockOffset(), -FAST);
  await serverClock.syncServerClock({ rpc: async () => ({ data: 'not a time', error: null }) });
  assert.equal(serverClock.clockOffset(), -FAST);
});

test('round 51: an older read answering last does not overwrite a newer one, or a reset made while it was out', async (t) => {
  t.after(() => serverClock.setClockOffset(0));
  serverClock.setClockOffset(0);
  const answerIn = (ms: number, offset: number) => ({ rpc: () => new Promise<{ data: unknown; error: unknown }>((r) => setTimeout(() => r({ data: new Date(Date.now() + offset).toISOString(), error: null }), ms)) });
  const older = serverClock.syncServerClock(answerIn(120, -FAST));
  const newer = serverClock.syncServerClock(answerIn(10, -2 * H));
  await Promise.all([older, newer]);
  assert.ok(Math.abs(serverClock.clockOffset() + 2 * H) < 5000, `newer read kept: ${serverClock.clockOffset()}`);
  const late = serverClock.syncServerClock(answerIn(60, -FAST));
  serverClock.setClockOffset(0); // signed out meanwhile
  await late;
  assert.equal(serverClock.clockOffset(), 0, 'a read from before the reset cannot set it afterwards');
});

test('round 51: one dropped server_now on a later load keeps the SOS family on the caseload, and Plus and the session on the family side', async (t) => {
  t.after(() => serverClock.setClockOffset(0));
  serverClock.setClockOffset(0);
  const dropped = (n: string) => (n === 'server_now' ? { data: null, error: { message: 'Network request failed' } } : null);
  const { loadPractice } = loadModule('src/store/proSync.ts', {
    '@/store/careMap': careMap,
    '@/store/sync': { readAll: sync.readAll, readAllIn: sync.readAllIn, isFamilyUnavailable: sync.isFamilyUnavailable, loadFamily: async () => ({ familyName: 'F', members: [] }) },
  });
  const link = sosLink();
  const rows = { organizations: [{ id: 'o', name: 'P', kind: 'crisis' }], family_links: [{ id: 'l', family_id: 'f', org_id: 'o', status: 'active', kind: 'crisis', scopes: {}, created_at: link.createdAt, expires_at: link.expiresAt }] };
  const staff = { orgId: 'o', staffId: 's', status: 'active' };
  const first = await loadPractice(table(rows, answer), staff, 'u', { assistant: [] });
  assert.equal(first.cases.length, 1);
  const later = await loadPractice(table(rows, (n) => dropped(n) ?? answer(n)), staff, 'u', { assistant: [] }, { prev: first });
  assert.equal(later.cases.length, 1, 'still on the caseload after one failed server_now');

  const plan = { own_until: new Date(Date.now() - FAST + H).toISOString(), sponsor_org: null, sponsor_until: null };
  const fam = { families: [{ id: 'f', name: 'F' }], family_members: [{ id: 'm', name: 'A', role: 'parent', status: 'active', user_id: 'u' }] };
  const good = (n: string) => (n === 'family_plan_status' ? { data: plan, error: null } : answer(n));
  const a = await sync.loadFamily(table(fam, good), 'f', 'u', { coach: [], chatBlockedCount: 0 }, { care: false });
  const b = await sync.loadFamily(table(fam, (n) => dropped(n) ?? good(n)), 'f', 'u', { coach: [], chatBlockedCount: 0 }, { care: false });
  assert.equal(a.premium, true);
  assert.equal(b.premium, true, 'Plus stays after one failed server_now');
  assert.equal(careMap.isLinkLive(link), true, 'and the fresh SOS session stays live');
});

test('round 50: the offset is taken at the middle of the request', async (t) => {
  t.after(() => serverClock.setClockOffset(0));
  // The device's clock is the test's own (a real timer under load fires late, and the middle moves with it).
  let now = Date.parse('2026-11-01T10:00:00.000Z');
  t.mock.method(Date, 'now', () => now);
  const at = now;
  // The server stamps the request 100 ms after it was sent; its answer is back 200 ms after it was sent.
  await serverClock.syncServerClock({ rpc: async () => { now += 200; return { data: new Date(at + 100).toISOString(), error: null }; } });
  assert.equal(serverClock.clockOffset(), 0, 'the middle of the request, not when it was sent (+100) or answered (-100)');
  // A server clock 5 s ahead: the same request reads +5000.
  await serverClock.syncServerClock({ rpc: async () => { const sent = now; now += 200; return { data: new Date(sent + 100 + 5000).toISOString(), error: null }; } });
  assert.equal(serverClock.clockOffset(), 5000);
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

test('round 51: the coaching offer after an SOS session counts its two weeks on the server clock', (t) => {
  t.after(() => serverClock.setClockOffset(0));
  const offers = loadModule('src/lib/serviceOffers.ts', { '@/store/careMap': careMap });
  const care = (links: object[]) => ({ links, orgs: [], staff: [], tasks: [], messages: [], sessions: [] }) as any;
  const D = 864e5;
  const server = Date.now() - FAST; // the server's now; the phone runs 25 h ahead
  serverClock.setClockOffset(-FAST);
  // Ended 13.5 days ago by the server: still offered (the phone alone would say 14.5 days).
  assert.equal(offers.recentSosEnded(care([{ status: 'revoked', kind: 'crisis', revokedAt: new Date(server - 13.5 * D).toISOString() }])), true);
  // Revoked 2 hours ago by the server: ended, by either clock.
  assert.equal(offers.recentSosEnded(care([{ status: 'revoked', kind: 'crisis', revokedAt: new Date(server - 2 * H).toISOString() }])), true);
  // A time after the server's now hasn't ended yet (by the phone alone it ended a day ago).
  assert.equal(offers.recentSosEnded(care([{ status: 'revoked', kind: 'crisis', revokedAt: new Date(server + 30 * 60e3).toISOString() }])), false);
});
