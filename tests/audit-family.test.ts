import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as serverClock from '../src/lib/serverClock';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { todayReminders } from './helpers/todayReminders';
import { familyDataOff } from './helpers/module';

/** An update double that also answers .select('id') (pushDiff reads back the rows its updates changed). */
const selectable = (o: { eq: (...a: any[]) => Promise<any> }) => ({ eq: (...a: any[]) => { const p = o.eq(...a); return Object.assign(p, { eq: () => p, select: () => p }); } });

// Execute the actual modules with boundary doubles; no native runtime, network,
// real accounts, or reimplementation of the functions under test.
function loadModule(path: string, deps: Record<string, any>, globals: Record<string, any> = {}) {
  const source = process.env.AUDIT_BASELINE
    ? execFileSync('git', ['show', `${process.env.AUDIT_BASELINE}:${path}`], { encoding: 'utf8' })
    : readFileSync(path, 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText;
  const exports: any = {};
  const require = (name: string) => {
    if (name === '@/lib/androidChannel' && !(name in deps)) return loadModule('src/lib/androidChannel.ts', deps, globals);
    if (name === '@/lib/demoAge' && !(name in deps)) return { demoIsStale: () => false };
    // 7.0 anonymous usage counts: nothing is sent from these tests (usage.test.ts tests them).
    if (name === '@/lib/usage' && !(name in deps)) return { track() {} };
    // The admin check's bounded retry (December 2): a plain function, the real one.
    if (name === '@/lib/adminCheck' && !(name in deps)) return loadModule('src/lib/adminCheck.ts', {});
    // How a typed code is read (December 2): a plain function, the real one.
    if (name === '@/lib/codes' && !(name in deps)) return loadModule('src/lib/codes.ts', {});
    // 7.0 data layer: the store's cache and offline queue are off here (data-layer7.test.ts tests them).
    if (name === '@/data/familyData' && !(name in deps)) return familyDataOff();
    if (['@/data/accountData', '@/data/familyStart', '@/data/sessionRead', '@/store/familyOnboarding'].includes(name) && !(name in deps)) return loadModule(`src/${name.slice(2)}.ts`, deps, globals);
    // 7.0 data layer: the features' table specs (src/data/features) load with the importer's own dependencies.
    if (/^@\/data\/features\/[a-z]+$/i.test(name) && !(name in deps)) return loadModule(`src/${name.slice(2)}.ts`, deps);
    assert.ok(name in deps, `Missing dependency double: ${name}`);
    return deps[name];
  };
  new Function('require', 'exports', ...Object.keys(globals), code)(require, exports, ...Object.values(globals));
  return exports;
}
function deferred<T = any>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const tick = () => new Promise<void>((r) => setImmediate(r));
// Not in older baselines (nothing there imports it).
const recoveryDays = (() => { try { return loadModule('src/lib/recoveryDays.ts', { '@/lib/dates': {} }); } catch { return {}; } })();
const seed = (): any => ({ familyId: 'family-a', currentMemberId: 'member-a', members: [],
  coach: [], chatBlockedCount: 0, medications: [], appointments: [], meetingGoals: {},
  financeRequests: [], meetings: [], doseLogs: [], chat: [], boundaries: [], goals: [],
  agenda: [], wins: [], checkIns: [], careTeam: [], drugTests: [], letters: [], conversations: [] });

function storeHarness(opts: { getSession?: () => Promise<any> } = {}) {
  const slots: any[] = [];
  let cursor = 0;
  const effects: (() => any)[] = [];
  const sameDeps = (a: any[], b: any[]) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const memo = (fn: any, deps: any[]) => {
    const i = cursor++;
    if (!slots[i] || !sameDeps(slots[i].deps, deps)) slots[i] = { deps, value: fn() };
    return slots[i].value;
  };
  let authChange: (event: string, session: any) => void = () => { throw new Error('Auth effect not mounted'); };
  let foreground: (state: string) => void = () => {};
  let signOutCalls = 0;
  const signOutScopes: (string | undefined)[] = [];
  let cleanupCalls = 0;
  let cleanup = async () => {};
  let retryCleanup = async () => {};
  const persisted: { key: string; value: string }[] = [];
  let onChange!: () => void;
  const timers = new Map<number, () => Promise<void>>();
  let timerId = 0;
  let session: any = null;
  const removedKeys: string[] = [];
  let signOutResult: (() => Promise<any>) | null = null;
  // What supabase.auth.getSession answers: the session, unless a test makes the token refresh fail.
  let getSession: () => Promise<any> = opts.getSession ?? (async () => ({ data: { session }, error: null }));
  const admin = deferred();
  let load: (...args: any[]) => Promise<any> = async () => seed();
  let push: (...args: any[]) => Promise<any> = async () => ({ errors: [], events: [] });
  let writes = 0;
  let rpc = async (_name: string, _args: any): Promise<any> => ({ data: 'created-id', error: null });
  let storageRead = async (_key: string): Promise<string | null> => null;
  let membership = async (): Promise<any> => ({ familyId: 'family-a', status: 'active' });
  const followupWrites: any[] = [];
  let followupError: any = null;
  // What the reset page keeps of its link, and how often the confirmation page's answer was dropped (sign-out clears both).
  const resetLink = (() => { try { return loadModule('src/lib/resetLink.ts', {}); } catch { return {}; } })();
  let confirmForgets = 0;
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
      if (!slots[i] || !sameDeps(slots[i].deps, deps)) effects.push(() => {
        slots[i]?.cleanup?.();
        slots[i] = { deps, cleanup: fn() };
      });
    },
  };
  const sb = { rpc: (name: string, args: any) => name === 'is_app_admin' ? admin.promise : rpc(name, args),
    from: () => ({ update: (value: any) => selectable({ eq: async () => { followupWrites.push(value); return { error: followupError }; } }) }),
    removeChannel: () => {}, auth: {
    signInWithPassword: async () => { session = { user: { id: 'user-a' } }; authChange('SIGNED_IN', session); return { data: { session }, error: null }; },
    getSession: () => getSession(), storageKey: 'sb-test-auth-token', signOut: async (o?: { scope?: string }) => { signOutCalls++; signOutScopes.push(o?.scope); if (signOutResult) return signOutResult(); session = null; authChange('SIGNED_OUT', null); return { error: null }; },
    onAuthStateChange: (cb: typeof authChange) => { authChange = cb; return { data: { subscription: { unsubscribe() {} } } }; },
  } };
  const module = loadModule('src/store/FamilyStore.tsx', {
    '@/i18n': { t: (s: string) => s },
    '@react-native-async-storage/async-storage': { getItem: (key: string) => storageRead(key), setItem: async (key: string, value: string) => { persisted.push({ key, value }); }, removeItem: async (key: string) => { removedKeys.push(key); } },
    'react-native': { AppState: { addEventListener: (_: string, cb: typeof foreground) => { foreground = cb; return { remove() {} }; } } },
    react, 'react/jsx-runtime': { jsx: (_: any, props: any) => ({ props }) },
    '@/data/seed': { seedFamily: () => ({ ...seed(), familyId: undefined }) },
    '@/lib/dates': { dayKey: () => '2026-09-29' }, '@/lib/serverClock': serverClock, '@/lib/notify': { notifyFamily() {} },
    '@/lib/pendingConnect': { clearPendingCodes: async () => {}, clearPendingInvite: async () => {}, markFreshFamily: async () => {}, clearFreshFamily: async () => {} },
    '@/lib/authErrors': { friendlyAuthError: (s: string) => s },
    '@/lib/confirmLink': { CONFIRM_REDIRECT: 'https://app.familybridgeapp.com/email-confirmed', forgetConfirmation: () => { confirmForgets++; } },
    '@/lib/resetLink': resetLink,
    '@/lib/errors': { friendlyError: (s: string | null, fallback?: string) => s ?? fallback, alreadySetUp: (s: string) => /already a member|already on a practice/.test(s ?? '') },
    '@/lib/purchases': { configurePurchases: async () => {}, logOutPurchases: async () => {} },
    '@/lib/reminders': { clearReminders: () => { cleanupCalls++; return cleanup(); }, retryReminderCleanup: () => retryCleanup() },
    '@/lib/push': { registerForPush: async () => {}, unregisterPush: async () => {} },
    '@/lib/recoveryDays': recoveryDays,
    '@/lib/supabase': { supabase: sb }, '@/store/proSync': { findMyStaff: async () => null },
    '@/store/sync': {
      findMyFamily: () => membership(),
      loadFamily: (...args: any[]) => load(...args),
      pushDiff: (...args: any[]) => { writes++; return push(...args); },
      subscribeFamily: (_: any, __: any, cb: () => void) => { onChange = cb; return {}; },
    },
  }, { setTimeout: (cb: any) => { timers.set(++timerId, cb); return timerId; }, clearTimeout: (id: number) => timers.delete(id) });
  const render = () => { cursor = 0; const result = module.FamilyProvider({ children: null }).props.value; effects.splice(0).forEach((fn) => fn()); return result; };
  render();
  return { render, admin, followupWrites, setFollowupError: (error: any) => { followupError = error; }, setRpc: (fn: typeof rpc) => { rpc = fn; },
    setGetSession: (fn: typeof getSession) => { getSession = fn; }, removedKeys, setSignOut: (fn: typeof signOutResult) => { signOutResult = fn; }, mySession: async () => ({ data: { session }, error: null }),
    setStorageRead: (fn: typeof storageRead) => { storageRead = fn; }, setMembership: (fn: typeof membership) => { membership = fn; }, setLoad: (fn: typeof load) => { load = fn; }, setPush: (fn: typeof push) => { push = fn; },
    emit: (event: string, next: any) => { session = next; authChange(event, next); },
    resetLink, confirmForgets: () => confirmForgets,
    foreground: () => foreground('active'), persisted,
    setCleanup: (fn: typeof cleanup) => { cleanup = fn; }, setRetryCleanup: (fn: typeof retryCleanup) => { retryCleanup = fn; },
    cleanupCalls: () => cleanupCalls, signOutCalls: () => signOutCalls, signOutScopes,
    writes: () => writes,
    realtime: () => { onChange(); const cb = [...timers.values()].at(-1)!; timers.clear(); return cb(); },
  };
}

