// After a purchase the Plus screen reads the family again until the family's own Plus shows. A sponsored family's
// premium is already true, so going by premium skipped the re-read and thanked them before the server had it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, tick } from './helpers/module';

const NOW = Date.parse('2026-11-01T15:05:00.000Z');
const PKG = { identifier: 'm', packageType: 'MONTHLY', product: { title: 'M', priceString: '$9', description: '' } };

function mount(state: any, refresh: () => Promise<void>, buy = async () => true) {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { at++; },
  };
  const el = (type: any, props: any) => ({ type, props });
  const { default: Plus } = loadModule('app/tools/subscription.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({}) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { ActivityIndicator: 'AI', Linking: {}, Platform: { OS: 'ios' }, Text: 'T', View: 'V' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { dayKey: () => '', fmtDay: () => '' }, '@/lib/legal': { PRIVACY_URL: '', TERMS_URL: '' },
    '@/lib/purchases': { buy, restore: async () => true, purchasesAvailable: true, getPackages: async () => [] },
    '@/lib/serverClock': { serverNowMs: () => NOW },
    '@/store/FamilyStore': { useFamily: () => ({ state, mode: 'synced', refresh }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const find = (n: any, pred: (x: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (pred(n)) return n; return find(n.props?.children, pred); };
  const render = () => { at = 0; return Plus(); };
  render();
  slots[0] = [PKG]; // the plans loaded
  return { render, find, shows: (k: string) => !!find(render(), (n) => n.props?.children === k) };
}

test('a sponsored family that buys Plus is read again until its own Plus shows, then thanked', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // The sponsorship ends in 5 days, so the plans are offered; premium is already true.
  const state: any = { premium: true, plan: { sponsorOrg: 'Harbor', sponsorUntil: '2026-11-06T00:00:00.000Z' } };
  let reads = 0;
  const s = mount(state, async () => {
    reads++;
    if (reads === 2) state.plan = { ...state.plan, ownUntil: '2026-12-01T15:05:00.000Z' }; // the purchase reached the server
    s.render();
  });
  const sub = s.find(s.render(), (n) => n.props?.title === 'subscribe');
  assert.ok(sub, 'Subscribe is offered while the sponsorship ends soon');
  const done = sub.props.onPress();
  await tick();
  assert.ok(s.shows('received'), 'not thanked before the family\'s own Plus shows');
  assert.equal(s.shows('thanks'), false);
  for (let i = 0; i < 10 && reads < 2; i++) { t.mock.timers.tick(3000); await tick(); }
  t.mock.timers.tick(3000);
  await done;
  assert.equal(reads, 2, 'read again until own Plus showed, then stopped');
  assert.ok(s.shows('thanks'));
});

test('a restore (or purchase) the server never shows stops saying "it can take a minute": after about half a minute it says what to do', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const state: any = { premium: false, plan: {} };
  let reads = 0;
  const s = mount(state, async () => { reads++; s.render(); });
  // The App Store has the purchase (restore answers true), and nothing is on file for it on the server.
  const restore = s.find(s.render(), (n) => n.props?.title === 'restore');
  const done = restore.props.onPress();
  await tick();
  assert.ok(s.shows('received'), 'first, it is on its way');
  assert.equal(s.shows('restoreNotYet'), false);
  for (let i = 0; i < 40 && !s.shows('restoreNotYet'); i++) { t.mock.timers.tick(3000); await tick(); }
  await done;
  assert.ok(s.shows('restoreNotYet'), 'then: restore again in a few minutes, or write to support');
  assert.equal(s.shows('received'), false, 'no longer "it can take a minute"');
  assert.equal(reads, 8, 'read again 8 times, 3 seconds apart, then stopped');

  // Restoring again starts over (on its way), and once the server has it the family is thanked.
  const again = s.find(s.render(), (n) => n.props?.title === 'restore').props.onPress();
  await tick();
  assert.ok(s.shows('received'));
  assert.equal(s.shows('restoreNotYet'), false);
  state.plan = { ownUntil: '2026-12-01T15:05:00.000Z' };
  s.render();
  for (let i = 0; i < 4; i++) { t.mock.timers.tick(3000); await tick(); }
  await again;
  assert.ok(s.shows('restored'));
  assert.equal(s.shows('restoreNotYet'), false);

  // The same after a purchase, in its own words.
  const fresh: any = { premium: false, plan: {} };
  const p = mount(fresh, async () => { p.render(); });
  const bought = p.find(p.render(), (n) => n.props?.title === 'subscribe').props.onPress();
  await tick();
  for (let i = 0; i < 40 && !p.shows('purchaseNotYet'); i++) { t.mock.timers.tick(3000); await tick(); }
  await bought;
  assert.ok(p.shows('purchaseNotYet'));
  assert.equal(p.shows('restoreNotYet'), false);
});

test('the not-yet words exist in English and Spanish and say where to write', () => {
  const { readFileSync } = require('node:fs') as typeof import('node:fs');
  for (const lang of ['en', 'es']) {
    const s = JSON.parse(readFileSync(`src/locales/${lang}/subscription.json`, 'utf8'));
    for (const k of ['restoreNotYet', 'purchaseNotYet']) assert.match(s[k], /familybridgeapp\.com\/support/, `${lang} ${k}`);
  }
});

test('only one purchase or restore can run while the store and family are syncing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let purchases = 0;
  let reads = 0;
  const state: any = { plan: {} };
  const screen = mount(state, async () => { reads++; }, async () => { purchases++; return true; });
  const button = (title: string) => screen.find(screen.render(), (n) => n.props?.title === title).props;
  const subscribe = button('subscribe').onPress;
  const restore = button('restore').onPress;
  const first = subscribe();
  void subscribe();
  void restore();
  await tick();
  assert.equal(purchases, 1);
  assert.equal(reads, 1);
  assert.equal(button('restore').disabled, true);
  void restore();
  await tick();
  assert.equal(reads, 1);
  state.plan.ownUntil = '2026-12-01T15:05:00.000Z';
  screen.render();
  t.mock.timers.tick(3000);
  await first;
  assert.ok(screen.shows('thanks'));
  assert.equal(button('restore').disabled, false);
});

test('store entitlement delayed behind the family plan still shows a confirmed purchase', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const state: any = { plan: {} };
  const screen = mount(state, async () => {
    state.plan.ownUntil = '2026-12-01T15:05:00.000Z';
    screen.render();
  }, async () => false);
  const purchase = screen.find(screen.render(), (n) => n.props?.title === 'subscribe').props.onPress();
  await tick();
  t.mock.timers.tick(3000);
  await purchase;
  assert.ok(screen.shows('thanks'));
  assert.equal(screen.shows('pending'), false);
});
