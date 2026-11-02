import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as serverClock from '../src/lib/serverClock';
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
  let onStatus: ((s: string) => void) | undefined;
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
  const io: any = { store: new Map<string, string>(), online: true, careDown: false, plan: [] as string[], busy: 0, loads: 0, dupErrors: [] as string[], latency: true, onReject: null as any };
  const lag = async () => { if (!io.latency) return; const n = Math.floor(r() * 4); for (let i = 0; i < n; i++) await tick(); };
  const load = async (_sb: any, _f: any, _u: any, local: any, opts: any = {}) => {
    io.busy++; io.loads++;
    try {
      await lag();
      // snapshotEarly: the read's requests went out before it was held (it answers with what the server had then).
      const early = io.snapshotEarly ? structuredClone(server) : null;
      if (io.loadHold) await io.loadHold;
      if (!io.online || io.failLoad) throw new Error('Network request failed');
      const careDown = io.careDown;
      const s = early ?? structuredClone(server);
      s.familyId = _f;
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
        // An update's .select('id'): the rows it changed, as the server reads them back (none once the row is gone).
        select: () => { entry.select = true; return chain; },
        then: (res: any, rej: any) => (async () => {
          io.busy++;
          try {
            await lag();
            const fail = !io.online || mode === 'R' || (mode === 'P' && r() < 0.5);
            if (fail) { io.onReject?.(entry); return { error: { message: 'Network request failed' } }; }
            const err = entry.op === 'update' && io.removedFromFamily ? null : apply(entry);
            if (err) return { error: { message: err } };
            if (mode === 'G') { io.onReject?.(entry, true); return { error: { message: 'Network request failed' } }; }
            return entry.select ? { error: null, data: changed(entry) ? [{ id: entry.where.id }] : [] } : { error: null };
          } finally { io.busy--; }
        })().then(res, rej),
      };
      return chain;
    };
    return { from: (t: string) => ({ insert: (v: any) => q(t, 'insert', v), update: (v: any) => q(t, 'update', v), delete: () => q(t, 'delete') }) };
  }
  // Whether an update found its row (RLS hides a removed member's family: io.removedFromFamily).
  function changed(e: any): boolean {
    if (io.removedFromFamily) return false;
    if (e.table === 'goals') return server.goals.some((x: any) => x.id === e.where.id);
    if (e.table === 'care_tasks') return server.care.tasks.some((x: any) => x.id === e.where.id);
    if (e.table === 'wins') return server.wins.some((x: any) => x.id === e.where.id);
    return true;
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
    } else if ((e.table === 'asks' || e.table === 'warning_observations') && e.op === 'insert') {
      const list = e.table === 'asks' ? 'asks' : 'observations';
      if (server[list].some((x: any) => x.id === e.value.id)) { io.dupErrors.push(e.value.id); return 'duplicate key value violates unique constraint'; }
      server[list].push(e.table === 'asks'
        ? { id: e.value.id, memberId: e.value.member_id, kind: e.value.kind, note: e.value.note ?? '', amount: e.value.amount ?? undefined, response: e.value.response, createdAt: '2026-10-31T10:00:00Z' }
        : { id: e.value.id, memberId: e.value.member_id, sign: e.value.sign, note: e.value.note ?? '', selfReport: !!e.value.self_report, createdAt: '2026-10-31T10:00:00Z' });
    } else if (e.table === 'families' && e.op === 'update') {
      (io.edits ??= []).push(e.value);
      applyFamilyPatch(e.value);
    } else if (e.table === 'families') {
      // ignore
    } else {
      io.unknown = (io.unknown ?? []).concat(`${e.table}:${e.op}`);
    }
    return null;
  }
  function applyFamilyPatch(v: any) {
    if ('stage' in v) server.stage = v.stage;
    if ('focus' in v) server.focus = v.focus ?? undefined;
    if ('recovery_start_day' in v) server.recoveryStartSaved = v.recovery_start_day;
  }
  const sb = {
    rpc: async (fn: string) => io.rpcs?.[fn] ?? { data: false, error: null },
    // families.update(patch).eq('id', …), with any further .eq/.is conditions checked against the server's family.
    from: (table: string) => ({ update: (patch: any) => {
      const conds: [string, any][] = [];
      let id = '';
      const run = async () => {
        (io.updates ??= []).push({ table, patch, id, ...(conds.length ? { conds: Object.fromEntries(conds) } : {}) });
        if (io.updateHold) await io.updateHold;
        const error = io.updateErrors?.length ? io.updateErrors.shift() : null;
        if (error) return { error };
        const column = { stage: server.stage, focus: server.focus ?? null, recovery_start_day: server.recoveryStartSaved ?? null } as any;
        if (conds.every(([c, v]) => column[c] === v)) {
          (io.applied ??= []).push(patch);
          if (io.applyUpdates) applyFamilyPatch(patch);
        }
        return { error: null };
      };
      const chain: any = {
        eq: (c: string, v: any) => { if (c === 'id') id = v; else conds.push([c, v]); return chain; },
        is: (c: string, v: any) => { conds.push([c, v]); return chain; },
        select: () => chain,
        then: (a: any, b: any) => run().then(a, b),
      };
      return chain;
    } }),
    removeChannel(ch: any) { (io.removed ??= []).push(ch.name); },
    auth: {
      signInWithPassword: async () => { session = { user: { id: 'u1' } }; authChange('SIGNED_IN', session); return { data: { session }, error: null }; },
      getSession: async () => ({ data: { session } }), signOut: async () => ({ error: null }),
      onAuthStateChange: (cb: any) => { authChange = cb; return { data: { subscription: { unsubscribe() {} } } }; },
    },
  };
  const mod = loadModule('src/store/FamilyStore.tsx', {
    '@/i18n': { t: (s: string) => s },
    // An in-memory store: io.store.
    '@react-native-async-storage/async-storage': {
      // io.getHold: reads of the owed pushes wait for it (a slow storage read).
      getItem: async (k: string) => { if (io.getHold && k.startsWith('familybridge:owed:')) await io.getHold; return io.store.get(k) ?? null; }, setItem: async (k: string, v: string) => { io.store.set(k, v); },
      removeItem: async (k: string) => { io.store.delete(k); }, multiRemove: async (ks: string[]) => { ks.forEach((k) => io.store.delete(k)); },
      getAllKeys: async () => [...io.store.keys()],
    },
    'react-native': { AppState: { addEventListener: (_: string, cb: any) => { foreground = cb; return { remove() {} }; } } }, react, 'react/jsx-runtime': { jsx: (_: any, p: any) => ({ props: p }) },
    '@/data/seed': { seedFamily: () => ({ ...base(), familyId: undefined }) }, '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/lib/serverClock': serverClock, '@/lib/notify': { notifyFamily: (kind: string, id: string) => (io.notified ??= []).push(`${kind}:${id}`) },
    '@/lib/pendingConnect': { clearPendingCodes: async () => {}, clearPendingInvite: async () => { (io.marks ??= []).push('invite'); }, markFreshFamily: async (id: string, f?: string | null) => { (io.marks ??= []).push(`fresh:${id}:${f}`); }, clearFreshFamily: async () => { (io.marks ??= []).push('clearFresh'); }, tagPendingConnect: async (id: string) => { (io.tags ??= []).push(id); } }, '@/lib/authErrors': { friendlyAuthError: (s: string) => s, CONFIRM_EMAIL: 'c' },
    '@/lib/errors': { friendlyError: (s: string | null, f?: string) => s ?? f, alreadySetUp: (m: string) => /already a member/.test(m) },
    '@/lib/purchases': { configurePurchases: async () => {}, logOutPurchases: async () => {} },
    '@/lib/reminders': { clearReminders: async () => {}, retryReminderCleanup: async () => {} },
    '@/lib/push': { registerForPush: async (uid: string, o: any) => { (io.pushes ??= []).push(`${uid}:${o?.ask ? 'ask' : 'quiet'}`); return true; }, unregisterPush: async () => {}, retryPushLocale: async () => { io.localeRetries = (io.localeRetries ?? 0) + 1; } },
    '@/lib/recoveryDays': recoveryDays,
    '@/lib/supabase': { supabase: sb }, '@/store/proSync': { findMyStaff: async () => { await lag(); if (!io.online) throw new Error('Network request failed'); return io.staff ?? null; } },
    '@/store/sync': {
      findMyFamily: async () => { await lag(); if (!io.online || (io.findFails > 0 && io.findFails--)) throw new Error('Network request failed'); if (io.noFamily) return null; return { familyId: io.familyId ?? 'fam', memberId: 'm1', status: io.memberStatus ?? 'active' }; },
      loadFamily: load,
      // The real subscribeFamily on recording channels: io.channels[name] lists what each registers, io.on(table) is the
      // handler for a table; supabase.removeChannel records into io.removed.
      subscribeFamily: (_: any, familyId: string, cb: any, status?: (s: string) => void) => {
        onChange = cb; onStatus = status;
        io.channels = {};
        const channel = (name: string) => {
          const ons: { filter: any; handler: () => void }[] = [];
          const ch: any = { name, ons, on: (_kind: string, filter: any, handler: () => void) => { ons.push({ filter, handler }); return ch; }, subscribe: () => ch };
          io.channels[name] = ch;
          return ch;
        };
        io.on = (table: string) => Object.values(io.channels).flatMap((c: any) => c.ons).find((o: any) => o.filter.table === table)?.handler;
        return syncModule.subscribeFamily({ channel }, familyId, cb, status);
      },
      pushDiff: async (_sb: any, prev: any, next: any) => {
        const mode = io.plan.length ? io.plan.shift() : 'S';
        if (io.hold) await io.hold;
        return syncModule.pushDiff(sbFor(mode), prev, next);
      },
      owedEventShown: syncModule.owedEventShown,
    },
  }, { setTimeout: (cb: any) => { timers.set(++id, cb); return id; }, clearTimeout: (i: number) => timers.delete(i) });
  const render = () => { cursor = 0; const v = mod.FamilyProvider({ children: null }).props.value; effects.splice(0).forEach((f) => f()); return v; };
  render();
  const idle = async () => { let quiet = 0; for (let i = 0; i < 600 && quiet < 8; i++) { await tick(); quiet = io.busy === 0 ? quiet + 1 : 0; } };
  return {
    render, server, io, idle,
    foreground: () => foreground?.('active'),
    remoteChange: () => onChange?.(),
    authEvent: (event: string, s: any) => { session = s; authChange(event, s); },
    channelStatus: (s: string) => onStatus?.(s),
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

// ---------- round 9: a save whose answer never comes ----------

const win = (id: string) => (x: any) => ({ ...x, wins: [...x.wins, { id, memberId: 'm1', text: 'w', cheers: [], at: '2026-10-31T00:00:00.000Z' }] });
/** Whether `p` has settled once the store is idle (no timers run). */
async function settledWhenIdle(p: Promise<unknown>, h: any) {
  let done = false;
  p.then(() => { done = true; }, () => { done = true; });
  await h.idle();
  return done;
}

test('round 9 M: Retry on the offline screen stops waiting for a save that never answers, and its late answer applies once', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  const hold = deferred<void>();
  h.io.hold = hold.promise;
  h.render().update(win('w1'));
  await h.idle();
  h.io.online = false;
  await h.render().refresh().catch(() => {});
  await h.idle();
  assert.equal(h.render().mode, 'offline');
  h.io.online = true;
  const retry = h.render().refresh().catch(() => {});
  assert.equal(await settledWhenIdle(retry, h), false, 'Retry waits a while for the save');
  // The wait runs out: Retry ends, the app leaves the offline screen, and the unanswered save is not shown as saved.
  const waited = h.takeTimer();
  assert.ok(waited, 'the wait is bounded');
  await waited!();
  assert.equal(await settledWhenIdle(retry, h), true, 'Retry ends');
  assert.equal(h.render().mode, 'synced');
  assert.equal(h.render().syncError, 'auth:errors.loadFailed');
  assert.deepEqual(h.render().state.wins.map((w: any) => w.id), ['w1'], 'the edit stays on screen while its save is unknown');
  // The save answers late: it lands once, and the read after it shows the server with the warning cleared.
  h.io.hold = null;
  hold.resolve();
  await h.idle();
  assert.deepEqual(h.server.wins.map((w: any) => w.id), ['w1']);
  assert.equal(h.render().syncError, 'auth:errors.loadFailed', 'still warned until a read');
  await h.takeTimer()!();
  await h.idle();
  assert.deepEqual(h.render().state.wins.map((w: any) => w.id), ['w1']);
  assert.equal(h.render().syncError, null);
  assert.deepEqual(h.io.dupErrors, []);
});

