// Signed in but offline: emergency help must still be one tap away, and Crisis & Safety must open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';
import * as dayKeys from '../src/lib/dayKeys';

const el = (type: any, props: any) => ({ type, props });
const find = (n: any, pred: (p: any) => boolean): any => {
  if (!n || typeof n !== 'object') return null;
  if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; }
  if (n.props && pred({ ...n.props, $type: n.type })) return n.props;
  return find(n.props?.children, pred);
};
const texts = (n: any): string[] => (typeof n === 'string' ? [n] : !n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(texts) : texts(n.props?.children));

test('offline: only the offline screen and Crisis & Safety stay open', () => {
  const { openWhileOffline } = loadModule('src/lib/offlineRoutes.ts', {});
  assert.equal(openWhileOffline(['offline']), true);
  assert.equal(openWhileOffline(['tools', 'crisis']), true);
  assert.equal(openWhileOffline(['tools', 'right-now']), false);
  assert.equal(openWhileOffline(['(tabs)']), false);
  assert.equal(openWhileOffline([]), false);
  // The Gate's offline branch goes by it (it used to send everything but /offline back to /offline).
  const gate = readFileSync('app/_layout.tsx', 'utf8');
  assert.match(gate, /if \(mode === 'offline'\) \{[\s\S]{0,200}if \(!openWhileOffline\(seg\)\) router\.replace\('\/offline'\);/);
});

test('offline screen: the 911 and 988 buttons and a way to Crisis & Safety', () => {
  const pushed: string[] = [];
  const slots: any[] = []; let at = 0;
  const react = { useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => (slots[k] = v)]; } };
  const { default: Offline } = loadModule('app/offline.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: { push: (to: string) => pushed.push(to) } }, react,
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { View: 'View' }, '@/components/safety/SafetyBits': { EmergencyButtons: 'EmergencyButtons' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/store/FamilyStore': { useFamily: () => ({ refresh: async () => {}, signOut: async () => {} }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const tree = Offline();
  assert.deepEqual(find(tree, (p) => p.$type === 'EmergencyButtons')?.lines, ['call911', 'call988']);
  find(tree, (p) => p.title === 'offline.crisisTools').onPress();
  assert.deepEqual(pushed, ['/tools/crisis']);
  assert.ok(find(tree, (p) => p.title === 'offline.retry'), 'Try again is still there');
});

test('Crisis & Safety offline: the reach card says it needs a connection, with no SOS session to start', () => {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { at++; },
  };
  const { CrisisReach } = loadModule('src/components/care/CrisisReach.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: { push: () => {} } }, react,
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { ActivityIndicator: 'AI', Platform: { OS: 'ios' }, StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': { dayKey: () => '2026-11-01', fmtDay: (d: string) => d },
    '@/lib/errors': { urgentSendFailure: () => 'x' }, '@/lib/id': { uid: () => 'id' },
    '@/lib/limits': { LIMITS: { message: 4000 }, limitTyped: (_a: string, b: string) => b, overLimit: () => false },
    '@/lib/purchases': { getCrisisPackage: async () => null }, '@/lib/useNow': { useNow: () => Date.now() },
    '@/components/care/HandoffReview': { HandoffReview: 'HR' }, '@/store/careMap': { isLinkLive: () => true, serverNowMs: (n = Date.now()) => n },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'offline' }) },
    '@/store/useCare': { useCare: () => ({ care: { links: [], orgs: [], staff: [], handoffs: [] }, crisisStatus: async () => ({}), startCrisis: async () => ({ started: true }), creditPending: () => false, creditArrived: () => {} }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  at = 0;
  const tree = CrisisReach();
  assert.ok(texts(tree).includes('sos.offline'));
  assert.equal(find(tree, (p) => p.title === 'sos.founderButton'), null, 'no (demo) SOS session offered offline');
});

test('offline wording exists in English and Spanish', () => {
  for (const lang of ['en', 'es']) {
    const auth = JSON.parse(readFileSync(`src/locales/${lang}/auth.json`, 'utf8'));
    const crisis = JSON.parse(readFileSync(`src/locales/${lang}/crisis.json`, 'utf8'));
    assert.ok(auth.offline.emergency && auth.offline.crisisTools, lang);
    assert.ok(crisis.sos.offline, lang);
  }
});

// The real seed (its own imports stubbed): the state a cold start shows.
const { DEMO_FAMILY_ID, seedFamily } = loadModule('src/data/seed.ts', {
  '@/lib/dates': dayKeys, '@/lib/id': { uid: () => Math.random().toString(36).slice(2) }, '@/data/demoLogo': { DEMO_LOGO: '' }, '@/lib/safety': { emptySafety: () => ({ naloxoneKits: [] }) },
});

test('Crisis & Safety offline: no demo family kits, and nothing that leads off the screen', () => {
  let ctx: any;
  const { default: Crisis } = loadModule('app/tools/crisis.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'S' }, router: { canGoBack: () => true, replace: () => {} }, useFocusEffect: () => {} }, react: { useCallback: (f: unknown) => f },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Platform: { OS: 'ios' }, Pressable: 'P', Text: 'Text', View: 'View', useWindowDimensions: () => ({ width: 390, height: 844 }) }, '@/components/callNumber': { callNumber: () => {} },
    '@/components/care/CrisisReach': { CrisisReach: 'CrisisReach' }, '@/components/ServiceOffers': { CoachingAfterSosOffer: 'CoachingAfterSosOffer' },
    '@/components/safety/SafetyBits': { NaloxoneWhere: 'NaloxoneWhere' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/data/seed': { DEMO_FAMILY_ID }, '@/store/FamilyStore': { useFamily: () => ctx }, '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const kits = () => find(Crisis(), (p) => p.$type === 'NaloxoneWhere');
  const offer = () => find(Crisis(), (p) => p.$type === 'CoachingAfterSosOffer');
  // A cold start behind the offline screen: still the demo family ("Kitchen drawer by the fridge" is not theirs).
  assert.equal(seedFamily().familyId, DEMO_FAMILY_ID);
  ctx = { mode: 'offline', state: seedFamily() };
  assert.equal(kits(), null, 'the demo family\'s kits are not shown as theirs');
  assert.equal(offer(), null);
  // Their family was read before the connection dropped: its kits show, without Manage (that screen isn't open offline).
  ctx = { mode: 'offline', state: { ...seedFamily(), familyId: 'fam-real' } };
  assert.equal(kits()?.showManage, false);
  assert.equal(offer(), null);
  // Online: as before.
  ctx = { mode: 'synced', state: { ...seedFamily(), familyId: 'fam-real' } };
  assert.ok(kits() && kits().showManage === undefined);
  assert.ok(offer());
});