for (const method of ['createFamily', 'joinFamily', 'createOrg', 'joinOrg'] as const) {
  test(`second audit: late ${method} cannot strand a signed-out user on loading`, async () => {
    const h = storeHarness();
    await h.render().signIn('a@example.invalid', 'test-only');
    const response = deferred();
    h.setRpc(() => response.promise);
    const args = method === 'createOrg' ? ['Practice', 'coach', { name: 'A', title: '' }] : ['NameOrCode', { name: 'A', role: 'parent', relation: 'Parent', title: '' }];
    const saving = h.render()[method](...args);
    await h.render().signOut();
    response.resolve({ data: 'created-id', error: null });
    await saving;
    assert.equal(h.render().mode, 'signedOut');
    assert.equal(h.followupWrites.length, 0);
  });
  test(`second audit: stale ${method} callback cannot start an RPC for the next account`, async () => {
    const h = storeHarness();
    await h.render().signIn('a@example.invalid', 'test-only');
    const action = h.render()[method];
    await h.render().signOut();
    h.emit('SIGNED_IN', { user: { id: 'user-b' } });
    await tick();
    let calls = 0;
    h.setRpc(async () => { calls++; return { data: 'created-id', error: null }; });
    const args = method === 'createOrg' ? ['Practice', 'coach', { name: 'A', title: '' }] : ['NameOrCode', { name: 'A', role: 'parent', relation: 'Parent', title: '' }];
    await action(...args);
    assert.equal(calls, 0);
  });
}