test('round 9 M: a save that never answers and then fails is undone after Retry gave up, not resurrected', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  const hold = deferred<void>();
  h.io.hold = hold.promise;
  h.render().update(win('w1'));
  await h.idle();
  const retry = h.render().refresh().catch(() => {});
  await h.idle();
  await h.takeTimer()!();
  assert.equal(await settledWhenIdle(retry, h), true);
  // The request finally fails (as the client's request timeout makes it): the edit is undone and the warning stays.
  h.io.online = false;
  h.io.hold = null;
  hold.resolve();
  await h.idle();
  assert.deepEqual(h.server.wins, []);
  assert.deepEqual(h.render().state.wins, []);
  assert.equal(h.render().syncError, 'Network request failed');
  h.io.online = true;
  await h.render().refresh().catch(() => {});
  await h.idle();
  assert.deepEqual(h.render().state.wins, []);
  assert.equal(h.render().syncError, null);
});

test('round 9 M: a background reload does not wait on a save that never answers, and reads once it lands', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  const hold = deferred<void>();
  h.io.hold = hold.promise;
  h.render().update(win('w1'));
  await h.idle();
  h.server.wins.push({ id: 'rw1', memberId: 'm2', text: 'r', cheers: [], at: '2026-10-31T00:00:00.000Z' });
  h.remoteChange();
  const reload = h.takeTimer()!();
  assert.equal(await settledWhenIdle(reload, h), true, 'the reload timer is not held by the save');
  h.io.hold = null;
  hold.resolve();
  await h.idle();
  await h.takeTimer()!();
  await h.idle();
  assert.deepEqual(h.render().state.wins.map((w: any) => w.id).sort(), ['rw1', 'w1']);
});

test('round 9 L: a save that succeeds while the care part is still missing keeps that warning', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.io.careDown = true;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  assert.equal(h.render().syncError, 'auth:errors.loadFailed');
  h.render().update(stepDone(0));
  await h.idle();
  assert.deepEqual(steps(h.server), [true, false, false]);
  assert.equal(h.render().syncError, 'auth:errors.loadFailed', 'care is still missing from screen');
  // A read where care loads clears it, and later saves don't bring it back.
  h.io.careDown = false;
  h.remoteChange();
  await h.takeTimer()!();
  await h.idle();
  assert.equal(h.render().syncError, null);
  h.render().update(stepDone(1));
  await h.idle();
  assert.equal(h.render().syncError, null);
});

// ---------- round 9: database requests time out ----------

function restTimeout() {
  const timers = new Map<number, () => void>();
  let id = 0;
  const mod = loadModule('src/lib/supabase.ts', { '@react-native-async-storage/async-storage': {}, '@supabase/supabase-js': { createClient: () => ({}) } }, {
    setTimeout: (cb: any) => { timers.set(++id, cb); return id; }, clearTimeout: (i: number) => timers.delete(i),
  });
  const calls: { url: string; init: any; answer: (r: any) => void }[] = [];
  const base = (input: any, init: any) => new Promise((resolve) => calls.push({ url: String(input), init, answer: resolve }));
  return { wrapped: mod.withRestTimeout(base, 20_000), calls, timers, fire: () => { const t = [...timers.values()]; timers.clear(); t.forEach((f) => f()); } };
}

test('round 9 M: a database request that never answers fails like a dropped connection and is aborted', async () => {
  const t = restTimeout();
  const p = t.wrapped('https://x.supabase.co/rest/v1/wins', { method: 'POST' });
  assert.equal(t.timers.size, 1);
  t.fire();
  // Named AbortError so the client doesn't retry it; the message reads as a dropped connection (friendlyError).
  await assert.rejects(p, (e: any) => e.name === 'AbortError' && e.message === 'Network request failed');
  assert.equal(t.calls[0].init.signal.aborted, true);
});

test('round 9 M: a database request that answers in time is untouched and clears its timer; a caller abort still works', async () => {
  const t = restTimeout();
  const p = t.wrapped('https://x.supabase.co/rest/v1/rpc/active_labs', {});
  t.calls[0].answer('ok');
  assert.equal(await p, 'ok');
  await tick();
  assert.equal(t.timers.size, 0);
  const outer = new AbortController();
  void t.wrapped('https://x.supabase.co/rest/v1/goals', { signal: outer.signal }).catch(() => {});
  outer.abort();
  assert.equal(t.calls[1].init.signal.aborted, true);
});

test('round 9 M: edge functions, storage and auth requests get no timeout', async () => {
  const t = restTimeout();
  const init = { method: 'POST' };
  for (const url of ['https://x.supabase.co/functions/v1/coach', 'https://x.supabase.co/storage/v1/object/receipts/a.jpg', 'https://x.supabase.co/auth/v1/token']) {
    void t.wrapped(url, init);
  }
  assert.equal(t.timers.size, 0);
  assert.ok(t.calls.every((c) => c.init === init), 'passed through as given');
});

test('round 10 L: a failed save whose read back loads the care part clears the care-missing warning for later saves', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.io.careDown = true;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  assert.equal(h.render().syncError, 'auth:errors.loadFailed');
  h.io.careDown = false;
  h.io.plan.push('R');
  h.render().update(win('w1'));
  await h.idle();
  assert.equal(h.render().state.care?.links.length, 1, 'the read back loaded care');
  h.io.plan.push('S');
  h.render().update(win('w2'));
  await h.idle();
  assert.deepEqual(h.server.wins.map((w: any) => w.id), ['w2']);
  assert.equal(h.render().syncError, null);
});

test('round 11 M: a live change while a reload is reading waits for it, then reads once more, instead of replacing it', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  const loadsBefore = h.io.loads;
  const hold = deferred<void>();
  h.io.loadHold = hold.promise;
  h.remoteChange();
  const first = h.takeTimer()!();
  for (let i = 0; i < 20 && h.io.busy === 0; i++) await tick();
  assert.equal(h.io.busy, 1, 'the first reload is reading');
  // Two more changes while it reads: no read starts on top of it.
  h.remoteChange();
  await h.takeTimer()!();
  h.remoteChange();
  await h.takeTimer()!();
  assert.equal(h.io.loads, loadsBefore + 1, 'no second read while the first runs');
  assert.equal(h.timerCount(), 0);
  h.io.loadHold = null;
  hold.resolve();
  await first;
  await h.idle();
  // Once it's done, one more read picks up what changed meanwhile.
  assert.equal(h.timerCount(), 1, 'one reload queued for the changes that came meanwhile');
  h.server.wins = [...h.server.wins, { id: 'w-late', memberId: 'm1', text: 'late', at: '2026-10-31T00:00:00.000Z' }];
  await h.takeTimer()!();
  await h.idle();
  assert.equal(h.io.loads, loadsBefore + 2);
  assert.ok(h.render().state.wins.some((w: any) => w.id === 'w-late'), 'the change made meanwhile is shown');
  assert.equal(h.timerCount(), 0, 'and nothing more is queued');
});

// Round 13: an explicit read (refresh() after connecting, starting an SOS, deciding a handoff) and the live change the
// same server change sends to this family's channel 350 ms later.
for (const backgroundFails of [false, true]) test(`round 13 M: a live change during an explicit read waits for it, so refresh() shows what it read (the read after it ${backgroundFails ? 'fails' : 'works'})`, async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  const loadsBefore = h.io.loads;
  // The server change (connect_org, start_crisis_session…) committed: the server has the new row.
  h.server.wins = [...h.server.wins, { id: 'w-new', memberId: 'm1', text: 'new link', at: '2026-10-31T00:00:00.000Z' }];
  const hold = deferred<void>();
  h.io.loadHold = hold.promise;
  const explicit = h.render().refresh();
  for (let i = 0; i < 20 && h.io.busy === 0; i++) await tick();
  assert.equal(h.io.busy, 1, 'the explicit read is reading');
  // Its live change arrives while it still reads: no read starts on top of it.
  h.remoteChange();
  await h.takeTimer()!();
  assert.equal(h.io.busy, 1);
  assert.equal(h.io.loads, loadsBefore + 1);
  h.io.loadHold = null;
  hold.resolve();
  await explicit;
  assert.ok(h.render().state.wins.some((w: any) => w.id === 'w-new'), 'refresh() shows the row it read');
  // One more read follows for the change that came meanwhile.
  assert.equal(h.timerCount(), 1);
  if (backgroundFails) h.io.failLoad = true;
  await h.takeTimer()!();
  await h.idle();
  h.io.failLoad = false;
  assert.equal(h.io.loads, loadsBefore + 2);
  assert.ok(h.render().state.wins.some((w: any) => w.id === 'w-new'), 'still shown after the read that followed');
  assert.equal(h.render().mode, 'synced');
  assert.equal(h.timerCount(), 0, 'nothing more queued');
});

test('round 14 L: a change made before the live channel joins is read once it joins, and a reconnect reads once more', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  const loadsBefore = h.io.loads;
  // A spouse's message lands after the first read but before the channel has joined: no event comes for it.
  h.server.wins = [...h.server.wins, { id: 'w-gap', memberId: 'm1', text: 'gap', at: '2026-10-31T00:00:00.000Z' }];
  h.channelStatus('SUBSCRIBED');
  assert.equal(h.timerCount(), 1, 'one read when the channel joins');
  await h.takeTimer()!();
  await h.idle();
  assert.equal(h.io.loads, loadsBefore + 1);
  assert.ok(h.render().state.wins.some((w: any) => w.id === 'w-gap'));
  assert.equal(h.timerCount(), 0);
  // A reconnect: one read, as before.
  h.channelStatus('CHANNEL_ERROR');
  assert.equal(h.timerCount(), 0);
  h.channelStatus('SUBSCRIBED');
  assert.equal(h.timerCount(), 1);
  await h.takeTimer()!();
  await h.idle();
  assert.equal(h.io.loads, loadsBefore + 2);
  assert.equal(h.timerCount(), 0);
});

test('round 15 M: waiting for approval on a slow connection, the 15-second check joins the read still running, which opens the app', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.io.memberStatus = 'pending';
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  assert.equal(h.render().mode, 'pending');
  // Approved. The read that would see it is slow: it takes longer than the screen's 15 seconds between checks.
  h.io.memberStatus = 'active';
  const loadsBefore = h.io.loads;
  const hold = deferred<void>();
  h.io.loadHold = hold.promise;
  const first = h.render().poll();
  for (let i = 0; i < 20 && h.io.busy === 0; i++) await tick();
  assert.equal(h.io.busy, 1, 'the check is reading');
  // Next ticks while it still reads: they join it; nothing new starts and nothing is replaced.
  const second = h.render().poll();
  const third = h.render().poll();
  await tick();
  assert.equal(h.io.loads, loadsBefore + 1);
  assert.equal(h.io.busy, 1);
  assert.equal(h.render().poll, h.render().poll, 'stable, so the screen keeps one timer');
  h.io.loadHold = null;
  hold.resolve();
  await Promise.all([first, second, third]);
  await h.idle();
  assert.equal(h.render().mode, 'synced', 'the slow check finished and opened the app');
  assert.equal(h.io.loads, loadsBefore + 1);
});

test('round 15 M: a quiet check that cannot reach the server stays on the waiting screen (no offline screen)', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.io.memberStatus = 'pending';
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.io.online = false;
  await h.render().poll();
  await h.idle();
  assert.equal(h.render().mode, 'pending');
  h.io.online = true;
  h.io.memberStatus = 'active';
  await h.render().poll();
  await h.idle();
  assert.equal(h.render().mode, 'synced');
});

// Round 16: creating and joining a family.
const you = { name: 'A', role: 'parent', relation: 'Mom' } as any;
const network = { message: 'Network request failed' };

