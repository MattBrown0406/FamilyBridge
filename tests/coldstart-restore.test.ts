import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as serverClock from '../src/lib/serverClock';
import { loadModule, tick } from './helpers/module';

// Round 68: restoring this device's stored session at a cold start is no change of account. Reminders, the push token
// and the purchases account stay, also when the first read fails (offline); a real sign-in still tears them down.
// (Harness from the auditor's repro.)
function harness(opts: { loadFails: boolean; offline?: boolean; stored?: boolean; initEvent?: string; sessionFailsOnce?: boolean; disk?: Record<string, string>; releaseFails?: boolean }) {
  const slots: any[] = [];
  let cursor = 0;
  const effects: (() => any)[] = [];
  const sameDeps = (a: any[], b: any[]) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const memo = (fn: any, deps: any[]) => { const i = cursor++; if (!slots[i] || !sameDeps(slots[i].deps, deps)) slots[i] = { deps, value: fn() }; return slots[i].value; };
  const react = {
    createContext: () => ({ Provider: 'Provider' }), useContext: () => null,
    useState: (init: any) => { const i = cursor++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], (n: any) => { slots[i] = typeof n === 'function' ? n(slots[i]) : n; }]; },
    useRef: (init: any) => { const i = cursor++; return slots[i] ?? (slots[i] = { current: init }); },
    useCallback: (fn: any, deps: any[]) => memo(() => fn, deps), useMemo: memo,
    useEffect: (fn: any, deps: any[]) => { const i = cursor++; if (!slots[i] || !sameDeps(slots[i].deps, deps)) effects.push(() => { slots[i]?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
  };
  const log: string[] = [];
  let authCb: any = null;
  const stored = { user: { id: 'u1' }, access_token: 'tok' };
  const seed = (): any => ({ familyId: undefined, currentMemberId: 'm1', members: [], coach: [], chatBlockedCount: 0, medications: [], appointments: [], meetings: [], chat: [] });
  const fam = (): any => ({ ...seed(), familyId: 'fam', members: [{ id: 'm1', name: 'A', role: 'parent', userId: 'u1' }] });
  // The device's storage, as auth-js keeps the session under its storage key.
  const disk = new Map<string, string>([...(opts.stored === false ? [] : [['sb-auth', JSON.stringify(stored)]] as [string, string][]), ...Object.entries(opts.disk ?? {})]);
  const sb = { rpc: async () => ({ data: false, error: null }), removeChannel: () => {}, auth: {
    storageKey: 'sb-auth',
    // auth-js's initialize() can send its own event for the stored session before getSession answers (round 69).
    getSession: async () => {
      if (opts.initEvent) { const e = opts.initEvent; opts.initEvent = undefined; await authCb(e, stored); }
      if (opts.sessionFailsOnce) { opts.sessionFailsOnce = false; return { data: { session: null }, error: new Error('Network request failed') }; }
      return { data: { session: opts.stored === false ? null : stored }, error: null };
    },
    signInWithPassword: async () => { const s2 = { user: { id: 'u2' }, access_token: 't2' }; disk.set('sb-auth', JSON.stringify(s2)); authCb('SIGNED_IN', s2); return { data: { session: s2 }, error: null }; },
    onAuthStateChange: (cb: any) => { authCb = cb; return { data: { subscription: { unsubscribe() {} } } }; },
  } };
  const mod = loadModule('src/store/FamilyStore.tsx', {
    '@/i18n': { t: (s: string) => s },
    '@react-native-async-storage/async-storage': { getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => { disk.set(k, v); }, removeItem: async (k: string) => { disk.delete(k); } },
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
    react, 'react/jsx-runtime': { jsx: (_: any, props: any) => ({ props }) },
    '@/data/seed': { seedFamily: seed },
    '@/lib/dates': { dayKey: () => '2026-11-02' }, '@/lib/serverClock': serverClock, '@/lib/notify': { notifyFamily() {} },
    '@/lib/pendingConnect': { clearPendingCodes: async () => {}, clearPendingInvite: async () => {}, markFreshFamily: async () => {}, clearFreshFamily: async () => {} },
    '@/lib/authErrors': { friendlyAuthError: (s: string) => s },
    '@/lib/errors': { friendlyError: (s: string | null, f?: string) => s ?? f, alreadySetUp: () => false },
    '@/lib/purchases': { configurePurchases: async () => {}, logOutPurchases: async () => { log.push('logOutPurchases'); } },
    '@/lib/reminders': { clearReminders: async () => { log.push('clearReminders'); }, retryReminderCleanup: async () => {} },
    '@/lib/push': { registerForPush: async (uid: string) => { log.push(`claim:${uid}`); return true; }, unregisterPush: async () => { log.push('release'); return !opts.releaseFails; } },
    '@/lib/recoveryDays': { withEditedStart: (_p: any, n: any) => n },
    '@/lib/supabase': { supabase: sb }, '@/store/proSync': { findMyStaff: async () => { if (opts.offline) throw new Error('Network request failed'); return null; } },
    '@/store/sync': {
      findMyFamily: async () => ({ familyId: 'fam', memberId: 'm1', status: 'active' }),
      loadFamily: async () => { if (opts.loadFails) throw new Error('Network request failed'); return fam(); },
      pushDiff: async () => ({ errors: [], events: [], sent: 0 }), subscribeFamily: () => ({ main: {}, events: {} }),
    },
  });
  const render = () => { cursor = 0; const v = mod.FamilyProvider({ children: null }).props.value; effects.splice(0).forEach((fn) => fn()); return v; };
  render();
  return { render, log, emit: (event: string, s: any) => authCb(event, s), stored, disk };
}
const settle = async (h: any) => { for (let i = 0; i < 20; i++) { await tick(); h.render(); } };
const TEARDOWN = ['clearReminders', 'release', 'logOutPurchases'];

test('a restored session whose first read fails keeps reminders, the push token and purchases', async () => {
  for (const offline of [false, true]) {
    const h = harness({ loadFails: true, offline });
    await settle(h);
    assert.equal(h.render().mode, 'offline');
    for (const x of TEARDOWN) assert.ok(!h.log.includes(x), `${offline ? 'no signal' : 'server error'}: ${x} in ${h.log}`);
  }
});

test('a restored session whose read works keeps the token and claims it, with nothing released first', async () => {
  const h = harness({ loadFails: false });
  await settle(h);
  assert.equal(h.render().mode, 'synced');
  assert.deepEqual(h.log.filter((x) => TEARDOWN.includes(x)), []);
  assert.ok(h.log.includes('claim:u1'));
});

test('INITIAL_SESSION for the stored session is a restore too', async () => {
  const h = harness({ loadFails: true });
  h.emit('INITIAL_SESSION', h.stored);
  await settle(h);
  assert.deepEqual(h.log.filter((x) => TEARDOWN.includes(x)), []);
});

test('a real sign-in (no stored session at start) still tears down first', async () => {
  const h = harness({ loadFails: true, stored: false });
  await settle(h);
  assert.equal(h.render().mode, 'signedOut');
  assert.ok(TEARDOWN.every((x) => h.log.includes(x)), 'the start with no session cleans up: ' + h.log);
  h.log.length = 0;
  h.emit('SIGNED_IN', { user: { id: 'u2' }, access_token: 't2' });
  await settle(h);
  assert.ok(TEARDOWN.every((x) => h.log.includes(x)), 'signing in tears down: ' + h.log);
});

for (const ev of ['TOKEN_REFRESHED', 'SIGNED_IN']) {
  test(`round 69: auth-js sends ${ev} for the stored session before getSession answers, and the read fails: still a restore`, async () => {
    const h = harness({ loadFails: true, initEvent: ev });
    await settle(h);
    assert.equal(h.render().mode, 'offline');
    assert.deepEqual(h.log.filter((x) => TEARDOWN.includes(x)), [], ev);
  });
}

test('round 69: an explicit sign-in (after a start with no session) still tears down, though its SIGNED_IN comes first', async () => {
  const h = harness({ loadFails: false, stored: false });
  await settle(h);
  h.log.length = 0;
  assert.equal(await h.render().signIn('b@example.invalid', 'x'), null);
  await settle(h);
  assert.ok(TEARDOWN.every((x) => h.log.includes(x)), h.log.join(','));
});

test('round 69: a sign-in by another account while one is restored is never a restore', async () => {
  const h = harness({ loadFails: false });
  await settle(h);
  assert.equal(h.render().mode, 'synced');
  h.log.length = 0;
  h.emit('SIGNED_OUT', null);
  await settle(h);
  h.log.length = 0;
  h.emit('SIGNED_IN', { user: { id: 'u1' }, access_token: 'tok3' });
  await settle(h);
  assert.ok(TEARDOWN.every((x) => h.log.includes(x)), 'the stored account signing in again after a sign-out: ' + h.log.join(','));
});

test('round 69: the offline start\'s Retry reads the stored session back as a restore', async () => {
  const h = harness({ loadFails: true, sessionFailsOnce: true });
  await settle(h);
  assert.equal(h.render().mode, 'offline');
  await h.render().refresh();
  await settle(h);
  assert.equal(h.render().mode, 'offline', 'the read still fails');
  assert.deepEqual(h.log.filter((x) => TEARDOWN.includes(x)), []);
});

test('round 69: the offline start\'s TOKEN_REFRESHED once the signal is back is a restore too', async () => {
  const h = harness({ loadFails: true, sessionFailsOnce: true });
  await settle(h);
  assert.equal(h.render().mode, 'offline');
  h.emit('TOKEN_REFRESHED', h.stored);
  await settle(h);
  assert.equal(h.render().mode, 'offline', 'the read still fails');
  assert.deepEqual(h.log.filter((x) => TEARDOWN.includes(x)), []);
});

const OWNER = 'familybridge:device:owner';
const OWED = 'familybridge:device:cleanupOwed';

test('round 69 (2): a restore cleans up first when the device\'s token and reminders are another account\'s', async () => {
  const h = harness({ loadFails: true, disk: { [OWNER]: 'uA' } });
  await settle(h);
  assert.equal(h.render().mode, 'offline');
  assert.ok(TEARDOWN.every((x) => h.log.includes(x)), h.log.join(','));
  assert.equal(h.disk.get(OWED), undefined, 'done: nothing owed');
  assert.equal(h.disk.get(OWNER), undefined, 'and no owner until a landing claims it');
});

test('round 69 (2): a restore finishes a clean-up that was owed (a failed release, or the app closed meanwhile)', async () => {
  const h = harness({ loadFails: true, disk: { [OWNER]: 'u1', [OWED]: '1' } });
  await settle(h);
  assert.ok(TEARDOWN.every((x) => h.log.includes(x)), h.log.join(','));
  assert.equal(h.disk.get(OWED), undefined);
});

test('round 69 (2): the device\'s own account with nothing owed: nothing torn down, and the landing records the owner', async () => {
  const h = harness({ loadFails: false, disk: { [OWNER]: 'u1' } });
  await settle(h);
  assert.equal(h.render().mode, 'synced');
  assert.deepEqual(h.log.filter((x) => TEARDOWN.includes(x)), []);
  assert.equal(h.disk.get(OWNER), 'u1');
});

test('round 69 (2): a teardown whose release fails stays owed; one that goes through clears it', async () => {
  const o = { loadFails: false, releaseFails: true };
  const h = harness(o);
  await settle(h);
  assert.equal(h.disk.get(OWNER), 'u1');
  // Another account on this phone, whose first read fails (so nothing claims the token for it).
  o.loadFails = true;
  h.emit('SIGNED_IN', { user: { id: 'u2' }, access_token: 't2' });
  await settle(h);
  assert.equal(h.render().mode, 'offline');
  assert.ok(h.log.includes('release'));
  assert.equal(h.disk.get(OWED), '1', 'the release failed: still owed');
  const ok = harness({ loadFails: true, stored: false, disk: { [OWED]: '1', [OWNER]: 'u1' } });
  await settle(ok);
  assert.equal(ok.render().mode, 'signedOut');
  assert.equal(ok.disk.get(OWED), undefined, 'the start with no session finished it');
});
