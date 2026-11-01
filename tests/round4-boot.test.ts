import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deferred, loadModule, tick } from './helpers/module';

// FamilyStore with boundary doubles (as in audit-family.test.ts), signed out, with a saved mode on the device.
function bootHarness(savedMode: string | null) {
  const slots: any[] = [];
  let cursor = 0;
  const effects: (() => any)[] = [];
  const sameDeps = (a: any[], b: any[]) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const memo = (fn: any, deps: any[]) => {
    const i = cursor++;
    if (!slots[i] || !sameDeps(slots[i].deps, deps)) slots[i] = { deps, value: fn() };
    return slots[i].value;
  };
  const demoRead = deferred<string | null>();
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
      if (!slots[i] || !sameDeps(slots[i].deps, deps)) effects.push(() => { slots[i]?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; });
    },
  };
  const seed = (): any => ({ familyId: undefined, currentMemberId: 'member-a', members: [], coach: [], medications: [], appointments: [], meetings: [], chat: [] });
  const sb = { rpc: async () => ({ data: false, error: null }), removeChannel: () => {}, auth: {
    getSession: async () => ({ data: { session: null } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  } };
  const module = loadModule('src/store/FamilyStore.tsx', {
    '@/i18n': { t: (s: string) => s },
    '@react-native-async-storage/async-storage': { getItem: async (key: string) => (key === 'familybridge:mode' ? savedMode : demoRead.promise), setItem: async () => {}, removeItem: async () => {} },
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
    react, 'react/jsx-runtime': { jsx: (_: any, props: any) => ({ props }) },
    '@/data/seed': { seedFamily: seed },
    '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/lib/notify': { notifyFamily() {} },
    '@/lib/pendingConnect': { clearPendingCodes: async () => {} },
    '@/lib/authErrors': { friendlyAuthError: (s: string) => s },
    '@/lib/errors': { friendlyError: (s: string | null, fallback?: string) => s ?? fallback, alreadySetUp: () => false },
    '@/lib/purchases': { configurePurchases: async () => {}, logOutPurchases: async () => {} },
    '@/lib/reminders': { clearReminders: async () => {}, retryReminderCleanup: async () => {} },
    '@/lib/push': { registerForPush: async () => {}, unregisterPush: async () => {} },
    '@/lib/recoveryDays': {},
    '@/lib/supabase': { supabase: sb }, '@/store/proSync': { findMyStaff: async () => null },
    '@/store/sync': { findMyFamily: async () => null, loadFamily: async () => seed(), pushDiff: async () => ({ errors: [], events: [] }), subscribeFamily: () => ({}) },
  });
  const modes: string[] = [];
  const render = () => {
    cursor = 0;
    const value = module.FamilyProvider({ children: null }).props.value;
    effects.splice(0).forEach((fn) => fn());
    if (modes.at(-1) !== value.mode) modes.push(value.mode);
    return value;
  };
  render();
  return { render, modes, demoRead };
}
// Let the boot's storage and session reads settle, rendering after each step like React would.
const settle = async (h: ReturnType<typeof bootHarness>) => { for (let i = 0; i < 6; i++) { await tick(); h.render(); } };

test('round 4: a saved demo stays on the splash until it is read back, never passing through the welcome screen', async () => {
  const h = bootHarness('demo');
  await settle(h);
  assert.equal(h.render().mode, 'loading');
  h.demoRead.resolve(null);
  await settle(h);
  assert.equal(h.render().mode, 'demo');
  assert.deepEqual(h.modes, ['loading', 'demo']);
});

test('round 4: a corrupt saved demo still leaves the splash for the welcome screen', async () => {
  const h = bootHarness('demo');
  await settle(h);
  h.demoRead.resolve('{not json');
  await settle(h);
  assert.equal(h.render().mode, 'signedOut');
});

for (const [saved, mode] of [[null, 'signedOut'], ['proDemo', 'proDemo'], ['adminDemo', 'adminDemo']] as const) {
  test(`round 4: cold start with saved mode ${saved} still opens ${mode}`, async () => {
    const h = bootHarness(saved);
    await settle(h);
    assert.equal(h.render().mode, mode);
  });
}