test('second audit: failure to save a new family recovery date is visible without repeating creation', async () => {
  const h = storeHarness();
  await h.render().signIn('a@example.invalid', 'test-only');
  h.setFollowupError({ message: 'date update rejected' });
  const { error, created } = await h.render().createFamily('Family', { name: 'A', role: 'parent', relation: 'Parent' }, '2020-01-01');
  assert.equal(error, 'date update rejected');
  assert.equal(created, true, 'the family was made; only its start date did not save');
  assert.equal(h.render().syncError, 'date update rejected');
  assert.equal(h.render().mode, 'synced');
});

test('second audit: leaving demo invalidates its delayed storage restoration', async () => {
  const h = storeHarness();
  await tick();
  const saved = deferred<string | null>();
  h.setStorageRead(() => saved.promise);
  h.render().startDemo();
  h.render().leaveDemo();
  saved.resolve(JSON.stringify({ ...seed(), version: 1, coach: ['old demo'] }));
  await tick();
  assert.equal(h.render().mode, 'signedOut');
  assert.deepEqual(h.render().state.coach, []);
});

for (const stage of ['membership', 'family'] as const) {
  test(`second audit: transient realtime ${stage} failure preserves synced state and the next event recovers`, async () => {
    const h = storeHarness();
    await h.render().signIn('a@example.invalid', 'test-only');
    const before = h.render().state;
    const fail = async () => { throw new Error('temporary read failure'); };
    if (stage === 'membership') h.setMembership(fail);
    else h.setLoad(fail);
    await h.realtime();
    const failed = h.render();

    let reads = 0;
    h.setMembership(async () => ({ familyId: 'family-a', status: 'active' }));
    h.setLoad(async () => { reads++; return { ...seed(), familyName: 'Recovered family' }; });
    await h.realtime();
    assert.equal(reads, 1, 'the next event must retry without a manual refresh or token refresh');
    assert.equal(failed.mode, 'synced');
    assert.equal(failed.state, before, 'retain the last known private snapshot on transient errors');
    assert.equal(failed.syncError, 'temporary read failure');
    assert.equal(h.render().mode, 'synced');
    assert.equal(h.render().state.familyName, 'Recovered family');
    assert.equal(h.render().syncError, null);

    h.setMembership(async () => null);
    await h.realtime();
    assert.equal(h.render().mode, 'noFamily', 'recovery must not bypass membership revalidation');
    assert.equal(h.render().state.familyId, undefined);
  });
}

for (const initial of [true, false]) {
  test(`second audit: ${initial ? 'initial loading' : 'explicit refresh'} read failure still offers offline retry`, async () => {
    const h = storeHarness();
    if (!initial) await h.render().signIn('a@example.invalid', 'test-only');
    h.setLoad(async () => { throw new Error('temporary read failure'); });
    if (initial) await h.render().signIn('a@example.invalid', 'test-only');
    else await h.render().refresh();
    assert.equal(h.render().mode, 'offline');
    assert.equal(h.render().syncError, 'temporary read failure');
    h.setLoad(async () => seed());
    await h.render().refresh();
    assert.equal(h.render().mode, 'synced');
    assert.equal(h.render().syncError, null);
  });
}

test('second audit: revoked family membership clears cached state on realtime refresh', async () => {
  const h = storeHarness();
  await h.render().signIn('a@example.invalid', 'test-only');
  h.setMembership(async () => null);
  await h.realtime();
  assert.equal(h.render().mode, 'noFamily');
  assert.equal(h.render().state.familyId, undefined);
});

// Round 52: once the access token expired and its refresh failed, supabase-js drops the session (getSession: null, or
// an error) and reads go out with the anon key; row security answers with empty lists, so no family is found. That
// is a failed read, not "no family": no onboarding screen and no clearing of reminders.
const refreshFailed = [
  async () => ({ data: { session: null }, error: { name: 'AuthRetryableFetchError', message: 'Network request failed' } }),
  async () => ({ data: { session: null }, error: null }),
];
test('round 52: no family found while the session cannot be confirmed keeps the family on a live change, then reads again on TOKEN_REFRESHED', async () => {
  for (const failed of refreshFailed) {
    const h = storeHarness();
    await h.render().signIn('a@example.invalid', 'test-only');
    assert.equal(h.render().mode, 'synced');
    const cleanups = h.cleanupCalls();
    h.setMembership(async () => null);
    h.setGetSession(failed);
    await h.realtime();
    assert.equal(h.render().mode, 'synced');
    assert.equal(h.render().state.familyId, 'family-a');
    assert.equal(h.cleanupCalls(), cleanups, 'reminders kept');
    // The token is refreshed: read again (with this account's session the family is found).
    h.setMembership(async () => ({ familyId: 'family-a', status: 'active' }));
    h.setGetSession(h.mySession);
    let loads = 0;
    h.setLoad(async () => { loads++; return seed(); });
    h.emit('TOKEN_REFRESHED', { user: { id: 'user-a' }, access_token: 'refreshed' });
    for (let i = 0; i < 5; i++) await tick();
    assert.equal(loads, 1, 'read again after the token refresh');
    assert.equal(h.render().mode, 'synced');
  }
});

test('round 52: an explicit read with an unconfirmed session opens the offline screen, not onboarding', async () => {
  for (const failed of refreshFailed) {
    const h = storeHarness();
    await h.render().signIn('a@example.invalid', 'test-only');
    const cleanups = h.cleanupCalls();
    h.setMembership(async () => null);
    h.setGetSession(failed);
    await h.render().refresh();
    assert.equal(h.render().mode, 'offline');
    assert.equal(h.cleanupCalls(), cleanups);
    // Retry from the offline screen once the session is back.
    h.setMembership(async () => ({ familyId: 'family-a', status: 'active' }));
    h.setGetSession(h.mySession);
    await h.render().refresh();
    assert.equal(h.render().mode, 'synced');
  }
  // With this account's session confirmed, no family found is still "no family".
  const h = storeHarness();
  await h.render().signIn('a@example.invalid', 'test-only');
  h.setMembership(async () => null);
  await h.render().refresh();
  assert.equal(h.render().mode, 'noFamily');
});