test('round 63: made, its start not saved and its first read failed: the error is the start\'s, and it says the family was made', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.io.rpcs = { create_family: { data: 'fam', error: null } };
  h.io.updates = [];
  h.io.updateErrors = [network];
  h.io.failLoad = true;
  const r = await h.render().createFamily('Brown', you, undefined, { stage: 'recovery', focus: 'staying' });
  assert.deepEqual(r, { error: 'Network request failed', created: true, familyId: 'fam' });
  assert.equal(h.render().mode, 'offline');
  h.io.failLoad = false;
  await h.idle();
});

test('round 63: a create the server refused says nothing was made', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.io.rpcs = { create_family: { data: null, error: network } };
  assert.deepEqual(await h.render().createFamily('Brown', you, undefined, { stage: 'recovery', focus: 'staying' }), { error: 'Network request failed', created: false });
});

test('round 16 L: saving a new family\'s start falls back only for a missing column; a dropped connection stops and is reported', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.io.rpcs = { create_family: { data: 'fam', error: null } };
  // Older server without the focus column: date and stage are still saved.
  h.io.updates = [];
  h.io.updateErrors = [{ code: 'PGRST204', message: "Could not find the 'focus' column of 'families' in the schema cache" }];
  assert.equal((await h.render().createFamily('Brown', you, undefined, { stage: 'recovery', focus: 'staying' })).error, null);
  assert.deepEqual(h.io.updates.map((u: any) => u.patch), [
    { recovery_start_day: '2026-10-31', stage: 'recovery', focus: 'staying' },
    { recovery_start_day: '2026-10-31', stage: 'recovery' },
  ]);
  // A dropped connection: nothing less is saved in its place, and the person is told.
  h.io.updates = [];
  h.io.updateErrors = [network];
  assert.equal((await h.render().createFamily('Brown', you, undefined, { stage: 'recovery', focus: 'staying' })).error, 'Network request failed');
  assert.equal(h.io.updates.length, 1);
  await h.idle();
});

test('round 16 L: a create whose answer was lost saves the start on the retry, but only for the family that attempt plainly just made', async () => {
  for (const kind of ['fresh', 'older', 'shared']) {
    const h = familyHarness(() => 0);
    h.io.latency = false;
    Object.assign(h.server, { familyName: 'Brown', stage: 'active', focus: undefined, recoveryStartDay: undefined, recoveryStartSaved: null, members: [{ id: 'm1', name: 'A', role: 'parent', userId: 'u1' }] });
    if (kind === 'older') Object.assign(h.server, { stage: 'recovery', recoveryStartSaved: '2026-01-02' });
    if (kind === 'shared') h.server.members.push({ id: 'm2', name: 'B', role: 'spouse', userId: 'u2' });
    h.render();
    await h.render().signIn('x', 'y');
    await h.idle();
    h.io.rpcs = { create_family: { data: null, error: { message: 'already a member of a family' } } };
    h.io.updates = [];
    assert.equal((await h.render().createFamily('Brown', you, undefined, { stage: 'recovery', focus: 'staying' })).error, null, kind);
    await h.idle();
    assert.equal(h.render().mode, 'synced');
    if (kind === 'fresh') assert.deepEqual(h.io.updates, [{ table: 'families', id: 'fam', patch: { recovery_start_day: '2026-10-31', stage: 'recovery', focus: 'staying' }, conds: { stage: 'active', focus: null, recovery_start_day: null } }]);
    else assert.deepEqual(h.io.updates, [], `${kind}: an existing family is never overwritten`);
  }
});

test('round 16 L: after joining, the approvers are told even if the first lookup of the new membership fails', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.takeTimer();
  h.io.rpcs = { join_family: { data: 'fam', error: null } };
  h.io.memberStatus = 'pending';
  h.io.findFails = 1;
  const joined = h.render().joinFamily('ABC123', you);
  for (let i = 0; i < 20 && h.timerCount() === 0; i++) await tick();
  assert.equal(h.timerCount(), 1, 'a short wait before trying the lookup again');
  h.takeTimer()!();
  assert.equal(await joined, null);
  assert.deepEqual(h.io.notified, ['member_pending:m1']);
  assert.equal(h.render().mode, 'pending');
});

test('round 66: the device\'s first-step mark is cleared once a read finds no family or a pending join, and on a join', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  assert.equal(h.render().mode, 'synced');
  h.io.marks = [];
  await h.render().refresh(); await h.idle();
  assert.deepEqual(h.io.marks, [], 'a read of the family keeps it');
  h.io.noFamily = true; // removed from the family
  await h.render().refresh(); await h.idle();
  assert.equal(h.render().mode, 'noFamily');
  assert.deepEqual(h.io.marks, ['clearFresh']);
  h.io.noFamily = false;
  h.io.marks = [];
  h.io.rpcs = { join_family: { data: 'fam2', error: null } };
  h.io.memberStatus = 'pending';
  assert.equal(await h.render().joinFamily('ABC123', you), null);
  await h.idle();
  assert.equal(h.render().mode, 'pending');
  assert.deepEqual(h.io.marks, ['clearFresh', 'clearFresh'], 'on the join, and on the read that finds it pending');
});

test('round 67: removed, then back in a family without restarting: the synced landing claims a push token again', async () => {
  for (const via of ['noFamily', 'pending']) {
    const h = familyHarness(() => 0);
    h.io.latency = false;
    h.render();
    await h.render().signIn('x', 'y');
    await h.idle();
    assert.equal(h.io.pushes?.length, 1, 'the first landing claims one');
    await h.render().refresh(); await h.idle();
    await h.render().refresh(); await h.idle();
    assert.equal(h.io.pushes.length, 1, 'a normal reload doesn\'t claim again');
    if (via === 'noFamily') h.io.noFamily = true; else h.io.memberStatus = 'pending';
    await h.render().refresh(); await h.idle();
    assert.equal(h.render().mode, via);
    h.io.noFamily = false;
    h.io.memberStatus = 'active';
    await h.render().refresh(); await h.idle();
    assert.equal(h.render().mode, 'synced');
    assert.equal(h.io.pushes.length, 2, `${via}: claimed again on the way back`);
    await h.render().refresh(); await h.idle();
    assert.equal(h.io.pushes.length, 2, `${via}: and only once`);
  }
});

test('round 74: the warning says whether a read or a save failed, and the newest one wins', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  const warning = () => [h.render().syncErrorKind, h.render().syncError];
  const backgroundRead = async (fails: boolean) => {
    h.io.failLoad = fails;
    h.remoteChange();
    await h.takeTimer()!();
    await h.idle();
    h.io.failLoad = false;
  };
  // A background read fails: nothing was being saved.
  await backgroundRead(true);
  assert.equal(h.render().mode, 'synced');
  assert.deepEqual(warning(), ['read', 'Network request failed']);
  // A save then is refused: that is the newest.
  h.io.plan.push('R');
  await h.render().update(stepDone(0));
  await h.idle();
  assert.deepEqual(warning(), ['save', 'Network request failed']);
  // And a read failing after it is the newest again.
  await backgroundRead(true);
  assert.deepEqual(warning(), ['read', 'Network request failed']);
  await backgroundRead(false);
  assert.deepEqual(warning(), [null, null]);
});

test('round 72: a new ask or Radar sign whose save failed sends exactly one push, whether or not the first insert landed', async () => {
  const askRow = { id: 'a1', memberId: 'm1', kind: 'money', note: 'n', amount: 20, response: 'holding', createdAt: '2026-10-31T10:00:00Z' };
  const signRow = { id: 'o1', memberId: 'm1', sign: 'Staying out late', note: '', selfReport: false, createdAt: '2026-10-31T10:00:00Z' };
  const setup = async () => {
    const h = familyHarness(() => 0);
    h.io.latency = false;
    h.render();
    await h.render().signIn('x', 'y');
    await h.idle();
    h.io.notified = [];
    return h;
  };
  // The screen's Save again: the row it keeps, as is (the read-back may already show it).
  const add = (h: any) => h.render().save((s: any) => ({
    ...s,
    asks: s.asks.some((x: any) => x.id === 'a1') ? s.asks.map((x: any) => (x.id === 'a1' ? { ...askRow } : x)) : [...s.asks, { ...askRow }],
    observations: s.observations.some((x: any) => x.id === 'o1') ? s.observations.map((x: any) => (x.id === 'o1' ? { ...signRow } : x)) : [...s.observations, { ...signRow }],
  }));
  const pushes = (h: any) => h.io.notified.filter((n: string) => n === 'ask:a1' || n === 'warning_sign:o1').sort();
  const ONE_EACH = ['ask:a1', 'warning_sign:o1'];

  // The first insert landed, its answer was lost: the read-back shows the rows, and that is when the push goes.
  let h = await setup();
  h.io.plan.push('G');
  assert.notEqual(await add(h), null, 'refused (the answer was lost)');
  await h.idle();
  assert.equal(h.render().state.asks.length, 1, 'the read-back shows the row that landed');
  h.io.plan.push('S');
  assert.equal(await add(h), null, 'Save again: nothing left to send');
  await h.idle();
  assert.deepEqual(pushes(h), ONE_EACH);

  // The first insert didn't land: the retry inserts, and its push is the only one.
  h = await setup();
  h.io.plan.push('R');
  assert.notEqual(await add(h), null);
  await h.idle();
  assert.equal(h.render().state.asks.length, 0);
  assert.deepEqual(pushes(h), []);
  h.io.plan.push('S');
  assert.equal(await add(h), null);
  await h.idle();
  assert.deepEqual(pushes(h), ONE_EACH);
  await h.render().refresh(); await h.idle();
  assert.deepEqual(pushes(h), ONE_EACH, 'a later read sends no second one');

  // Landed, but the read-back failed too (offline): the retry hits the duplicate, and the next read sends the push.
  h = await setup();
  h.io.failLoad = true;
  h.io.plan.push('G');
  assert.notEqual(await add(h), null);
  await h.idle();
  h.io.plan.push('S');
  assert.notEqual(await add(h), null, 'the duplicate is refused');
  await h.idle();
  assert.deepEqual(pushes(h), []);
  h.io.failLoad = false;
  await h.render().refresh(); await h.idle();
  assert.deepEqual(pushes(h), ONE_EACH);
  h.io.plan.push('S');
  assert.equal(await add(h), null, 'a third tap: saved, nothing more');
  await h.idle();
  assert.deepEqual(pushes(h), ONE_EACH);
});

test('round 74: a push owed when the app closed is sent after a restart, once; old and other accounts\' entries are not', async () => {
  const askRow = { id: 'a1', memberId: 'm1', kind: 'money', note: 'n', amount: 20, response: 'holding', createdAt: '2026-10-31T10:00:00Z' };
  const KEY = 'familybridge:owed:u1';
  const start = async (store: Map<string, string>, server?: any) => {
    const h = familyHarness(() => 0);
    h.io.latency = false;
    h.io.store = store;
    if (server) Object.assign(h.server, structuredClone(server));
    h.render();
    await h.render().signIn('x', 'y');
    await h.idle();
    return h;
  };
  // Landed, its answer lost, and the read back failed too: the push is owed, and kept on the device.
  const h1 = await start(new Map());
  h1.io.notified = [];
  h1.io.failLoad = true;
  h1.io.plan.push('G');
  assert.notEqual(await h1.render().save((s: any) => ({ ...s, asks: [...s.asks, { ...askRow }] })), null);
  await h1.idle();
  assert.equal(h1.server.asks.length, 1, 'the insert landed');
  assert.deepEqual(h1.io.notified, []);
  const stored = JSON.parse(h1.io.store.get(KEY)!);
  assert.deepEqual(stored.map((e: any) => [e.event, e.id, e.familyId]), [['ask', 'a1', 'fam']]);
  // The app is closed, then opened again: its first read shows the row and sends the push, once.
  const h2 = await start(new Map(h1.io.store), h1.server);
  assert.deepEqual(h2.io.notified, ['ask:a1']);
  assert.equal(h2.io.store.has(KEY), false, 'sent: no longer kept');
  await h2.render().refresh(); await h2.idle();
  assert.deepEqual(h2.io.notified, ['ask:a1']);

  // Over a day old: dropped, not sent. Another account's, or another family's: never sent.
  const entry = (at: number, familyId = 'fam') => ({ event: 'ask', id: 'a1', coll: 'asks', familyId, at });
  const h3 = await start(new Map([
    [KEY, JSON.stringify([entry(Date.now() - 25 * 3600e3)])],
    ['familybridge:owed:u2', JSON.stringify([entry(Date.now())])],
  ]), h1.server);
  assert.deepEqual(h3.io.notified ?? [], []);
  assert.equal(h3.io.store.has(KEY), false, 'the old entry is dropped');
  assert.ok(h3.io.store.has('familybridge:owed:u2'), 'another account\'s entries are left alone');
  const h4 = await start(new Map([[KEY, JSON.stringify([entry(Date.now(), 'other-family')])]]), h1.server);
  assert.deepEqual(h4.io.notified ?? [], []);

  // Storage that fails never stops a save or a read.
  const h5 = await start(new Map());
  h5.io.store = { get() { throw new Error('storage'); }, set() { throw new Error('storage'); }, delete() { throw new Error('storage'); }, has: () => false, keys: () => [][Symbol.iterator]() } as any;
  h5.io.notified = [];
  h5.io.plan.push('G');
  assert.notEqual(await h5.render().save((s: any) => ({ ...s, asks: [...s.asks, { ...askRow, id: 'a5' }] })), null);
  await h5.idle();
  assert.equal(h5.render().state.asks.length, 1, 'the read back is shown');
  assert.deepEqual(h5.io.notified, ['ask:a5'], 'and the owed push still goes');

  // Signing out clears them.
  h4.io.store.set(KEY, JSON.stringify([entry(Date.now())]));
  await h4.render().signOut(); await h4.idle();
  assert.equal(h4.io.store.has(KEY), false);
});

