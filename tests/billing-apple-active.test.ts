// Web billing after an App Store subscription: once it's canceled (the server's appleActive is false) the owner can
// pay by card; while it's in force the screen still says the plan is billed through the App Store.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, tick } from './helpers/module';
import * as types from '../src/types';

function mount(status: any) {
  const slots: any[] = []; let at = 0; let effects: any[] = []; const prev: Record<number, any[]> = {};
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useCallback: (f: any, deps: any[]) => { const k = at++; const c = slots[k]; if (!c || deps.some((d, j) => d !== c.deps[j])) slots[k] = { f, deps }; return slots[k].f; },
    useEffect: (fn: any, deps?: any[]) => { effects.push({ k: at++, fn, deps }); },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
  };
  const el = (type: any, props: any) => ({ type, props });
  const { default: Screen } = loadModule('app/pro/billing.tsx', {
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({}) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { ActivityIndicator: 'AI', Linking: {}, Platform: { OS: 'web' }, Text: 'T', View: 'V' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { dayKey: () => '', fmtDay: () => '' }, '@/lib/legal': { PRIVACY_URL: 'p', TERMS_URL: 't' },
    '@/lib/practiceBilling': { billingStatus: async () => status, cancelRenewal: async () => {}, startCheckout: async () => ({ url: '' }) },
    '@/lib/purchases': { buyStoreProduct: async () => false, getPracticeProducts: async () => [], PRACTICE_PRODUCTS: [], purchasesAvailable: false },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro' }) },
    '@/components/pro/ProNotLoaded': { ProNotLoaded: 'ProNotLoaded' },
    '@/store/ProStore': { usePro: () => ({ pro: { org: { id: 'o1' } }, me: { role: 'owner' }, refresh: async () => {} }) },
    '@/theme': { colors: {}, space: () => 0 },
    '@/types': types,
  });
  const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find(n.props?.children, pred); };
  const render = () => { at = 0; effects = []; const tree = Screen(); for (const e of effects) { const p = prev[e.k]; if (!e.deps || !p || e.deps.some((d: any, j: number) => d !== p[j])) { prev[e.k] = e.deps; e.fn(); } } return tree; };
  return { render, find };
}
const until = new Date(Date.now() + 20 * 864e5).toISOString();
const row = (o: any) => ({ plan: 'solo', planUntil: until, billingPeriod: 'monthly', source: 'apple', squareReady: true, ...o });

async function view(status: any) {
  const s = mount(status);
  s.render(); await tick();
  const tree = s.render();
  return { appleWording: !!s.find(tree, (p) => p.children === 'billing.appleActive'), checkout: !!s.find(tree, (p) => p.title === 'billing.checkout') };
}

test('a canceled App Store subscription (appleActive false) shows the card checkout', async () => {
  assert.deepEqual(await view(row({ status: 'canceled', appleActive: false })), { appleWording: false, checkout: true });
});

test('an App Store subscription in force (appleActive true) still shows the App Store wording', async () => {
  assert.deepEqual(await view(row({ status: 'active', appleActive: true })), { appleWording: true, checkout: false });
  // The server's answer wins over the row's status.
  assert.deepEqual(await view(row({ status: 'canceled', appleActive: true })), { appleWording: true, checkout: false });
});

test('from an older function (no appleActive): an App Store row counts unless it is canceled', async () => {
  assert.deepEqual(await view(row({ status: 'active' })), { appleWording: true, checkout: false });
  assert.deepEqual(await view(row({ status: 'canceled' })), { appleWording: false, checkout: true });
});
