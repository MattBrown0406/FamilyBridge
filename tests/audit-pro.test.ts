import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as serverClock from '../src/lib/serverClock';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import * as careMap from '../src/store/careMap';

// Execute the real modules with deterministic hook/IO doubles, not a copy of their logic.
// AUDIT_PRO_REF permits red/green verification without replacing worktree files.
function loadModule(path: string, mocks: Record<string, unknown>, globals: Record<string, unknown> = {}) {
  const source = process.env.AUDIT_PRO_REF
    ? execFileSync('git', ['show', `${process.env.AUDIT_PRO_REF}:${path}`], { encoding: 'utf8' })
    : readFileSync(path, 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText;
  const module = { exports: {} as any };
  new Function('require', 'module', 'exports', ...Object.keys(globals), code)((id: string) => {
    if (id === '@/lib/demoAge' && !(id in mocks)) return { demoIsStale: () => false };
    if (id === '@/lib/chatRelease' && !(id in mocks)) return { orgPaid: () => false, licensedLink: (l: unknown) => l };
    // 7.0 data layer: the features' table specs (src/data/features) load with the importer's own dependencies.
    if (/^@\/data\/features\/[a-z]+$/i.test(id) && !(id in mocks)) return loadModule(`src/${id.slice(2)}.ts`, mocks);
    // The start's save rules (sync.ts reads isMissingColumn from them): no dependencies of their own beyond types.
    if (id === '@/data/familyStart' && !(id in mocks)) return loadModule('src/data/familyStart.ts', mocks);
    assert.ok(id in mocks, `Unexpected dependency: ${id}`);
    return mocks[id];
  }, module, module.exports, ...Object.values(globals));
  return module.exports;
}
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
};
const practice = (id: string) => ({ version: 1, org: { id }, meId: id, staff: [], cases: [], tasks: [], messages: [], sessions: [], notes: [], access: [], assistant: [{ text: `private-${id}` }] });

function storeHarness() {
  type Instance = { slots: any[]; mounted: boolean; type: any };
  const instances = new Map<string, Instance>();
  let instance: Instance;
  let cursor = 0;
  let dirty = false;
  let effects: (() => void)[] = [];
  let value: any;
  const family = { mode: 'pro', session: { user: { id: 'A' } } as any, reroutes: 0, refresh: async () => { family.reroutes++; } };
  const disk = new Map<string, string>();
  const writes: [string, string][] = [];
  const channels: { org: string; callback: () => void; removed: boolean }[] = [];
  const timers = new Map<number, () => any>();
  const intervals = new Map<number, () => any>();
  let timerId = 0;
  const io = {
    membership: async (_sb: unknown, id: string): Promise<any> => ({ orgId: id, staffId: id, status: 'active' }),
    load: async (_sb: unknown, m: any): Promise<any> => practice(m.orgId),
    push: async (..._args: any[]): Promise<any> => ({ errors: [], events: [] }),
    // The client's session (supabase.auth.getSession): this account's, unless a test makes the token refresh fail.
    getSession: async (): Promise<any> => ({ data: { session: family.session }, error: null }),
  };
  const same = (a: any[], b: any[]) => a?.length === b?.length && a.every((x, i) => Object.is(x, b[i]));
  const memo = (fn: () => any, deps: any[]) => {
    const i = cursor++;
    const old = instance.slots[i];
    if (!old || !same(old.deps, deps)) instance.slots[i] = { deps, value: fn() };
    return instance.slots[i].value;
  };
  const react = {
    createContext: () => ({ Provider: 'provider' }),
    useState: (initial: any) => {
      const owner = instance;
      const i = cursor++;
      owner.slots[i] ??= { value: typeof initial === 'function' ? initial() : initial };
      return [owner.slots[i].value, (next: any) => {
        if (!owner.mounted) return;
        owner.slots[i].value = typeof next === 'function' ? next(owner.slots[i].value) : next;
        dirty = true;
      }];
    },
    useRef: (initial: any) => { const i = cursor++; return instance.slots[i] ??= { current: initial }; },
    useMemo: memo,
    useCallback: (fn: any, deps: any[]) => memo(() => fn, deps),
    useEffect: (fn: () => any, deps: any[]) => {
      const owner = instance;
      const i = cursor++;
      const old = owner.slots[i];
      if (!old || !same(old.deps, deps)) {
        effects.push(() => { old?.cleanup?.(); owner.slots[i] = { deps, cleanup: fn() }; });
      }
    },
  };
  const jsx = (type: any, props: any, key: any) => ({ type, props, key });
  const { ProProvider } = loadModule('src/store/ProStore.tsx', {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx }, '@/i18n': { t: (s: string) => s },
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
    '@/lib/errors': { friendlyError: (s: string | null, fallback?: string) => s ?? fallback },
    '@react-native-async-storage/async-storage': {
      getItem: async (key: string) => disk.get(key) ?? null,
      setItem: async (key: string, text: string) => { disk.set(key, text); writes.push([key, text]); },
    },
    '@/data/proSeed': { seedPractice: () => practice('demo') }, '@/lib/id': { uid: () => 'id' },
    '@/lib/serverClock': serverClock, '@/lib/notify': { notifyFamily: () => {} }, '@/store/FamilyStore': { useFamily: () => family },
    '@/lib/supabase': { supabase: { removeChannel: (ch: any) => { ch.removed = true; return Promise.resolve(); }, auth: { getSession: async () => io.getSession() } } },
    '@/store/proSync': {
      findMyStaff: (...args: [unknown, string]) => io.membership(...args),
      loadPractice: (...args: [unknown, any]) => io.load(...args),
      pushProDiff: (...args: any[]) => io.push(...args),
      subscribePractice: (_sb: unknown, org: string, callback: () => void) => {
        const ch = { org, callback, removed: false }; channels.push(ch); return ch;
      },
    },
  }, {
    setTimeout: (fn: () => any) => { timers.set(++timerId, fn); return timerId; },
    clearTimeout: (id: number) => timers.delete(id),
    setInterval: (fn: () => any) => { intervals.set(++timerId, fn); return timerId; },
    clearInterval: (id: number) => intervals.delete(id),
  });
  const dispose = (item: Instance) => { item.mounted = false; item.slots.forEach((s) => s?.cleanup?.()); };
  function render() {
    do {
      dirty = false;
      const seen = new Set<string>();
      const walk = (node: any, parent: string) => {
        if (!node) return;
        if (node.type === 'provider') { value = node.props.value; return; }
        const path = `${parent}/${node.key ?? ''}`;
        seen.add(path);
        let item = instances.get(path);
        if (!item) {
          // Key replacement unmounts old descendants before committing the new effects.
          for (const [key, old] of instances) if (key.startsWith(parent + '/') && key !== path) { dispose(old); instances.delete(key); }
          item = { slots: [], mounted: true, type: node.type }; instances.set(path, item);
        }
        instance = item; cursor = 0;
        walk(node.type(node.props), path);
      };
      walk(jsx(ProProvider, { children: null }, 'root'), '');
      for (const [key, old] of instances) if (!seen.has(key)) { dispose(old); instances.delete(key); }
      const work = effects; effects = []; work.forEach((fn) => fn());
    } while (dirty);
  }
  async function flush() { for (let i = 0; i < 20; i++) { await Promise.resolve(); render(); } }
  return { family, io, disk, writes, channels, timers, intervals, render, flush, get value() { return value; },
    unmount: () => { instances.forEach(dispose); instances.clear(); } };
}

