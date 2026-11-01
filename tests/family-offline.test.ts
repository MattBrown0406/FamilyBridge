import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as careMap from '../src/store/careMap';
import { deferred, loadModule, tick } from './helpers/module';

// Whole-app audit round 8, family side: saves behind the offline screen, and a read whose care part fails with no copy
// on screen to keep. The real FamilyStore and sync.pushDiff run against a Supabase double (no network, no accounts).
// Loads fail whole (offline) or only in the care part (prevCare kept + onCareUnreadable, like the real loadFamily).

const syncModule = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/store/careMap': careMap });
const dayKeys = loadModule('src/lib/dayKeys.ts', {});
const recoveryDates = { ...dayKeys, dayKey: () => '2026-10-31', daysBetween: (a: Date, b: Date) => Math.round((dayKeys.parseDay(dayKeys.dayKey(b)).getTime() - a.getTime()) / 864e5) };
const recoveryDays = loadModule('src/lib/recoveryDays.ts', { '@/lib/dates': recoveryDates });

const KEYS = ['financeRequests', 'meetings', 'appointments', 'medications', 'doseLogs', 'chat', 'boundaries', 'goals', 'agenda', 'wins', 'checkIns', 'careTeam', 'drugTests', 'letters', 'conversations', 'alignment', 'asks', 'pacts', 'signatures', 'scripts', 'treatmentPlans', 'trustSteps', 'progress', 'familyMeetings', 'moments', 'outreach', 'observations', 'naloxoneKits', 'training'];
const base = (): any => {
  const s: any = { familyId: 'fam', currentMemberId: 'm1', members: [{ id: 'm1', name: 'A', role: 'parent' }], meetingGoals: {}, coach: [], chatBlockedCount: 0, financeRules: {}, relapsePlan: {}, outreachRotation: {}, riskDates: [], stage: 'recovery', recoveryStartDay: '2026-10-01', recoveryStartSaved: '2026-10-01' };
  for (const k of KEYS) s[k] = [];
  s.goals = [{ id: 'g1', ownerId: 'family', title: 'G', why: '', steps: [{ text: 'a', done: false }, { text: 'b', done: false }, { text: 'c', done: false }] }];
  s.care = { links: [{ id: 'l1', orgId: 'o1', status: 'active', scopes: {} }], orgs: [{ id: 'o1', name: 'P' }], staff: [], tasks: [{ id: 't1', orgId: 'o1', title: 'x' }, { id: 't2', orgId: 'o1', title: 'y' }], messages: [], sessions: [], access: [] };
  return s;
};

