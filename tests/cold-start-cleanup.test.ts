import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as serverClock from '../src/lib/serverClock';
import { deferred, loadModule, tick } from './helpers/module';

// Year-end audit: every signed-in cold start ran the whole sign-out clean-up, since no account was loaded yet: reminders
// cancelled and the push token released, then waiting for that before reading the family. If that read failed the person
// had no dose, appointment, naloxone or outreach reminders. Launching offline with an expired token held the splash, and
// Crisis & Safety behind it, for as long as auth-js retried. FamilyStore with boundary doubles; its timers run 1:100.

const SCALE = 100;
const OWNER_KEY = 'familybridge:deviceOwner';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sessionOf = (id: string) => ({ user: { id }, access_token: `token-${id}` });

function harness(opts: { owner?: string | null; session?: () => Promise<any> } = {}) {
  const slots: any[] = [];
  let cursor = 0;
  const effects: (() => any)[] = [];
  const sameDeps = (a: any[], b: any[]) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const memo = (fn: any, deps: any[]) => {
    const i = cursor++;
    if (!slots[i] || !sameDeps(slots[i].deps, deps)) slots[i] = { deps, value: fn() };
    return slots[i].value;
  };
  const react = {
    createContext: () => ({ Provider: 'Provider' }), useContext: () => null,
    useState: (initial: any) => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], (next: any) => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }];
    },
    useRef: (initial: any) => { const i = cursor++; return slots[i] ?? (slots[i] = { current: initial }); },
    useCallback: (fn: any, deps: any[]) => memo(() => fn, deps), useMemo: memo,
    useEffect: (fn: any, deps: any[]) => {
      const i = cursor++;
      if (!slots[i] || !sameDeps(slots[i].deps, deps)) effects.push(() => { slots[i]?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; });
    },
  };
  const ops: string[] = [];
  const seen: any = { membershipOptions: [], loadOptions: [] };
  const io = {
    clearReminders: async () => {},
    unregisterPush: async () => {},
    membership: async (_uid: string): Promise<any> => ({ familyId: 'f1', memberId: 'm1', status: 'active' }),
    staff: async (_uid: string): Promise<any> => null,
    load: async (): Promise<any> => ({ familyId: 'f1', currentMemberId: 'm1', members: [{ id: 'm1', userId: 'A' }], coach: [] }),
    getSession: opts.session ?? (async () => ({ data: { session: null } })),
    signOut: async () => ({ error: null }),
  };
  const storage = new Map<string, string>();
  if (opts.owner) storage.set(OWNER_KEY, opts.owner);
  let emit: (event: string, s: any) => void = () => {};
  const sb = {
    rpc: async () => ({ data: false, error: null }), removeChannel: () => {},
    auth: {
      getSession: () => io.getSession(),
      onAuthStateChange: (cb: any) => { emit = cb; return { data: { subscription: { unsubscribe() {} } } }; },
      signOut: (...a: any[]) => { ops.push('auth.signOut'); return (io.signOut as any)(...a); },
    },
  };
  const seed = (): any => ({ familyId: undefined, currentMemberId: 'seed', members: [], coach: [], medications: [], appointments: [], meetings: [], chat: [] });
  const mod = loadModule('src/store/FamilyStore.tsx', {
    '@/i18n': { t: (s: string) => s },
    '@react-native-async-storage/async-storage': {
      getItem: async (k: string) => storage.get(k) ?? null, setItem: async (k: string, v: string) => { storage.set(k, v); }, removeItem: async (k: string) => { storage.delete(k); },
      getAllKeys: async () => [...storage.keys()], multiRemove: async (keys: string[]) => keys.forEach((k) => storage.delete(k)),
    },
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
    react, 'react/jsx-runtime': { jsx: (_: any, props: any) => ({ props }) },
    '@/data/seed': { seedFamily: seed },
    '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/lib/serverClock': serverClock, '@/lib/notify': { notifyFamily() {} },
    '@/lib/pendingConnect': { clearPendingCodes: async () => {} },
    '@/lib/authErrors': { friendlyAuthError: (s: string) => s },
    '@/lib/errors': { friendlyError: (s: string | null, fallback?: string) => s ?? fallback, alreadySetUp: () => false },
    '@/lib/purchases': { configurePurchases: async (u: string) => { ops.push(`purchases:${u}`); }, logOutPurchases: async () => { ops.push('logOutPurchases'); } },
    '@/lib/reminders': { clearReminders: () => { ops.push('clearReminders'); return io.clearReminders(); }, retryReminderCleanup: async () => {} },
    '@/lib/push': { registerForPush: async () => { ops.push('registerForPush'); return true; }, unregisterPush: () => { ops.push('unregisterPush'); return io.unregisterPush(); } },
    '@/lib/recoveryDays': {},
    '@/lib/supabase': { supabase: sb },
    '@/store/proSync': { findMyStaff: (_sb: any, uid: string) => io.staff(uid) },
    '@/store/sync': { findMyFamily: (_sb: any, uid: string, o: any) => { ops.push('read'); seen.membershipOptions.push(o); return io.membership(uid); }, loadFamily: (_a: any, _b: any, _c: any, _d: any, o: any) => { seen.loadOptions.push(o); return io.load(); }, pushDiff: async () => ({ errors: [], events: [], sent: 1 }), subscribeFamily: () => ({ main: {}, events: {} }) },
  }, {
    setTimeout: (cb: any, ms: number) => setTimeout(cb, ms / SCALE), clearTimeout,
  });
  const modes: string[] = [];
  const render = () => {
    cursor = 0;
    const value = mod.FamilyProvider({ children: null }).props.value;
    effects.splice(0).forEach((fn) => fn());
    if (modes.at(-1) !== value.mode) modes.push(value.mode);
    return value;
  };
  render();
  const settle = async () => { for (let i = 0; i < 12; i++) { await tick(); render(); } };
  /** Keep rendering until the mode is `mode` (the store's timers run on real, scaled time). */
  const until = async (mode: string, ms = 1500) => {
    const by = Date.now() + ms;
    while (render().mode !== mode && Date.now() < by) await wait(2);
    assert.equal(render().mode, mode, `modes: ${modes.join(' > ')}`);
  };
  return { render, settle, until, ops, io, storage, modes, seen, emit: (e: string, s: any) => emit(e, s) };
}
const signedIn = (id: string) => async () => ({ data: { session: sessionOf(id) } });
const CLEANUP = ['clearReminders', 'unregisterPush', 'logOutPurchases'];
const cleanupOps = (ops: string[]) => ops.filter((o) => CLEANUP.includes(o));

