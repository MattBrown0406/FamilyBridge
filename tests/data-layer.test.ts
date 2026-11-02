import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as careMap from '../src/store/careMap';
import { deferred, loadModule, tick } from './helpers/module';
import * as serverClock from '../src/lib/serverClock';

/** An update double that also answers .select('id') (pushDiff reads back the rows its updates changed). */
const selectable = (o: { eq: (...a: any[]) => Promise<any> }) => ({ eq: (...a: any[]) => { const p = o.eq(...a); return Object.assign(p, { select: () => p }); } });

// Whole-app audit, client data layer: the real FamilyStore, sync.pushDiff, proSync and helpers run against recording
// Supabase doubles (no network, no accounts).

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
    /** One entry per save, true = rejected (overrides fail / failNext while it has entries). */
    plan: [] as boolean[],
    familyWrites: [] as any[],
    /** When set, saves go through the real pushDiff against this client (its errors are the save's). */
    sb: null as any,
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
      loadFamily: () => io.load(),
      subscribeFamily: (_: any, __: any, cb: any) => { onChange = cb; return {}; },
      pushDiff: async (_sb: any, prev: any, next: any) => {
        if (io.pushHold) await io.pushHold.promise;
        if (io.sb) return syncModule.pushDiff(io.sb, prev, next);
        // plan: one entry per save, true = rejected; otherwise fail / failNext.
        if (io.plan?.length ? io.plan.shift() : (io.fail || (io.failNext > 0 && io.failNext--))) return { errors: ['Network request failed'], events: [], sent: 1 };
        const log: any[] = [];
        const { sent } = await syncModule.pushDiff(recordingSb(log), prev, next);
        io.pushes.push(log);
        for (const e of log) {
          if (e.table === 'families' && 'recovery_start_day' in e.value) server.recoveryStartSaved = server.recoveryStartDay = e.value.recovery_start_day;
          if (e.table === 'goals' && e.op === 'update' && e.value.steps) server.goals.find((g: any) => g.id === e.where.id).steps = structuredClone(e.value.steps);
          if (e.table === 'dose_logs' && e.op === 'insert') server.doseLogs.push(e.value);
        }
        return { errors: [], events: [], sent };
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

test('M1: a background reload that read before a local edit is dropped, and the next edit does not write the old column back', async () => {
  const h = familyHarness();
  h.render();
  await h.render().signIn('x', 'y');
  assert.equal(h.render().mode, 'synced');

  // Someone else's change arrives: the debounced reload starts a slow read (its snapshot is taken now).
  const slow = deferred<null>();
  h.io.load = async () => { const snap = structuredClone(h.server); await slow.promise; return snap; };
  const reloading = h.remoteChange()!();
  await settle();
  // While that read is in flight, the user ticks step A; its write lands.
  h.render().update(tickStep(0));
  await settle();
  assert.equal(h.server.goals[0].steps[0].done, true, 'step A is saved');
  // The stale read resolves: it predates the edit, so it must not replace the screen.
  slow.resolve(null);
  await reloading;
  await settle();
  h.io.load = async () => structuredClone(h.server);
  assert.equal(h.render().state.goals[0].steps[0].done, true, 'step A still shows as done');
  // The user ticks step B: the steps column is sent from the current copy, so step A survives.
  h.render().update(tickStep(1));
  await settle();
  assert.deepEqual(h.server.goals[0].steps.map((s: any) => s.done), [true, true, false]);
  // The dropped read is retried once the writes have landed, and the fresh copy is shown.
  const retry = h.takeTimer();
  assert.ok(retry, 'another reload is scheduled');
  await retry!();
  await settle();
  assert.deepEqual(h.render().state.goals[0].steps.map((s: any) => s.done), [true, true, false]);
});

test('M1: a reload that read with no local edit in between still applies', async () => {
  const h = familyHarness();
  h.render();
  await h.render().signIn('x', 'y');
  h.server.goals[0].title = 'Changed on another phone';
  await h.remoteChange()!();
  await settle();
  assert.equal(h.render().state.goals[0].title, 'Changed on another phone');
});

test('M1: a failed save does not roll back over a newer edit that is still waiting to save', async () => {
  const h = familyHarness();
  h.render();
  await h.render().signIn('x', 'y');
  h.io.failNext = 1;
  h.render().update(tickStep(0)); // fails
  h.render().update((s: any) => ({ ...s, goals: s.goals.map((g: any) => ({ ...g, title: 'newer' })) })); // queued behind it
  await settle();
  assert.equal(h.render().state.goals[0].title, 'newer', 'the rollback read did not wipe the queued edit');
  // The failure isn't hidden by the queued edit's success; a read once the queue is done reconciles.
  assert.equal(h.render().syncError, 'Network request failed');
  await h.takeTimer()!();
  await settle();
  assert.equal(h.render().syncError, null);
});

test('M2: offline save with a failed read back undoes the unsaved edit and keeps the warning until the family is read again', async () => {
  const h = familyHarness();
  h.render();
  await h.render().signIn('x', 'y');

  // Offline: the write fails, and so does the rollback read.
  h.io.fail = true;
  h.io.load = async () => { throw new Error('Network request failed'); };
  h.render().update((st: any) => ({ ...st, doseLogs: [...st.doseLogs, { medId: 'med1', day: '2026-10-31', time: '08:00', takenAt: '2026-10-31T15:00:00.000Z' }] }));
  await settle();
  let v = h.render();
  assert.equal(v.syncError, 'Network request failed');
  assert.equal(v.state.doseLogs.length, 0, 'the dose is not shown as taken when it was never saved');

  // Back online: an unrelated save succeeds, but the failure was never checked, so the warning stays.
  h.io.fail = false;
  h.io.load = async () => structuredClone(h.server);
  h.render().update(tickStep(1));
  await settle();
  v = h.render();
  assert.equal(v.syncError, 'Network request failed', 'a later unrelated save does not hide the failure');
  assert.equal(h.io.pushes.flat().filter((e: any) => e.table === 'dose_logs').length, 0);

  // The retry read scheduled by the failure reconciles with the server and clears the warning.
  const retry = h.takeTimer();
  assert.ok(retry, 'a reload was scheduled after the failure');
  await retry!();
  await settle();
  v = h.render();
  assert.equal(v.syncError, null);
  assert.equal(v.state.doseLogs.length, 0);
  assert.equal(v.state.goals[0].steps[1].done, true);
});

test('M2: a failed save whose read back succeeds still lets the next save clear the warning', async () => {
  const h = familyHarness();
  h.render();
  await h.render().signIn('x', 'y');
  h.io.fail = true;
  h.render().update(tickStep(0));
  await settle();
  assert.equal(h.render().syncError, 'Network request failed');
  assert.equal(h.render().state.goals[0].steps[0].done, false, 'rolled back to the server copy');
  h.io.fail = false;
  h.render().update(tickStep(1));
  await settle();
  assert.equal(h.render().syncError, null);
});

test('L3: push registration runs once per sign-in, not on every family reload', async () => {
  const h = familyHarness();
  h.render();
  await h.render().signIn('x', 'y');
  await h.remoteChange()!();
  await settle();
  await h.remoteChange()!();
  await settle();
  assert.equal(h.io.pushRegistrations, 1);
});

test('round 2 L1: a push registration that did not go through is retried when the app comes back, without asking again', async () => {
  const h = familyHarness();
  h.render();
  h.io.pushOk = false; // permission not given yet, or no network for the push token
  await h.render().signIn('x', 'y');
  await settle();
  assert.deepEqual(h.io.pushAsks, [true]);
  // Family reloads don't retry (or prompt) on every change.
  await h.remoteChange()!();
  await settle();
  assert.equal(h.io.pushRegistrations, 1);
  // Notifications turned on in Settings, then back to the app: registered, with no second prompt.
  h.io.pushOk = true;
  h.foreground();
  await settle();
  h.takeTimer(); // the foreground catch-up reload
  assert.deepEqual(h.io.pushAsks, [true, false]);
  // Once it went through, coming back again doesn't register again.
  h.foreground();
  await settle();
  assert.equal(h.io.pushRegistrations, 2);
});

test('round 2 L2: refresh() that overlaps a local write waits for it and returns with the server change showing', async () => {
  const h = familyHarness();
  h.render();
  await h.render().signIn('x', 'y');
  await settle();
  let release!: () => void;
  h.io.pushHold = { promise: new Promise<void>((r) => { release = r; }) };
  h.render().update(tickStep(0)); // a write in flight
  await settle();
  h.server.goals[0].title = 'Linked with the crisis team';
  let done = false;
  const refreshing = h.render().refresh().then(() => { done = true; });
  await settle();
  assert.equal(done, false, 'waits for the write instead of returning with nothing shown');
  h.io.pushHold = null;
  release();
  await refreshing;
  const v = h.render();
  assert.equal(v.state.goals[0].title, 'Linked with the crisis team');
  assert.equal(v.state.goals[0].steps[0].done, true, 'and the local edit is kept');
});

test('round 2 L2: an explicit refresh under a steady stream of edits stops after a few reads', async () => {
  const h = familyHarness();
  h.render();
  await h.render().signIn('x', 'y');
  await settle();
  let reads = 0;
  // Every read overlaps a new local edit.
  h.io.load = async () => { reads++; h.render().update(tickStep(reads % 3)); return structuredClone(h.server); };
  await h.render().refresh();
  await settle();
  assert.equal(reads, 3);
  assert.ok(h.takeTimer(), 'a background read is left scheduled');
});

test('M3: a family that signs up while still using saves no recovery start day', async () => {
  for (const role of ['parent', 'recovery']) {
    const h = familyHarness();
    h.render();
    await h.render().signIn('x', 'y');
    const writes = h.io.familyWrites.length;
    const { error } = await h.render().createFamily('Fam', { name: 'A', role, relation: 'Mom' }, undefined, { stage: 'active' });
    assert.equal(error, null);
    const sent = h.io.familyWrites.slice(writes).map((w: any) => w.value);
    assert.ok(sent.every((v: any) => !('recovery_start_day' in v)), `${role}: ${JSON.stringify(sent)}`);
    if (role === 'parent') assert.equal(sent[0].stage, 'active');
  }
  // Other stages keep today as the default start.
  const h = familyHarness();
  h.render();
  await h.render().signIn('x', 'y');
  await h.render().createFamily('Fam', { name: 'A', role: 'parent', relation: 'Mom' }, undefined, { stage: 'recovery' });
  assert.equal(h.io.familyWrites.at(-1).value.recovery_start_day, '2026-10-31');
});

const familyPatch = async (prev: any, next: any) => {
  const log: any[] = [];
  await syncModule.pushDiff(recordingSb(log), prev, next);
  return log.find((e) => e.table === 'families')?.value;
};

test('days rule: leaving "still using" with no saved day saves today, not the day the copy was loaded', async () => {
  // Loaded on 10-20 with no saved day (the 10-20 is only the date setting's default); the helper moves on 10-31.
  const prev = { ...base(), stage: 'active', recoveryStartDay: '2026-10-20', recoveryStartSaved: null };
  const next = recoveryDays.pickStage(prev, 'recovery', '2026-10-31');
  assert.equal(recoveryDays.daysInRecovery(prev), null);
  assert.equal(next.recoveryStartSaved, '2026-10-31');
  assert.deepEqual(await familyPatch(prev, next), { stage: 'recovery', recovery_start_day: '2026-10-31' });
  // With a day already saved (a family from before stage-first onboarding), moving on keeps it.
  const legacy = { ...base(), stage: 'active', recoveryStartDay: '2026-03-01', recoveryStartSaved: '2026-03-01' };
  assert.deepEqual(await familyPatch(legacy, recoveryDays.pickStage(legacy, 'recovery', '2026-10-31')), { stage: 'recovery' });
  // Between other stages the date is left alone.
  const p2 = { ...base(), stage: 'treatment', recoveryStartSaved: '2026-10-01' };
  assert.deepEqual(await familyPatch(p2, recoveryDays.pickStage(p2, 'recovery', '2026-10-31')), { stage: 'recovery' });
});

test('days rule: a helper moving the stage back to "still using" clears the saved day', async () => {
  const prev = { ...base(), stage: 'recovery', recoveryStartSaved: '2026-10-01' };
  const next = recoveryDays.pickStage(prev, 'active', '2026-10-31');
  assert.equal(recoveryDays.daysInRecovery(next), null);
  assert.deepEqual(await familyPatch(prev, next), { stage: 'active', recovery_start_day: null });
  // Moving on again starts a new count today.
  assert.equal(recoveryDays.pickStage(next, 'treatment', '2026-11-05').recoveryStartSaved, '2026-11-05');
});

test('days rule (L3): a saved day is never written back from a stale copy by an unrelated edit', async () => {
  const prev = { ...base(), stage: 'recovery', recoveryStartSaved: '2026-10-01' };
  assert.equal(await familyPatch(prev, { ...prev, familyName: 'Renamed' }).then((v) => v.recovery_start_day), undefined);
  assert.equal(await familyPatch(prev, { ...prev, stage: 'treatment' }).then((v) => 'recovery_start_day' in v), false);
});

test('days rule: the counter shows when a day is saved, whatever the stage, and never without one', () => {
  const now = new Date(2026, 9, 31, 12);
  assert.equal(recoveryDays.daysInRecovery({ stage: 'active', recoveryStartDay: '2026-10-21', recoveryStartSaved: '2026-10-21' }, now), 10);
  assert.equal(recoveryDays.daysInRecovery({ stage: 'recovery', recoveryStartDay: '2026-10-21', recoveryStartSaved: null }, now), null);
});

test('days rule: changing the start day in the family settings saves it and the counter follows', async () => {
  const h = familyHarness();
  h.server.recoveryStartSaved = '2026-10-01';
  h.render();
  await h.render().signIn('x', 'y');
  h.render().update((s: any) => ({ ...s, recoveryStartDay: '2026-10-11' }));
  await settle();
  assert.equal(h.render().state.recoveryStartSaved, '2026-10-11');
  assert.equal(h.server.recoveryStartSaved, '2026-10-11');
});

test('days rule: the case card and brief count days only for a family with a saved start day', () => {
  const datesStub = loadModule('src/lib/dayKeys.ts', {});
  // "legacy": created before stage-first onboarding, stage "active" by default, with its saved day.
  const facts: Record<string, any> = { legacy: { stage: 'active', recoveryStartSaved: '2026-10-01' }, using: { stage: 'active', recoveryStartSaved: null }, unsaved: { stage: 'recovery', recoveryStartSaved: null }, recovery: { stage: 'recovery', recoveryStartSaved: '2026-10-01' } };
  const fam = (name: string) => ({ ...base(), familyName: name, recoveryStartDay: '2026-10-01', ...facts[name], members: [{ id: 'r', name: 'Sam', role: 'recovery' }] });
  const pro = { org: { id: 'o' }, tasks: [], messages: [], sessions: [], cases: Object.keys(facts).map((name) => ({ link: { familyId: name, scopes: {} }, family: fam(name) })) };
  const { useCaseload } = loadModule('src/store/useCaseload.ts', {
    '@/lib/serverClock': serverClock, react: { useMemo: (fn: any) => fn() }, '@/lib/dates': datesStub, '@/store/ProStore': { usePro: () => ({ pro }) }, '@/lib/recoveryDays': recoveryDays,
    '@/lib/signals': { awaitingReplySince: () => null, caseStatus: () => 'green', computeSignals: () => [], medianReplyHours: () => null },
  });
  const rows = useCaseload().rows;
  const row = (name: string) => rows.find((r: any) => r.c.family.familyName === name);
  assert.equal(row('using').daysSober, null);
  assert.equal(row('unsaved').daysSober, null);
  assert.ok(row('legacy').daysSober > 0);
  assert.ok(row('recovery').daysSober > 0);
  const { buildBrief } = loadModule('src/lib/brief.ts', { '@/components/care/signalText': { signalText: (t: any, x: any) => t(`pro:signals.${x.key}`, x.params) }, '@/lib/scores': { apptAttendance: () => 0, boundaryAlignment: () => 0, medAdherence: () => 0, meetingsThisWeek: () => 0, pct: () => '' } });
  const t = (k: string, o?: any) => `${k}${o?.count !== undefined ? `:${o.count}` : ''}`;
  assert.ok(!buildBrief(row('using'), t).includes('pro:brief.days'));
  assert.ok(buildBrief(row('legacy'), t).includes('pro:brief.days'));
});

// ---------- Professional Hub ----------

function practiceClient(families: string[]) {
  return { from: (table: string) => {
    const query: any = new Proxy({}, { get: (_t, name) => {
      if (name === 'then') return (resolve: (x: any) => void) => resolve({
        data: table === 'organizations' ? { id: 'o', name: 'Practice', kind: 'therapist' }
          : table === 'family_links' ? families.map((f) => ({ id: `l-${f}`, family_id: f, org_id: 'o', status: 'active', created_at: '2026-09-01T00:00:00Z' }))
          : [],
        error: null,
      });
      return () => query;
    } });
    return query;
  } };
}

test('L1: one family that cannot be read drops out instead of taking down the whole caseload', async () => {
  const { loadPractice } = loadModule('src/store/proSync.ts', {
    '@/store/careMap': careMap,
    '@/store/sync': { readAll: syncModule.readAll, readAllIn: syncModule.readAllIn, isFamilyUnavailable: syncModule.isFamilyUnavailable, loadFamily: async (_sb: any, fid: string) => { if (fid === 'bad') throw new Error('permission denied'); return { familyName: fid }; } },
  });
  const result = await loadPractice(practiceClient(['good', 'bad', 'also-good']), { orgId: 'o', staffId: 's', status: 'active' }, 'u', { assistant: [] });
  assert.deepEqual(result.cases.map((c: any) => c.family.familyName), ['good', 'also-good']);
});

test('L2: a professional edit writes only the columns it changed, not the whole row from a stale copy', async () => {
  const { pushProDiff } = loadModule('src/store/proSync.ts', { '@/store/careMap': careMap, '@/store/sync': { loadFamily: async () => ({}) } });
  const log: any[] = [];
  const sb = { ...recordingSb(log), rpc: async () => ({ error: null }) };
  const task = { id: 't1', familyId: 'f', orgId: 'o', title: 'Call the program', dueDay: '2026-11-02', createdByStaffId: 's', createdAt: '2026-10-30T00:00:00Z' };
  const empty = { meId: 's', cases: [], messages: [], sessions: [], notes: [] };
  await pushProDiff(sb, { ...empty, tasks: [task] }, { ...empty, tasks: [{ ...task, title: 'Call the IOP program' }] });
  assert.deepEqual(log.map((e) => [e.table, e.op, e.value, e.where]), [['care_tasks', 'update', { title: 'Call the IOP program' }, { id: 't1' }]]);
});

// Round 18 (perf): every professional edit ran over every case's drug tests (a JSON copy per test) and chat ids.
// Edits replace only the case they touch, so a case that is the same object as before is skipped.
test('round 18 L: a professional edit skips the cases it left untouched, and still saves the one it changed', async () => {
  const { pushProDiff } = loadModule('src/store/proSync.ts', { '@/store/careMap': careMap, '@/store/sync': { loadFamily: async () => ({}) } });
  const log: any[] = [];
  const sb = { ...recordingSb(log), rpc: async () => ({ error: null }) };
  let reads = 0;
  const family = (f: string) => ({
    get drugTests() { reads++; return [{ id: `${f}-t`, memberId: 'm', day: '2026-10-30', kind: 'urine', source: 'lab', result: 'negative', substances: [], observed: false, loggedByStaffId: 's' }]; },
    get chat() { reads++; return [{ id: `${f}-c`, memberId: 'm', text: 'hi', at: '2026-10-30T00:00:00Z' }]; },
  });
  const untouched = Array.from({ length: 20 }, (_, i) => ({ link: { id: `l${i}`, familyId: `f${i}`, guidance: '' }, family: family(`f${i}`) }));
  const edited = { link: { id: 'lx', familyId: 'fx', guidance: '' }, family: { drugTests: [], chat: [] } };
  const base = { meId: 's', tasks: [], messages: [], sessions: [], notes: [] };
  const prev = { ...base, cases: [...untouched, edited] };
  const test = { id: 'nt', memberId: 'm', day: '2026-10-31', kind: 'urine', source: 'lab', result: 'negative', substances: [], observed: false, loggedByStaffId: 's' };
  const post = { id: 'np', senderStaffId: 's', text: 'hello', at: '2026-10-31T00:00:00Z' };
  const next = { ...prev, cases: [...untouched, { ...edited, family: { drugTests: [test], chat: [post] } }] };
  reads = 0;
  const { errors } = await pushProDiff(sb, prev, next);
  assert.deepEqual(errors, []);
  assert.equal(reads, 0, 'untouched cases are not walked');
  assert.deepEqual(log.map((e) => [e.table, e.op, e.value.id]), [['drug_tests', 'insert', 'nt'], ['chat_messages', 'insert', 'np']]);
});

// Round 33: saves that fail while a later edit waits aren't the newest, so they aren't undone then; the newest failed
// save's offline undo takes them off with it (not only its own edit).
const dose = (t: string) => (st: any) => ({ ...st, doseLogs: [...st.doseLogs, { medId: 'med1', day: '2026-10-31', time: t, takenAt: `2026-10-31T${t}:00.000Z` }] });
const coachLine = (text: string) => (st: any) => ({ ...st, coach: [...st.coach, { id: text, from: 'me', text, at: '2026-10-31T00:00:00Z' }] });
const times = (st: any) => st.doseLogs.map((d: any) => d.time);

test('round 33 L: two queued saves that both fail offline are both undone (the coach chat stays)', async () => {
  const h = familyHarness();
  h.render();
  await h.render().signIn('x', 'y');
  await settle();
  h.io.load = async () => { throw new Error('Network request failed'); };
  // Dose 1 fails; a coach line (sends nothing); dose 2 fails, and its read back fails.
  h.io.plan = [true, false, true];
  h.render().update(dose('08:00'));
  h.render().update(coachLine('question'));
  h.render().update(dose('20:00'));
  await settle();
  assert.deepEqual(times(h.render().state), [], 'neither unsaved dose is shown as taken');
  assert.deepEqual(h.render().state.coach.map((c: any) => c.text), ['question'], 'the coach chat stays');
  assert.equal(h.render().syncError, 'Network request failed');
  // Back online: a later edit doesn't treat the 08:00 dose as saved; the screen is what the server has.
  h.io.plan = [false];
  h.render().update(tickStep(1));
  await settle();
  assert.deepEqual(times(h.render().state), []);
  assert.deepEqual(h.server.doseLogs, []);
});

test('round 33 L: a save that reached the server between two failed ones is not undone', async () => {
  const h = familyHarness();
  h.render();
  await h.render().signIn('x', 'y');
  await settle();
  h.io.load = async () => { throw new Error('Network request failed'); };
  h.io.plan = [true, false, true];
  h.render().update(dose('08:00'));
  h.render().update(tickStep(0));
  h.render().update(dose('20:00'));
  await settle();
  assert.equal(h.server.goals[0].steps[0].done, true, 'the step was saved');
  assert.equal(h.render().state.goals[0].steps[0].done, true, 'and stays on screen');
  assert.equal(times(h.render().state).includes('20:00'), false, 'the newest failed dose is undone');
});

test('round 33 L: an edit made during a failed save\'s read back is not undone with it', async () => {
  const h = familyHarness();
  h.render();
  await h.render().signIn('x', 'y');
  await settle();
  const gate = deferred<void>();
  h.io.load = async () => { await gate.promise; throw new Error('Network request failed'); };
  h.io.plan = [true, false];
  h.render().update(dose('08:00'));
  await settle();
  // The read back is on its way; the person ticks a step.
  h.render().update(tickStep(0));
  await settle();
  gate.resolve();
  await settle();
  assert.equal(h.render().state.goals[0].steps[0].done, true, 'the step stays on screen');
  assert.equal(h.server.goals[0].steps[0].done, true, 'and was saved');
});

// Round 34: an edit that sends nothing but puts server data on screen (an insight read from the server) is not undone
// by a later offline undo going back to the screen before an earlier failed save.
test('round 34 L: an insight put on screen is not taken off by a later offline undo', async () => {
  const h = familyHarness();
  h.render();
  await h.render().signIn('x', 'y');
  await settle();
  h.io.load = async () => { throw new Error('Network request failed'); };
  const insight = (st: any) => ({ ...st, insights: [...(st.insights ?? []), { id: 'ins1', kind: 'weekly', text: 'saved on the server', at: '2026-10-31T00:00:00Z' }] });
  // Dose 1 fails (an insight is shown behind it); dose 2 fails offline too and is undone.
  h.io.plan = [true, false, true];
  h.render().update(dose('08:00'));
  h.render().update(insight);
  h.render().update(dose('20:00'));
  await settle();
  assert.equal(h.io.pushes.at(-1)!.length, 0, 'the insight sent nothing');
  assert.deepEqual(h.render().state.insights.map((x: any) => x.id), ['ins1'], 'the insight stays');
  assert.equal(times(h.render().state).includes('20:00'), false, 'the newest failed dose is undone');
});

// ---------- Money ----------

test('money keeps cents when an amount has them, whole dollars otherwise', () => {
  const { money } = loadModule('src/lib/dates.ts', { '@/i18n': { language: 'en' }, './dayKeys': loadModule('src/lib/dayKeys.ts', {}) });
  assert.equal(money(40), '$40');
  assert.equal(money(1200), '$1,200');
  assert.equal(money(12.5), '$12.50');
  assert.equal(money(19.99), '$19.99');
  assert.equal(money(0), '$0');
  assert.equal(money(10.001), '$10');
});

// Round 49: pushDiff's updates read back the rows they changed. None changed (the member was removed, the family or
// the row deleted) is a failed save; inserts and deletes are unchanged.
function rowsSb(changedRows: (table: string) => any[] | undefined, log: any[] = []) {
  const q = (table: string, op: string, value?: any) => {
    const entry: any = { table, op, value, where: {}, select: null };
    log.push(entry);
    const chain: any = {
      eq: (c: string, v: any) => { entry.where[c] = v; return chain; },
      select: (cols: string) => { entry.select = cols; return chain; },
      then: (r: any, j: any) => Promise.resolve(entry.select ? { error: null, data: changedRows(table) } : { error: null }).then(r, j),
    };
    return chain;
  };
  return { from: (t: string) => ({ insert: (v: any) => q(t, 'insert', v), update: (v: any) => q(t, 'update', v), delete: () => q(t, 'delete') }) };
}

test('round 49: an update that changed no row is reported as not saved, and its push is held back', async () => {
  const prev = { ...base(), financeRequests: [{ id: 'fr1', memberId: 'm1', amount: 20, reason: 'Gas', category: 'other', status: 'pending', votes: {}, createdAt: '' }] };
  const next = { ...prev, familyName: 'Renamed', financeRequests: [{ ...prev.financeRequests[0], votes: { m1: 'yes' } }], goals: prev.goals.map((g: any) => ({ ...g, title: 'x' })) };
  const log: any[] = [];
  const lost = await syncModule.pushDiff(rowsSb(() => [], log), prev, next);
  assert.deepEqual(log.filter((e) => e.op === 'update').map((e) => [e.table, e.select]).sort(), [['families', 'id'], ['finance_requests', 'id'], ['goals', 'id']]);
  assert.equal(lost.errors.length, 3);
  assert.deepEqual(lost.events, [], 'no finance_vote push');
  const saved = await syncModule.pushDiff(rowsSb((t) => [{ id: t }]), prev, next);
  assert.deepEqual(saved.errors, []);
  assert.deepEqual(saved.events.map((e: any) => e.event), ['finance_vote']);
});

test('round 49: inserts and deletes are sent as before; a table that can\'t read its rows back is not checked', async () => {
  const med = { id: 'med', memberId: 'm2', name: 'X', dose: '', purpose: '', times: ['08:00'], shareWithFamily: false };
  const win = { id: 'w1', memberId: 'm1', text: 'x', at: '2026-10-31T00:00:00Z', kind: 'other', cheers: [] };
  const prev = { ...base(), medications: [med], wins: [win] };
  const next = { ...prev, medications: [{ ...med, dose: '5 mg' }], wins: [], agenda: [{ id: 'a1', text: 'x', addedBy: 'm1', done: false, createdAt: '' }] };
  const log: any[] = [];
  const r = await syncModule.pushDiff(rowsSb(() => [], log), prev, next);
  assert.deepEqual(r.errors, [], 'a private medication updated for someone else comes back with no row and is still saved');
  assert.deepEqual(log.map((e) => [e.table, e.op, e.select]).sort(), [['agenda_items', 'insert', null], ['medications', 'update', null], ['wins', 'delete', null]]);
});

// Round 50: one stale row (an agenda item another phone deleted) dropped every push of the same save, such as the
// pact_updated of the meeting that did save. Each push now goes with its own request.
test('round 50: a push is held back only when its own request failed', async () => {
  const pact = { id: 'p1', body: { goal: 'g', will: ['a'], wont: [], answers: {}, invitation: '' }, version: 1, updatedAt: '' };
  const fr = { id: 'fr1', memberId: 'm1', amount: 20, reason: 'Gas', category: 'other', status: 'pending', votes: {}, createdAt: '' };
  const prev = { ...base(), agenda: [{ id: 'a1', addedBy: 'm1', text: 'Car rules', done: false }], pacts: [pact], financeRequests: [fr] };
  const next = { ...prev, agenda: [{ ...prev.agenda[0], done: true }], pacts: [{ ...pact, body: { ...pact.body, will: ['a', 'b'] }, version: 2 }], financeRequests: [{ ...fr, votes: { m1: 'yes' } }] };
  // The agenda item and the finance request are gone on the server; the pact is there.
  const r = await syncModule.pushDiff(rowsSb((t) => (t === 'family_pacts' ? [{ id: 'p1' }] : [])), prev, next);
  assert.equal(r.errors.length, 2);
  assert.deepEqual(r.events, [{ event: 'pact_updated', id: 'p1' }], 'the pact\'s push goes out, the lost vote\'s does not');
  const { friendlyError } = loadModule('src/lib/errors.ts', { '@/i18n': { __esModule: true, default: { t: (k: string) => k } } });
  assert.equal(friendlyError(r.errors[0]), 'common:errors.changedElsewhere');
  for (const l of ['en', 'es']) assert.ok(JSON.parse(require('node:fs').readFileSync(`src/locales/${l}/common.json`, 'utf8')).errors.changedElsewhere);
});

// Round 50: a professional's edit to a family that disconnected meanwhile matched no row under RLS and read as saved.
test('round 50: a staff update of a task, session, note or drug test that changed no row is not saved', async () => {
  const { pushProDiff } = loadModule('src/store/proSync.ts', { '@/store/careMap': careMap, '@/store/sync': { loadFamily: async () => ({}) } });
  const task = { id: 't1', familyId: 'f', orgId: 'o', title: 'Call', dueDay: '2026-11-02', createdByStaffId: 's', createdAt: '' };
  const session = { id: 'cs1', familyId: 'f', orgId: 'o', staffId: 's', at: '2026-11-01T10:00:00Z', kind: 'video', status: 'scheduled' };
  const note = { id: 'n1', familyId: 'f', orgId: 'o', authorStaffId: 's', body: 'a', createdAt: '' };
  const dt = { id: 'd1', memberId: 'r', day: '2026-10-31', kind: 'urine', source: 'program', result: 'negative', substances: [], observed: true, createdAt: '', loggedByStaffId: 's', loggedByOrgId: 'o' };
  const caseOf = (drugTests: any[]) => ({ link: { id: 'l', familyId: 'f', guidance: '' }, family: { drugTests, chat: [] } });
  const st = (x: any) => ({ meId: 's', org: { id: 'o' }, messages: [], ...x });
  const prev = st({ tasks: [task], sessions: [session], notes: [note], cases: [caseOf([dt])] });
  const next = st({ tasks: [{ ...task, title: 'Call IOP' }], sessions: [{ ...session, status: 'done' }], notes: [{ ...note, body: 'b' }], cases: [caseOf([{ ...dt, result: 'dilute' }])] });
  const log: any[] = [];
  const gone = await pushProDiff({ ...rowsSb(() => [], log), rpc: async () => ({ error: null }) }, prev, next);
  assert.deepEqual(log.filter((e) => e.op === 'update').map((e) => [e.table, e.select]).sort(), [['care_sessions', 'id'], ['care_tasks', 'id'], ['drug_tests', 'id'], ['pro_notes', 'id']]);
  assert.equal(gone.errors.length, 4);
  assert.ok(gone.errors.every((m: string) => /^not saved: no \w+ row was changed$/.test(m)));
  const ok = await pushProDiff({ ...rowsSb((t) => [{ id: t }]), rpc: async () => ({ error: null }) }, prev, next);
  assert.deepEqual(ok.errors, []);
});

// Round 54: a pact edit saved the sheet's body from when Edit was pressed, with no version check, so it silently
// erased another helper's pact saved meanwhile. treatment_plans.data is a whole document too.
test('round 54: a pact or plan saved from a stale copy changes no row and is not saved', async () => {
  const pact = { id: 'p1', body: { goal: 'g', will: ['a'], wont: [], answers: {}, invitation: '' }, version: 3, updatedAt: '' };
  const plan = { id: 'tp1', data: { options: [], insurance: '', driver: '', bag: [], invitation: '' }, updatedAt: '2026-11-01T10:00:00.123Z' };
  const prev = { ...base(), pacts: [pact], treatmentPlans: [plan] };
  // The pact sheet's save, and meeting-run's (it appends agreed decisions to will), both bump the version locally.
  const edited = { ...prev, pacts: [{ ...pact, body: { ...pact.body, goal: 'mine' }, version: 4 }], treatmentPlans: [{ ...plan, data: { ...plan.data, driver: 'Me' }, updatedAt: '2026-11-01T11:00:00.000Z' }] };
  const log: any[] = [];
  // Another helper saved first: the server has version 4 and a newer plan, so neither update matches a row.
  const stale = await syncModule.pushDiff(rowsSb(() => [], log), prev, edited);
  const updates = log.filter((e) => e.op === 'update');
  assert.deepEqual(updates.find((e) => e.table === 'family_pacts').where, { id: 'p1', version: 3 });
  assert.deepEqual(updates.find((e) => e.table === 'treatment_plans').where, { id: 'tp1', updated_at: '2026-11-01T10:00:00.123Z' });
  assert.equal(stale.errors.length, 2);
  const { friendlyError } = loadModule('src/lib/errors.ts', { '@/i18n': { __esModule: true, default: { t: (k: string) => k } } });
  assert.ok(stale.errors.every((e: string) => friendlyError(e) === 'common:errors.changedElsewhere'));
  assert.deepEqual(stale.events, [], 'no pact_updated push for a save that did not land');
  // Not stale: saved, and the next edit on top of it matches the version the server moved to.
  const ok = await syncModule.pushDiff(rowsSb((t) => [{ id: t }]), prev, edited);
  assert.deepEqual(ok.errors, []);
  const again: any[] = [];
  const meeting = { ...edited, pacts: [{ ...edited.pacts[0], body: { ...edited.pacts[0].body, will: ['a', 'Dinner on Sundays'] }, version: 5 }] };
  await syncModule.pushDiff(rowsSb((t) => [{ id: t }], again), edited, meeting);
  assert.deepEqual(again.find((e) => e.table === 'family_pacts').where, { id: 'p1', version: 4 });
});

// Round 55: Withdraw deleted the request by id alone. A requester who is also an approver, on a phone still showing
// it pending after someone else approved it, deleted the approved request (guard_finance_delete lets approvers).
test('round 55: withdrawing a request someone decided meanwhile deletes nothing, fails and is read again', async () => {
  const fr = { id: 'fr1', requesterId: 'm1', amount: 20, purpose: 'Gas', category: 'other', payTo: '', status: 'pending', votes: {}, receiptConfirmed: false, createdAt: '' };
  const prev = { ...base(), financeRequests: [fr] };
  const next = { ...prev, financeRequests: [] };
  const log: any[] = [];
  // Approved on the server: the delete matches no row.
  const stale = await syncModule.pushDiff(rowsSb(() => [], log), prev, next);
  const del = log.find((e) => e.op === 'delete' && e.table === 'finance_requests');
  assert.deepEqual(del.where, { id: 'fr1', status: 'pending' });
  assert.equal(del.select, 'id', 'read back');
  assert.equal(stale.errors.length, 1);
  const { friendlyError } = loadModule('src/lib/errors.ts', { '@/i18n': { __esModule: true, default: { t: (k: string) => k } } });
  assert.equal(friendlyError(stale.errors[0]), 'common:errors.changedElsewhere');
  // Still pending there: deleted, no error.
  const ok = await syncModule.pushDiff(rowsSb(() => [{ id: 'fr1' }]), prev, next);
  assert.deepEqual(ok.errors, []);
  // A decided request an approver removes is still deleted by id, as before.
  const decided = { ...fr, status: 'approved' };
  const dlog: any[] = [];
  const gone = await syncModule.pushDiff(rowsSb(() => [], dlog), { ...base(), financeRequests: [decided] }, { ...base(), financeRequests: [] });
  assert.deepEqual(dlog.find((e) => e.op === 'delete').where, { id: 'fr1' });
  assert.deepEqual(gone.errors, []);
});

// Round 82: a parent rewords a trust step; within the realtime delay the person in recovery taps Agree on the old copy.
// Only the agreement was sent, matched on nothing but the id, so it counted for wording they never saw.
/** trust_steps as merge_trust_step keeps them (state-shaped): a helper's rewording moves wording_version on and resets
 *  everyone else's answer; a value the app sends is ignored. `noColumn`: a server without the migration. */
function trustServer(rows: any[], who: { id: string; helper: boolean }, opts: { noColumn?: boolean; log?: any[] } = {}) {
  const missing = { code: '42703', message: 'column trust_steps.wording_version does not exist' };
  return {
    from: (t: string) => ({
      update: (patch: any) => {
        const where: any = {};
        const entry = { table: t, patch, where };
        opts.log?.push(entry);
        const chain: any = {
          eq: (c: string, v: any) => { where[c] = v; return chain; },
          select: async () => {
            if (opts.noColumn && 'wording_version' in where) return { data: null, error: missing };
            if (opts.noColumn && 'wording_version' in patch) return { data: null, error: { code: 'PGRST204', message: "Could not find the 'wording_version' column" } };
            const row = rows.find((r) => r.id === where.id && (!('wording_version' in where) || (r.wordingVersion ?? 0) === where.wording_version));
            if (!row) return { data: [], error: null };
            const reworded = who.helper && (('title' in patch && patch.title !== row.title) || ('requirement' in patch && patch.requirement !== row.requirement) || ('days' in patch && (patch.days ?? undefined) !== row.days));
            const mine = 'agreements' in patch ? patch.agreements[who.id] : row.agreements[who.id];
            if (who.helper) Object.assign(row, { ...('title' in patch ? { title: patch.title } : {}), ...('requirement' in patch ? { requirement: patch.requirement } : {}), ...('days' in patch ? { days: patch.days ?? undefined } : {}), ...('status' in patch ? { status: patch.status } : {}) });
            const merged = { ...row.agreements };
            if (mine) merged[who.id] = mine; else delete merged[who.id];
            row.agreements = reworded ? (mine ? { [who.id]: mine } : {}) : merged;
            if (reworded && !opts.noColumn) row.wordingVersion = (row.wordingVersion ?? 0) + 1;
            return { data: [{ id: row.id }], error: null };
          },
        };
        return chain;
      },
    }),
  };
}
const step = (x: any = {}) => ({ id: 'ts1', title: 'Car keys on weekends', requirement: '30 clean days', days: 30, status: 'working', agreements: { p1: 'agree' }, createdAt: '', wordingVersion: 0, ...x });

test('round 82: an Agree on a trust step another phone reworded is refused, and the new wording shows', async () => {
  const h = familyHarness();
  h.render();
  h.server.members = [{ id: 'p1', name: 'P', role: 'parent' }, { id: 'm1', name: 'Sam', role: 'recovery' }];
  h.server.trustSteps = [step()];
  await h.render().signIn('x', 'y');
  assert.equal(h.render().state.trustSteps[0].title, 'Car keys on weekends');
  // The parent rewords it on their phone (their save moves the wording on and resets other answers).
  const parent = await syncModule.pushDiff(trustServer(h.server.trustSteps, { id: 'p1', helper: true }), { ...base(), trustSteps: [step()] }, { ...base(), trustSteps: [step({ title: 'Car keys on weekdays too' })] });
  assert.deepEqual(parent.errors, []);
  assert.equal(h.server.trustSteps[0].wordingVersion, 1);
  // Before that reaches this phone, the person in recovery taps Agree on the old copy.
  const log: any[] = [];
  h.io.sb = trustServer(h.server.trustSteps, { id: 'm1', helper: false }, { log });
  h.render().update((s: any) => ({ ...s, trustSteps: s.trustSteps.map((x: any) => ({ ...x, agreements: { ...x.agreements, m1: 'agree' } })) }));
  await settle();
  assert.deepEqual(log[0].where, { id: 'ts1', wording_version: 0 }, 'sent on the wording it was given to');
  assert.ok(!('wording_version' in log[0].patch), 'the count is never sent');
  assert.equal(h.server.trustSteps[0].agreements.m1, undefined, 'the stale Agree counted for nothing');
  const v = h.render();
  assert.ok(v.syncError, 'refused');
  assert.equal(v.state.trustSteps[0].title, 'Car keys on weekdays too', 'read back: the new wording shows');
  assert.equal(v.state.trustSteps[0].agreements.m1, undefined, 'and the Agree is undone');
  // Agree on the wording now shown: it saves.
  h.render().update((s: any) => ({ ...s, trustSteps: s.trustSteps.map((x: any) => ({ ...x, agreements: { ...x.agreements, m1: 'agree' } })) }));
  await settle();
  assert.deepEqual(log[1].where, { id: 'ts1', wording_version: 1 });
  assert.equal(h.server.trustSteps[0].agreements.m1, 'agree');
});

test('round 82: a current trust step answer saves, a rewording here keeps its next edit current, and a server without the column still saves', async () => {
  for (const noColumn of [false, true]) {
    const rows = [step()];
    const log: any[] = [];
    const sbP = trustServer(rows, { id: 'p1', helper: true }, { noColumn, log });
    // A parent's answer on the current wording saves.
    const s0 = { ...base(), trustSteps: [step()] };
    const s1 = { ...base(), trustSteps: [step({ agreements: { p1: 'discuss' } })] };
    assert.deepEqual((await syncModule.pushDiff(sbP, s0, s1)).errors, [], `answer saves (${noColumn ? 'no column' : 'column'})`);
    assert.equal(rows[0].agreements.p1, 'discuss');
    assert.ok(log.every((e) => !('wording_version' in e.patch)));
    if (noColumn) {
      // Refused for the missing column, then sent again by id alone (as before the migration).
      assert.deepEqual(log.map((e) => e.where), [{ id: 'ts1', wording_version: 0 }, { id: 'ts1' }]);
    } else assert.deepEqual(log.map((e) => e.where), [{ id: 'ts1', wording_version: 0 }]);
  }
  // Through the store: the parent rewords and then pauses the step before any read; the pause matches the new count.
  const h = familyHarness();
  h.render();
  h.server.trustSteps = [step()];
  await h.render().signIn('x', 'y');
  const log: any[] = [];
  h.io.sb = trustServer(h.server.trustSteps, { id: 'p1', helper: true }, { log });
  h.render().update((s: any) => ({ ...s, trustSteps: s.trustSteps.map((x: any) => ({ ...x, title: 'Car keys on weekdays too' })) }));
  h.render().update((s: any) => ({ ...s, trustSteps: s.trustSteps.map((x: any) => ({ ...x, status: 'paused' })) }));
  await settle();
  assert.deepEqual(log.map((e) => e.where), [{ id: 'ts1', wording_version: 0 }, { id: 'ts1', wording_version: 1 }]);
  assert.equal(h.render().syncError, null);
  assert.deepEqual([h.server.trustSteps[0].title, h.server.trustSteps[0].status], ['Car keys on weekdays too', 'paused']);
});

test('round 82: a trust step read carries its wording_version (missing reads as 0)', async () => {
  const rowsFor: Record<string, any[]> = {
    trust_steps: [
      { id: 'a', title: 'A', requirement: '', days: null, status: 'working', agreements: {}, wording_version: 2, created_at: '2026-11-01T00:00:00Z' },
      { id: 'b', title: 'B', requirement: '', days: null, status: 'working', agreements: {}, created_at: '2026-11-01T00:00:00Z' },
    ],
  };
  const chain = (t: string): any => {
    const c: any = {};
    for (const m of ['select', 'eq', 'in', 'order', 'or', 'limit', 'is', 'gte', 'lte', 'neq']) c[m] = () => c;
    c.single = async () => ({ data: { id: 'fam', name: 'F' }, error: null });
    c.then = (res: any, rej: any) => Promise.resolve({ data: rowsFor[t] ?? [], error: null }).then(res, rej);
    return c;
  };
  const sb = { from: chain, rpc: async () => ({ data: null, error: null }) };
  const loaded = await syncModule.loadFamily(sb, 'fam', 'u1', { coach: [], chatBlockedCount: 0 });
  assert.deepEqual(loaded.trustSteps.map((x: any) => [x.id, x.wordingVersion]), [['a', 2], ['b', 0]]);
});