function familyHarness(r: () => number) {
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
  const io: any = { online: true, careDown: false, plan: [] as string[], busy: 0, loads: 0, dupErrors: [] as string[], latency: true, onReject: null as any };
  const lag = async () => { if (!io.latency) return; const n = Math.floor(r() * 4); for (let i = 0; i < n; i++) await tick(); };
  const load = async (_sb: any, _f: any, _u: any, local: any, opts: any = {}) => {
    io.busy++; io.loads++;
    try {
      await lag();
      if (!io.online || io.failLoad) throw new Error('Network request failed');
      const careDown = io.careDown;
      const s = structuredClone(server);
      await lag();
      if (careDown) { s.care = opts.prevCare; opts.onCareUnreadable?.(); }
      return { ...s, ...local };
    } finally { io.busy--; }
  };
  // One push: each op decides on its own (plan entry picks how the whole push behaves).
  function sbFor(mode: string) {
    const q = (table: string, op: string, value?: any) => {
      const entry: any = { table, op, value, where: {} };
      const chain: any = {
        eq: (c: string, v: any) => { entry.where[c] = v; return chain; },
        then: (res: any, rej: any) => (async () => {
          io.busy++;
          try {
            await lag();
            const fail = !io.online || mode === 'R' || (mode === 'P' && r() < 0.5);
            if (fail) { io.onReject?.(entry); return { error: { message: 'Network request failed' } }; }
            const err = apply(entry);
            if (err) return { error: { message: err } };
            if (mode === 'G') { io.onReject?.(entry, true); return { error: { message: 'Network request failed' } }; }
            return { error: null };
          } finally { io.busy--; }
        })().then(res, rej),
      };
      return chain;
    };
    return { from: (t: string) => ({ insert: (v: any) => q(t, 'insert', v), update: (v: any) => q(t, 'update', v), delete: () => q(t, 'delete') }) };
  }
  function apply(e: any): string | null {
    if (e.table === 'care_messages' && e.op === 'insert') {
      if (server.care.messages.some((m: any) => m.id === e.value.id)) { io.dupErrors.push(e.value.id); return 'duplicate key'; }
      server.care.messages.push(careMap.messageFrom({ ...e.value, at: '2026-10-31T00:00:00Z' }));
    } else if (e.table === 'care_tasks' && e.op === 'update') {
      const t = server.care.tasks.find((x: any) => x.id === e.where.id);
      if (t) { if (e.value.done_at) t.doneAt = e.value.done_at; else delete t.doneAt; }
    } else if (e.table === 'goals' && e.op === 'update') {
      const g = server.goals.find((x: any) => x.id === e.where.id);
      if (g && e.value.steps) g.steps = structuredClone(e.value.steps);
    } else if (e.table === 'wins' && e.op === 'insert') {
      if (server.wins.some((w: any) => w.id === e.value.id)) { io.dupErrors.push(e.value.id); return 'duplicate key'; }
      server.wins.push({ id: e.value.id, memberId: e.value.member_id, text: e.value.text, cheers: e.value.cheers, at: e.value.at });
    } else if (e.table === 'wins' && e.op === 'delete') {
      server.wins = server.wins.filter((w: any) => w.id !== e.where.id);
    } else if (e.table === 'wins' && e.op === 'update') {
      const w = server.wins.find((x: any) => x.id === e.where.id);
      if (w && e.value.cheers) w.cheers = structuredClone(e.value.cheers);
    } else if (e.table === 'families') {
      // ignore
    } else {
      io.unknown = (io.unknown ?? []).concat(`${e.table}:${e.op}`);
    }
    return null;
  }
  const sb = {
    rpc: async () => ({ data: false, error: null }),
    from: () => ({ update: () => ({ eq: async () => ({ error: null }) }) }),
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
    '@/data/seed': { seedFamily: () => ({ ...base(), familyId: undefined }) }, '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/lib/notify': { notifyFamily() {} },
    '@/lib/pendingConnect': { clearPendingCodes: async () => {} }, '@/lib/authErrors': { friendlyAuthError: (s: string) => s, CONFIRM_EMAIL: 'c' },
    '@/lib/errors': { friendlyError: (s: string | null, f?: string) => s ?? f, alreadySetUp: () => false },
    '@/lib/purchases': { configurePurchases: async () => {}, logOutPurchases: async () => {} },
    '@/lib/reminders': { clearReminders: async () => {}, retryReminderCleanup: async () => {} },
    '@/lib/push': { registerForPush: async () => true, unregisterPush: async () => {} },
    '@/lib/recoveryDays': recoveryDays,
    '@/lib/supabase': { supabase: sb }, '@/store/proSync': { findMyStaff: async () => { await lag(); if (!io.online) throw new Error('Network request failed'); return null; } },
    '@/store/sync': {
      findMyFamily: async () => { await lag(); if (!io.online) throw new Error('Network request failed'); return { familyId: 'fam', memberId: 'm1', status: 'active' }; },
      loadFamily: load,
      subscribeFamily: (_: any, __: any, cb: any) => { onChange = cb; return {}; },
      pushDiff: async (_sb: any, prev: any, next: any) => {
        const mode = io.plan.length ? io.plan.shift() : 'S';
        if (io.hold) await io.hold;
        return syncModule.pushDiff(sbFor(mode), prev, next);
      },
    },
  }, { setTimeout: (cb: any) => { timers.set(++id, cb); return id; }, clearTimeout: (i: number) => timers.delete(i) });
  const render = () => { cursor = 0; const v = mod.FamilyProvider({ children: null }).props.value; effects.splice(0).forEach((f) => f()); return v; };
  render();
  const idle = async () => { let quiet = 0; for (let i = 0; i < 600 && quiet < 8; i++) { await tick(); quiet = io.busy === 0 ? quiet + 1 : 0; } };
  return {
    render, server, io, idle,
    foreground: () => foreground?.('active'),
    remoteChange: () => onChange?.(),
    takeTimer: () => { const cb = [...timers.values()].at(-1); timers.clear(); return cb; },
    timerCount: () => timers.size,
  };
}



const msg = (id: string) => (x: any) => ({ ...x, care: { ...x.care, messages: [...x.care.messages, { id, familyId: 'fam', orgId: 'o1', senderMemberId: 'm1', text: 't', at: '2026-10-31T00:00:00.000Z' }] } });

const stepDone = (i: number) => (x: any) => ({ ...x, goals: x.goals.map((g: any) => ({ ...g, steps: g.steps.map((st: any, j: number) => (j === i ? { ...st, done: true } : st)) })) });
const steps = (s: any) => s.goals[0].steps.map((x: any) => x.done);

test('round 8 L: a save queued when an explicit read fails still goes through behind the offline screen, and Retry shows it', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  const hold = deferred<void>();
  h.io.hold = hold.promise;
  h.render().update(msg('cm1'));
  h.render().update(stepDone(0));
  await tick();
  // The connection drops for the read (pull to refresh): the app shows the offline screen while both saves wait.
  h.io.online = false;
  await h.render().refresh().catch(() => {});
  assert.equal(h.render().mode, 'offline');
  h.io.online = true;
  h.io.hold = null;
  hold.resolve();
  await h.idle();
  assert.deepEqual(h.server.care.messages.map((m: any) => m.id), ['cm1']);
  assert.deepEqual(steps(h.server), [true, false, false], 'the queued save was not skipped');
  await h.render().refresh().catch(() => {});
  await h.idle();
  assert.equal(h.render().mode, 'synced');
  assert.deepEqual(h.render().state.care.messages.map((m: any) => m.id), ['cm1']);
  assert.deepEqual(steps(h.render().state), [true, false, false]);
  assert.equal(h.render().syncError, null);
  assert.deepEqual(h.io.dupErrors, [], 'nothing sent twice');
});

