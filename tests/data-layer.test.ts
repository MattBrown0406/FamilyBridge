import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as careMap from '../src/store/careMap';
import { deferred, loadModule, tick } from './helpers/module';

// Whole-app audit, client data layer: the real FamilyStore, sync.pushDiff, proSync and helpers run against recording
// Supabase doubles (no network, no accounts).

const syncModule = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/store/careMap': careMap });

// A Supabase double that records every write pushDiff makes.
function recordingSb(log: any[]) {
  const q = (table: string, op: string, value?: any) => {
    const entry: any = { table, op, value, where: {} };
    log.push(entry);
    const chain: any = { eq: (c: string, v: any) => { entry.where[c] = v; return chain; }, then: (r: any) => r({ error: null }) };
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
    familyWrites: [] as any[],
  };
  const sb = {
    rpc: async (name: string) => ({ data: name === 'create_family' ? 'fam' : false, error: null }),
    from: (table: string) => ({ update: (value: any) => ({ eq: async () => { io.familyWrites.push({ table, value }); return { error: null }; } }) }),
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
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } }, react, 'react/jsx-runtime': { jsx: (_: any, p: any) => ({ props: p }) },
    '@/data/seed': { seedFamily: () => ({ ...base(), familyId: undefined }) }, '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/lib/notify': { notifyFamily() {} },
    '@/lib/pendingConnect': { clearPendingCodes: async () => {} }, '@/lib/authErrors': { friendlyAuthError: (s: string) => s, CONFIRM_EMAIL: 'c' },
    '@/lib/errors': { friendlyError: (s: string | null, f?: string) => s ?? f, alreadySetUp: () => false },
    '@/lib/purchases': { configurePurchases: async () => {}, logOutPurchases: async () => {} },
    '@/lib/reminders': { clearReminders: async () => {}, retryReminderCleanup: async () => {} },
    '@/lib/push': { registerForPush: async () => { io.pushRegistrations++; return true; }, unregisterPush: async () => {} },
    '@/lib/supabase': { supabase: sb }, '@/store/proSync': { findMyStaff: async () => null },
    '@/store/sync': {
      findMyFamily: async () => ({ familyId: 'fam', memberId: 'm1', status: 'active' }),
      loadFamily: () => io.load(),
      subscribeFamily: (_: any, __: any, cb: any) => { onChange = cb; return {}; },
      pushDiff: async (_sb: any, prev: any, next: any) => {
        if (io.fail || (io.failNext > 0 && io.failNext--)) return { errors: ['Network request failed'], events: [] };
        const log: any[] = [];
        await syncModule.pushDiff(recordingSb(log), prev, next);
        io.pushes.push(log);
        for (const e of log) {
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

test('M3: a family that signs up while still using saves no recovery start day', async () => {
  for (const role of ['parent', 'recovery']) {
    const h = familyHarness();
    h.render();
    await h.render().signIn('x', 'y');
    const writes = h.io.familyWrites.length;
    const error = await h.render().createFamily('Fam', { name: 'A', role, relation: 'Mom' }, undefined, { stage: 'active' });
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

test('M3: leaving "still using" saves the start day the family sees, so the count does not reset every load', async () => {
  const log: any[] = [];
  const prev = { ...base(), stage: 'active', recoveryStartDay: '2026-10-31' };
  await syncModule.pushDiff(recordingSb(log), prev, { ...prev, stage: 'recovery' });
  const fam = log.find((e) => e.table === 'families');
  assert.deepEqual(fam.value, { stage: 'recovery', recovery_start_day: '2026-10-31' });
  // A stage change between other stages leaves the date alone.
  const log2: any[] = [];
  const p2 = { ...base(), stage: 'treatment' };
  await syncModule.pushDiff(recordingSb(log2), p2, { ...p2, stage: 'recovery' });
  assert.deepEqual(log2.find((e) => e.table === 'families').value, { stage: 'recovery' });
});

test('M3: the case card has no days-in-recovery count for a family still using', () => {
  const datesStub = loadModule('src/lib/dayKeys.ts', {});
  const fam = (stage: string) => ({ ...base(), familyName: stage, stage, recoveryStartDay: '2026-10-01', members: [{ id: 'r', name: 'Sam', role: 'recovery' }] });
  const pro = { org: { id: 'o' }, tasks: [], messages: [], sessions: [], cases: ['active', 'recovery'].map((stage) => ({ link: { familyId: stage, scopes: {} }, family: fam(stage) })) };
  const { useCaseload } = loadModule('src/store/useCaseload.ts', {
    react: { useMemo: (fn: any) => fn() }, '@/lib/dates': datesStub, '@/store/ProStore': { usePro: () => ({ pro }) },
    '@/lib/signals': { awaitingReplySince: () => null, caseStatus: () => 'green', computeSignals: () => [], medianReplyHours: () => null },
  });
  const rows = useCaseload().rows;
  assert.equal(rows.find((r: any) => r.c.family.stage === 'active').daysSober, null);
  assert.ok(rows.find((r: any) => r.c.family.stage === 'recovery').daysSober > 0);
  const { buildBrief } = loadModule('src/lib/brief.ts', { '@/lib/scores': { apptAttendance: () => 0, boundaryAlignment: () => 0, medAdherence: () => 0, meetingsThisWeek: () => 0, pct: () => '' } });
  const t = (k: string, o?: any) => `${k}${o?.count !== undefined ? `:${o.count}` : ''}`;
  assert.ok(!buildBrief(rows.find((r: any) => r.c.family.stage === 'active'), t).includes('pro:brief.days'));
  assert.ok(buildBrief(rows.find((r: any) => r.c.family.stage === 'recovery'), t).includes('pro:brief.days'));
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
    '@/store/sync': { loadFamily: async (_sb: any, fid: string) => { if (fid === 'bad') throw new Error('permission denied'); return { familyName: fid }; } },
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
