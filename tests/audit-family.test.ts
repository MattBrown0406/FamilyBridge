import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';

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
const seed = (): any => ({ familyId: 'family-a', currentMemberId: 'member-a', members: [],
  coach: [], chatBlockedCount: 0, medications: [], appointments: [], meetingGoals: {},
  financeRequests: [], meetings: [], doseLogs: [], chat: [], boundaries: [], goals: [],
  agenda: [], wins: [], checkIns: [], careTeam: [], drugTests: [], letters: [], conversations: [] });

function storeHarness() {
  const slots: any[] = [];
  let cursor = 0;
  const effects: (() => any)[] = [];
  let first = true;
  let onChange!: () => void;
  const timers = new Map<number, () => Promise<void>>();
  let timerId = 0;
  let session: any = null;
  const admin = deferred();
  let load: (...args: any[]) => Promise<any> = async () => seed();
  let push: (...args: any[]) => Promise<any> = async () => ({ errors: [], events: [] });
  let writes = 0;
  const react = {
    createContext: () => ({ Provider: 'Provider' }), useContext: () => null,
    useState: (initial: any) => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], (next: any) => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }];
    },
    useRef: (initial: any) => { const i = cursor++; return slots[i] ?? (slots[i] = { current: initial }); },
    useCallback: (fn: any) => fn, useMemo: (fn: any) => fn(),
    useEffect: (fn: any) => { if (first) effects.push(fn); },
  };
  const sb = { rpc: () => admin.promise, removeChannel: () => {}, auth: {
    signInWithPassword: async () => { session = { user: { id: 'user-a' } }; return { data: { session }, error: null }; },
    getSession: async () => ({ data: { session } }), signOut: async () => { session = null; },
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  } };
  const module = loadModule('src/store/FamilyStore.tsx', {
    '@/i18n': { t: (s: string) => s },
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
    react, 'react/jsx-runtime': { jsx: (_: any, props: any) => ({ props }) },
    '@/data/seed': { seedFamily: () => ({ ...seed(), familyId: undefined }) },
    '@/lib/dates': { dayKey: () => '2026-09-29' }, '@/lib/notify': { notifyFamily() {} },
    '@/lib/authErrors': { friendlyAuthError: (s: string) => s },
    '@/lib/purchases': { configurePurchases: async () => {}, logOutPurchases: async () => {} },
    '@/lib/reminders': { clearReminders: async () => {} },
    '@/lib/push': { registerForPush: async () => {}, unregisterPush: async () => {} },
    '@/lib/supabase': { supabase: sb }, '@/store/proSync': { findMyStaff: async () => null },
    '@/store/sync': {
      findMyFamily: async () => ({ familyId: 'family-a', status: 'active' }),
      loadFamily: (...args: any[]) => load(...args),
      pushDiff: (...args: any[]) => { writes++; return push(...args); },
      subscribeFamily: (_: any, __: any, cb: () => void) => { onChange = cb; return {}; },
    },
  }, { setTimeout: (cb: any) => { timers.set(++timerId, cb); return timerId; }, clearTimeout: (id: number) => timers.delete(id) });
  const render = () => { cursor = 0; const result = module.FamilyProvider({ children: null }).props.value; first = false; return result; };
  render();
  return { render, admin, setLoad: (fn: typeof load) => { load = fn; }, setPush: (fn: typeof push) => { push = fn; },
    writes: () => writes,
    realtime: () => { onChange(); const cb = [...timers.values()].at(-1)!; timers.clear(); return cb(); },
  };
}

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

const text = { doseTitle: (s: string) => s, doseBody: (s: string) => s, apptTitle: (s: string) => s, apptBody: (s: string) => s };
function reminderHarness() {
  const scheduled: any[] = [];
  let permission = async () => ({ granted: true });
  let schedule = async (item: any) => { scheduled.push(item); return 'id'; };
  const module = loadModule('src/lib/reminders.ts', {
    'react-native': { Platform: { OS: 'ios' } },
    'expo-notifications': { getPermissionsAsync: () => permission(),
      cancelAllScheduledNotificationsAsync: async () => { scheduled.length = 0; },
      scheduleNotificationAsync: (item: any) => schedule(item),
      SchedulableTriggerInputTypes: { DAILY: 'daily', DATE: 'date' } },
  });
  return { ...module, scheduled, setPermission: (fn: typeof permission) => { permission = fn; }, setSchedule: (fn: typeof schedule) => { schedule = fn; } };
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
  await h.syncReminders(changed, 'member-a', text);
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

test('sync: editing an appointment status preserves another device\'s changed provider', async () => {
  const { pushDiff } = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-09-29' }, '@/store/careMap': {} });
  const old = { id: 'a', memberId: 'member-a', kind: 'therapy', title: 'Visit', provider: 'Old provider', at: '2026-09-29T10:00:00Z', status: 'upcoming' };
  const remote: any = { provider: 'New provider', status: 'upcoming' };
  const patches: any[] = [];
  const sb = { from: (table: string) => { assert.equal(table, 'appointments'); return { update: (patch: any) => ({ eq: async () => { patches.push(patch); Object.assign(remote, patch); return { error: null }; } }) }; } };
  const prev = { ...seed(), appointments: [old] };
  await pushDiff(sb, prev, { ...prev, appointments: [{ ...old, status: 'attended' }] });
  assert.deepEqual(patches, [{ status: 'attended' }]);
  assert.equal(remote.provider, 'New provider');
});

test('sync: changing a meeting goal does not revert a concurrent member profile edit', async () => {
  const { pushDiff } = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-09-29' }, '@/store/careMap': {} });
  const prev = { ...seed(), members: [{ id: 'm', name: 'Old name', role: 'recovery', relation: 'Son', color: '#000' }], meetingGoals: { m: 2 } };
  const patches: any[] = [];
  const sb = { from: () => ({ update: (patch: any) => ({ eq: async () => { patches.push(patch); return { error: null }; } }) }) };
  await pushDiff(sb, prev, { ...prev, meetingGoals: { m: 3 } });
  assert.deepEqual(patches, [{ meeting_goal: 3 }]);
});

test('sync: clearing an optional field sends null and new rows still send full data', async () => {
  const { pushDiff } = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-09-29' }, '@/store/careMap': {} });
  const appointment = { id: 'a', memberId: 'member-a', kind: 'therapy', title: 'Visit', provider: 'Provider', at: '2026-09-29T10:00:00Z', status: 'upcoming', note: 'Remove this' };
  const patches: any[] = [];
  const inserts: any[] = [];
  const sb = { from: () => ({
    update: (patch: any) => ({ eq: async () => { patches.push(patch); return { error: null }; } }),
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
