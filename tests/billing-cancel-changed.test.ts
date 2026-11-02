// The owner's in-app Cancel when the practice's Square billing just moved to a newer subscription: the function
// answers billing_changed and cancels nothing, so the screen reloads to show the plan as it is now.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule, tick } from './helpers/module';
import * as types from '../src/types';

function mount(cancel: () => Promise<unknown>, opts: { failReload?: boolean } = {}) {
  const slots: any[] = []; let at = 0; let effects: any[] = []; const prev: Record<number, any[]> = {};
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useCallback: (f: any, deps: any[]) => { const k = at++; const c = slots[k]; if (!c || deps.some((d, j) => d !== c.deps[j])) slots[k] = { f, deps }; return slots[k].f; },
    useEffect: (fn: any, deps?: any[]) => { effects.push({ k: at++, fn, deps }); },
  };
  const until = new Date(Date.now() + 20 * 864e5).toISOString();
  const statuses = [
    { plan: 'solo', planUntil: until, source: 'square', status: 'active', billingPeriod: 'monthly' },
    { plan: 'practice', planUntil: until, source: 'square', status: 'active', billingPeriod: 'monthly' },
  ];
  const reads: string[] = [];
  let refreshed = 0;
  const el = (type: any, props: any) => ({ type, props });
  const { default: Screen } = loadModule('app/pro/billing.tsx', {
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({}) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { ActivityIndicator: 'AI', Linking: {}, Platform: { OS: 'web' }, Text: 'T', View: 'V' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { dayKey: () => '', fmtDay: () => '' }, '@/lib/legal': { PRIVACY_URL: 'p', TERMS_URL: 't' },
    '@/lib/practiceBilling': { billingStatus: async () => { if (opts.failReload && reads.length) { reads.push('failed'); throw new Error('offline'); } const s = statuses[Math.min(reads.length, 1)]; reads.push(s.plan); return s; }, cancelRenewal: cancel, startCheckout: async () => ({ url: '' }) },
    '@/lib/purchases': { buyStoreProduct: async () => false, getPracticeProducts: async () => [], PRACTICE_PRODUCTS: [], purchasesAvailable: false },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro' }) },
    '@/components/pro/ProNotLoaded': { ProNotLoaded: 'ProNotLoaded' }, '@/store/ProStore': { usePro: () => ({ pro: { org: { id: 'o1' } }, me: { role: 'owner' }, refresh: async () => { refreshed++; } }) },
    '@/theme': { colors: {}, space: () => 0 },
    '@/types': types,
  });
  const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find(n.props?.children, pred); };
  const render = () => { at = 0; effects = []; const tree = Screen(); for (const e of effects) { const p = prev[e.k]; if (!e.deps || !p || e.deps.some((d: any, j: number) => d !== p[j])) { prev[e.k] = e.deps; e.fn(); } } return tree; };
  return { render, find, reads, refreshed: () => refreshed, shown: (s: string) => !!find(render(), (p) => p.children === s) };
}

test('Cancel answered billing_changed: the current plan is reloaded, the confirmation closes and it says so', async () => {
  const s = mount(async () => { throw new Error('billing_changed'); });
  s.render(); await tick();
  assert.ok(s.shown('plan.names.solo'));
  s.find(s.render(), (p) => p.title === 'billing.cancel').onPress();
  await s.find(s.render(), (p) => p.title === 'billing.cancelYes').onPress(); await tick();
  assert.deepEqual(s.reads, ['solo', 'practice'], 'billing is read again');
  assert.ok(s.shown('plan.names.practice'), 'the new plan is shown');
  assert.ok(s.shown('billing.changed'));
  assert.ok(!s.shown('billing.failed'));
  assert.equal(s.find(s.render(), (p) => p.title === 'billing.cancelYes'), null, 'Cancel has to be chosen again');
  assert.equal(s.refreshed(), 1);
});

test('any other failed Cancel still says it failed, without a reload', async () => {
  const s = mount(async () => { throw new Error('offline'); });
  s.render(); await tick();
  s.find(s.render(), (p) => p.title === 'billing.cancel').onPress();
  await s.find(s.render(), (p) => p.title === 'billing.cancelYes').onPress(); await tick();
  assert.ok(s.shown('billing.failed'));
  assert.deepEqual(s.reads, ['solo']);
});

test('billing.changed is in en and es, with no dashes', () => {
  for (const l of ['en', 'es']) {
    const v = JSON.parse(readFileSync(`src/locales/${l}/pro.json`, 'utf8')).billing.changed;
    assert.ok(typeof v === 'string' && v.length > 20, l);
    assert.doesNotMatch(v, /[—–-]/);
  }
});

test('billing_changed and then the reload fails: the old plan and its Cancel are not left on screen as the current one', async () => {
  const s = mount(async () => { throw new Error('billing_changed'); }, { failReload: true });
  s.render(); await tick();
  s.find(s.render(), (p) => p.title === 'billing.cancel').onPress();
  await s.find(s.render(), (p) => p.title === 'billing.cancelYes').onPress(); await tick();
  assert.deepEqual(s.reads, ['solo', 'failed']);
  assert.ok(!s.shown('plan.names.solo'), 'the old plan is not shown');
  assert.ok(s.shown('billing.loadFailed'), 'the card says the plan could not be loaded');
  assert.ok(s.find(s.render(), (p) => p.title === 'common:actions.tryAgain'), 'with Try again');
  assert.equal(s.find(s.render(), (p) => p.title === 'billing.cancel'), null, 'no Cancel row for a plan that is not known');
  assert.ok(!s.shown('billing.changed'), 'not "here is your current plan"');
  assert.ok(s.shown('billing.failed'));
});

test("a Cancel that went through and then a reload that fails: the card says it won't renew, with no Cancel row", async () => {
  const s = mount(async () => ({ ok: true }), { failReload: true });
  s.render(); await tick();
  assert.ok(s.shown('billing.status.active'));
  s.find(s.render(), (p) => p.title === 'billing.cancel').onPress();
  await s.find(s.render(), (p) => p.title === 'billing.cancelYes').onPress(); await tick();
  assert.deepEqual(s.reads, ['solo', 'failed']);
  assert.ok(s.shown('billing.cancelled'), 'the renewal-stopped message stays');
  assert.ok(s.shown('billing.status.canceling'), "won't renew");
  assert.ok(!s.shown('billing.status.active'));
  assert.ok(s.shown('plan.names.solo'), 'the plan read before, with its date');
  assert.equal(s.find(s.render(), (p) => p.title === 'billing.cancel'), null, 'no Stop renewal under "Renewal stopped"');
});