test('pro account switch never renders or persists the previous professional assistant', async () => {
  const h = storeHarness(); h.render(); await h.flush();
  assert.equal(h.value.pro.org.id, 'A');
  const later = deferred<any>(); h.io.load = () => later.promise;
  h.family.session = { user: { id: 'B' } }; h.render();
  assert.equal(h.value.pro, null);
  assert.equal(h.disk.has('familybridge:proLocal:B'), false);
  later.resolve(practice('B')); await h.flush();
  assert.equal(h.value.pro.org.id, 'B'); h.unmount();
});

test('a practice load resolving after sign-out cannot restore data or create a subscription', async () => {
  const h = storeHarness(); const later = deferred<any>(); h.io.load = () => later.promise;
  h.render(); await h.flush();
  h.family.mode = 'welcome'; h.family.session = null; h.render();
  later.resolve(practice('A')); await h.flush();
  assert.equal(h.value.pro, null);
  assert.equal(h.channels.filter((c) => !c.removed).length, 0); h.unmount();
});

test('leaving pro for demo removes the realtime channel and pending debounce', async () => {
  const h = storeHarness(); h.render(); await h.flush(); h.channels[0].callback();
  assert.equal(h.timers.size, 1);
  h.family.mode = 'proDemo'; h.render(); await h.flush();
  assert.equal(h.channels[0].removed, true);
  assert.equal(h.timers.size, 0); assert.equal(h.intervals.size, 0); h.unmount();
});

test('removed or pending membership clears the loaded practice and its subscription', async () => {
  for (const membership of [null, { orgId: 'A', staffId: 'A', status: 'pending' }]) {
    const h = storeHarness(); h.render(); await h.flush();
    h.io.membership = async () => membership;
    await h.value.refresh(); await h.flush();
    assert.equal(h.value.pro, null);
    assert.equal(h.channels[0].removed, true);
    // Third audit: the account is routed again instead of being stranded on pro screens.
    assert.equal(h.family.reroutes, 1); h.unmount();
  }
});

