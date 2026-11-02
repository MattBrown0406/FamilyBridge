// App Store 3.1.1: the iOS plan screen sells auto-renewing plans, so it offers Restore Purchases (a practice account
// can't reach /tools/subscription). After a purchase or a restore the plan is read until it shows, not once: a slow
// webhook must not leave "Free trial" and an enabled Subscribe on screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, tick } from './helpers/module';
import * as types from '../src/types';

const until = new Date(Date.now() + 20 * 864e5).toISOString();
const TRIAL = { plan: 'none', planUntil: null, source: null, status: null, billingPeriod: null, squareReady: false };
const SOLO = { plan: 'solo', planUntil: until, source: 'apple', status: 'active', billingPeriod: 'monthly', squareReady: false };
const product = { identifier: 'solo-monthly', priceString: '$99' };
const PRODUCTS = [{ id: 'solo-monthly', plan: 'solo', period: 'monthly' }];

function mount(o: { statuses?: any[]; restore?: () => Promise<boolean>; buy?: () => Promise<boolean>; available?: boolean } = {}) {
  const slots: any[] = []; let at = 0; let effects: any[] = []; const prev: Record<number, any[]> = {};
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useCallback: (f: any, deps: any[]) => { const k = at++; const c = slots[k]; if (!c || deps.some((d, j) => d !== c.deps[j])) slots[k] = { f, deps }; return slots[k].f; },
    useEffect: (fn: any, deps?: any[]) => { effects.push({ k: at++, fn, deps }); },
  };
  const statuses = o.statuses ?? [TRIAL];
  let reads = 0; let refreshed = 0;
  const el = (type: any, props: any) => ({ type, props });
  const billing = loadModule('src/lib/practiceBilling.ts', { '@/lib/supabase': { supabase: null } });
  const { default: Screen } = loadModule('app/pro/billing.tsx', {
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({}) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { ActivityIndicator: 'AI', Linking: {}, Platform: { OS: 'ios' }, Text: 'T', View: 'V' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { dayKey: () => '', fmtDay: () => '' }, '@/lib/legal': { PRIVACY_URL: 'p', TERMS_URL: 't' },
    // The real retry loop, without its wait between reads.
    '@/lib/practiceBilling': {
      billingStatus: async () => statuses[Math.min(reads++, statuses.length - 1)],
      cancelRenewal: async () => {}, startCheckout: async () => ({ url: '' }),
      settleAppStorePlan: (read: any, shows: any, opts: any) => billing.settleAppStorePlan(read, shows, { ...opts, waitMs: 0 }),
    },
    '@/lib/purchases': { buyStoreProduct: o.buy ?? (async () => true), getPracticeProducts: async () => [product], PRACTICE_PRODUCTS: PRODUCTS, purchasesAvailable: o.available ?? true, restorePracticePlan: o.restore ?? (async () => true) },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro' }) },
    '@/store/ProStore': { usePro: () => ({ pro: { org: { id: 'o1' } }, me: { role: 'owner' }, refresh: async () => { refreshed++; } }) },
    '@/theme': { colors: {}, space: () => 0 },
    '@/types': types,
  });
  const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find(n.props?.children, pred); };
  const render = () => { at = 0; effects = []; const tree = Screen(); for (const e of effects) { const p = prev[e.k]; if (!e.deps || !p || e.deps.some((d: any, j: number) => d !== p[j])) { prev[e.k] = e.deps; e.fn(); } } return tree; };
  const flush = async () => { for (let i = 0; i < 40; i++) { await tick(); await new Promise((r) => setTimeout(r, 0)); } };
  return { render, find, flush, reads: () => reads, refreshed: () => refreshed, button: (title: string) => find(render(), (p) => p.title === title), shown: (s: string) => !!find(render(), (p) => p.children === s) };
}

test('the iOS plan screen offers Restore Purchases under the plans', async () => {
  const s = mount();
  s.render(); await s.flush();
  assert.ok(s.button('subscription:restore'), 'the button is there');
  assert.ok(s.button('billing.subscribe'), 'next to the plans');
});

test('no RevenueCat key (nothing to restore with): no button', async () => {
  const s = mount({ available: false });
  s.render(); await s.flush();
  assert.equal(s.button('subscription:restore'), null);
});

test('restore: reads the plan until the webhook has brought it, then says it was restored', async () => {
  const s = mount({ statuses: [TRIAL, TRIAL, TRIAL, SOLO] });
  s.render(); await s.flush();
  const before = s.reads();
  await s.button('subscription:restore').onPress();
  assert.ok(s.reads() - before >= 2, 'more than one re-read');
  assert.ok(s.shown('subscription:restored'));
  assert.ok(s.shown('plan.names.solo'), 'the plan shows, not Free trial');
  assert.ok(s.refreshed() >= 1, 'the store reads the practice again');
});

test('restore with no subscription on this Apple ID says so and doesn\'t wait', async () => {
  const s = mount({ restore: async () => false });
  s.render(); await s.flush();
  const before = s.reads();
  await s.button('subscription:restore').onPress();
  assert.equal(s.reads(), before);
  assert.ok(s.shown('subscription:nothingToRestore'));
});

test('restore that fails, and one whose plan never arrives, each say so', async () => {
  let s = mount({ restore: async () => { throw new Error('store down'); } });
  s.render(); await s.flush();
  await s.button('subscription:restore').onPress();
  assert.ok(s.shown('billing.failed'));
  s = mount();
  s.render(); await s.flush();
  await s.button('subscription:restore').onPress();
  assert.ok(s.shown('billing.stillUpdating'));
});

test('purchase: retries until the plan shows and Subscribe stays disabled meanwhile', async () => {
  const s = mount({ statuses: [TRIAL, TRIAL, TRIAL, SOLO] });
  s.render(); await s.flush();
  const buying = s.button('billing.subscribe').onPress();
  assert.equal(s.button('common:actions.oneMoment').disabled, true, 'no second purchase while it settles');
  await buying;
  assert.ok(s.shown('plan.names.solo'));
  assert.ok(s.shown('billing.thanks'));
  assert.equal(s.button('billing.currentPlan').disabled, true);
});

test('purchase whose webhook is slower than the retries: says it is still updating, not a silent Free trial', async () => {
  const s = mount();
  s.render(); await s.flush();
  await s.button('billing.subscribe').onPress();
  assert.ok(s.shown('billing.stillUpdating'));
  assert.ok(s.shown('billing.trial'));
});

test('settleAppStorePlan: a read that fails counts as not yet; it gives up after its attempts; cancelling stops it', async () => {
  const billing = loadModule('src/lib/practiceBilling.ts', { '@/lib/supabase': { supabase: null } });
  let n = 0;
  const shown = await billing.settleAppStorePlan(async () => { if (n++ === 0) throw new Error('offline'); return SOLO; }, (x: any) => x.plan === 'solo', { waitMs: 0 });
  assert.equal(shown, true);
  assert.equal(n, 2);
  n = 0;
  assert.equal(await billing.settleAppStorePlan(async () => { n++; return TRIAL; }, () => false, { attempts: 3, waitMs: 0 }), false);
  assert.equal(n, 3);
  n = 0;
  assert.equal(await billing.settleAppStorePlan(async () => { n++; return TRIAL; }, () => false, { waitMs: 0, cancelled: () => n >= 1 }), false);
  assert.equal(n, 1);
});