test('round 53: an empty read sent before the token was refreshed is not trusted once a refresh succeeds after it', async () => {
  // Each case: what getSession answers before the membership reads, and after them.
  // (Both this account's with different tokens reads once more: round 54, below.)
  const cases = [
    [{ data: { session: null }, error: { name: 'AuthRetryableFetchError' } }, { data: { session: { user: { id: 'user-a' }, access_token: 'b' } }, error: null }],
  ];
  for (const [before, after] of cases) {
    const h = storeHarness();
    await h.render().signIn('a@example.invalid', 'test-only');
    const cleanups = h.cleanupCalls();
    h.setMembership(async () => null);
    const answers = [before, after];
    h.setGetSession(async () => answers.shift() ?? after);
    await h.render().refresh();
    assert.equal(h.render().mode, 'offline', JSON.stringify(before));
    assert.equal(h.cleanupCalls(), cleanups);
  }
  // The same token before and after: no family is trusted.
  const h = storeHarness();
  await h.render().signIn('a@example.invalid', 'test-only');
  h.setMembership(async () => null);
  h.setGetSession(async () => ({ data: { session: { user: { id: 'user-a' }, access_token: 'a' } }, error: null }));
  await h.render().refresh();
  assert.equal(h.render().mode, 'noFamily');
});

// Round 54: a normal token refresh between the two session reads made a removed member's empty read look unconfirmed,
// so they landed on the offline screen. Both reads this account's with different tokens: read the membership again,
// once.
test('round 54: a token refresh between the session reads reads the membership once more, then trusts it', async () => {
  const tok = (t: string) => ({ data: { session: { user: { id: 'user-a' }, access_token: t } }, error: null });
  const h = storeHarness();
  await h.render().signIn('a@example.invalid', 'test-only');
  let reads = 0;
  h.setGetSession(async () => tok(reads++ === 0 ? 'old' : 'new'));
  let membershipCalls = 0;
  h.setMembership(async () => { membershipCalls++; if (membershipCalls === 1) h.emit('TOKEN_REFRESHED', { user: { id: 'user-a' }, access_token: 'new' }); return null; });
  await h.render().refresh();
  for (let i = 0; i < 10; i++) { await tick(); h.render(); }
  assert.equal(h.render().mode, 'noFamily', 'removed for real: no family, not offline');
  assert.ok(membershipCalls >= 2);
  // Still in the family: the second read finds it.
  const f = storeHarness();
  await f.render().signIn('a@example.invalid', 'test-only');
  let n = 0;
  f.setGetSession(async () => tok(n++ === 0 ? 'old' : 'new'));
  let calls = 0;
  f.setMembership(async () => (calls++ === 0 ? null : { familyId: 'family-a', status: 'active' }));
  await f.render().refresh();
  assert.equal(f.render().mode, 'synced');
  // The token changes on every read: no loop, a failed read after the one retry.
  const g = storeHarness();
  await g.render().signIn('a@example.invalid', 'test-only');
  let k = 0;
  g.setGetSession(async () => tok(`t${k++}`));
  let gc = 0;
  g.setMembership(async () => { gc++; return null; });
  await g.render().refresh();
  assert.equal(g.render().mode, 'offline');
  assert.equal(gc, 2, 'read twice, not more');
});

test('round 52: a stored session that cannot be restored at boot shows the offline screen; Retry or TOKEN_REFRESHED loads it', async () => {
  for (const later of ['retry', 'event'] as const) {
    let answer: () => Promise<any> = async () => ({ data: { session: null }, error: { name: 'AuthRetryableFetchError', message: 'Network request failed' } });
    const h = storeHarness({ getSession: () => answer() });
    for (let i = 0; i < 5; i++) { await tick(); h.render(); }
    assert.equal(h.render().mode, 'offline');
    const session = { user: { id: 'user-a' } };
    answer = async () => ({ data: { session }, error: null });
    if (later === 'retry') await h.render().refresh();
    else h.emit('TOKEN_REFRESHED', session);
    for (let i = 0; i < 8; i++) { await tick(); h.render(); }
    assert.equal(h.render().mode, 'synced', later);
  }
});

// Round 53: with the token expired and its refresh failing (offline), auth-js signOut returns the session error before
// removing the stored session. The account then reopened by itself on TOKEN_REFRESHED when the network came back, and
// at the next cold start.
test('round 53: a sign-out auth-js gives up on offline removes the stored session, and the account does not reopen', async () => {
  const keys = ['sb-test-auth-token', 'sb-test-auth-token-user', 'sb-test-auth-token-code-verifier'];
  const failed = async () => ({ error: { name: 'AuthRetryableFetchError', message: 'Network request failed' } });
  // Signed in, then signed out from the offline screen.
  const h = storeHarness();
  await h.render().signIn('a@example.invalid', 'test-only');
  assert.equal(h.render().mode, 'synced');
  h.setSignOut(failed);
  await h.render().signOut();
  assert.equal(h.render().mode, 'signedOut');
  for (const k of keys) assert.ok(h.removedKeys.includes(k), k);
  // The network is back: the stored refresh that was in flight lands, and auth-js reports the session again.
  h.removedKeys.length = 0;
  h.emit('TOKEN_REFRESHED', { user: { id: 'user-a' }, access_token: 'b' });
  h.emit('SIGNED_IN', { user: { id: 'user-a' }, access_token: 'b' });
  for (let i = 0; i < 5; i++) { await tick(); h.render(); }
  assert.equal(h.render().mode, 'signedOut', 'the account does not open itself again');
  assert.ok(h.removedKeys.includes('sb-test-auth-token'), 'the session it stored again is removed');
  // A real sign-in still works.
  h.setSignOut(null);
  await h.render().signIn('a@example.invalid', 'test-only');
  assert.equal(h.render().mode, 'synced');

  // Offline at boot (the stored session couldn't be restored), then Sign out: whose session it was comes from storage.
  const b = storeHarness({ getSession: async () => ({ data: { session: null }, error: { name: 'AuthRetryableFetchError' } }) });
  b.setStorageRead(async (key) => (key === 'sb-test-auth-token' ? JSON.stringify({ access_token: 'a', user: { id: 'user-a' } }) : null));
  for (let i = 0; i < 5; i++) { await tick(); b.render(); }
  assert.equal(b.render().mode, 'offline');
  b.setSignOut(failed);
  await b.render().signOut();
  for (const k of keys) assert.ok(b.removedKeys.includes(k), k);
  b.emit('TOKEN_REFRESHED', { user: { id: 'user-a' }, access_token: 'b' });
  for (let i = 0; i < 5; i++) { await tick(); b.render(); }
  assert.equal(b.render().mode, 'signedOut');
});