test('old queued writes do not start after the professional signs out', async () => {
  const h = storeHarness(); h.render(); await h.flush();
  const pending = deferred<any>(); let pushes = 0;
  h.io.push = async () => { pushes++; return pending.promise; };
  h.value.update((s: any) => ({ ...s, assistant: [] })); await h.flush();
  h.value.update((s: any) => ({ ...s, assistant: [{ text: 'second' }] }));
  h.family.mode = 'welcome'; h.family.session = null; h.render();
  pending.resolve({ errors: [], events: [] }); await h.flush();
  assert.equal(pushes, 1); h.unmount();
});

test('same-account token refresh does not reset the professional store or subscription', async () => {
  const h = storeHarness(); h.render(); await h.flush();
  h.family.session = { user: { id: 'A' }, access_token: 'refreshed' }; h.render(); await h.flush();
  assert.equal(h.channels.length, 1); assert.equal(h.value.pro.org.id, 'A'); h.unmount();
});

test('save failures remain visible after rollback refresh and the next save still works', async () => {
  const h = storeHarness(); h.render(); await h.flush();
  h.io.push = async () => ({ errors: ['permission denied'], events: [] });
  h.value.update((s: any) => ({ ...s, notes: [{ id: 'failed-note' }] })); await h.flush();
  assert.deepEqual(h.value.pro.notes, []);
  assert.equal(h.value.error, 'permission denied');
  h.io.push = async () => ({ errors: [], events: [] });
  h.value.update((s: any) => ({ ...s, notes: [{ id: 'saved-note' }] })); await h.flush();
  assert.equal(h.value.error, null);
  assert.equal(h.value.pro.notes[0].id, 'saved-note'); h.unmount();
});

test('an older refresh cannot restore practice access after a newer membership revocation', async () => {
  const h = storeHarness(); h.render(); await h.flush();
  const later = deferred<any>(); h.io.load = () => later.promise;
  const older = h.value.refresh(); await h.flush();
  h.io.membership = async () => null;
  await h.value.refresh(); await h.flush();
  later.resolve(practice('A')); await older; await h.flush();
  assert.equal(h.value.pro, null);
  assert.equal(h.channels.filter((c) => !c.removed).length, 0); h.unmount();
});

test('realtime refresh revalidates staff membership before publishing care data', async () => {
  const h = storeHarness(); h.render(); await h.flush();
  h.io.membership = async () => null;
  h.channels[0].callback();
  await [...h.timers.values()][0](); await h.flush();
  assert.equal(h.value.pro, null);
  assert.equal(h.channels[0].removed, true); h.unmount();
});

const pagedSync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/store/careMap': careMap });
function practiceLoader() {
  return loadModule('src/store/proSync.ts', {
    '@/store/careMap': careMap,
    '@/store/sync': { readAll: pagedSync.readAll, readAllIn: pagedSync.readAllIn, loadFamily: async () => ({ familyName: 'fixture' }), isFamilyUnavailable: () => false },
  }).loadPractice;
}
const membership = { orgId: 'o', staffId: 's', status: 'active' };
function queryClient(failure?: string, linked = false) {
  return { from: (table: string) => {
    let history = false;
    const query: any = new Proxy({}, { get: (_target, name) => {
      if (name === 'then') return (resolve: (x: any) => void) => resolve({
        data: failure === `${table}${history ? ':history' : ''}` ? null
          : table === 'organizations' ? { id: 'o', name: 'Practice', kind: 'therapist' }
          : table === 'family_links' && linked ? [{ id: 'l', family_id: 'f', org_id: 'o', status: 'active', created_at: '2026-09-01T00:00:00Z' }] : [],
        error: failure === `${table}${history ? ':history' : ''}` ? { message: `failed ${failure}` } : null,
      });
      return (..._args: any[]) => { if (name === 'neq') history = true; return query; };
    } });
    return query;
  } };
}

test('practice loader rejects partial base reads instead of publishing false empty care data', async () => {
  for (const table of ['org_staff', 'family_links', 'care_tasks', 'care_messages', 'care_sessions', 'pro_notes', 'access_log']) {
    await assert.rejects(practiceLoader()(queryClient(table), membership, 'u', { assistant: [] }), { message: `failed ${table}` }, table);
  }
});

test('practice loader rejects partial handoff/history reads', async () => {
  for (const table of ['care_handoffs', 'care_history_access', 'care_tasks:history', 'care_messages:history', 'care_sessions:history', 'pro_notes:history']) {
    await assert.rejects(practiceLoader()(queryClient(table, true), membership, 'u', { assistant: [] }), { message: `failed ${table}` }, table);
  }
});

test('legitimate empty practice reads remain valid', async () => {
  const result = await practiceLoader()(queryClient(), membership, 'u', { assistant: [] });
  assert.deepEqual(result.cases, []); assert.deepEqual(result.messages, []);
});

