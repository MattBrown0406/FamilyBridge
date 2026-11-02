import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as serverClock from '../src/lib/serverClock';
import * as careMap from '../src/store/careMap';
import { loadModule, tick } from './helpers/module';

/** An update double that also answers .select('id') (pushDiff reads back the rows its updates changed). */
const selectable = (o: { eq: (...a: any[]) => Promise<any> }) => ({ eq: (...a: any[]) => { const p = o.eq(...a); return Object.assign(p, { select: () => p }); } });

// Whole-app audit round 7, family side: a save the server rejected while the care part of the read back fails. The real
// FamilyStore and sync.pushDiff run against recording Supabase doubles (no network, no accounts).

const syncModule = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/store/careMap': careMap });
const dayKeys = loadModule('src/lib/dayKeys.ts', {});
const recoveryDates = { ...dayKeys, dayKey: () => '2026-10-31', daysBetween: (a: Date, b: Date) => Math.round((dayKeys.parseDay(dayKeys.dayKey(b)).getTime() - a.getTime()) / 864e5) };
const recoveryDays = loadModule('src/lib/recoveryDays.ts', { '@/lib/dates': recoveryDates });

// A Supabase double that records every write pushDiff makes.
function recordingSb(log: any[]) {
  const q = (table: string, op: string, value?: any) => {
    const entry: any = { table, op, value, where: {} };
    log.push(entry);
    const chain: any = { eq: (c: string, v: any) => { entry.where[c] = v; return chain; }, select: () => chain, then: (r: any) => r({ error: null }) };
    return chain;
  };
  return { from: (t: string) => ({ insert: (v: any) => q(t, 'insert', v), update: (v: any) => q(t, 'update', v), delete: () => q(t, 'delete') }) };
}

const KEYS = ['financeRequests', 'meetings', 'appointments', 'medications', 'doseLogs', 'chat', 'boundaries', 'goals', 'agenda', 'wins', 'checkIns', 'careTeam', 'drugTests', 'letters', 'conversations', 'alignment', 'asks', 'pacts', 'signatures', 'scripts', 'treatmentPlans', 'trustSteps', 'progress', 'familyMeetings', 'moments', 'outreach', 'observations', 'naloxoneKits', 'training'];
const base = (): any => {
  const s: any = { familyId: 'fam', currentMemberId: 'm1', members: [], meetingGoals: {}, coach: [], chatBlockedCount: 0, financeRules: {}, relapsePlan: {}, outreachRotation: {}, riskDates: [], stage: 'recovery', recoveryStartDay: '2026-10-01' };
  for (const k of KEYS) s[k] = [];
  s.goals = [{ id: 'g1', ownerId: 'family', title: 'Move home plan', why: '', steps: [{ text: 'a', done: false }, { text: 'b', done: false }, { text: 'c', done: false }] }];
  return s;
};
const tickStep = (i: number) => (s: any) => ({ ...s, goals: s.goals.map((g: any) => ({ ...g, steps: g.steps.map((st: any, j: number) => (j === i ? { ...st, done: !st.done } : st)) })) });

