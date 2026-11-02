// Practice screens opened before the practice has loaded (or after its load failed) show a spinner or the load error,
// as the Caseload does, and not an empty inbox, a blank report, an empty AI thread or the unpaid billing state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadModule } from './helpers/module';

const source = (p: string) => (process.env.AUDIT_BASELINE ? execFileSync('git', ['show', `${process.env.AUDIT_BASELINE}:${p}`], { encoding: 'utf8' }) : readFileSync(p, 'utf8'));
const el = (type: any, props: any) => ({ type, props });
const find = (n: any, pred: (x: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (pred(n)) return n; return find(n.props?.children, pred); };

// Every import is a stub: hooks return the given values, anything else is a callable named stub.
function render(path: string, hooks: Record<string, any>, overrides: Record<string, any> = {}) {
  const specs = [...source(path).matchAll(/from '([^']+)'/g)].map((m) => m[1]);
  const stub = (name: string) => Object.assign(() => '', { toString: () => name });
  const react = { useState: (i: any) => [typeof i === 'function' ? i() : i, () => {}], useRef: (i: any) => ({ current: i }), useEffect: () => {}, useMemo: (f: any) => f(), useCallback: (f: any) => f };
  const deps: Record<string, any> = {};
  for (const s of specs) deps[s] = new Proxy({}, { get: (_o, k) => (typeof k === 'string' && k in hooks ? () => hooks[k] : stub(String(k))) });
  Object.assign(deps, {
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }) },
    'expo-router': { Stack: { Screen: 'StackScreen' }, router: { push: () => {}, setParams: () => {} }, useLocalSearchParams: () => ({}) },
    'react-native': new Proxy({ StyleSheet: { create: (x: any) => x }, Platform: { OS: 'ios', select: (o: any) => o.ios ?? o.default } }, { get: (o: any, k) => (k in o ? o[k] : String(k)) }),
    '@/components/pro/ProNotLoaded': { ProNotLoaded: 'ProNotLoaded' },
    '@/types': { BILLING_PERIODS: ['monthly', 'annual'], PERIOD_MONTHS: {}, PLAN_LIMITS: {}, PLAN_PRICES: {} },
    ...overrides,
  });
  const { default: Screen } = loadModule(path, deps);
  return Screen();
}

const notLoaded = { pro: null, me: null, loading: true, error: null, staffName: () => '', update: () => {}, refresh: async () => {} };
const screens: [string, Record<string, any>][] = [
  ['app/pro/(tabs)/inbox.tsx', { usePro: notLoaded, useCaseload: { rows: [] } }],
  ['app/pro/report.tsx', { usePro: notLoaded }],
  ['app/pro/billing.tsx', { usePro: notLoaded, useFamily: { mode: 'pro' } }],
  ['app/pro/(tabs)/assistant.tsx', { usePro: notLoaded, useCaseload: { rows: [] }, useFamily: { mode: 'pro' }, useAiConsent: { request: async () => true }, useHeaderHeight: 0 }],
];
for (const [path, hooks] of screens) {
  test(`${path} waits for the practice to load`, () => {
    const tree = render(path, hooks);
    assert.ok(find(tree, (n) => n.type === 'ProNotLoaded'), 'shows the loading / error state');
    assert.equal(find(tree, (n) => n.type === 'Empty' || n.type === 'Intro' || n.type === 'Chips'), null, 'no empty or unpaid content');
  });
}

test('ProNotLoaded: a spinner while loading, the load error otherwise', () => {
  let state: any = { loading: true, error: null };
  const { ProNotLoaded } = loadModule('src/components/pro/ProNotLoaded.tsx', {
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'expo-router': { Stack: { Screen: 'StackScreen' } }, 'react-native': { ActivityIndicator: 'AI' },
    react: { useState: (i: any) => [i, () => {}] },
    '@/components/ui': { Screen: 'Screen', Small: 'Small', Button: 'Button' }, '@/lib/errors': { friendlyError: (_m: any, f: string) => f }, '@/store/ProStore': { usePro: () => state }, '@/theme': { colors: {} },
  });
  assert.ok(find(ProNotLoaded({ title: 'X' }), (n) => n.type === 'AI'));
  assert.ok(find(ProNotLoaded({ title: 'X' }), (n) => n.type === 'StackScreen' && n.props.options.title === 'X'));
  state = { loading: false, error: 'Could not load' };
  const tree = ProNotLoaded({});
  assert.equal(find(tree, (n) => n.type === 'AI'), null);
  assert.ok(find(tree, (n) => n.type === 'Small' && n.props.children === 'Could not load'));
});

