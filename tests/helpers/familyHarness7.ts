import * as asyncPersister from '@tanstack/query-async-storage-persister';
import * as reactQuery from '@tanstack/react-query';
import * as persistClient from '@tanstack/react-query-persist-client';
import * as serverClock from '../../src/lib/serverClock';
import * as careMap from '../../src/store/careMap';
import { loadModule, tick } from './module';

/*
 * The 7.0 data layer under the real family store: the real FamilyStore, src/store/sync.ts pushDiff, and the real
 * src/data (query client, the account's cache on the phone, the offline queue, the online manager), against a Supabase
 * double, an in-memory AsyncStorage (the "phone": it survives a harness, so a second harness on the same disk is the app
 * opened again) and a fresh TanStack QueryClient per harness. No network, no accounts.
 */

const dates = { dayKey: () => '2026-11-30' };
const syncModule = loadModule('src/store/sync.ts', { '@/lib/dates': dates, '@/store/careMap': careMap });
const dayKeys = loadModule('src/lib/dayKeys.ts', {});
const recoveryDates = { ...dayKeys, dayKey: () => '2026-11-30', daysBetween: (a: Date, b: Date) => Math.round((dayKeys.parseDay(dayKeys.dayKey(b)).getTime() - a.getTime()) / 864e5) };
const recoveryDays = loadModule('src/lib/recoveryDays.ts', { '@/lib/dates': recoveryDates });

export const KEYS = ['financeRequests', 'meetings', 'appointments', 'medications', 'doseLogs', 'chat', 'boundaries', 'goals', 'agenda', 'wins', 'checkIns', 'careTeam', 'drugTests', 'letters', 'conversations', 'alignment', 'asks', 'pacts', 'signatures', 'scripts', 'treatmentPlans', 'trustSteps', 'progress', 'familyMeetings', 'moments', 'outreach', 'observations', 'naloxoneKits', 'training', 'locationSharing', 'locationRequests', 'locationCheckins', 'documents', 'releases'];
/** A family on the server: `uid`'s member m1 (a parent), nothing else yet. */
export const baseFamily = (familyId = 'fam', uid = 'u1', name = 'The Riveras'): any => {
  const s: any = { version: 1, familyId, familyName: name, currentMemberId: 'm1', members: [{ id: 'm1', name: 'Ana', role: 'parent', userId: uid, status: 'active' }], meetingGoals: {}, coach: [], chatBlockedCount: 0, financeRules: {}, relapsePlan: {}, outreachRotation: {}, riskDates: [], stage: 'recovery', recoveryStartDay: '2026-10-01', recoveryStartSaved: '2026-10-01' };
  for (const k of KEYS) s[k] = [];
  s.care = { links: [], orgs: [], staff: [], tasks: [], messages: [], sessions: [], access: [] };
  return s;
};
export const win = (id: string, text = 'Went to a meeting') => (s: any) => ({ ...s, wins: [...s.wins, { id, memberId: 'm1', text, cheers: [], at: '2026-11-30T10:00:00.000Z' }] });
export const cheer = (id: string) => (s: any) => ({ ...s, wins: s.wins.map((w: any) => (w.id === id ? { ...w, cheers: [...w.cheers, 'm1'] } : w)) });
export const money = (id: string) => (s: any) => ({ ...s, financeRequests: [...s.financeRequests, { id, requesterId: 'm1', amount: 40, purpose: 'Gas', category: 'transport', payTo: 'Shell', status: 'pending', votes: {}, receiptConfirmed: false, createdAt: '2026-11-30T10:00:00.000Z' }] });

/** The phone: what survives closing the app (AsyncStorage). */
export const newDisk = () => new Map<string, string>();