test('round 75: a save refused offline keeps its save warning when the scheduled read fails too', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.takeTimer();
  h.io.plan.push('R');
  h.io.failLoad = true;
  assert.notEqual(await h.render().save(stepDone(0)), null);
  await h.idle();
  assert.deepEqual([h.render().syncErrorKind, h.render().syncError], ['save', 'Network request failed']);
  assert.deepEqual(steps(h.render().state), [false, false, false], 'undone');
  // The read scheduled after it runs while still offline: still the save that didn't go through.
  await h.takeTimer()!();
  await h.idle();
  assert.deepEqual([h.render().syncErrorKind, h.render().syncError], ['save', 'Network request failed']);
  // Back online: a read that works takes it down.
  h.io.failLoad = false;
  await h.render().refresh(); await h.idle();
  assert.deepEqual([h.render().syncErrorKind, h.render().syncError], [null, null]);
});

test('round 75: two web tabs of one account send an owed push once between them', async () => {
  const askRow = { id: 'a1', memberId: 'm1', kind: 'money', note: 'n', amount: 20, response: 'holding', createdAt: '2026-10-31T10:00:00Z' };
  const shared = new Map<string, string>();
  const start = async (server?: any) => {
    const h = familyHarness(() => 0);
    h.io.latency = false;
    h.io.store = shared;
    if (server) Object.assign(h.server, structuredClone(server));
    h.render();
    await h.render().signIn('x', 'y');
    await h.idle();
    h.io.notified ??= [];
    return h;
  };
  const a = await start();
  a.io.notified = [];
  a.io.failLoad = true;
  a.io.plan.push('G');
  await a.render().save((s: any) => ({ ...s, asks: [...s.asks, { ...askRow }] }));
  await a.idle();
  a.io.failLoad = false;
  assert.ok(shared.has('familybridge:owed:u1'));
  // Tab B opens and reads; then tab A reads (a live change): between them, one push.
  const b = await start(a.server);
  a.takeTimer();
  a.remoteChange();
  await a.takeTimer()!();
  await a.idle();
  assert.deepEqual([...a.io.notified, ...b.io.notified].filter((n: string) => n === 'ask:a1'), ['ask:a1']);
  assert.equal(shared.has('familybridge:owed:u1'), false);
});

test('round 75: Sign out with no account loaded (offline screen at a cold start) clears the owed pushes kept here', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.idle();
  h.io.store.set('familybridge:owed:u1', '[]');
  h.io.store.set('familybridge:owed:u2', '[]');
  h.io.store.set('familybridge:language', 'es');
  await h.render().signOut();
  await h.idle();
  assert.deepEqual([...h.io.store.keys()].filter((k) => k.startsWith('familybridge:owed:')), []);
  assert.equal(h.io.store.get('familybridge:language'), 'es', 'device settings stay');
});

test('round 76: signing out while an owed push is still being stored leaves no owed list behind', async () => {
  const askRow = { id: 'a1', memberId: 'm1', kind: 'money', note: 'n', amount: 20, response: 'holding', createdAt: '2026-10-31T10:00:00Z' };
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.takeTimer();
  const hold = deferred<void>();
  h.io.getHold = hold.promise;
  h.io.failLoad = true;
  h.io.plan.push('R');
  await h.render().save((s: any) => ({ ...s, asks: [...s.asks, { ...askRow }] }));
  for (let i = 0; i < 20; i++) await tick();
  await h.render().signOut();
  for (let i = 0; i < 20; i++) await tick();
  // The slow read the owed push's storing waits on answers only now, after the sign-out.
  hold.resolve();
  h.io.getHold = null;
  await h.idle();
  for (let i = 0; i < 20; i++) await tick();
  assert.equal(h.render().mode, 'signedOut');
  assert.equal(h.io.store.has('familybridge:owed:u1'), false);
  // Signing in again finds nothing owed.
  h.io.failLoad = false;
  h.io.notified = [];
  h.server.asks = [{ ...askRow }];
  await h.render().signIn('x', 'y');
  await h.idle();
  assert.deepEqual(h.io.notified, []);
});

test('round 77: a claim that runs after its own tab signed out still takes the entry out, so another tab does not send it too', async () => {
  const askRow = { id: 'a1', memberId: 'm1', kind: 'money', note: 'n', amount: 20, response: 'holding', createdAt: '2026-10-31T10:00:00Z' };
  // One storage for two web tabs; removing the owed list can be made to fail.
  let removeFails = false;
  class Shared extends Map<string, string> {
    delete(k: string) { if (removeFails && k.startsWith('familybridge:owed:')) throw new Error('storage'); return super.delete(k); }
  }
  const shared = new Shared();
  const entry = (id: string, familyId: string) => ({ event: 'ask', id, coll: 'asks', familyId, at: Date.now() });
  shared.set('familybridge:owed:u1', JSON.stringify([entry('a1', 'fam'), entry('a9', 'other-family')]));
  const start = async () => {
    const h = familyHarness(() => 0);
    h.io.latency = false;
    h.io.store = shared;
    h.render();
    await h.render().signIn('x', 'y');
    await h.idle();
    h.io.notified = [];
    return h;
  };
  const a = await start();
  const b = await start();
  // The ask shows on the server now: tab A reads it, but its claim waits on a slow storage read.
  a.server.asks = [{ ...askRow }];
  b.server.asks = [{ ...askRow }];
  const hold = deferred<void>();
  a.io.getHold = hold.promise;
  void a.render().refresh();
  for (let i = 0; i < 30; i++) await tick();
  // Tab A signs out meanwhile, and its removal of the list fails.
  removeFails = true;
  await a.render().signOut();
  hold.resolve();
  a.io.getHold = null;
  await a.idle();
  for (let i = 0; i < 30; i++) await tick();
  removeFails = false;
  assert.deepEqual(JSON.parse(shared.get('familybridge:owed:u1')!).map((e: any) => e.familyId), ['other-family'], 'the claim took its entry out');
  // Tab B reads: it finds the entry gone and sends nothing.
  await b.render().refresh(); await b.idle();
  assert.deepEqual([...a.io.notified, ...b.io.notified].filter((n: string) => n === 'ask:a1'), ['ask:a1']);
});

test('round 77 B6: coming back to the app, or reconnecting, retries a push language that could not be saved', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  const before = h.io.localeRetries ?? 0;
  h.foreground();
  await h.idle();
  assert.equal(h.io.localeRetries, before + 1);
  h.channelStatus('SUBSCRIBED');
  await h.idle();
  assert.equal(h.io.localeRetries, before + 2);
});

// Round 17: a new family's start that couldn't be saved when it was made is saved after a later read, while the family
// is still plainly as just made, with a warning until then.
const freshFamily = (h: any) => Object.assign(h.server, { familyName: 'Brown', stage: 'active', focus: undefined, recoveryStartDay: undefined, recoveryStartSaved: null, members: [{ id: 'm1', name: 'A', role: 'parent', userId: 'u1' }] });
const start = { recovery_start_day: '2026-09-01', stage: 'recovery', focus: 'staying' };

test('round 17 L: a new family\'s start lost to a dropped connection is saved after a later read, and warned about until then', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  freshFamily(h);
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.takeTimer();
  h.io.rpcs = { create_family: { data: 'fam', error: null } };
  h.io.updates = [];
  // The save when it's made, and the retry after the read that follows, both drop.
  h.io.updateErrors = [network, network];
  assert.equal((await h.render().createFamily('Brown', you, '2026-09-01', { stage: 'recovery', focus: 'staying' })).error, 'Network request failed');
  await h.idle();
  assert.equal(h.io.updates.length, 2);
  // The new channel's first read: the warning stays (it used to be cleared here, and the start silently lost)...
  h.channelStatus('SUBSCRIBED');
  await h.takeTimer()!();
  await h.idle();
  assert.equal(h.io.updates.length, 3, 'tried again after that read');
  assert.deepEqual(h.io.updates.map((u: any) => u.patch), [start, start, start]);
  // ...and that try went through: the warning goes with the read that follows.
  assert.equal(h.timerCount(), 1);
  await h.takeTimer()!();
  await h.idle();
  assert.equal(h.render().syncError, null);
  assert.equal(h.io.updates.length, 3, 'nothing more to save');
});

test('round 78: a new family\'s start that could not be saved survives the app closing, and is saved after the next read', async () => {
  const KEY = 'familybridge:unsavedStart:u1';
  const open = async (store: Map<string, string>, server?: any, family = true) => {
    const h = familyHarness(() => 0);
    h.io.latency = false;
    h.io.store = store;
    freshFamily(h);
    if (server) Object.assign(h.server, structuredClone(server));
    h.io.updates = [];
    h.render();
    if (family) { await h.render().signIn('x', 'y'); await h.idle(); h.takeTimer(); }
    return h;
  };
  // Made, but its start didn't save (and the retry after the read that follows dropped too).
  const h1 = await open(new Map());
  h1.io.updates = [];
  h1.io.rpcs = { create_family: { data: 'fam', error: null } };
  h1.io.updateErrors = [network, network];
  await h1.render().createFamily('Brown', you, '2026-09-01', { stage: 'recovery', focus: 'staying' });
  await h1.idle();
  assert.ok(h1.io.store.has(KEY), 'kept on the device');
  // The app is closed and opened again: its first read saves the start, and nothing is kept any more.
  const h2 = await open(new Map(h1.io.store), h1.server);
  assert.deepEqual(h2.io.updates.map((u: any) => u.patch), [start]);
  assert.equal(h2.io.store.has(KEY), false);
  // The person set the stage on another device meanwhile: never overwritten, and dropped.
  const h3 = await open(new Map(h1.io.store), { ...h1.server, stage: 'recovery', recoveryStartSaved: '2026-10-01' });
  assert.deepEqual(h3.io.updates, []);
  assert.equal(h3.io.store.has(KEY), false);
  // Signing out drops it too.
  const h4 = await open(new Map(h1.io.store), h1.server, false);
  await h4.render().signOut(); await h4.idle();
  h4.io.store.set(KEY, h1.io.store.get(KEY)!);
  await h4.render().signIn('x', 'y'); await h4.idle();
  await h4.render().signOut(); await h4.idle();
  assert.equal(h4.io.store.has(KEY), false);
});

