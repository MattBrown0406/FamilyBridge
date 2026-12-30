// A crisis screen never dead-ends: on an iPhone, an SOS package that can't load says so honestly with a Try again, and
// names 911 and 988; "buy it in the iPhone app" is for the web only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';
import { miniReact, nodes, texts } from './helpers/miniReact';
import * as careMap from '../src/store/careMap';

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

function reach(os: string, packages: (() => any)[], buy: () => Promise<string> = async () => 'cancelled') {
  const m = miniReact();
  let calls = 0;
  let credits = 0;
  let starts = 0;
  const care = { links: [], orgs: [], staff: [], tasks: [], messages: [], sessions: [], access: [], handoffs: [] };
  // As in the store, stable between renders (the screen's load effect depends on it).
  const crisisStatus = async () => ({ configured: true, requiresPlus: false, premium: true, includedRemaining: 0, credits });
  const { CrisisReach } = loadModule('src/components/care/CrisisReach.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: { push: () => {} } }, react: m.react, 'react/jsx-runtime': { jsx: m.jsx, jsxs: m.jsx, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { ActivityIndicator: 'AI', Platform: { OS: os }, StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': { dayKey: () => '', fmtDay: () => '' }, '@/lib/errors': { urgentSendFailure: () => '' }, '@/lib/id': { uid: () => 'id' },
    '@/lib/limits': { LIMITS: { message: 4000 }, limitTyped: (_a: string, b: string) => b, overLimit: () => false },
    '@/lib/purchases': { getCrisisPackage: async () => packages[Math.min(calls++, packages.length - 1)]() }, '@/lib/useNow': { useNow: () => Date.now() },
    '@/components/care/HandoffReview': { HandoffReview: 'HR' }, '@/store/careMap': careMap, '@/store/FamilyStore': { useFamily: () => ({ mode: 'synced' }) },
    '@/store/useCare': { useCare: () => ({ care, crisisStatus, sendUrgent: async () => true, startCrisis: async () => { starts++; return { started: true }; }, buyExtraSession: buy, creditPending: () => false, creditArrived: () => {}, whenCreditKnown: async () => {} }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const view = () => m.render(() => CrisisReach());
  return { view, grant: () => { credits++; }, starts: () => starts, calls: () => calls, says: (s: string) => texts(view()).includes(s), button: (title: string) => nodes(view()).find((n) => n.props?.title === title) };
}

test('Android SOS cannot offer an extra purchase even if the SDK has a price', async () => {
  const r = reach('android', [() => ({ product: { priceString: 'fixture' } })]);
  r.view(); await flush();
  assert.ok(r.says('sos.androidUnavailable'));
  assert.equal(r.calls(), 0);
  assert.ok(!r.button('sos.buyButton'));
  assert.ok(!r.says('sos.buyFine'));
  assert.ok(!r.says('sos.purchasePending'));
  r.grant();
  r.button('sos.androidRefresh').props.onPress(); await flush();
  assert.equal(r.calls(), 0);
  assert.ok(r.says('sos.usesCredit'));
  assert.equal(r.starts(), 0, 'a credit is not consent to open a session');
  const start = r.button('sos.founderButton').props.onPress;
  await Promise.all([start(), start()]);
  assert.equal(r.starts(), 1);
  assert.equal(r.calls(), 0);
});

test('iPhone: the package didn\'t load: an honest message and Try again, which loads it', async () => {
  const r = reach('ios', [() => null, () => ({ product: { priceString: '$399' } })]);
  r.view(); await flush();
  assert.ok(r.says('sos.packageFailed'));
  assert.ok(!r.says('sos.purchaseUnavailable'), 'not "buy it in the iPhone app" while on the iPhone');
  const retry = r.button('common:actions.tryAgain');
  assert.ok(retry);
  retry.props.onPress();
  assert.ok(!r.says('sos.packageFailed'), 'loading');
  await flush();
  assert.equal(r.calls(), 2);
  assert.ok(r.button('sos.buyButton'), 'the buy button is back');
  assert.ok(r.says('sos.founderFine'), 'the call-911 line stays');
});

test('iPhone: a load that throws, and a retry that fails again, keep the message and the retry', async () => {
  const r = reach('ios', [() => { throw new Error('store down'); }]);
  r.view(); await flush();
  assert.ok(r.says('sos.packageFailed'));
  r.button('common:actions.tryAgain').props.onPress();
  await flush();
  assert.ok(r.says('sos.packageFailed'));
  assert.ok(r.button('common:actions.tryAgain'));
});

test('iPhone: the package vanishing at the moment of buying gives the same honest message', async () => {
  const r = reach('ios', [() => ({ product: { priceString: '$399' } })], async () => 'unavailable');
  r.view(); await flush();
  await r.button('sos.buyButton').props.onPress();
  assert.ok(r.says('sos.packageFailed'));
});

test('web: no store here, so it still points to the iPhone app and offers no retry', async () => {
  const r = reach('web', [() => null]);
  r.view(); await flush();
  assert.ok(r.says('sos.purchaseUnavailable'));
  assert.equal(r.button('common:actions.tryAgain'), undefined);
});

test('the copy names 911 and 988 in both languages, and the screen\'s call buttons are above this card', () => {
  for (const l of ['en', 'es']) {
    const body = JSON.parse(readFileSync(`src/locales/${l}/crisis.json`, 'utf8')).sos.packageFailed;
    assert.match(body, /911/);
    assert.match(body, /988/);
  }
  const screen = readFileSync('app/tools/crisis.tsx', 'utf8');
  const phoneLines = screen.indexOf('LINES.map');
  assert.ok(phoneLines >= 0 && phoneLines < screen.indexOf('<CrisisReach '));
  assert.match(screen, /tel:911/);
  assert.match(screen, /tel:988/);
});
