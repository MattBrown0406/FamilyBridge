// The Plus screen tells "the store couldn't be reached" (Try again) apart from "no plans on offer" (coming soon).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deferred, loadModule, tick } from './helpers/module';

const purchases = (getOfferings: () => Promise<any>) => {
  process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY = 'test-key';
  return loadModule('src/lib/purchases.ts', {
    'react-native': { Platform: { select: (o: any) => o.ios } },
    'react-native-purchases': { getOfferings, PRODUCT_CATEGORY: {} },
  });
};

test('getPackages: null when the store fails, [] only for an offering that is really empty', async () => {
  assert.equal(await purchases(async () => { throw new Error('network'); }).getPackages(), null);
  assert.deepEqual(await purchases(async () => ({ all: { family: { availablePackages: [] } }, current: null })).getPackages(), []);
  const pkg = { identifier: 'm', product: { identifier: 'family_monthly', productCategory: 'SUBSCRIPTION' } };
  assert.deepEqual(await purchases(async () => ({ all: { family: { availablePackages: [pkg] } } })).getPackages(), [pkg]);
});

test('Family Plus keeps legacy subscription packages and excludes SOS and practice purchases', async () => {
  const family = { product: { identifier: 'family_monthly', productCategory: 'SUBSCRIPTION' } };
  const solo = { product: { identifier: 'com.familybridgeapp.app.provider_monthly_v2', productCategory: 'SUBSCRIPTION' } };
  const sos = { product: { identifier: 'extra', productCategory: 'NON_SUBSCRIPTION' } };
  const current = { identifier: 'default', availablePackages: [family, solo, sos] };
  const store = purchases(async () => ({ all: {}, current }));
  assert.deepEqual(await store.getPackages(), [family]);
  current.identifier = store.CRISIS_OFFERING;
  assert.deepEqual(await store.getPackages(), []);
});

test('Plus screen: loading, failed with Try again, then empty shows coming soon', async () => {
  const slots: any[] = []; let at = 0; const effects: any[] = [];
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: (fn: any, deps: any[]) => { const k = at++; const prev = slots[k]; if (!prev || deps.some((d, i) => d !== prev[i])) { slots[k] = deps; effects.push(fn); } },
  };
  const answers = [deferred<any>(), deferred<any>()]; let calls = 0;
  const el = (type: any, props: any) => ({ type, props });
  const { default: Plus } = loadModule('app/tools/subscription.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({}) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { ActivityIndicator: 'AI', Linking: {}, Platform: { OS: 'ios' }, Text: 'T', View: 'V' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { dayKey: () => '', fmtDay: () => '' }, '@/lib/legal': { PRIVACY_URL: '', TERMS_URL: '' },
    '@/lib/purchases': { buy: async () => true, restore: async () => true, purchasesAvailable: true, getPackages: () => answers[calls++].promise }, '@/lib/serverClock': { serverNowMs: (n = Date.now()) => n },
    '@/store/FamilyStore': { useFamily: () => ({ state: {}, mode: 'synced', refresh: async () => {} }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const find = (n: any, pred: (x: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (pred(n)) return n; return find(n.props?.children, pred); };
  const render = () => { at = 0; const tree = Plus(); while (effects.length) effects.shift()(); return tree; };
  const text = (k: string) => (n: any) => n.props?.children === k;
  render();
  assert.ok(find(render(), (n) => n.type === 'AI'), 'loading');
  answers[0].resolve(null); await tick();
  let tree = render();
  assert.ok(find(tree, text('loadFailed')), 'a failed load says so');
  assert.equal(find(tree, text('comingSoon')), null, 'not "coming soon"');
  find(tree, (n) => n.props?.title === 'common:actions.tryAgain').props.onPress();
  assert.equal(calls, 2, 'Try again loads the plans again');
  assert.ok(find(render(), (n) => n.type === 'AI'), 'loading again');
  answers[1].resolve([]); await tick();
  tree = render();
  assert.ok(find(tree, text('comingSoon')), 'a store with no plans says coming soon');
  assert.equal(find(tree, text('loadFailed')), null);
});