// Round 54: on the web, auth-js broadcasts another tab's SIGNED_IN and TOKEN_REFRESHED to every tab, and they share
// one stored session. A tab that signed out must never remove another tab's live session.
test('round 54: a signed-out tab leaves another tab\'s session for the same account alone', async () => {
  // (Taking the account's reminders over clears the record of whose they are; that says nothing about the session.)
  const sessionKeys = (keys: string[]) => keys.filter((k) => k !== 'familybridge:deviceOwner');
  const failed = async () => ({ error: { name: 'AuthRetryableFetchError', message: 'Network request failed' } });
  // A sign-out that worked: nothing is ignored or removed afterwards.
  const h = storeHarness();
  await h.render().signIn('a@example.invalid', 'test-only');
  await h.render().signOut();
  h.removedKeys.length = 0;
  h.emit('SIGNED_IN', { user: { id: 'user-a' }, access_token: 'tab2' });
  h.emit('TOKEN_REFRESHED', { user: { id: 'user-a' }, access_token: 'tab2-refreshed' });
  for (let i = 0; i < 5; i++) { await tick(); h.render(); }
  assert.deepEqual(sessionKeys(h.removedKeys), []);
  // A sign-out auth-js gave up on, then a real sign-in in another tab (a new token): that session is left alone.
  const f = storeHarness();
  await f.render().signIn('a@example.invalid', 'test-only');
  f.setSignOut(failed);
  await f.render().signOut();
  f.removedKeys.length = 0;
  f.emit('SIGNED_IN', { user: { id: 'user-a' }, access_token: 'tab2' });
  f.emit('TOKEN_REFRESHED', { user: { id: 'user-a' }, access_token: 'tab2-refreshed' });
  for (let i = 0; i < 5; i++) { await tick(); f.render(); }
  assert.deepEqual(sessionKeys(f.removedKeys), []);
  // But a SIGNED_IN that only recovers the session the failed sign-out left behind (its own token, or one a refresh
  // of it brought back) stays blocked.
  const g = storeHarness();
  await g.render().signIn('a@example.invalid', 'test-only');
  g.setSignOut(failed);
  await g.render().signOut();
  g.emit('TOKEN_REFRESHED', { user: { id: 'user-a' }, access_token: 'refreshed' });
  g.removedKeys.length = 0;
  g.emit('SIGNED_IN', { user: { id: 'user-a' }, access_token: 'refreshed' });
  for (let i = 0; i < 5; i++) { await tick(); g.render(); }
  assert.equal(g.render().mode, 'signedOut');
  assert.ok(g.removedKeys.includes('sb-test-auth-token'));
});

test('second audit: older family refresh cannot undo a newer membership revocation', async () => {
  const h = storeHarness();
  await h.render().signIn('a@example.invalid', 'test-only');
  const old = deferred();
  h.setLoad(() => old.promise);
  const first = h.render().refresh();
  await tick();
  h.setMembership(async () => null);
  await h.render().refresh();
  old.resolve({ ...seed(), coach: ['revoked private data'] });
  await first;
  assert.equal(h.render().mode, 'noFamily');
  assert.equal(h.render().state.familyId, undefined);
});

test('family store: a realtime response cannot restore private family state after sign-out', async () => {
  const h = storeHarness();
  await h.render().signIn('a@example.invalid', 'test-only');
  const response = deferred();
  h.setLoad(() => response.promise);
  const refresh = h.realtime();
  await tick();
  await h.render().signOut();
  response.resolve({ ...seed(), coach: ['private-old-account'] });
  await refresh;
  assert.equal(h.render().mode, 'signedOut');
  assert.equal(h.render().state.familyId, undefined);
  assert.deepEqual(h.render().state.coach, []);
});

test('family store: late admin lookup cannot re-enable admin UI after sign-out', async () => {
  const h = storeHarness();
  await h.render().signIn('a@example.invalid', 'test-only');
  await h.render().signOut();
  h.admin.resolve({ data: true });
  await tick();
  assert.equal(h.render().isAdmin, false);
});

test('family store: queued writes from a signed-out account never start', async () => {
  const h = storeHarness();
  await h.render().signIn('a@example.invalid', 'test-only');
  const firstWrite = deferred();
  h.setPush(() => firstWrite.promise);
  h.render().update((s: any) => ({ ...s, familyName: 'one' }));
  await tick();
  h.render().update((s: any) => ({ ...s, familyName: 'two' }));
  await h.render().signOut();
  firstWrite.resolve({ errors: ['old account write failed'], events: [] });
  await tick();
  assert.equal(h.writes(), 1);
  assert.equal(h.render().syncError, null);
});

test('family store: a failed-save rollback cannot restore family data after sign-out', async () => {
  const h = storeHarness();
  await h.render().signIn('a@example.invalid', 'test-only');
  const rollback = deferred();
  h.setLoad(() => rollback.promise);
  h.setPush(async () => ({ errors: ['rejected'], events: [] }));
  h.render().update((s: any) => ({ ...s, familyName: 'Rejected edit' }));
  await tick();
  await h.render().signOut();
  rollback.resolve(seed());
  await tick();
  assert.equal(h.render().state.familyId, undefined);
  assert.equal(h.render().syncError, null);
});