test('Practice tab: a first read that failed shows the error (no endless spinner), and Sign out stays', () => {
  const failed = { ...notLoaded, loading: false, error: 'Could not load the practice' };
  const tree = render('app/pro/(tabs)/practice.tsx', { usePro: failed, useCaseload: { rows: [] }, useFamily: { mode: 'pro', signOut: () => {} }, useBrand: null });
  const gate = find(tree, (n) => n.type === 'ProNotLoaded');
  assert.ok(gate, 'the loading / error state, which shows the error once loading is over');
  assert.ok(find(gate, (n) => n.props?.title === 'signOut'), 'Sign out under it');
  assert.equal(find(tree, (n) => n.type === 'ActivityIndicator'), null, 'no spinner of its own');
});

test('ProNotLoaded keeps what is given under it', () => {
  const { ProNotLoaded } = loadModule('src/components/pro/ProNotLoaded.tsx', {
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'expo-router': { Stack: { Screen: 'StackScreen' } }, 'react-native': { ActivityIndicator: 'AI' },
    react: { useState: (i: any) => [i, () => {}] },
    '@/components/ui': { Screen: 'Screen', Small: 'Small', Button: 'Button' }, '@/lib/errors': { friendlyError: (_m: any, f: string) => f }, '@/store/ProStore': { usePro: () => ({ loading: false, error: 'x', refresh: async () => {} }) }, '@/theme': { colors: {} },
  });
  assert.ok(find(ProNotLoaded({ children: { type: 'Out', props: {} } }), (n) => n.type === 'Out'));
});

// Round 83: a first read that failed offered no way to read again but leaving the screen.
test('ProNotLoaded: Retry once the read is over, reading again through refresh(), off while that read runs', async () => {
  const slots: any[] = []; let at = 0;
  const react = { useState: (i: any) => { const k = at++; if (!(k in slots)) slots[k] = i; return [slots[k], (v: any) => (slots[k] = v)]; } };
  let state: any = { loading: true, error: null };
  let reads = 0; let finish: () => void = () => {};
  const refresh = () => { reads++; return new Promise<void>((_ok, fail) => { finish = () => fail(new Error('still down')); }); };
  const { ProNotLoaded } = loadModule('src/components/pro/ProNotLoaded.tsx', {
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: (ns: string) => ({ t: (k: string) => `${ns}:${k}` }) },
    'expo-router': { Stack: { Screen: 'StackScreen' } }, 'react-native': { ActivityIndicator: 'AI' },
    '@/components/ui': { Screen: 'Screen', Small: 'Small', Button: 'Button' }, '@/lib/errors': { friendlyError: (_m: any, f: string) => f }, '@/store/ProStore': { usePro: () => state }, '@/theme': { colors: {} },
  });
  const draw = () => { at = 0; return ProNotLoaded({}); };
  const button = () => find(draw(), (n) => n.type === 'Button');
  assert.equal(button(), null, 'no Retry under the spinner of a read still running');
  state = { loading: false, error: 'Could not load', refresh };
  const b = button();
  assert.ok(b, 'Retry under the error');
  assert.equal(b.props.title, 'pro:retry');
  assert.ok(!b.props.disabled);
  b.props.onPress();
  assert.equal(reads, 1, 'reads the practice again');
  const busy = button();
  assert.ok(busy.props.disabled, 'off while its read runs');
  assert.equal(busy.props.title, 'pro:retrying');
  busy.props.onPress();
  assert.equal(reads, 1, 'a second tap reads nothing more');
  finish();
  await new Promise((r) => setImmediate(r));
  assert.ok(!button().props.disabled, 'on again once that read failed (no unhandled rejection)');
  assert.ok(find(draw(), (n) => n.type === 'Small' && n.props.children === 'pro:loadFailed'), 'the failed read shows its error');
  const keys: Record<string, [string, string]> = { en: ['Retry', 'Retrying…'], es: ['Reintentar', 'Reintentando…'] };
  for (const l of ['en', 'es']) {
    const pro = JSON.parse(readFileSync(`src/locales/${l}/pro.json`, 'utf8'));
    assert.deepEqual([pro.retry, pro.retrying], keys[l]);
  }
});

test('Caseload: a practice not yet read shows ProNotLoaded (with its Retry), not error text alone', () => {
  const failed = { ...notLoaded, loading: false, error: 'Could not load the practice' };
  const tree = render('app/pro/(tabs)/index.tsx', { usePro: failed, useCaseload: { rows: [], counts: {}, awaiting: 0, overdue: 0 } });
  assert.ok(find(tree, (n) => n.type === 'ProNotLoaded'), 'the shared loading / error state');
});