test('round 78: a create retried while offline still uses up the invite and marks the family fresh after the app is closed', async () => {
  const h1 = familyHarness(() => 0);
  h1.io.latency = false;
  h1.io.noFamily = true;
  freshFamily(h1);
  h1.render();
  await h1.render().signIn('x', 'y');
  await h1.idle();
  h1.io.noFamily = false;
  h1.io.rpcs = { create_family: { data: null, error: { message: 'already a member of a family' } } };
  h1.io.failLoad = true;
  await h1.render().createFamily('Brown', you, undefined, { stage: 'active', focus: 'staying' });
  await h1.idle();
  assert.equal(h1.render().mode, 'offline');
  assert.ok(!(h1.io.marks ?? []).some((m: string) => m === 'invite' || m.startsWith('fresh:')), 'not known yet');
  // Closed before a read reached the server; opened again online.
  const h2 = familyHarness(() => 0);
  h2.io.latency = false;
  h2.io.store = new Map(h1.io.store);
  freshFamily(h2);
  h2.render();
  await h2.render().signIn('x', 'y');
  await h2.idle();
  assert.deepEqual((h2.io.marks ?? []).filter((m: string) => m === 'invite' || m.startsWith('fresh:')), ['invite', 'fresh:fam:staying']);
  assert.equal(h2.io.store.has('familybridge:unsavedStart:u1'), false);
});

test('round 79: a start kept by a create that found a join waiting is dropped, and never lands on a later family of the same name', async () => {
  const KEY = 'familybridge:unsavedStart:u1';
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.io.noFamily = true;
  freshFamily(h);
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  // A join asked for on another device is waiting: create_family answers "already a member", and the read lands in pending.
  h.io.noFamily = false;
  h.io.memberStatus = 'pending';
  h.io.rpcs = { create_family: { data: null, error: { message: 'already a member of a family' } } };
  assert.deepEqual(await h.render().createFamily('Brown', you, '2026-09-01', { stage: 'recovery', focus: 'staying' }), { error: null, created: false });
  await h.idle();
  assert.equal(h.render().mode, 'pending');
  assert.equal(h.io.store.has(KEY), false, 'nothing kept');
  // Declined; later a new family of the same name is made with another start: only its own start is saved.
  h.io.memberStatus = undefined;
  h.io.noFamily = true;
  await h.render().refresh(); await h.idle();
  h.io.noFamily = false;
  h.io.updates = [];
  h.io.rpcs = { create_family: { data: 'fam', error: null } };
  await h.render().createFamily('Brown', you, undefined, { stage: 'active' });
  await h.idle();
  h.takeTimer()?.(); await h.idle();
  assert.ok(!h.io.updates.some((u: any) => u.patch.stage === 'recovery'), 'the old start is not applied');
});

test('round 79: a new family drops a start kept from an earlier attempt that had no family id', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.io.noFamily = true;
  freshFamily(h);
  h.io.store.set('familybridge:unsavedStart:u1', JSON.stringify({ uid: 'u1', familyName: 'Brown', attempts: [{ recovery_start_day: '2026-09-01', stage: 'recovery', focus: 'staying' }], error: 'x' }));
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.io.noFamily = false;
  h.io.updates = [];
  h.io.rpcs = { create_family: { data: 'fam', error: null } };
  await h.render().createFamily('Brown', you, undefined, { stage: 'active' });
  await h.idle();
  h.takeTimer()?.(); await h.idle();
  assert.ok(!h.io.updates.some((u: any) => u.patch.stage === 'recovery'), 'the old start is not applied');
  assert.equal(h.io.store.has('familybridge:unsavedStart:u1'), false);
});

test('round 79: Sign out with no account loaded also clears a kept start', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.idle();
  h.io.store.set('familybridge:unsavedStart:u1', '{}');
  h.io.store.set('familybridge:unsavedStart:u2', '{}');
  await h.render().signOut();
  await h.idle();
  assert.deepEqual([...h.io.store.keys()].filter((k) => k.startsWith('familybridge:unsavedStart:')), []);
});

test('round 80: a create whose answer was lost keeps its start; the next read that shows the family just made saves it and marks it fresh', async () => {
  const KEY = 'familybridge:unsavedStart:u1';
  const signedIn = async (store = new Map<string, string>()) => {
    const h = familyHarness(() => 0);
    h.io.latency = false;
    h.io.store = store;
    h.io.noFamily = true;
    freshFamily(h);
    h.render();
    await h.render().signIn('x', 'y');
    await h.idle();
    h.io.updates = [];
    return h;
  };
  const startSaved = (h: any) => h.io.updates.filter((u: any) => u.patch.stage === 'recovery' && u.patch.focus === 'staying').length;
  const marked = (h: any) => (h.io.marks ?? []).filter((m: string) => m === 'invite' || m.startsWith('fresh:'));
  // Made on the server, the answer lost; the app is closed without a second tap, then opened again.
  let h = await signedIn();
  h.io.noFamily = false;
  h.io.rpcs = { create_family: { data: null, error: network } };
  assert.equal((await h.render().createFamily('Brown', you, '2026-09-01', { stage: 'recovery', focus: 'staying' })).created, false);
  await h.idle();
  assert.ok(h.io.store.has(KEY));
  const reopened = familyHarness(() => 0);
  reopened.io.latency = false;
  reopened.io.store = new Map(h.io.store);
  freshFamily(reopened);
  reopened.io.updates = [];
  reopened.render();
  await reopened.render().signIn('x', 'y');
  await reopened.idle();
  assert.equal(startSaved(reopened), 1);
  assert.deepEqual(marked(reopened), ['invite', 'fresh:fam:staying']);
  assert.equal(reopened.io.store.has(KEY), false);
  // Same, without closing the app: the next read does it.
  h = await signedIn();
  h.io.noFamily = false;
  h.io.rpcs = { create_family: { data: null, error: network } };
  await h.render().createFamily('Brown', you, '2026-09-01', { stage: 'recovery', focus: 'staying' });
  await h.idle();
  await h.render().refresh(); await h.idle();
  assert.equal(startSaved(h), 1);
  assert.deepEqual(marked(h), ['invite', 'fresh:fam:staying']);
  // The answer was lost but nothing was made: the read finds no family, and the start goes.
  h = await signedIn();
  h.io.rpcs = { create_family: { data: null, error: network } };
  await h.render().createFamily('Brown', you, '2026-09-01', { stage: 'recovery', focus: 'staying' });
  await h.idle();
  await h.render().refresh(); await h.idle();
  assert.equal(h.render().mode, 'noFamily');
  assert.equal(h.io.store.has(KEY), false);
  // A refusal (not a lost answer) keeps nothing.
  h = await signedIn();
  h.io.rpcs = { create_family: { data: null, error: { message: 'permission denied' } } };
  await h.render().createFamily('Brown', you, '2026-09-01', { stage: 'recovery', focus: 'staying' });
  await h.idle();
  assert.equal(h.io.store.has(KEY), false);
});

test('round 80: a person in recovery whose create went through a retry gets the saved provider code tagged to that family', async () => {
  const recovery = { name: 'A', role: 'recovery', relation: '' } as any;
  for (const path of ['lost answer', 'retry offline'] as const) {
    const h = familyHarness(() => 0);
    h.io.latency = false;
    h.io.noFamily = true;
    freshFamily(h);
    h.server.members[0].role = 'recovery';
    h.render();
    await h.render().signIn('x', 'y');
    await h.idle();
    h.io.noFamily = false;
    if (path === 'lost answer') h.io.rpcs = { create_family: { data: null, error: network } };
    else { h.io.rpcs = { create_family: { data: null, error: { message: 'already a member of a family' } } }; h.io.failLoad = true; }
    await h.render().createFamily('Brown', recovery, undefined, { stage: 'active' });
    await h.idle();
    assert.deepEqual(h.io.tags ?? [], [], `${path}: not known yet`);
    h.io.failLoad = false;
    await h.render().refresh(); await h.idle();
    assert.deepEqual(h.io.tags, ['fam'], path);
    assert.ok(!(h.io.marks ?? []).some((m: string) => m.startsWith('fresh:')), `${path}: no fresh mark for the person in recovery`);
  }
});

test('round 64: a create retried after a lost answer says it made the family only when it opens the one it just made', async () => {
  for (const kind of ['fresh', 'older', 'shared', 'renamed', 'pending']) {
    const h = familyHarness(() => 0);
    h.io.latency = false;
    freshFamily(h);
    if (kind === 'older') Object.assign(h.server, { stage: 'recovery', recoveryStartSaved: '2026-01-02' });
    if (kind === 'shared') h.server.members.push({ id: 'm2', name: 'B', role: 'spouse', userId: 'u2' });
    if (kind === 'renamed') h.server.familyName = 'Smith';
    if (kind === 'pending') h.io.memberStatus = 'pending';
    h.render();
    await h.render().signIn('x', 'y');
    await h.idle();
    h.io.rpcs = { create_family: { data: null, error: { message: 'already a member of a family' } } };
    const r = await h.render().createFamily('Brown', you, undefined, { stage: 'recovery', focus: 'staying' });
    assert.deepEqual(r, kind === 'fresh' ? { error: null, created: true, familyId: 'fam' } : { error: null, created: false }, `${kind} (mode ${h.render().mode})`);
    await h.idle();
  }
});

test('round 65: whether a new family is fresh is the store\'s call; a retry whose read failed is marked after the next good read', async () => {
  const setup = async (kind: string) => {
    const h = familyHarness(() => 0);
    h.io.latency = false;
    h.io.noFamily = true; // signed in with no family yet, as in the app
    freshFamily(h);
    if (kind === 'older') Object.assign(h.server, { stage: 'recovery', recoveryStartSaved: '2026-01-02' });
    if (kind === 'shared') h.server.members.push({ id: 'm2', name: 'B', role: 'spouse', userId: 'u2' });
    h.render();
    await h.render().signIn('x', 'y');
    await h.idle();
    assert.equal(h.render().mode, 'noFamily');
    h.io.noFamily = false;
    h.io.marks = [];
    return h;
  };
  // A first create that went through: made, and the screen marks it (the store marks nothing itself).
  let h = await setup('fresh');
  h.io.rpcs = { create_family: { data: 'fam', error: null } };
  assert.deepEqual(await h.render().createFamily('Brown', you, undefined, { stage: 'recovery', focus: 'staying' }), { error: null, created: true, familyId: 'fam' });
  await h.idle();
  assert.deepEqual(h.io.marks, []);
  // A retry onto an older or shared family: not made here, and nothing marked, then or later.
  for (const kind of ['older', 'shared']) {
    h = await setup(kind);
    h.io.rpcs = { create_family: { data: null, error: { message: 'already a member of a family' } } };
    assert.deepEqual(await h.render().createFamily('Brown', you, undefined, { stage: 'recovery', focus: 'staying' }), { error: null, created: false }, kind);
    await h.idle();
    await h.render().refresh(); await h.idle();
    assert.deepEqual(h.io.marks, [], kind);
  }
  // A retry whose read fails (offline): can't be told yet; the next good read shows the family as just made, so the
  // store uses up the invite and marks it fresh, once.
  for (const kind of ['fresh', 'older']) {
    h = await setup(kind);
    h.io.rpcs = { create_family: { data: null, error: { message: 'already a member of a family' } } };
    h.io.failLoad = true;
    assert.deepEqual(await h.render().createFamily('Brown', you, undefined, { stage: 'recovery', focus: 'staying' }), { error: null, created: false });
    assert.equal(h.render().mode, 'offline');
    await h.idle();
    assert.deepEqual(h.io.marks, []);
    h.io.failLoad = false;
    await h.render().refresh(); await h.idle();
    await h.render().refresh(); await h.idle();
    assert.deepEqual(h.io.marks, kind === 'fresh' ? ['invite', 'fresh:fam:staying'] : [], kind);
  }
  // The person in recovery: the invite is used up, but no first-step mark (they don't set the stage).
  h = await setup('fresh');
  h.io.rpcs = { create_family: { data: null, error: { message: 'already a member of a family' } } };
  h.io.failLoad = true;
  await h.render().createFamily('Brown', { ...you, role: 'recovery' }, undefined, { stage: 'active' });
  h.io.failLoad = false;
  await h.idle();
  await h.render().refresh(); await h.idle();
  assert.deepEqual(h.io.marks, ['invite']);
});

test('round 17 L: a retry whose read can\'t reach the server still saves the start after the next read that does', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  freshFamily(h);
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.io.rpcs = { create_family: { data: null, error: { message: 'already a member of a family' } } };
  h.io.updates = [];
  h.io.failLoad = true;
  assert.equal((await h.render().createFamily('Brown', you, '2026-09-01', { stage: 'recovery', focus: 'staying' })).error, null);
  await h.idle();
  assert.deepEqual(h.io.updates, []);
  h.io.failLoad = false;
  await h.render().refresh();
  await h.idle();
  assert.deepEqual(h.io.updates, [{ table: 'families', id: 'fam', patch: start, conds: { stage: 'active', focus: null, recovery_start_day: null } }]);
});