/** The real FamilyStore with hook doubles; pushDiff is the real one, and its goal and dose writes land in `server`. */
function familyHarness() {
  const slots: any[] = [];
  let cursor = 0;
  const effects: (() => void)[] = [];
  const sameDeps = (a: any[], b: any[]) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const memo = (fn: any, deps: any[]) => { const i = cursor++; if (!slots[i] || !sameDeps(slots[i].deps, deps)) slots[i] = { deps, value: fn() }; return slots[i].value; };
  let authChange: any;
  let session: any = null;
  let onChange!: () => void;
  let foreground: ((state: string) => void) | undefined;
  const timers = new Map<number, () => Promise<void>>();
  let id = 0;
  const react = {
    createContext: () => ({}), useContext: () => null,
    useState: (init: any) => { const i = cursor++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], (n: any) => { slots[i] = typeof n === 'function' ? n(slots[i]) : n; }]; },
    useRef: (init: any) => { const i = cursor++; return slots[i] ?? (slots[i] = { current: init }); },
    useCallback: (fn: any, deps: any[]) => memo(() => fn, deps), useMemo: memo,
    useEffect: (fn: any, deps: any[]) => { const i = cursor++; if (!slots[i] || !sameDeps(slots[i].deps, deps)) effects.push(() => { slots[i]?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
  };
  const server = base();
  const io = {
    load: async (): Promise<any> => structuredClone(server),
    fail: false,
    failNext: 0,
    pushes: [] as any[][],
    pushRegistrations: 0,
    /** What registerForPush returns (false: permission not given yet, or no network). */
    pushOk: true,
    /** Whether each registration was allowed to show the permission prompt. */
    pushAsks: [] as boolean[],
    /** Holds every save until resolved (a write in flight). */
    pushHold: null as null | { promise: Promise<void> },
    familyWrites: [] as any[],
  };
  const sb = {
    rpc: async (name: string) => ({ data: name === 'create_family' ? 'fam' : false, error: null }),
    from: (table: string) => ({ update: (value: any) => selectable({ eq: async () => { io.familyWrites.push({ table, value }); return { error: null }; } }) }),
    removeChannel() {},
    auth: {
      signInWithPassword: async () => { session = { user: { id: 'u1' } }; authChange('SIGNED_IN', session); return { data: { session }, error: null }; },
      getSession: async () => ({ data: { session } }), signOut: async () => ({ error: null }),
      onAuthStateChange: (cb: any) => { authChange = cb; return { data: { subscription: { unsubscribe() {} } } }; },
    },
  };
  const mod = loadModule('src/store/FamilyStore.tsx', {
    '@/i18n': { t: (s: string) => s },
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {}, removeItem: async () => {}, multiRemove: async () => {} },
    'react-native': { AppState: { addEventListener: (_: string, cb: any) => { foreground = cb; return { remove() {} }; } } }, react, 'react/jsx-runtime': { jsx: (_: any, p: any) => ({ props: p }) },
    '@/data/seed': { seedFamily: () => ({ ...base(), familyId: undefined }) }, '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/lib/serverClock': serverClock, '@/lib/notify': { notifyFamily() {} },
    '@/lib/pendingConnect': { clearPendingCodes: async () => {}, clearPendingInvite: async () => {}, markFreshFamily: async () => {}, clearFreshFamily: async () => {} }, '@/lib/authErrors': { friendlyAuthError: (s: string) => s, CONFIRM_EMAIL: 'c' },
    '@/lib/errors': { friendlyError: (s: string | null, f?: string) => s ?? f, alreadySetUp: () => false },
    '@/lib/purchases': { configurePurchases: async () => {}, logOutPurchases: async () => {} },
    '@/lib/reminders': { clearReminders: async () => {}, retryReminderCleanup: async () => {} },
    '@/lib/push': { registerForPush: async (_uid: string, opts: any = {}) => { io.pushRegistrations++; io.pushAsks.push(opts.ask !== false); return io.pushOk; }, unregisterPush: async () => {} },
    '@/lib/recoveryDays': recoveryDays,
    '@/lib/supabase': { supabase: sb }, '@/store/proSync': { findMyStaff: async () => null },
    '@/store/sync': {
      findMyFamily: async () => ({ familyId: 'fam', memberId: 'm1', status: 'active' }),
      loadFamily: (...a: any[]) => (io.load as any)(...a),
      subscribeFamily: (_: any, __: any, cb: any) => { onChange = cb; return {}; },
      pushDiff: async (_sb: any, prev: any, next: any) => {
        if (io.pushHold) await io.pushHold.promise;
        if (io.fail || (io.failNext > 0 && io.failNext--)) return { errors: ['Network request failed'], events: [] };
        const log: any[] = [];
        await syncModule.pushDiff(recordingSb(log), prev, next);
        io.pushes.push(log);
        for (const e of log) {
          if (e.table === 'families' && 'recovery_start_day' in e.value) server.recoveryStartSaved = server.recoveryStartDay = e.value.recovery_start_day;
          if (e.table === 'goals' && e.op === 'update' && e.value.steps) server.goals.find((g: any) => g.id === e.where.id).steps = structuredClone(e.value.steps);
          if (e.table === 'dose_logs' && e.op === 'insert') server.doseLogs.push(e.value);
        }
        return { errors: [], events: [] };
      },
    },
  }, { setTimeout: (cb: any) => { timers.set(++id, cb); return id; }, clearTimeout: (i: number) => timers.delete(i) });
  const render = () => { cursor = 0; const v = mod.FamilyProvider({ children: null }).props.value; effects.splice(0).forEach((f) => f()); return v; };
  render();
  return {
    render, server, io,
    /** The app comes back to the foreground. */
    foreground: () => foreground?.('active'),
    /** A change from another device: the debounced reload is scheduled; returns it so the test can run it. */
    remoteChange: () => { onChange(); return takeTimer(); },
    takeTimer: () => takeTimer(),
  };
  function takeTimer() { const cb = [...timers.values()].at(-1); timers.clear(); return cb; }
}
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };



const care = () => ({ links: [{ id: 'l1', orgId: 'o1', status: 'active', scopes: {} }], orgs: [{ id: 'o1', name: 'P' }], staff: [], tasks: [], messages: [] as any[], sessions: [], access: [] });
const sendCare = (id: string, text: string) => (s: any) => ({ ...s, care: { ...s.care, messages: [...s.care.messages, { id, orgId: 'o1', text }] } });

test('round 7 L: a rejected care message is undone though the care part of the read back fails, and the warning stays until care loads', async () => {
  const h = familyHarness();
  h.server.care = care();
  let careDown = false;
  // Like the real loadFamily: a failed care read keeps opts.prevCare and says so.
  h.io.load = (async (_sb: any, _f: any, _u: any, local: any, opts: any = {}) => {
    const s = structuredClone(h.server);
    if (careDown) { s.care = opts.prevCare; opts.onCareUnreadable?.(); }
    return { ...s, ...local };
  }) as any;
  h.render();
  await h.render().signIn('x', 'y');
  await settle();
  assert.equal(h.render().mode, 'synced');
  h.io.failNext = 1;
  careDown = true;
  h.render().update(sendCare('cm1', 'help'));
  await settle(); await settle();
  assert.deepEqual(h.render().state.care.messages, [], 'the rejected message does not look sent');
  assert.equal(h.render().syncError, 'Network request failed');
  // A later read with the care part still failing keeps the warning up.
  await h.takeTimer()!();
  await settle();
  assert.equal(h.render().syncError, 'Network request failed');
  // Once care loads, the screen is the server copy and the warning clears.
  careDown = false;
  await h.remoteChange()!();
  await settle();
  assert.deepEqual(h.render().state.care.messages, []);
  assert.equal(h.render().syncError, null);
});

test('round 7 L: a care read that fails with no save outstanding keeps the copy on screen and shows no warning', async () => {
  const h = familyHarness();
  h.server.care = care();
  h.server.care.messages.push({ id: 'cm0', orgId: 'o1', text: 'hi' });
  let careDown = false;
  h.io.load = (async (_sb: any, _f: any, _u: any, local: any, opts: any = {}) => {
    const s = structuredClone(h.server);
    if (careDown) { s.care = opts.prevCare; opts.onCareUnreadable?.(); }
    return { ...s, ...local };
  }) as any;
  h.render();
  await h.render().signIn('x', 'y');
  await settle();
  careDown = true;
  await h.remoteChange()!();
  await settle();
  assert.deepEqual(h.render().state.care.messages.map((m: any) => m.id), ['cm0']);
  assert.equal(h.render().syncError, null);
});

test('round 7 L: loadFamily reports a care read that failed and keeps the earlier copy', async () => {
  const query = (fail: boolean): any => new Proxy({}, { get: (_t, name) => (name === 'then' ? (resolve: (x: any) => void) => resolve(fail ? { data: null, error: new Error('Network request failed') } : { data: [], error: null }) : () => query(fail)) });
  const client = { from: (table: string) => query(table === 'family_links'), rpc: async (fn: string) => ({ data: fn === 'pro_family' ? { id: 'f' } : fn === 'active_labs' ? [] : null, error: null }) };
  const prevCare: any = { links: [], orgs: [], staff: [], tasks: [], messages: [{ id: 'kept' }], sessions: [], access: [] };
  let reported = 0;
  const loaded = await syncModule.loadFamily(client, 'f', 'u', { coach: [], chatBlockedCount: 0 }, { care: true, asPro: true, prevCare, onCareUnreadable: () => { reported++; } });
  assert.equal(reported, 1);
  assert.equal(loaded.care, prevCare);
});