test('year-end: a cold start of the same account goes straight to the read: its reminders and token stay', async () => {
  const h = harness({ owner: 'A', session: signedIn('A') });
  await h.settle();
  assert.equal(h.render().mode, 'synced');
  assert.deepEqual(cleanupOps(h.ops), []);
  assert.equal(h.storage.get(OWNER_KEY), 'A');
  assert.ok(h.ops.includes('registerForPush') && h.ops.includes('purchases:A'));
});

test('year-end: when that first read fails, the person still has their reminders and push', async () => {
  const h = harness({ owner: 'A', session: signedIn('A') });
  h.io.membership = async () => { throw new Error('Network request failed'); };
  await h.settle();
  assert.equal(h.render().mode, 'offline');
  assert.deepEqual(cleanupOps(h.ops), []);
  assert.equal(h.storage.get(OWNER_KEY), 'A');
});

test('year-end: another account on this device: the last one\'s reminders and token are cleared first, and it never sees them', async () => {
  const h = harness({ owner: 'A', session: signedIn('B') });
  await h.settle();
  assert.equal(h.render().mode, 'synced');
  const read = h.ops.indexOf('read');
  for (const op of CLEANUP) assert.ok(h.ops.indexOf(op) >= 0 && h.ops.indexOf(op) < read, `${op} before the read: ${h.ops.join(', ')}`);
  assert.equal(h.storage.get(OWNER_KEY), 'B', 'the device now holds B\'s');
});

test('year-end: nothing saved about the device (an upgrade): it cleans up once, and the next start does not', async () => {
  const first = harness({ session: signedIn('A') });
  await first.settle();
  assert.ok(first.ops.includes('clearReminders'));
  assert.equal(first.storage.get(OWNER_KEY), 'A');
});

test('year-end: a signed-out launch still cleans up, and the device is then nobody\'s', async () => {
  const h = harness({ owner: 'A' });
  await h.settle();
  assert.equal(h.render().mode, 'signedOut');
  assert.ok(h.ops.includes('clearReminders') && h.ops.includes('unregisterPush'));
  assert.equal(h.storage.has(OWNER_KEY), false);
});

test('year-end: a sign-in in the same run cleans up whoever it is: the launch\'s shortcut was only for that launch', async () => {
  const h = harness({ owner: 'A' });
  await h.settle();
  h.ops.length = 0;
  h.emit('SIGNED_IN', sessionOf('A'));
  await h.settle();
  assert.ok(h.ops.includes('clearReminders'));
  assert.equal(h.storage.get(OWNER_KEY), 'A');
});

test('year-end: signing out clears the record, so another account\'s next start cleans up', async () => {
  const h = harness({ owner: 'A', session: signedIn('A') });
  await h.settle();
  await h.render().signOut();
  assert.equal(h.storage.has(OWNER_KEY), false);
  assert.ok(h.ops.indexOf('clearReminders') < h.ops.indexOf('auth.signOut'));
});