test('round 17 L: an unsaved start is dropped, not written, once the family no longer looks just made', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  freshFamily(h);
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.io.rpcs = { create_family: { data: null, error: { message: 'already a member of a family' } } };
  h.io.updates = [];
  h.io.failLoad = true;
  await h.render().createFamily('Brown', you, '2026-09-01', { stage: 'recovery', focus: 'staying' });
  await h.idle();
  // Meanwhile someone else joined and the stage was set on another phone.
  h.server.members.push({ id: 'm2', name: 'B', role: 'spouse', userId: 'u2' });
  h.server.stage = 'treatment';
  h.io.failLoad = false;
  await h.render().refresh();
  await h.idle();
  await h.render().refresh();
  await h.idle();
  assert.deepEqual(h.io.updates, []);
  assert.equal(h.render().syncError, null);
});

// Round 18: the start's retry is a write like any edit, and never overwrites what the person picked meanwhile.
test('round 18 L: a slow start retry waits behind the person\'s own edits, and only applies while the family is still as just made', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.io.applyUpdates = true;
  freshFamily(h);
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.takeTimer();
  h.io.rpcs = { create_family: { data: 'fam', error: null } };
  h.io.updates = [];
  // The save when it's made drops; the retry after the read that follows is slow.
  h.io.updateErrors = [network];
  const hold = deferred<void>();
  h.io.hold = hold.promise; // the person's edit, queued behind the retry, waits too
  let calls = 0;
  Object.defineProperty(h.io, 'updateHold', { get: () => (calls++ === 0 ? undefined : hold.promise) });
  const created = h.render().createFamily('Brown', you, undefined, { stage: 'active', focus: 'safety' });
  for (let i = 0; i < 50 && h.io.updates.length < 2; i++) await tick();
  assert.equal(h.io.updates.length, 2, 'the retry is on its way');
  assert.deepEqual(h.io.updates[1].conds, { stage: 'active', focus: null });
  // Counted as a write in flight: a live-change reload waits for it instead of reading over it.
  h.remoteChange();
  const loadsBefore = h.io.loads;
  await h.takeTimer()!();
  assert.equal(h.io.loads, loadsBefore, 'no read while the retry is saving');
  // The person picks a focus now: it saves after the retry, so it is what stays.
  h.render().update((s: any) => ({ ...s, focus: 'money' }));
  h.io.hold = null;
  hold.resolve();
  await created;
  for (let i = 0; i < 50 && !h.io.edits; i++) await tick();
  await h.idle();
  assert.deepEqual(h.io.applied, [{ stage: 'active', focus: 'safety' }], 'the retry applied first');
  assert.deepEqual(h.io.edits, [{ focus: 'money' }], 'then the person\'s own choice');
  assert.equal(h.server.focus, 'money');
});

test('round 18 L: a start retry finding the family already set on the server writes nothing and drops the start', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  freshFamily(h);
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.takeTimer();
  h.io.rpcs = { create_family: { data: 'fam', error: null } };
  h.io.updates = [];
  h.io.updateErrors = [network];
  // Between the read and the retry, another phone sets the focus on the server.
  let calls = 0;
  Object.defineProperty(h.io, 'updateHold', { get: () => { if (calls++ === 1) h.server.focus = 'money'; return undefined; } });
  await h.render().createFamily('Brown', you, undefined, { stage: 'active', focus: 'safety' });
  await h.idle();
  assert.deepEqual(h.io.applied ?? [], [], 'nothing applied');
  assert.equal(h.timerCount(), 1, 'a read to show what the server has');
  await h.takeTimer()!();
  await h.idle();
  assert.equal(h.render().syncError, null);
  assert.equal(h.render().state.focus, 'money');
});

test('round 18 L: the warning while a lost create\'s start is saved says the start isn\'t saved, not "already in a family"', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  freshFamily(h);
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.io.rpcs = { create_family: { data: null, error: { message: 'already a member of a family' } } };
  // The retry after the read is slow: the banner shown meanwhile is the kept start's own warning.
  const hold = deferred<void>();
  h.io.updateHold = hold.promise;
  h.io.updates = [];
  assert.equal((await h.render().createFamily('Brown', you, '2026-09-01', { stage: 'recovery', focus: 'staying' })).error, null);
  for (let i = 0; i < 50 && h.io.updates.length < 1; i++) await tick();
  assert.equal(h.io.updates.length, 1, 'the retry is on its way');
  assert.notEqual(h.render().syncError, 'already a member of a family');
  assert.ok(/network|connect/i.test(h.render().syncError ?? ''), String(h.render().syncError));
  h.io.updateHold = null;
  hold.resolve();
  await h.idle();
});

// Round 20: deletes are announced by an INSERT into family_change_events (families is no longer touched on a delete).
test('round 20: a delete event on family_change_events reads the family again, once for a burst', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.server.wins = [{ id: 'w1', memberId: 'm1', text: 'w', cheers: [], at: '2026-10-31T00:00:00.000Z' }];
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.channelStatus('SUBSCRIBED');
  await h.takeTimer()?.();
  await h.idle();
  // Two channels: the family's tables, and the delete cues on their own (a server without that table yet fails only
  // that channel's setup, not every table's).
  const { 'family:fam': main, 'family-events:fam': events } = h.io.channels;
  assert.deepEqual(Object.keys(h.io.channels), ['family:fam', 'family-events:fam']);
  assert.deepEqual(events.ons.map((o: any) => o.filter), [{ event: 'INSERT', schema: 'public', table: 'family_change_events', filter: 'family_id=eq.fam' }]);
  assert.ok(!main.ons.some((o: any) => o.filter.table === 'family_change_events'), 'not on the tables\' channel');
  assert.deepEqual(main.ons.map((o: any) => o.filter.table), syncModule.SYNCED_TABLES);
  assert.ok(main.ons.every((o: any) => o.filter.filter === (o.filter.table === 'families' ? 'id=eq.fam' : 'family_id=eq.fam')));
  assert.ok(!syncModule.SYNCED_TABLES.includes('family_change_events'), 'not family data to read');
  assert.deepEqual(h.render().state.wins.map((w: any) => w.id), ['w1']);
  // Another phone deletes it; a cascade adds several rows in one go: one read.
  h.server.wins = [];
  const loadsBefore = h.io.loads;
  const fire = h.io.on('family_change_events');
  fire(); fire(); fire();
  assert.equal(h.timerCount(), 1, 'one debounced reload');
  await h.takeTimer()!();
  await h.idle();
  assert.equal(h.io.loads, loadsBefore + 1);
  assert.deepEqual(h.render().state.wins, []);
  // Signing out removes both channels.
  await h.render().signOut();
  await h.idle();
  assert.deepEqual([...(h.io.removed ?? [])].sort(), ['family-events:fam', 'family:fam']);
});

// Round 22: the live channels follow the family on screen.
test('round 22 L: removed from one family and joined another meanwhile: the next read moves the live channels to it', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  assert.deepEqual(Object.keys(h.io.channels), ['family:fam', 'family-events:fam']);
  // Removed from fam and approved into fam2 on another device while this phone was in the background.
  h.io.familyId = 'fam2';
  h.foreground();
  await h.takeTimer()?.();
  await h.idle();
  assert.equal(h.render().state.familyId, 'fam2');
  assert.deepEqual(Object.keys(h.io.channels), ['family:fam2', 'family-events:fam2'], 'subscribed to the family on screen');
  assert.deepEqual([...(h.io.removed ?? [])].sort(), ['family-events:fam', 'family:fam']);
  // fam2's changes reach the screen.
  const loads = h.io.loads;
  h.io.on('wins')();
  await h.takeTimer()!();
  await h.idle();
  assert.equal(h.io.loads, loads + 1);
  // The same family again on a later read: no new channels.
  h.foreground();
  await h.takeTimer()?.();
  await h.idle();
  assert.deepEqual([...h.io.removed].sort(), ['family-events:fam', 'family:fam']);
});

test('round 22 L: an account that is a professional now drops the family channels it had', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  assert.deepEqual(Object.keys(h.io.channels), ['family:fam', 'family-events:fam']);
  h.io.staff = { orgId: 'o1', staffId: 's1', status: 'active', orgName: 'P' };
  h.foreground();
  await h.takeTimer()?.();
  await h.idle();
  assert.equal(h.render().mode, 'pro');
  assert.deepEqual([...(h.io.removed ?? [])].sort(), ['family-events:fam', 'family:fam']);
});

// Round 23: the coach's conversation (kept on the phone only) belongs to the family it was had in.
const coachLine = (text: string) => (s: any) => ({ ...s, coach: [...s.coach, { id: text, from: 'me', text, at: '2026-10-31T00:00:00Z' }], chatBlockedCount: 3 });
const LOCAL = 'familybridge:local:u1';

test('round 23 L: removed from one family and joined another: the coach conversation does not come along', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.render().update(coachLine('about my son in fam'));
  await h.idle();
  assert.equal(JSON.parse(h.io.store.get(LOCAL)).familyId, 'fam', 'stored with its family');
  h.io.familyId = 'fam2';
  h.foreground();
  await h.takeTimer()?.();
  await h.idle();
  assert.equal(h.render().state.familyId, 'fam2');
  assert.deepEqual(h.render().state.coach, [], "fam's conversation is not in fam2");
  assert.equal(h.render().state.chatBlockedCount, 0);
  assert.deepEqual(JSON.parse(h.io.store.get(LOCAL)), { familyId: 'fam2', coach: [], chatBlockedCount: 0 });
  // A read of the same family keeps the conversation on screen.
  h.render().update(coachLine('about fam2'));
  h.foreground();
  await h.takeTimer()?.();
  await h.idle();
  assert.deepEqual(h.render().state.coach.map((c: any) => c.text), ['about fam2']);
});

test('round 23 L: a stored coach conversation is used only for its own family (an older copy without one counts as the first)', async () => {
  const stored = { coach: [{ id: 'c0', from: 'me', text: 'earlier', at: '2026-10-30T00:00:00Z' }], chatBlockedCount: 2 };
  const signIn = async (value: any, familyId?: string) => {
    const h = familyHarness(() => 0);
    h.io.latency = false;
    if (familyId) h.io.familyId = familyId;
    h.io.store.set(LOCAL, JSON.stringify(value));
    h.render();
    await h.render().signIn('x', 'y');
    await h.idle();
    return h.render().state;
  };
  const texts = (s: any) => s.coach.map((c: any) => c.text);
  assert.deepEqual(texts(await signIn({ familyId: 'fam', ...stored })), ['earlier'], 'its own family');
  assert.deepEqual(texts(await signIn({ familyId: 'fam', ...stored }, 'fam2')), [], 'another family');
  const legacy = await signIn(stored);
  assert.deepEqual(texts(legacy), ['earlier'], 'an older copy: the first family loaded');
  assert.equal(legacy.chatBlockedCount, 2);
  assert.deepEqual(texts(await signIn('not json')), [], 'unreadable: empty');
});

// Round 24: behind the offline screen the local part isn't stored, so a read there keeps what is on screen.
test('round 24 L: a coach answer that arrives behind the offline screen is still there after Retry', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  const update = h.render().update;
  update(coachLine('question'));
  await h.idle();
  h.render();
  // A refresh can't reach the server: the offline screen.
  h.io.online = false;
  await h.render().refresh().catch(() => {});
  await h.idle();
  assert.equal(h.render().mode, 'offline');
  // The coach call that was already running answers.
  update(coachLine('AI answer'));
  await h.idle();
  h.render();
  h.io.online = true;
  await h.render().refresh().catch(() => {});
  await h.idle();
  assert.equal(h.render().mode, 'synced');
  assert.deepEqual(h.render().state.coach.map((c: any) => c.text), ['question', 'AI answer'], 'the answer is kept');
  assert.deepEqual(JSON.parse(h.io.store.get(LOCAL)).coach.map((c: any) => c.text), ['question', 'AI answer'], 'and stored now');
});