test('family store: a failed save still allows a later same-session save', async () => {
  const h = storeHarness();
  await h.render().signIn('a@example.invalid', 'test-only');
  h.setPush(async () => { throw new Error('network unavailable'); });
  h.render().update((s: any) => ({ ...s, familyName: 'one' }));
  await tick();
  h.setPush(async () => ({ errors: [], events: [] }));
  h.render().update((s: any) => ({ ...s, familyName: 'two' }));
  await tick();
  assert.equal(h.writes(), 2);
  assert.equal(h.render().syncError, null);
});

const text = { doseTitle: (s: string) => s, doseBody: (s: string) => s, apptTitle: (s: string) => s, apptBody: (s: string) => s, kitTitle: () => 'kit', kitBody: (w: string) => w, outreachTitle: () => 'reach out', outreachBody: () => 'reach out' };
const dayKeysModule = loadModule('src/lib/dayKeys.ts', {});
const datesForSafety = { ...dayKeysModule, daysBetween: (a: Date, b: Date) => Math.round((dayKeysModule.parseDay(dayKeysModule.dayKey(b)).getTime() - dayKeysModule.parseDay(dayKeysModule.dayKey(a)).getTime()) / 864e5) };
const safetyModule = loadModule('src/lib/safety.ts', { '@/lib/dates': datesForSafety, '@/lib/recoveryDays': recoveryDays, './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}) });
function reminderHarness() {
  const scheduled: any[] = [];
  let permission = async () => ({ granted: true });
  let cancel = async () => { scheduled.length = 0; };
  let cancellations = 0;
  let schedule = async (item: any) => { scheduled.push(item); return 'id'; };
  const module = loadModule('src/lib/reminders.ts', {
    '@/lib/medTimes': loadModule('src/lib/medTimes.ts', {}),
    '@/lib/todayReminders': todayReminders(),
    'react-native': { Platform: { OS: 'ios' } },
    '@/lib/dates': datesForSafety,
    '@/lib/safety': safetyModule,
    'expo-notifications': { getPermissionsAsync: () => permission(),
      cancelAllScheduledNotificationsAsync: () => { cancellations++; return cancel(); },
      scheduleNotificationAsync: (item: any) => schedule(item),
      SchedulableTriggerInputTypes: { DAILY: 'daily', DATE: 'date', WEEKLY: 'weekly' } },
  });
  return { ...module, scheduled, cancellations: () => cancellations, setCancel: (fn: typeof cancel) => { cancel = fn; }, setPermission: (fn: typeof permission) => { permission = fn; }, setSchedule: (fn: typeof schedule) => { schedule = fn; } };
}
const meds = () => ({ ...seed(), medications: [{ id: 'm', memberId: 'member-a', name: 'Private medicine', dose: 'one', times: ['08:00', '20:00'] }] });

test('reminders: clearing during a permission check leaves no old-account reminders', async () => {
  const h = reminderHarness();
  const permission = deferred<{ granted: boolean }>();
  h.setPermission(() => permission.promise);
  const syncing = h.syncReminders(meds(), 'member-a', text);
  await tick();
  const clearing = h.clearReminders();
  permission.resolve({ granted: true });
  await Promise.all([syncing, clearing]);
  assert.deepEqual(h.scheduled, []);
});

test('reminders: overlapping refreshes do not duplicate daily doses', async () => {
  const h = reminderHarness();
  await Promise.all([h.syncReminders(meds(), 'member-a', text), h.syncReminders(meds(), 'member-a', text)]);
  assert.equal(h.scheduled.length, 2);
});

test('reminders: changing appointment provider updates the notification body', async () => {
  const h = reminderHarness();
  const state = { ...seed(), appointments: [{ id: 'a', memberId: 'member-a', status: 'upcoming', title: 'Visit', provider: 'Old provider', at: '2099-01-01T10:00:00Z' }] };
  await h.syncReminders(state, 'member-a', text);
  await h.syncReminders({ ...state, appointments: [{ ...state.appointments[0], provider: 'New provider' }] }, 'member-a', text);
  assert.equal(h.scheduled[0].content.body, 'New provider');
});

test('reminders: clear waits for an in-flight native schedule and removes its result', async () => {
  const h = reminderHarness();
  const native = deferred();
  h.setSchedule(async (item: any) => { await native.promise; h.scheduled.push(item); return 'id'; });
  const syncing = h.syncReminders(meds(), 'member-a', text);
  await tick();
  const clearing = h.clearReminders();
  native.resolve(undefined);
  await Promise.all([syncing, clearing]);
  assert.deepEqual(h.scheduled, []);
});

test('reminders: a failed replacement does not suppress restoring the previous schedule', async () => {
  const h = reminderHarness();
  await h.syncReminders(meds(), 'member-a', text);
  h.setSchedule(async () => { throw new Error('native scheduling failed'); });
  const changed = { ...meds(), medications: meds().medications.map((m: any) => ({ ...m, times: ['09:00'] })) };
  await h.syncReminders(changed, 'member-a', text).catch(() => {});
  h.setSchedule(async (item: any) => { h.scheduled.push(item); return 'id'; });
  await h.syncReminders(meds(), 'member-a', text);
  assert.equal(h.scheduled.length, 2);
});

test('reminders: denied permission is retried on the next foreground sync', async () => {
  const h = reminderHarness();
  h.setPermission(async () => ({ granted: false }));
  await h.syncReminders(meds(), 'member-a', text);
  assert.deepEqual(h.scheduled, []);
  h.setPermission(async () => ({ granted: true }));
  await h.syncReminders(meds(), 'member-a', text);
  assert.equal(h.scheduled.length, 2);
});

test('auth subscription: SIGNED_OUT immediately erases private state and cancels native reminders', async () => {
  const reminders = reminderHarness();
  const h = storeHarness();
  await tick();
  await h.render().signIn('a@example.invalid', 'test-only');
  h.render().update((s: any) => ({ ...s, coach: ['secret'], medications: meds().medications }));
  await reminders.syncReminders(meds(), 'member-a', text);
  h.setCleanup(() => reminders.clearReminders());
  h.emit('SIGNED_OUT', null);
  assert.deepEqual(h.render().state.coach, []);
  assert.equal(h.render().state.familyId, undefined);
  assert.equal(h.render().session, null);
  assert.equal(h.render().mode, 'signedOut');
  await tick();
  assert.deepEqual(reminders.scheduled, []);
  assert.equal(h.signOutCalls(), 0, 'callback must not recursively sign out');
});

test('auth subscription: direct A to B clears before rendering/persisting and fences A loads', async () => {
  const h = storeHarness();
  await tick();
  await h.render().signIn('a@example.invalid', 'test-only');
  h.render().update((s: any) => ({ ...s, coach: ['A secret'] }));
  const old = deferred();
  h.setLoad(() => old.promise);
  const loadingA = h.render().refresh();
  await tick();
  const next = deferred();
  h.setLoad(() => next.promise);
  const before = h.cleanupCalls();
  h.emit('SIGNED_IN', { user: { id: 'user-b' } });
  assert.deepEqual(h.render().state.coach, []);
  assert.equal(h.render().mode, 'loading');
  assert.ok(h.cleanupCalls() > before);
  await tick();
  next.resolve({ ...seed(), familyId: 'family-b', coach: ['B secret'] });
  await tick();
  old.resolve({ ...seed(), coach: ['late A'] });
  await loadingA;
  assert.equal(h.render().state.familyId, 'family-b');
  assert.deepEqual(h.render().state.coach, ['B secret']);
  assert.ok(h.persisted.filter((p) => p.key.endsWith('user-b')).every((p) => !p.value.includes('A')));
  const cleanups = h.cleanupCalls();
  h.emit('TOKEN_REFRESHED', { user: { id: 'user-b' }, access_token: 'new' });
  assert.deepEqual(h.render().state.coach, ['B secret']);
  assert.equal(h.cleanupCalls(), cleanups, 'same identity refresh preserves state');
});

test('reminders: cancellation rejects truthfully, remains pending, retries without permission, and recovers queue', async () => {
  const h = reminderHarness();
  await h.syncReminders(meds(), 'member-a', text);
  h.setCancel(async () => { throw new Error('native cancellation failed'); });
  await assert.rejects(h.clearReminders(), /native cancellation failed/);
  assert.equal(h.scheduled.length, 2);
  const attempts = h.cancellations();
  await tick();
  assert.equal(h.cancellations(), attempts, 'no automatic retry loop');
  h.setPermission(async () => ({ granted: false }));
  await assert.rejects(h.retryReminderCleanup(), /native cancellation failed/);
  h.setCancel(async () => { h.scheduled.length = 0; });
  await h.retryReminderCleanup();
  assert.deepEqual(h.scheduled, []);
  const done = h.cancellations();
  await h.retryReminderCleanup();
  assert.equal(h.cancellations(), done, 'success clears sticky pending');
  h.setPermission(async () => ({ granted: true }));
  await h.syncReminders(meds(), 'member-a', text);
  assert.equal(h.scheduled.length, 2);
});

for (const explicit of [true, false]) test(`auth subscription: ${explicit ? 'explicit' : 'external'} cleanup failure is visible, bounded, and foreground retry recovers`, async () => {
  const reminders = reminderHarness();
  const h = storeHarness();
  await tick();
  await h.render().signIn('a@example.invalid', 'test-only');
  await reminders.syncReminders(meds(), 'member-a', text);
  h.setCleanup(() => reminders.clearReminders());
  h.setRetryCleanup(() => reminders.retryReminderCleanup());
  reminders.setCancel(async () => { throw new Error('private native payload must not leak'); });
  if (explicit) await h.render().signOut();
  else h.emit('SIGNED_OUT', null);
  await tick();
  assert.equal(h.render().mode, 'signedOut');
  assert.deepEqual(h.render().state.coach, []);
  assert.match(h.render().syncError, /reminder/i);
  assert.doesNotMatch(h.render().syncError, /private native payload/);
  assert.equal(h.signOutCalls(), explicit ? 1 : 0);
  const attempts = reminders.cancellations();
  await tick();
  assert.equal(reminders.cancellations(), attempts);
  h.foreground();
  await tick();
  assert.equal(reminders.cancellations(), attempts + 1);
  reminders.setCancel(async () => { reminders.scheduled.length = 0; });
  h.foreground();
  await tick();
  assert.deepEqual(reminders.scheduled, []);
  assert.equal(h.render().syncError, null);
});

test('auth subscription: B can load after cancellation rejection but cannot schedule over A, then next account retries', async () => {
  const reminders = reminderHarness();
  const h = storeHarness();
  await tick();
  await h.render().signIn('a@example.invalid', 'test-only');
  h.render().update((s: any) => ({ ...s, coach: ['old secret'] }));
  const oldCallbacks = h.render();
  await reminders.syncReminders(meds(), 'member-a', text);
  h.setCleanup(() => reminders.clearReminders());
  reminders.setCancel(async () => { throw new Error('native failure'); });
  h.setLoad(async () => ({ ...seed(), familyId: 'family-b' }));
  h.emit('SIGNED_IN', { user: { id: 'user-b' } });
  await tick();
  assert.equal(h.render().mode, 'synced', 'cleanup rejection must not wedge sign-in');
  assert.equal(h.render().state.familyId, 'family-b');
  assert.match(h.render().syncError, /reminder/i);
  oldCallbacks.update((s: any) => ({ ...s, coach: ['old secret'] }));
  oldCallbacks.reset({ ...seed(), coach: ['old secret'] });
  assert.deepEqual(h.render().state.coach, []);
  const b = { ...meds(), familyId: 'family-b', medications: meds().medications.map((m: any) => ({ ...m, name: 'B medicine' })) };
  await assert.rejects(reminders.syncReminders(b, 'member-a', text), /native failure/);
  assert.ok(reminders.scheduled.every((n: any) => n.content.title !== 'B medicine'));
  reminders.setCancel(async () => { reminders.scheduled.length = 0; });
  h.emit('SIGNED_IN', { user: { id: 'user-c' } });
  await tick();
  assert.deepEqual(reminders.scheduled, []);
  assert.equal(h.render().syncError, null);
});

test('auth subscription: SIGNED_OUT fences an in-flight initial auth load and late admin result', async () => {
  const h = storeHarness();
  const response = deferred();
  h.setLoad(() => response.promise);
  h.emit('INITIAL_SESSION', { user: { id: 'user-a' } });
  await tick();
  h.emit('SIGNED_OUT', null);
  response.resolve({ ...seed(), coach: ['late boot secret'] });
  h.admin.resolve({ data: true });
  await tick();
  assert.equal(h.render().mode, 'signedOut');
  assert.equal(h.render().session, null);
  assert.equal(h.render().isAdmin, false);
  assert.equal(h.render().pendingFamilyName, null);
  assert.equal(h.render().syncError, null);
  assert.deepEqual(h.render().state.coach, []);
});

test('sync: editing an appointment status preserves another device\'s changed provider', async () => {
  const { pushDiff } = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-09-29' }, '@/store/careMap': {} });
  const old = { id: 'a', memberId: 'member-a', kind: 'therapy', title: 'Visit', provider: 'Old provider', at: '2026-09-29T10:00:00Z', status: 'upcoming' };
  const remote: any = { provider: 'New provider', status: 'upcoming' };
  const patches: any[] = [];
  const sb = { from: (table: string) => { assert.equal(table, 'appointments'); return { update: (patch: any) => selectable({ eq: async () => { patches.push(patch); Object.assign(remote, patch); return { error: null }; } }) }; } };
  const prev = { ...seed(), appointments: [old] };
  await pushDiff(sb, prev, { ...prev, appointments: [{ ...old, status: 'attended' }] });
  assert.deepEqual(patches, [{ status: 'attended' }]);
  assert.equal(remote.provider, 'New provider');
});

test('sync: changing a meeting goal does not revert a concurrent member profile edit', async () => {
  const { pushDiff } = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-09-29' }, '@/store/careMap': {} });
  const prev = { ...seed(), members: [{ id: 'm', name: 'Old name', role: 'recovery', relation: 'Son', color: '#000' }], meetingGoals: { m: 2 } };
  const patches: any[] = [];
  const sb = { from: () => ({ update: (patch: any) => selectable({ eq: async () => { patches.push(patch); return { error: null }; } }) }) };
  await pushDiff(sb, prev, { ...prev, meetingGoals: { m: 3 } });
  assert.deepEqual(patches, [{ meeting_goal: 3 }]);
});

test('sync: clearing an optional field sends null and new rows still send full data', async () => {
  const { pushDiff } = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-09-29' }, '@/store/careMap': {} });
  const appointment = { id: 'a', memberId: 'member-a', kind: 'therapy', title: 'Visit', provider: 'Provider', at: '2026-09-29T10:00:00Z', status: 'upcoming', note: 'Remove this' };
  const patches: any[] = [];
  const inserts: any[] = [];
  const sb = { from: () => ({
    update: (patch: any) => selectable({ eq: async () => { patches.push(patch); return { error: null }; } }),
    insert: async (row: any) => { inserts.push(row); return { error: null }; },
  }) };
  const prev = { ...seed(), appointments: [appointment] };
  await pushDiff(sb, prev, { ...prev, appointments: [{ ...appointment, note: undefined }, { ...appointment, id: 'b' }] });
  assert.deepEqual(patches, [{ note: null }]);
  assert.equal(inserts.length, 1);
  assert.equal(inserts[0].family_id, 'family-a');
  assert.equal(inserts[0].provider, 'Provider');
  assert.equal(inserts[0].note, 'Remove this');
});

test('Sign out ends this device\'s session only (the web app\'s Sign out no longer signs the phone out)', async () => {
  const h = storeHarness();
  await h.render().signIn('a@example.invalid', 'test-only');
  await h.render().signOut();
  assert.deepEqual(h.signOutScopes, ['local']);
  assert.equal(h.render().mode, 'signedOut');
  // "Delete my account" signs out the same way: the server has removed the user, which ends every session.
  const d = storeHarness();
  await d.render().signIn('a@example.invalid', 'test-only');
  await d.render().signOut({ forget: true });
  assert.deepEqual(d.signOutScopes, ['local']);
});

test('round 2 (Dec 2): signing out forgets the reset link that signed this account in, and the confirmation page\'s answer', async () => {
  const h = storeHarness();
  await h.render().signIn('a@example.invalid', 'test-only');
  assert.equal(h.render().mode, 'synced');
  // The reset page read a link for this account a few minutes ago and keeps its sign-in (src/lib/resetLink.ts).
  const mine = h.resetLink.startResetAttempt('hash:mine', async () => ({ user: { id: 'user-a', email: 'a@example.invalid' } }));
  await tick();
  assert.equal(h.resetLink.heldResetAttempt(), mine);
  const before = h.confirmForgets();
  await h.render().signOut();
  assert.equal(h.render().mode, 'signedOut');
  assert.equal(h.resetLink.heldResetAttempt(), null, 'nothing of the session is kept after Sign out');
  assert.equal(h.resetLink.resetAttempt(), null);
  assert.ok(h.confirmForgets() > before);

  // A reset link opened in a browser where another account is signed in: that account is told to leave by the link's
  // own sign-in, and the link, which is not that account's, is kept (its form must still save).
  const other = storeHarness();
  await other.render().signIn('a@example.invalid', 'test-only');
  const theirs = other.resetLink.startResetAttempt('hash:b', async () => ({ user: { id: 'user-b', email: 'b@example.invalid' } }));
  await tick();
  other.emit('SIGNED_IN', { user: { id: 'user-b' } });
  await tick();
  assert.equal(other.resetLink.heldResetAttempt(), theirs);
  // And a start with nobody signed in (the page a link opens) clears nothing.
  const cold = storeHarness();
  const fresh = cold.resetLink.startResetAttempt('hash:c', async () => ({ user: { id: 'user-c' } }));
  await tick(); await tick();
  assert.equal(cold.render().mode, 'signedOut');
  assert.equal(cold.resetLink.heldResetAttempt(), fresh);
});