// Round 52: once the token expired and its refresh failed, supabase-js drops the session and reads go out as anon:
// findMyStaff finds no team. That must not clear the caseload or reroute the professional (to onboarding).
test('round 52: no team found while the session cannot be confirmed keeps the caseload and does not reroute', async () => {
  for (const got of [{ data: { session: null }, error: { name: 'AuthRetryableFetchError' } }, { data: { session: null }, error: null }, { data: { session: { user: { id: 'B' } } }, error: null }]) {
    const h = storeHarness(); h.render(); await h.flush();
    h.io.membership = async () => null;
    h.io.getSession = async () => got;
    await h.value.refresh().catch(() => {}); await h.flush();
    assert.equal(h.value.pro?.org.id, 'A', JSON.stringify(got));
    assert.equal(h.family.reroutes, 0);
    assert.equal(h.channels[0].removed, false);
    // The token is refreshed: the next read, with this account's session, finds the team again.
    h.io.membership = async (_sb: unknown, id: string) => ({ orgId: id, staffId: id, status: 'active' });
    h.io.getSession = async () => ({ data: { session: h.family.session }, error: null });
    await h.value.refresh(); await h.flush();
    assert.equal(h.value.pro?.org.id, 'A'); h.unmount();
  }
});

test('round 53: no team found by a read sent before the token was refreshed keeps the caseload', async () => {
  const fresh = { data: { session: { user: { id: 'A' }, access_token: 'b' } }, error: null };
  for (const before of [{ data: { session: null }, error: { name: 'AuthRetryableFetchError' } }]) {
    const h = storeHarness(); h.render(); await h.flush();
    h.io.membership = async () => null;
    const answers: any[] = [before, fresh];
    h.io.getSession = async () => answers.shift() ?? fresh;
    await h.value.refresh().catch(() => {}); await h.flush();
    assert.equal(h.value.pro?.org.id, 'A', JSON.stringify(before));
    assert.equal(h.family.reroutes, 0); h.unmount();
  }
  // The same token before and after: not on a team is trusted.
  const h = storeHarness(); h.render(); await h.flush();
  h.io.membership = async () => null;
  h.io.getSession = async () => fresh;
  await h.value.refresh(); await h.flush();
  assert.equal(h.value.pro, null);
  assert.equal(h.family.reroutes, 1); h.unmount();
});

test('round 54: a token refresh between the session reads reads the team once more, then trusts it (no loop)', async () => {
  const tok = (t: string) => ({ data: { session: { user: { id: 'A' }, access_token: t } }, error: null });
  // Refreshed once: the second read, with a stable token, is trusted.
  const h = storeHarness(); h.render(); await h.flush();
  let calls = 0;
  h.io.membership = async () => { calls++; return null; };
  const answers = [tok('a'), tok('b')];
  h.io.getSession = async () => answers.shift() ?? tok('b');
  await h.value.refresh(); await h.flush();
  assert.equal(calls, 2);
  assert.equal(h.value.pro, null);
  assert.equal(h.family.reroutes, 1); h.unmount();
  // A new token on every read: one retry, then a failed read that keeps the caseload.
  const g = storeHarness(); g.render(); await g.flush();
  let gc = 0;
  g.io.membership = async () => { gc++; return null; };
  let k = 0;
  g.io.getSession = async () => tok(`t${k++}`);
  await g.value.refresh().catch(() => {}); await g.flush();
  assert.equal(gc, 2);
  assert.equal(g.value.pro?.org.id, 'A');
  assert.equal(g.family.reroutes, 0); g.unmount();
});

test('round 61: a task refused because its member has left reads the family again, so the stale member goes away', async () => {
  const caseWith = (left: boolean) => ({ link: { id: 'l1', familyId: 'f1', orgId: 'A' }, family: { members: [{ id: 'sam', name: 'Sam', role: 'recovery', ...(left ? { left: true } : {}) }] } });
  let reads = 0;
  const h = storeHarness();
  h.io.load = async (_sb: unknown, m: any) => { reads++; return { ...practice(m.orgId), cases: [caseWith(reads > 1)] }; };
  h.render(); await h.flush();
  assert.equal(h.value.pro.cases[0].family.members[0].left, undefined);
  h.io.push = async () => ({ errors: ['that person has left this family'], events: [] });
  const outcome = await h.value.update((s: any) => ({ ...s, tasks: [{ id: 't1', familyId: 'f1', orgId: 'A', title: 'Call', assignedMemberId: 'sam' }] }));
  await h.flush();
  assert.equal(outcome, 'refused');
  assert.equal(reads, 2, 'the refusal reads the practice again');
  assert.equal(h.value.pro.cases[0].family.members[0].left, true, 'the read shows that they have left');
  assert.deepEqual(h.value.pro.tasks, [], 'the refused task is gone');
  assert.equal(h.value.error, 'that person has left this family');
  h.unmount();
});