// Round 25: behind the offline screen, the local part of a family a read put there is stored too (closing the app
// instead of tapping Retry keeps a coach answer), but the seed a cold start shows offline never overwrites it.
test('round 25 L: a coach answer behind the offline screen is stored, and there after the app is closed and opened', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.render().update(coachLine('question'));
  await h.idle();
  h.io.online = false;
  await h.render().refresh().catch(() => {});
  await h.idle();
  assert.equal(h.render().mode, 'offline');
  h.render().update(coachLine('AI answer'));
  await h.idle();
  h.render();
  const stored = h.io.store.get(LOCAL);
  assert.deepEqual(JSON.parse(stored).coach.map((c: any) => c.text), ['question', 'AI answer']);
  assert.equal(JSON.parse(stored).familyId, 'fam');
  // The app is closed; the next start reads it.
  const next = familyHarness(() => 0);
  next.io.latency = false;
  next.io.store.set(LOCAL, stored);
  next.render();
  await next.render().signIn('x', 'y');
  await next.idle();
  assert.deepEqual(next.render().state.coach.map((c: any) => c.text), ['question', 'AI answer']);
});

test('round 25 L: a cold start that opens offline leaves the stored coach conversation as it was', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  const stored = JSON.stringify({ familyId: 'fam', coach: [{ id: 's', from: 'me', text: 'stored', at: '2026-10-30T00:00:00Z' }], chatBlockedCount: 5 });
  h.io.store.set(LOCAL, stored);
  h.render();
  h.io.online = false;
  await h.render().signIn('x', 'y');
  await h.idle();
  h.render();
  assert.equal(h.render().mode, 'offline');
  assert.equal(h.io.store.get(LOCAL), stored, 'the seed on screen is not stored');
  h.io.online = true;
  await h.render().refresh().catch(() => {});
  await h.idle();
  assert.equal(h.render().mode, 'synced');
  assert.deepEqual(h.render().state.coach.map((c: any) => c.text), ['stored']);
});

// Round 26: on web two tabs share one account's storage. A mode change alone (a failed refresh opening the offline
// screen) has nothing new to store, so it doesn't put this tab's older conversation over the other tab's newer one.
test('round 26 L: going offline alone stores nothing, so another tab\'s newer conversation stays', async () => {
  const a = familyHarness(() => 0);
  a.io.latency = false;
  a.render();
  await a.render().signIn('x', 'y');
  await a.idle();
  a.render().update(coachLine('qA'));
  await a.idle();
  a.render();
  // Tab B, same account and storage, reads tab A's conversation and adds to it.
  const b = familyHarness(() => 0);
  b.io.latency = false;
  b.io.store = a.io.store;
  b.render();
  await b.render().signIn('x', 'y');
  await b.idle();
  b.render().update(coachLine('qB'));
  await b.idle();
  b.render();
  const texts = () => JSON.parse(a.io.store.get(LOCAL)).coach.map((c: any) => c.text);
  assert.deepEqual(texts(), ['qA', 'qB']);
  // Tab A's refresh fails: the offline screen, same conversation on screen.
  a.io.online = false;
  await a.render().refresh().catch(() => {});
  await a.idle();
  a.render();
  assert.equal(a.render().mode, 'offline');
  assert.deepEqual(texts(), ['qA', 'qB'], "tab B's conversation is not overwritten");
  // Something new in tab A behind the offline screen is still stored (round 25).
  a.render().update(coachLine('answer in A'));
  await a.idle();
  a.render();
  assert.deepEqual(texts(), ['qA', 'answer in A']);
});

// Round 26: a coach line is kept on the phone only, so its "save" sends nothing and says nothing about the server.
test('round 26 L: a coach line while a background read is failing leaves the warning up; a real save clears it', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.io.online = false;
  h.remoteChange();
  await h.takeTimer()!();
  await h.idle();
  assert.equal(h.render().mode, 'synced');
  const warning = h.render().syncError;
  assert.ok(warning, 'the failed read is reported');
  h.render().update(coachLine('question'));
  await h.idle();
  assert.equal(h.render().syncError, warning, 'nothing was sent: the warning stays');
  h.io.online = true;
  h.render().update(msg('cm1'));
  await h.idle();
  assert.equal(h.render().syncError, null, 'a save that reached the server clears it');
});

// Round 28: a newly opened tab reads the stored conversation before its first read. If another tab stores a newer turn
// while that read runs, the new tab doesn't store the copy it read back over it.
test('round 28 L: a new tab\'s first read does not store back the conversation it read over a newer one', async () => {
  const b = familyHarness(() => 0);
  b.io.latency = false;
  b.render();
  await b.render().signIn('x', 'y');
  await b.idle();
  b.render().update(coachLine('q1'));
  await b.idle();
  b.render();
  // Tab A opens; its first read is slow.
  const a = familyHarness(() => 0);
  a.io.latency = false;
  a.io.store = b.io.store;
  const hold = deferred<void>();
  a.io.loadHold = hold.promise;
  a.render();
  const signedIn = a.render().signIn('x', 'y');
  for (let i = 0; i < 50 && a.io.loads === 0; i++) await tick();
  assert.equal(a.io.loads, 1, "tab A's read is on its way");
  // Meanwhile tab B adds a turn.
  b.render().update(coachLine('q2'));
  await b.idle();
  b.render();
  a.io.loadHold = null;
  hold.resolve();
  await signedIn;
  await a.idle();
  a.render();
  assert.deepEqual(a.render().state.coach.map((c: any) => c.text), ['q1'], 'tab A shows what it read');
  assert.deepEqual(JSON.parse(b.io.store.get(LOCAL)).coach.map((c: any) => c.text), ['q1', 'q2'], "tab B's turn stays stored");
  // Something new in tab A is still stored.
  a.render().update(coachLine('qA'));
  await a.idle();
  a.render();
  assert.deepEqual(JSON.parse(b.io.store.get(LOCAL)).coach.map((c: any) => c.text), ['q1', 'qA']);
});

// Round 34: a family's failed save recorded after another family is on screen is that family's state: it is never put
// on screen in the other one (that family's coach chat would then be stored under the first family's id, and lost).
test('round 34: a failed save of the family left behind never undoes the new family on screen', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  // Removed from fam, now in fam2: the read that finds it is slow.
  h.io.familyId = 'fam2';
  const read = deferred<void>();
  h.io.loadHold = read.promise;
  h.foreground();
  const reading = h.takeTimer()!();
  await tick();
  // Meanwhile a save in fam waits on the network.
  const push = deferred<void>();
  h.io.hold = push.promise;
  h.render().update(msg('cm-fam'));
  await tick();
  h.io.loadHold = null;
  read.resolve();
  await reading;
  await h.idle();
  assert.equal(h.render().state.familyId, 'fam2');
  // The connection drops: fam's save fails, and its read back.
  h.io.online = false;
  h.io.hold = null;
  push.resolve();
  await h.idle();
  await h.takeTimer()?.();
  await h.idle();
  // In fam2, still offline: a coach line, then a save that fails and is undone.
  h.render().update(coachLine('hi'));
  h.render().update(msg('cm-fam2'));
  await h.idle();
  assert.equal(h.render().state.familyId, 'fam2', 'fam2 stays on screen');
  assert.deepEqual(h.render().state.coach.map((c: any) => c.text), ['hi']);
  assert.deepEqual(JSON.parse(h.io.store.get(LOCAL)), { familyId: 'fam2', coach: h.render().state.coach, chatBlockedCount: 3 }, "fam2's coach chat is stored as fam2's");
});

// Round 36: the SOS screen's two sends are followed by a read. The urgent message (or the crisis session) is already on
// the server when that read runs, so a failed read must not swap the SOS screen for the offline one.
function careFor(h: ReturnType<typeof familyHarness>, sb: any) {
  return loadModule('src/store/useCare.ts', {
    react: { useCallback: (f: any) => f },
    '@/i18n': { t: (s: string) => s },
    '@/lib/errors': { friendlyError: (s: string) => s },
    '@/lib/id': { uid: () => 'urgent-1' },
    '@/lib/scores': { canManageFamily: () => true },
    '@/lib/supabase': { supabase: sb },
    '@/store/careMap': careMap,
    '@/lib/purchases': { buyCrisisSession: async () => false, getCrisisPackage: async () => null },
    '@/store/FamilyStore': { useFamily: () => ({ ...h.render(), me: { id: 'm1' } }) },
  }).useCare();
}

test('round 36: a delivered urgent SOS message and a failed follow-up read keep the SOS screen (no offline screen)', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  assert.equal(h.render().mode, 'synced');
  const inserted: any[] = [];
  const care = careFor(h, { from: (t: string) => ({ insert: async (row: any) => { inserted.push({ t, row }); return { error: null }; } }) });
  const sent = care.sendUrgent('o1', 'help');
  h.io.online = false; // the connection drops right after the insert lands
  assert.equal(await sent, true);
  assert.equal(inserted.length, 1, 'the server has the urgent message');
  await h.idle();
  assert.equal(h.render().mode, 'synced', 'the "sent" confirmation stays on screen');
});

test('round 36: a started crisis session and a failed follow-up read keep the SOS screen and still open the session', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  assert.equal(h.render().mode, 'synced');
  const sb = {
    rpc: async (name: string) => { assert.equal(name, 'start_crisis_session'); h.io.online = false; return { data: 'link-9', error: null }; },
    from: (t: string) => {
      assert.equal(t, 'family_links');
      const q: any = { select: () => q, eq: (_: string, v: string) => { assert.equal(v, 'link-9'); return q; }, single: async () => ({ data: { org_id: 'crisis-org' }, error: null }) };
      return q;
    },
  };
  const r = await careFor(h, sb).startCrisis();
  assert.deepEqual(r, { orgId: 'crisis-org' }, 'the caller can open the conversation');
  await h.idle();
  assert.equal(h.render().mode, 'synced');
});

test('round 37 A1: start_crisis_session goes through and the connection drops before the link is read: started, not an error', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  const sb = {
    rpc: async () => { h.io.online = false; return { data: 'link-9', error: null }; },
    // supabase-js resolves a failed request with an error (it doesn't throw).
    from: () => { const q: any = { select: () => q, eq: () => q, single: async () => ({ data: null, error: { message: 'Network request failed' } }) }; return q; },
  };
  const r = await careFor(h, sb).startCrisis();
  assert.deepEqual(r, { started: true });
  await h.idle();
  assert.equal(h.render().mode, 'synced');
});

test('round 37 B1: an urgent retry refused as a duplicate of its own id counts as delivered (the first try landed)', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  const rows = new Map<string, any>();
  const sb = { from: () => ({ insert: async (row: any) => {
    if (rows.has(row.id)) return { error: { code: '23505', message: 'duplicate key value violates unique constraint "care_messages_pkey"' } };
    rows.set(row.id, row);
    return { error: null };
  } }) };
  const care = careFor(h, sb);
  assert.equal(await care.sendUrgent('o1', 'help', 'msg-a'), true);
  // The first answer was lost to the timeout; the screen retries with the same id.
  assert.equal(await care.sendUrgent('o1', 'help', 'msg-a'), true);
  assert.equal(rows.size, 1, 'one urgent row, so one alert');
  // Any other refusal still rejects with the server's words.
  const refused = careFor(h, { from: () => ({ insert: async () => ({ error: { code: '23514', message: 'violates check constraint' } }) }) });
  await assert.rejects(refused.sendUrgent('o1', 'x', 'msg-b'), /violates check constraint/);
  await h.idle();
  assert.equal(h.render().mode, 'synced');
});

test('round 37: accepting the crisis team invite on the SOS screen, then a failed read: the SOS screen stays', async () => {
  for (const quiet of [true, false]) {
    const h = familyHarness(() => 0);
    h.io.latency = false;
    h.render();
    await h.render().signIn('x', 'y');
    await h.idle();
    const sb = { rpc: async (name: string) => { assert.equal(name, 'decide_handoff'); h.io.online = false; return { error: null }; } };
    const handoff: any = { id: 'h1', kind: 'invite', status: 'pending', toOrgId: 'crisis-org', toOrgName: 'C', toOrgKind: 'interventionist' };
    assert.equal(await careFor(h, sb).decideHandoff(handoff, true, {}, quiet), null);
    await h.idle();
    // The SOS screen's call is the quiet read; every other screen keeps the explicit one.
    assert.equal(h.render().mode, quiet ? 'synced' : 'offline');
  }
});

