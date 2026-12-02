// The real ProStore under hand-rendered hooks: state updates made in one synchronous run land in one render (as React
// batches them), and effects run after each render. An optional view is rendered after the store on every render,
// with props read from the store's current value, so a screen sees exactly the batches the store commits.
import * as careMap from '../../src/store/careMap';
import * as serverClock from '../../src/lib/serverClock';
import { loadModule } from './module';

// How a read picks its families is the real thing; the reads themselves are the harness's.
const proSync = loadModule('src/store/proSync.ts', { '@/store/careMap': careMap, '@/store/sync': {} });

type Instance = { slots: any[] };
export function proStoreHarness() {
  let instance: Instance = { slots: [] };
  const store: Instance = { slots: [] };
  const view: Instance = { slots: [] };
  let cursor = 0;
  let dirty = false;
  let effects: (() => void)[] = [];
  let value: any;
  let viewOut: any = null;
  let viewFn: ((value: any) => any) | null = null;
  const family = { mode: 'pro', session: { user: { id: 'A' } } as any, refresh: async () => {} };
  const timers = new Map<number, () => any>();
  let timerId = 0;
  const io = {
    load: async (_sb: unknown, m: any, _u: string, _local: any, _opts: any): Promise<any> => null,
    loadFamily: async (_sb: unknown, _familyId: string, _u: string, _opts?: { licensed?: boolean }): Promise<any> => null,
    onChange: null as ((familyId?: string) => void) | null,
    push: async (..._args: any[]): Promise<any> => ({ errors: [], events: [] }),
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
      if (!old || !same(old.deps, deps)) effects.push(() => { old?.cleanup?.(); owner.slots[i] = { deps, cleanup: fn() }; });
    },
  };
  const jsx = (type: any, props: any, key: any) => ({ type, props, key });
  const { ProProvider } = loadModule('src/store/ProStore.tsx', {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
    '@/lib/errors': { friendlyError: (s: string | null, fallback?: string) => s ?? fallback },
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
    '@/data/proSeed': { seedPractice: () => null }, '@/lib/id': { uid: () => 'id' },
    '@/lib/serverClock': serverClock, '@/lib/notify': { notifyFamily: () => {} }, '@/store/FamilyStore': { useFamily: () => family },
    '@/lib/supabase': { supabase: { removeChannel: () => Promise.resolve(), auth: { getSession: async () => ({ data: { session: family.session }, error: null }) } } },
    '@/store/proSync': {
      findMyStaff: async () => ({ orgId: 'o1', staffId: 's1', status: 'active' }),
      loadPractice: (...a: [unknown, any, string, any, any]) => io.load(...a),
      loadProFamily: (...a: [unknown, string, string, { licensed?: boolean }?]) => io.loadFamily(...a),
      pushProDiff: (...a: any[]) => io.push(...a),
      familiesToRead: proSync.familiesToRead, pollBatch: proSync.pollBatch,
      subscribePractice: (_sb: unknown, _org: string, change: (familyId?: string) => void) => { io.onChange = change; return {}; },
    },
  }, {
    setTimeout: (fn: () => any) => { timers.set(++timerId, fn); return timerId; },
    clearTimeout: (id: number) => timers.delete(id),
    setInterval: () => 0, clearInterval: () => {},
  });
  function render() {
    do {
      dirty = false;
      instance = store; cursor = 0;
      const node = ProProvider({ children: null });
      // ProProvider keys a ScopedProProvider: render it in the same slots (one account throughout).
      instance = store; cursor = 0;
      const inner = node.type(node.props);
      value = inner.props.value;
      if (viewFn && value?.pro) { instance = view; cursor = 0; viewOut = viewFn(value); }
      const work = effects; effects = []; work.forEach((fn) => fn());
    } while (dirty);
  }
  async function flush() { for (let i = 0; i < 30; i++) { await Promise.resolve(); render(); } }
  return {
    io, timers, render, flush, react, jsx,
    get value() { return value; },
    get view() { return viewOut; },
    mountView: (fn: (value: any) => any) => { viewFn = fn; render(); },
  };
}