export interface HarnessOptions {
  /** The phone's storage (shared by harnesses = the same phone). */
  disk?: Map<string, string>;
  /** The session auth-js has stored at start (an account still signed in from before). */
  session?: { user: { id: string }; access_token?: string } | null;
  /** The server's families, by id; `uid`'s membership says which is theirs. */
  families?: Record<string, any>;
  memberships?: Record<string, string>;
  /** Only the data layer (no family store mounted, so nothing boots and cleans up). */
  storeless?: boolean;
  /** The app's version (default 7.0.0): the family's copy is kept per version, waiting edits are not. */
  version?: string;
}

/** What a test drives (loosely typed: the store's value and the data layer's modules are loaded at run time). */
export interface Harness7 {
  render: () => any; io: any; idle: () => Promise<void>; runTimers: () => Promise<void>; disk: Map<string, string>;
  client: InstanceType<typeof reactQuery.QueryClient>; families: Record<string, any>; familyCache: any; writeQueue: any;
  setOnline: (on: boolean) => void; remoteChange: (payload?: any) => void; authEvent: (event: string, s: any) => void;
  persisted: () => Promise<void>; unmount: () => void; timers: Map<number, () => any>;
}

export function familyHarness7(o: HarnessOptions = {}): Harness7 {
  const disk = o.disk ?? newDisk();
  const slots: any[] = [];
  let cursor = 0;
  const effects: (() => void)[] = [];
  const sameDeps = (a: any[], b: any[]) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const memo = (fn: any, deps: any[]) => { const i = cursor++; if (!slots[i] || !sameDeps(slots[i].deps, deps)) slots[i] = { deps, value: fn() }; return slots[i].value; };
  let authChange: any;
  let session: any = o.session ?? null;
  let onChange: ((payload?: any) => void) | undefined;
  const timers = new Map<number, () => any>();
  let id = 0;
  const react = {
    createContext: () => ({}), useContext: () => null,
    useState: (init: any) => { const i = cursor++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], (n: any) => { slots[i] = typeof n === 'function' ? n(slots[i]) : n; }]; },
    useRef: (init: any) => { const i = cursor++; return slots[i] ?? (slots[i] = { current: init }); },
    useCallback: (fn: any, deps: any[]) => memo(() => fn, deps), useMemo: memo,
    useEffect: (fn: any, deps: any[]) => { const i = cursor++; if (!slots[i] || !sameDeps(slots[i].deps, deps)) effects.push(() => { slots[i]?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
  };
  const families: Record<string, any> = o.families ?? { fam: baseFamily() };
  const io: any = {
    online: true, busy: 0, loads: 0, pushes: [] as string[], notified: [] as string[], refuse: null as null | ((e: any) => string | null),
    memberships: o.memberships ?? { u1: 'fam' }, network: [] as string[],
  };
  const server = (uid: string) => families[io.memberships[uid]];

  // The family's tables: each request decides on its own (offline: a dropped connection; io.refuse: the server's answer).
  function sbFor() {
    const q = (table: string, op: string, value?: any) => {
      const entry: any = { table, op, value, where: {} };
      const chain: any = {
        eq: (c: string, v: any) => { entry.where[c] = v; return chain; },
        select: () => { entry.select = true; return chain; },
        then: (res: any, rej: any) => (async () => {
          io.busy++;
          try {
            await tick();
            io.network.push(`${op}:${table}`);
            if (!io.online) return { error: { message: 'Network request failed' } };
            const refused = io.refuse?.(entry);
            if (refused) return { error: { message: refused } };
            // An update guarded by the copy it was edited from (spec.updateMatch) changes no row once the row differs; an
            // update or delete of a row that isn't there (deleted already) changes none either.
            if ((op !== 'insert' && !matches(entry)) || (op !== 'insert' && !rowThere(entry))) return entry.select ? { error: null, data: [] } : { error: null };
            // A new row whose id is already there: the server's primary key refuses it (23505).
            if (op === 'insert' && listOf(table)?.some((x: any) => x.id === entry.value?.id)) return { error: { code: '23505', message: `duplicate key value violates unique constraint "${table}_pkey"`, details: `Key (id)=(${entry.value.id}) already exists.` } };
            io.pushes.push(`${op}:${table}:${entry.value?.id ?? entry.where.id ?? ''}`);
            apply(entry);
            return entry.select ? { error: null, data: [{ id: entry.where.id }] } : { error: null };
          } finally { io.busy--; }
        })().then(res, rej),
      };
      return chain;
    };
    // A read of one row by id (pushDiff checks whether a kept edit sent again had landed the first time).
    const select = (table: string) => {
      const where: any = {};
      const chain: any = {
        eq: (c: string, v: any) => { where[c] = v; return chain; },
        maybeSingle: async () => {
          await tick();
          io.network.push(`select:${table}`);
          if (!io.online) return { data: null, error: { message: 'Network request failed' } };
          const row = listOf(table)?.find((x: any) => x.id === where.id);
          return { data: row ? structuredClone(row) : null, error: null };
        },
      };
      return chain;
    };
    return { from: (t: string) => ({ insert: (v: any) => q(t, 'insert', v), update: (v: any) => q(t, 'update', v), delete: () => q(t, 'delete'), select: () => select(t) }) };
  }
  const TABLE_LISTS: Record<string, string> = { goals: 'goals', wins: 'wins', appointments: 'appointments', meeting_logs: 'meetings', check_ins: 'checkIns' };
  const listOf = (table: string): any[] | undefined => (TABLE_LISTS[table] ? server(session?.user.id)?.[TABLE_LISTS[table]] : undefined);
  function rowThere(e: any): boolean {
    const list = listOf(e.table);
    return !list || !('id' in e.where) || list.some((x: any) => x.id === e.where.id);
  }
  function matches(e: any): boolean {
    const list = listOf(e.table);
    const row = list?.find((x: any) => x.id === e.where.id);
    if (!row) return true;
    if ('status' in e.where && e.where.status !== row.status) return false;
    return !('steps' in e.where) || JSON.stringify(JSON.parse(e.where.steps)) === JSON.stringify(row.steps);
  }
  function apply(e: any) {
    const s = server(session?.user.id);
    if (!s) return;
    if (e.table === 'wins' && e.op === 'insert') s.wins.push({ id: e.value.id, memberId: e.value.member_id, text: e.value.text, cheers: e.value.cheers, at: e.value.at });
    // Like the server's merge_win_cheers trigger: an update changes only the caller's own cheer (m1), others' stay.
    else if (e.table === 'wins' && e.op === 'update') { const w = s.wins.find((x: any) => x.id === e.where.id); if (w && e.value.cheers) w.cheers = [...w.cheers.filter((c: string) => c !== 'm1'), ...(e.value.cheers.includes('m1') ? ['m1'] : [])]; }
    else if (e.table === 'goals' && e.op === 'update') { const g = s.goals.find((x: any) => x.id === e.where.id); if (g && e.value.steps) g.steps = structuredClone(e.value.steps); }
    else if (e.table === 'wins' && e.op === 'delete') s.wins = s.wins.filter((x: any) => x.id !== e.where.id);
    else if (e.table === 'appointments' && e.op === 'update') Object.assign(s.appointments.find((x: any) => x.id === e.where.id), e.value);
    else if (e.table === 'appointments' && e.op === 'delete') s.appointments = s.appointments.filter((x: any) => x.id !== e.where.id);
    else if (e.table === 'finance_requests' && e.op === 'insert') s.financeRequests.push({ id: e.value.id, requesterId: e.value.requester_id, amount: e.value.amount, purpose: e.value.purpose, category: e.value.category, payTo: e.value.pay_to, status: e.value.status, votes: e.value.votes, receiptConfirmed: false, createdAt: '2026-11-30T10:00:00.000Z' });
  }
  const load = async (_sb: any, familyId: string, uid: string, local: any, opts: any = {}) => {
    io.busy++; io.loads++;
    io.loadOpts = opts;
    try {
      await tick();
      io.network.push('read:family');
      // io.loadHold: a slow read (answers when the test lets it go).
      if (io.loadHold) await io.loadHold();
      if (!io.online) throw new Error('Network request failed');
      const s = families[familyId];
      return { ...structuredClone(s), familyId, ...local };
    } finally { io.busy--; }
  };
  const recordingAccess = (obj: any, name: string): any => new Proxy(obj, { get: (t, k) => { io.network.push(`${name}.${String(k)}`); return t[k]; } });
  const sb = {
    rpc: async (fn: string) => { io.network.push(`rpc:${fn}`); return io.online ? { data: false, error: null } : { data: null, error: { message: 'Network request failed' } }; },
    from: (table: string) => { io.network.push(`from:${table}`); return { update: () => ({ eq: () => ({ then: (a: any) => a({ error: null }) }) }) }; },
    removeChannel() {},
    auth: {
      signInWithPassword: async () => { session = { user: { id: io.nextUid ?? 'u1' }, access_token: `t-${io.nextUid ?? 'u1'}` }; authChange('SIGNED_IN', session); return { data: { session }, error: null }; },
      getSession: async () => ({ data: { session } }), signOut: async () => { session = null; return { error: null }; },
      onAuthStateChange: (cb: any) => { authChange = cb; return { data: { subscription: { unsubscribe() {} } } }; },
    },
  };

  // The data layer, for real, on a fresh query client (no garbage-collection timers: nothing outlives the test).
  const client = new reactQuery.QueryClient({ defaultOptions: { queries: { gcTime: Infinity, staleTime: Infinity, retry: false, networkMode: 'offlineFirst' }, mutations: { gcTime: Infinity, retry: false, networkMode: 'online' } } });
  client.mount();
  const storage = {
    __esModule: true,
    default: {
      getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => { disk.set(k, v); },
      removeItem: async (k: string) => { disk.delete(k); }, multiRemove: async (ks: string[]) => { ks.forEach((k) => disk.delete(k)); },
      getAllKeys: async () => [...disk.keys()],
    },
  };
  const queryClientModule = { ...loadModule('src/data/queryClient.ts', { '@tanstack/react-query': reactQuery }), appQueryClient: () => client };
  const features = loadModule('src/data/features/index.ts', { '@/lib/dates': dates, '@/store/careMap': careMap });
  const writeQueue = loadModule('src/data/writeQueue.ts', { '@/data/features': features, '@/data/queryClient': queryClientModule });
  const familyCache = loadModule('src/data/familyCache.ts', {
    '@react-native-async-storage/async-storage': storage, 'expo-constants': { expoConfig: { version: o.version ?? '7.0.0' } },
    '@tanstack/query-async-storage-persister': asyncPersister, '@tanstack/react-query-persist-client': persistClient, '@tanstack/react-query': reactQuery,
    '@/data/features': features, '@/data/queryClient': queryClientModule, '@/data/writeQueue': writeQueue,
  });
  const online = loadModule('src/data/online.ts', { '@react-native-community/netinfo': { addEventListener: () => () => {} }, '@tanstack/react-query': reactQuery });
  const familyData = loadModule('src/data/familyData.ts', { '@/data/familyCache': familyCache, '@/data/features': features, '@/data/online': online, '@/data/writeQueue': writeQueue, '@/lib/featureSwitches': { featureOn: (k: string) => io.switches?.[k] ?? true } });
  if (o.storeless) return { disk, client, familyCache, writeQueue, unmount: () => client.unmount() } as unknown as Harness7;

  const mod = loadModule('src/store/FamilyStore.tsx', {
    '@/i18n': { t: (s: string) => s },
    '@react-native-async-storage/async-storage': storage,
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } }, react, 'react/jsx-runtime': { jsx: (_: any, p: any) => ({ props: p }) },
    '@/data/seed': { seedFamily: () => ({ ...baseFamily('seed'), familyId: undefined, familyName: 'Demo family', members: [{ id: 'd1', name: 'Demo', role: 'parent' }], currentMemberId: 'd1' }) },
    '@/data/familyData': familyData,
    '@/lib/dates': dates, '@/lib/serverClock': serverClock, '@/lib/notify': { notifyFamily: (kind: string, rowId: string) => io.notified.push(`${kind}:${rowId}`) },
    '@/lib/pendingConnect': { clearPendingCodes: async () => {}, clearPendingInvite: async () => {}, markFreshFamily: async () => {}, clearFreshFamily: async () => {} },
    '@/lib/authErrors': { friendlyAuthError: (s: string) => s, CONFIRM_EMAIL: 'c' },
    '@/lib/errors': { friendlyError: (s: string | null, f?: string) => (s && /row-level security/.test(s) ? 'common:errors.notAllowed' : s ?? f), alreadySetUp: () => false },
    '@/lib/purchases': { configurePurchases: async () => {}, logOutPurchases: async () => {} },
    '@/lib/reminders': { clearReminders: async () => {}, retryReminderCleanup: async () => {} },
    '@/lib/push': { registerForPush: async () => true, unregisterPush: async () => {} },
    '@/lib/recoveryDays': recoveryDays,
    '@/lib/supabase': { supabase: recordingAccess(sb, 'supabase') },
    '@/store/proSync': { findMyStaff: async () => { await tick(); io.network.push('read:staff'); if (!io.online) throw new Error('Network request failed'); return null; } },
    '@/store/sync': {
      findMyFamily: async (_sb: any, uid: string) => { await tick(); io.network.push('read:membership'); if (!io.online) throw new Error('Network request failed'); const f = io.memberships[uid]; return f ? { familyId: f, memberId: 'm1', status: 'active' } : null; },
      loadFamily: load,
      loadFeature: async (_sb: any, familyId: string, feature: any) => {
        io.busy++;
        try {
          await tick();
          io.network.push(`read:${feature.name}`);
          if (!io.online) throw new Error('Network request failed');
          const snapshot = Object.fromEntries(Object.keys(feature.specs).map((k) => [k, structuredClone(families[familyId][k])]));
          if (io.featureHold) await io.featureHold;
          return snapshot;
        } finally { io.busy--; }
      },
      subscribeFamily: (_: any, _familyId: string, cb: any) => { onChange = cb; return { main: { name: 'main' }, events: { name: 'events' } }; },
      pushDiff: (_sb: any, prev: any, next: any, opts?: any) => syncModule.pushDiff(sbFor(), prev, next, opts),
    },
  }, { setTimeout: (cb: any) => { timers.set(++id, cb); return id; }, clearTimeout: (i: number) => timers.delete(i) });
  const render = () => { cursor = 0; const v = mod.FamilyProvider({ children: null }).props.value; effects.splice(0).forEach((f) => f()); return v; };
  render();
  const idle = async () => { let quiet = 0; for (let i = 0; i < 600 && quiet < 8; i++) { await tick(); quiet = io.busy === 0 ? quiet + 1 : 0; } render(); };
  /** Run the store's timers (the live channel's debounced reload, the splash limit, …) until none is left. */
  const runTimers = async () => { for (let i = 0; i < 20 && timers.size; i++) { const cbs = [...timers.values()]; timers.clear(); for (const cb of cbs) await cb(); await idle(); } };
  return {
    render, io, idle, runTimers, disk, client, families, familyCache, writeQueue,
    setOnline: (on: boolean) => { io.online = on; reactQuery.onlineManager.setOnline(on); },
    remoteChange: (payload?: any) => onChange?.(payload),
    authEvent: (event: string, s: any) => { session = s; authChange(event, s); },
    /** Throttled saves of the cache (1 s) have reached the phone. */
    /** The store's fake timers, by id (a test can fire them one round at a time). */
    timers,
    persisted: () => new Promise<void>((r) => setTimeout(r, 1150)),
    unmount: () => client.unmount(),
  };
}

export { tick };