// Round 38: the read after the SOS screen's own write must start after it. A read already running (a live change's)
// may have read before the write; with the channel down nothing else would bring the decision in.
for (const quiet of [true, false]) test(`round 38: decideHandoff while an older read is running shows the decision when it returns (quietRead=${quiet})`, async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.server.care.handoffs = [{ id: 'h1', kind: 'invite', status: 'pending', toOrgId: 'crisis-org', toOrgName: 'C', toOrgKind: 'interventionist' }];
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  assert.equal(h.render().state.care.handoffs[0].status, 'pending');
  const hold = deferred<void>();
  h.io.loadHold = hold.promise;
  h.io.snapshotEarly = true;
  h.remoteChange();
  const running = h.takeTimer()!();
  await tick(); await tick();
  assert.equal(h.io.busy, 1, 'an older read is running');
  const sb = { rpc: async () => { h.server.care.handoffs[0].status = 'accepted'; return { error: null }; } };
  const done = careFor(h, sb).decideHandoff(h.render().state.care.handoffs[0], true, {}, quiet);
  await tick(); await tick();
  h.io.loadHold = null;
  h.io.snapshotEarly = false;
  hold.resolve();
  assert.equal(await done, null);
  // No timer runs and no live event comes (the channel is down): what decideHandoff waited for is on screen.
  assert.equal(h.render().state.care.handoffs[0].status, 'accepted');
  await running;
  await h.idle();
  assert.equal(h.render().state.care.handoffs[0].status, 'accepted');
  assert.equal(h.render().mode, 'synced');
});

test('round 38: poll({ afterWrite }) during a poll in flight waits for a read after it; a failed one never opens the offline screen', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  const hold = deferred<void>();
  h.io.loadHold = hold.promise;
  h.io.snapshotEarly = true;
  const plain = h.render().poll();
  await tick();
  h.server.wins = [...h.server.wins, { id: 'w-after', memberId: 'm1', text: 'x', cheers: [], at: '2026-10-31T00:00:00.000Z' }];
  const fresh = h.render().poll({ afterWrite: true });
  const loads = h.io.loads;
  h.io.loadHold = null;
  h.io.snapshotEarly = false;
  hold.resolve();
  await plain;
  await fresh;
  assert.equal(h.io.loads, loads + 1, 'one more read, after the first');
  assert.ok(h.render().state.wins.some((w: any) => w.id === 'w-after'));
  // The same while offline: quiet.
  const hold2 = deferred<void>();
  h.io.loadHold = hold2.promise;
  const plain2 = h.render().poll();
  await tick();
  const fresh2 = h.render().poll({ afterWrite: true });
  h.io.online = false;
  h.io.loadHold = null;
  hold2.resolve();
  await plain2;
  await fresh2;
  await h.idle();
  assert.equal(h.render().mode, 'synced');
});

test('round 43: save() resolves with the server\'s refusal of that edit (and the edit is undone), or null once saved', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  const pauseRow = (id: string) => (s: any) => ({ ...s, chat: [...s.chat, { id, memberId: 'system', kind: 'pause', text: 'A asked for a pause.', at: '2026-10-31T00:00:00.000Z' }] });
  h.io.plan.push('R');
  const refused = await h.render().save(pauseRow('p1'));
  assert.equal(refused, 'Network request failed');
  await h.idle();
  assert.ok(!h.render().state.chat.some((m: any) => m.id === 'p1'), 'undone');
  assert.equal(await h.render().save(pauseRow('p2')), null);
  await h.idle();
  assert.ok(h.render().state.chat.some((m: any) => m.id === 'p2'));
});

// Round 46: "Delete my account" left this person's private lesson reflections and the family's rehearsal settings on
// the device (they're kept under the member and family, not the account).
test('round 46: signing out with forget removes the account\'s reflections and rehearsal settings; others stay', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  Object.assign(h.server, { members: [{ id: 'm1', name: 'A', role: 'parent', userId: 'u1' }, { id: 'm2', name: 'B', role: 'parent', userId: 'u2' }] });
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  assert.equal(h.render().me.id, 'm1');
  for (const k of ['familybridge:reflect:m1:a1', 'familybridge:reflect:m1:r12', 'familybridge:reflect:m2:a1', 'familybridge:practice:fam', 'familybridge:practice:other', 'familybridge:language'])
    h.io.store.set(k, 'x');
  await h.render().signOut({ forget: true });
  await h.idle();
  assert.deepEqual([...h.io.store.keys()].filter((k: string) => /reflect|practice|language/.test(k)).sort(), ['familybridge:language', 'familybridge:practice:other', 'familybridge:reflect:m2:a1']);
  assert.ok(!h.io.store.has('familybridge:local:u1'));
});

test('round 46: a plain sign-out keeps the reflections', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  Object.assign(h.server, { members: [{ id: 'm1', name: 'A', role: 'parent', userId: 'u1' }] });
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.io.store.set('familybridge:reflect:m1:a1', 'x');
  await h.render().signOut();
  await h.idle();
  assert.ok(h.io.store.has('familybridge:reflect:m1:a1'));
});

// Round 57: "Delete my account" whose answer was lost, and then the token expired: auth-js's refresh failed and signed
// out by itself, and the app's own teardown kept the account's reflections and rehearsal settings on the device.
const privateKeys = ['familybridge:reflect:m1:a1', 'familybridge:practice:fam', 'familybridge:reflect:m2:a1', 'familybridge:practice:other', 'familybridge:language'];
async function signedInWithNotes() {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  Object.assign(h.server, { members: [{ id: 'm1', name: 'A', role: 'parent', userId: 'u1' }, { id: 'm2', name: 'B', role: 'parent', userId: 'u2' }] });
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  for (const k of privateKeys) h.io.store.set(k, 'x');
  return h;
}
const leftOver = (h: any) => [...h.io.store.keys()].filter((k: string) => /reflect|practice|language|local:u1|deleting/.test(k)).sort();
const kept = ['familybridge:language', 'familybridge:practice:other', 'familybridge:reflect:m2:a1'];

test('round 57: a sign-out auth-js makes by itself after a deletion was asked for removes the private data', async () => {
  const h = await signedInWithNotes();
  assert.equal(await h.render().markDeletion(), 'u1');
  assert.ok(h.io.store.has('familybridge:deleting:u1'));
  h.authEvent('SIGNED_OUT', null);
  await h.idle();
  assert.deepEqual(leftOver(h), kept);
  assert.equal(h.render().mode, 'signedOut');
});

test('round 57: without a deletion asked for, a sign-out by auth-js or by hand keeps the data as before', async () => {
  for (const how of ['auth', 'hand'] as const) {
    const h = await signedInWithNotes();
    if (how === 'auth') h.authEvent('SIGNED_OUT', null);
    else await h.render().signOut();
    await h.idle();
    assert.ok(h.io.store.has('familybridge:reflect:m1:a1') && h.io.store.has('familybridge:practice:fam'), how);
  }
});

test('round 57: a sign-out by hand while a deletion is marked, and a cleared marker, behave as their answers say', async () => {
  const h = await signedInWithNotes();
  await h.render().markDeletion();
  await h.render().signOut();
  await h.idle();
  assert.deepEqual(leftOver(h), kept);
  const h2 = await signedInWithNotes();
  await h2.render().markDeletion();
  await h2.render().unmarkDeletion('u1');
  h2.authEvent('SIGNED_OUT', null);
  await h2.idle();
  assert.ok(h2.io.store.has('familybridge:reflect:m1:a1'), 'the server said it did not delete: kept');
});

test('round 57: the screen\'s forgetDeleted removes the data only when a deletion was marked', async () => {
  const h = await signedInWithNotes();
  assert.equal(await h.render().forgetDeleted('u1'), false);
  assert.ok(h.io.store.has('familybridge:reflect:m1:a1'));
  await h.render().markDeletion();
  assert.equal(await h.render().forgetDeleted('u1'), true);
  assert.deepEqual(leftOver(h), kept);
});

test('round 57: a start with no session left removes the data of an account whose deletion was marked, only that', async () => {
  for (const marked of [true, false]) {
    const h = familyHarness(() => 0);
    h.io.latency = false;
    // Stored before the start reads anything: the app was closed while auth-js dropped the session.
    for (const k of privateKeys) h.io.store.set(k, 'x');
    h.io.store.set('familybridge:local:u1', '{}');
    if (marked) h.io.store.set('familybridge:deleting:u1', JSON.stringify({ memberId: 'm1', familyId: 'fam' }));
    h.render();
    await h.idle();
    assert.deepEqual(leftOver(h), marked ? kept : [...privateKeys, 'familybridge:local:u1'].sort());
  }
});

// Round 58: the same with no account loaded (a start behind the offline screen with an expired token): auth-js's
// SIGNED_OUT once the network is back, or Sign out on the offline screen, found no account and kept the data.
test('round 58: a sign-out while no account is loaded removes the data of an account whose deletion was marked', async () => {
  for (const [how, marked] of [['auth', true], ['hand', true], ['auth', false], ['hand', false]] as const) {
    const h = familyHarness(() => 0);
    h.io.latency = false;
    h.render();
    await h.idle();
    for (const k of privateKeys) h.io.store.set(k, 'x');
    h.io.store.set('familybridge:local:u1', '{}');
    if (marked) h.io.store.set('familybridge:deleting:u1', JSON.stringify({ memberId: 'm1', familyId: 'fam' }));
    if (how === 'auth') h.authEvent('SIGNED_OUT', null);
    else await h.render().signOut();
    await h.idle();
    assert.deepEqual(leftOver(h), marked ? kept : [...privateKeys, 'familybridge:local:u1'].sort(), `${how} ${marked}`);
  }
});

// Round 49: once a member is removed (remove_member clears user_id) or the family is deleted, this phone hears no
// live event, and its updates match no row under RLS without any error. They read as saved, and a finance vote even
// sent its push. Now an update that changed no row is a failed save: undone, read again, and nothing announced.
test('round 49: an update that changed no row on the server is undone and read again, not shown as saved', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  // Another phone deleted the goal meanwhile (no live event reached this one).
  h.server.goals = [];
  const loads = h.io.loads;
  const refused = await h.render().save(stepDone(0));
  await h.idle();
  assert.ok(refused, 'save() reports it');
  assert.ok(h.render().syncError, 'warned');
  assert.ok(h.io.loads > loads, 'read again');
  assert.deepEqual(h.render().state.goals, [], 'the screen follows the server, not the lost edit');
});

test('round 49: removed from the family meanwhile: a finance vote is not shown as saved and its push is not sent', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.server.financeRequests = [{ id: 'fr1', memberId: 'm1', amount: 20, reason: 'Gas', category: 'other', status: 'pending', votes: {}, createdAt: '2026-10-30T00:00:00Z' }];
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  h.io.removedFromFamily = true;
  const vote = (s: any) => ({ ...s, financeRequests: s.financeRequests.map((r: any) => ({ ...r, votes: { m1: 'yes' } })) });
  const refused = await h.render().save(vote);
  await h.idle();
  assert.ok(refused);
  assert.ok(!(h.io.notified ?? []).some((n: string) => n.startsWith('finance_vote')), 'no push for a vote the server never stored');
});

test('round 49: an update that changed its row stays saved, and its push goes out', async () => {
  const h = familyHarness(() => 0);
  h.io.latency = false;
  h.server.financeRequests = [{ id: 'fr1', memberId: 'm1', amount: 20, reason: 'Gas', category: 'other', status: 'pending', votes: {}, createdAt: '2026-10-30T00:00:00Z' }];
  h.render();
  await h.render().signIn('x', 'y');
  await h.idle();
  const loads = h.io.loads;
  assert.equal(await h.render().save(stepDone(0)), null);
  await h.idle();
  assert.deepEqual(steps(h.server), [true, false, false]);
  assert.equal(h.render().syncError, null);
  assert.equal(h.io.loads, loads, 'no read back');
  assert.equal(await h.render().save((s: any) => ({ ...s, financeRequests: s.financeRequests.map((r: any) => ({ ...r, votes: { m1: 'yes' } })) })), null);
  await h.idle();
  assert.ok((h.io.notified ?? []).includes('finance_vote:fr1'));
});