test('year-end: a clean-up that hangs never blocks the read or sign-out; the record waits for it', async () => {
  const hung = deferred();
  const h = harness({ owner: 'A', session: signedIn('B') });
  h.io.unregisterPush = () => hung.promise;
  await h.until('synced');
  assert.equal(h.storage.has(OWNER_KEY), false, 'not B\'s until A\'s are known to be gone');
  assert.ok(!h.ops.includes('purchases:B'), 'the store login waits its turn behind the logout');
  hung.resolve(undefined);
  await h.settle();
  assert.equal(h.storage.get(OWNER_KEY), 'B');
  assert.ok(h.ops.includes('purchases:B'));

  const stuck = harness({ owner: 'A', session: signedIn('A') });
  await stuck.settle();
  stuck.io.clearReminders = () => new Promise(() => {});
  await stuck.render().signOut();
  assert.ok(stuck.ops.includes('auth.signOut'), 'signed out all the same');
  assert.equal(stuck.render().mode, 'signedOut');
});

test('year-end: reminders that could not be cleared leave no record: the next start tries again', async () => {
  const h = harness({ owner: 'A', session: signedIn('B') });
  h.io.clearReminders = async () => { throw new Error('native failure'); };
  await h.settle();
  assert.equal(h.render().mode, 'synced');
  assert.equal(h.storage.has(OWNER_KEY), false);
});

test('year-end: an account that became a practice\'s has no family reminders left, without the launch clean-up', async () => {
  const h = harness({ owner: 'A', session: signedIn('A') });
  h.io.staff = async () => ({ orgId: 'o', staffId: 's', status: 'active' });
  await h.settle();
  assert.equal(h.render().mode, 'pro');
  assert.ok(h.ops.includes('clearReminders'));
  assert.ok(!h.ops.includes('unregisterPush'));
});

test('year-end: a session read that takes too long opens the offline screen; TOKEN_REFRESHED loads the account, with no splash and no clean-up', async () => {
  const slow = deferred<any>();
  const h = harness({ owner: 'A', session: () => slow.promise });
  await h.until('offline');
  assert.deepEqual(h.ops, [], 'nothing was read or cleaned');
  h.io.getSession = signedIn('A'); // refreshed: session reads answer again
  h.emit('TOKEN_REFRESHED', sessionOf('A'));
  await h.settle();
  assert.equal(h.render().mode, 'synced');
  assert.deepEqual(cleanupOps(h.ops), []);
  assert.ok(!h.modes.slice(h.modes.indexOf('offline')).includes('loading'), `modes: ${h.modes.join(' > ')}`);
  // The session read's own late answer changes nothing now.
  h.ops.length = 0;
  slow.resolve({ data: { session: sessionOf('A') } });
  await h.settle();
  assert.deepEqual(h.ops, []);
});

test('year-end: the late answer itself opens the account, or says there is none, or leaves the offline screen up', async () => {
  const withSession = deferred<any>();
  const a = harness({ owner: 'A', session: () => withSession.promise });
  await a.until('offline');
  withSession.resolve({ data: { session: sessionOf('A') } });
  await a.settle();
  assert.equal(a.render().mode, 'synced');

  const none = deferred<any>();
  const b = harness({ owner: 'A', session: () => none.promise });
  await b.until('offline');
  none.resolve({ data: { session: null } });
  await b.settle();
  assert.equal(b.render().mode, 'signedOut');

  const failed = deferred<any>();
  const c = harness({ owner: 'A', session: () => failed.promise });
  await c.until('offline');
  failed.resolve({ data: { session: null }, error: { name: 'AuthRetryableFetchError' } });
  await c.settle();
  assert.equal(c.render().mode, 'offline');
  assert.deepEqual(cleanupOps(c.ops), [], 'not a sign-out');
});

test('year-end: Retry behind the offline screen does not wait out the retries either', async () => {
  const h = harness({ owner: 'A', session: () => new Promise(() => {}) });
  await h.until('offline');
  const t0 = Date.now();
  await h.render().refresh();
  assert.ok(Date.now() - t0 < 500);
  assert.equal(h.render().mode, 'offline');
});

test('year-end: the splash has a limit while the account loads; the read goes on and a late answer still opens the app', async () => {
  const membership = deferred<any>();
  const h = harness({ owner: 'A', session: signedIn('A') });
  h.io.membership = () => membership.promise;
  await h.until('offline');
  membership.resolve({ familyId: 'f1', memberId: 'm1', status: 'active' });
  await h.settle();
  assert.equal(h.render().mode, 'synced');
});

test('year-end: the first membership read has no automatic retries while the splash is up; later reads keep them', async () => {
  const h = harness({ owner: 'A', session: signedIn('A') });
  await h.settle();
  assert.deepEqual(h.seen.membershipOptions, [{ noRetry: true }]);
  await h.render().refresh();
  assert.deepEqual(h.seen.membershipOptions[1], { noRetry: false });
});

test('year-end: an explicit read of the family has an overall deadline', async () => {
  const h = harness({ owner: 'A', session: signedIn('A') });
  await h.settle();
  assert.ok(h.seen.loadOptions[0].deadlineMs > 0);
});