test('round 8 L: a save that fails behind the offline screen is undone and warned about, not left looking saved', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  const hold = deferred<void>();
  h.io.hold = hold.promise;
  h.render().update(stepDone(0));
  await tick();
  h.io.online = false;
  await h.render().refresh().catch(() => {});
  assert.equal(h.render().mode, 'offline');
  h.io.hold = null;
  hold.resolve();
  await h.idle();
  assert.deepEqual(steps(h.server), [false, false, false]);
  assert.deepEqual(steps(h.render().state), [false, false, false], 'the unsaved tick is undone');
  assert.equal(h.render().syncError, 'Network request failed');
  // Retry: the read reaches the server but the family itself can't be read; the save warning stays.
  h.io.online = true;
  h.io.failLoad = true;
  await h.render().refresh().catch(() => {});
  await h.idle();
  h.io.failLoad = false;
  assert.equal(h.render().syncError, 'Network request failed');
  await h.render().refresh().catch(() => {});
  await h.idle();
  assert.equal(h.render().mode, 'synced');
  assert.deepEqual(steps(h.render().state), [false, false, false]);
  assert.equal(h.render().syncError, null);
});

test('round 8 L: Retry from the offline screen keeps the care copy when the care part of the read fails', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.server.care.messages.push({ id: 'pm1', orgId: 'o1', text: 'urgent: call me' });
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.io.online = false;
  await h.render().refresh().catch(() => {});
  await h.idle();
  assert.equal(h.render().mode, 'offline');
  h.io.online = true;
  h.io.careDown = true;
  await h.render().refresh().catch(() => {});
  await h.idle();
  assert.equal(h.render().mode, 'synced');
  assert.equal(h.render().state.care?.links.length, 1, 'the practice link is still shown');
  assert.deepEqual(h.render().state.care?.messages.map((m: any) => m.id), ['pm1'], 'the urgent message is still shown');
});

test('round 8 L: a cold start whose care part fails warns and reads again soon', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.io.careDown = true;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  assert.equal(h.render().mode, 'synced');
  assert.equal(h.render().state.care, undefined);
  assert.equal(h.render().syncError, 'auth:errors.loadFailed', 'not shown as having no professionals');
  const again = h.takeTimer();
  assert.ok(again, 'a read is scheduled');
  // A background read with care still down keeps the warning and schedules nothing more (no reload loop).
  await again!();
  await h.idle();
  assert.equal(h.render().syncError, 'auth:errors.loadFailed');
  assert.equal(h.takeTimer(), undefined);
  h.io.careDown = false;
  h.remoteChange();
  await h.takeTimer()!();
  await h.idle();
  assert.equal(h.render().state.care?.links.length, 1);
  assert.equal(h.render().syncError, null);
});

test('round 8 control: failed save, offline screen, then a Retry whose care part fails keeps the warning and the care copy', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.io.online = false;
  h.io.plan.push('R');
  h.render().update(msg('cm1'));
  await h.idle();
  assert.deepEqual(h.render().state.care.messages, []);
  await h.render().refresh().catch(() => {});
  await h.idle();
  h.io.online = true;
  h.io.careDown = true;
  await h.render().refresh().catch(() => {});
  await h.idle();
  assert.equal(h.render().syncError, 'Network request failed');
  assert.deepEqual(h.render().state.care?.messages, []);
  assert.equal(h.render().state.care?.links.length, 1);
});

test('round 8 L: a message sent while the offline screen is up is saved (or undone), never left looking sent', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.io.online = false;
  await h.render().refresh().catch(() => {});
  await h.idle();
  assert.equal(h.render().mode, 'offline');
  // Still offline: the save fails and is undone.
  h.render().update(msg('cm1'));
  await h.idle();
  assert.deepEqual(h.render().state.care.messages, []);
  assert.equal(h.render().syncError, 'Network request failed');
  // The connection is back before Retry: the next message saves.
  h.io.online = true;
  h.render().update(msg('cm2'));
  await h.idle();
  assert.deepEqual(h.server.care.messages.map((m: any) => m.id), ['cm2']);
  // Retry whose care part fails keeps only what was sent.
  h.io.careDown = true;
  await h.render().refresh().catch(() => {});
  await h.idle();
  assert.deepEqual(h.render().state.care.messages.map((m: any) => m.id), ['cm2']);
});
