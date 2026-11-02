// Invite, staff and connect codes typed with spaces or dashes ("ab12 cd34", "AB12-CD34") are cleaned the way invite and
// connect links clean them (upper-case, only A-Z0-9) before they are counted or sent, instead of being refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const clean = (c: string) => c.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

test('links: cleanCode is exported and drops spaces and dashes', () => {
  const { cleanCode } = loadModule('src/lib/links.ts', {});
  assert.equal(typeof cleanCode, 'function');
  assert.equal(cleanCode(' ab12 cd34 '), 'AB12CD34');
  assert.equal(cleanCode('AB12-CD34'), 'AB12CD34');
});

test('useCare: previewOrg and connect send the cleaned code', async () => {
  const sent: { fn: string; code: string }[] = [];
  const rpc = async (fn: string, args: any) => { sent.push({ fn, code: args.p_code }); return { data: [{ id: 'o1', name: 'Alpha', kind: 'therapist' }], error: null }; };
  const care = loadModule('src/store/useCare.ts', {
    react: { useCallback: (f: any) => f },
    '@/i18n': { __esModule: true, default: { t: (s: string) => s } },
    '@/lib/errors': { friendlyError: (m: string) => m },
    '@/lib/id': { uid: () => 'id' },
    '@/lib/scores': { canManageFamily: () => true },
    '@/lib/supabase': { supabase: { rpc } },
    '@/store/careMap': { DEFAULT_SCOPES: {}, isLinkLive: () => true, messageTo: () => null, serverNowMs: () => Date.now() },
    '@/lib/purchases': { buyCrisisSession: async () => false, getCrisisPackage: async () => null },
    '@/store/FamilyStore': { useFamily: () => ({ state: { familyId: 'f1', members: [] }, me: { id: 'm1' }, mode: 'synced', update: () => {}, refresh: async () => {}, poll: async () => {} }) },
  }).useCare();
  await care.previewOrg('ab12 cd34');
  await care.connect('AB12-CD34', {}, { id: 'o1', name: 'Alpha', kind: 'therapist' });
  assert.deepEqual(sent, [{ fn: 'preview_org', code: 'AB12CD34' }, { fn: 'connect_org', code: 'AB12CD34' }]);
});

function onboarding(calls: string[], saved: string[] = []) {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useEffect: () => { at++; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
  };
  const el = (type: any, props: any) => ({ type, props });
  const { default: Onboarding } = loadModule('app/onboarding.tsx', { 'react-native-keyboard-controller': { KeyboardAwareScrollView: 'KASV' },
    '@expo/vector-icons': { Ionicons: 'I' }, '@/components/AccountSection': { AccountSection: 'AS' }, react,
    'react-native': { ScrollView: 'SV', StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' },
    'react-native-safe-area-context': { SafeAreaView: 'SA' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { addDays: (d: Date) => d, dayKey: () => '2026-11-01' },
    '@/lib/links': loadModule('src/lib/links.ts', {}),
    '@/lib/pendingConnect': { clearPendingConnect: async () => { saved.push('cleared'); }, clearPendingInvite: async () => {}, markFreshFamily: async () => {}, readPendingConnect: async () => null, readPendingInvite: async () => null, savePendingConnect: async (c: string) => { saved.push(c); }, tagPendingConnect: async () => {} },
    '@/lib/onboardingForm': { asksStage: () => true, createReady: () => true, MAX_DAYS: 36500, parseDays: () => undefined, stageFor: () => null },
    '@/store/FamilyStore': { useFamily: () => ({ syncError: null, createFamily: async () => null, createOrg: async () => null,
      joinFamily: async (c: string) => { calls.push(`family:${c}`); return 'stop'; }, joinOrg: async (c: string) => { calls.push(`org:${c}`); return 'stop'; } }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 }, '@/types': { FAMILY_FOCUSES: [], FAMILY_STAGES: [] },
    '@/components/ChoicePressable': { ChoicePressable: 'CP' },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; return all(Onboarding()); };
  return { render, find: (pred: (p: any) => boolean) => render().find((n) => n.props && pred(n.props))?.props };
}

test('onboarding: an invite code typed with a space joins with the cleaned code', async () => {
  const calls: string[] = [];
  const o = onboarding(calls);
  o.render().filter((n) => n.type === 'CP')[1].props.onPress(); // Join my family
  o.find((p) => p.label === 'onboarding.inviteCode').onChangeText('ab12 cd34');
  o.find((p) => p.label === 'onboarding.firstName').onChangeText('Ana');
  assert.equal(o.find((p) => p.label === 'onboarding.inviteCode').value, 'AB12CD34');
  const join = o.find((p) => p.title === 'onboarding.joinSubmit');
  assert.equal(join.disabled, false);
  await join.onPress();
  assert.deepEqual(calls, ['family:AB12CD34']);
});

test('onboarding: dashes alone don\'t count toward a staff code\'s length', () => {
  const o = onboarding([]);
  const pro = o.render().filter((n) => n.type === 'CP');
  // The staff path is offered after the family paths; pick it by its key.
  const staff = pro.find((n) => JSON.stringify(n.props).includes('staff')) ?? pro[pro.length - 1];
  staff.props.onPress();
  const field = o.find((p) => p.label === 'pro:onboarding.staffCode');
  assert.ok(field, 'the staff code field shows');
  field.onChangeText('ab-12--');
  assert.equal(o.find((p) => p.label === 'pro:onboarding.staffCode').value, 'AB12');
  o.find((p) => p.label === 'onboarding.firstName')?.onChangeText('Ana');
  assert.equal(o.find((p) => p.title === 'pro:onboarding.joinPractice').disabled, true, 'four letters are not a code yet');
});

test('Our Professionals: a connect code typed with a dash is looked up cleaned', async () => {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { at++; },
  };
  const looked: string[] = [];
  const care = { links: [], orgs: [], staff: [], sessions: [], tasks: [], messages: [], handoffs: [] };
  const el = (type: any, props: any) => ({ type, props });
  const { default: Screen } = loadModule('app/tools/professionals.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' },
    '@/store/careMap': { hasCareJourney: () => false, isLinkLive: () => true },
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({}) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Pressable: 'P', View: 'V' },
    '@/components/care/CareJourney': { CareJourney: 'CJ' }, '@/components/care/HandoffReview': { HandoffReview: 'HR' }, '@/components/care/ScopeToggles': { ScopeToggles: 'ST' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { fmtWhen: () => '' }, '@/lib/handoffs': { familyPendingHandoffs: () => [] },
    '@/lib/links': { cleanCode: clean },
    '@/lib/pendingConnect': { clearPendingConnect: async () => {}, readPendingConnect: async () => null },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'synced' }) },
    '@/store/useCare': { useCare: () => ({ care, careKnown: true, canDecide: true, defaultScopes: {}, previewOrg: async (c: string) => { looked.push(c); return { org: null, error: null }; }, connect: async () => null }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const find = (pred: (p: any) => boolean) => { at = 0; return all(Screen()).find((n) => n.props && pred(n.props))?.props; };
  find((p) => p.placeholder === 'connect.placeholder').onChangeText('ab12-cd34');
  assert.equal(find((p) => p.placeholder === 'connect.placeholder').value, 'AB12CD34');
  await find((p) => p.title === 'connect.lookUp').onPress();
  assert.deepEqual(looked, ['AB12CD34']);
});

test('links: a pasted invite or connect link cleans to its code', () => {
  const { cleanCode, codeFromPath } = loadModule('src/lib/links.ts', {});
  assert.equal(cleanCode('https://familybridge-app.vercel.app/join/AB12CD34'), 'AB12CD34');
  assert.equal(cleanCode(' https://familybridge-app.vercel.app/connect/ab12-cd34?utm_source=qr#top '), 'AB12CD34');
  assert.equal(cleanCode('familybridge://join/AB12CD34/'), 'AB12CD34');
  assert.equal(cleanCode('/connect/XYZ789'), 'XYZ789');
  assert.equal(cleanCode('https://x.example/join/OLD111 then https://x.example/join/NEW222'), 'NEW222', 'the last link wins');
  assert.equal(cleanCode('ab12 cd34'), 'AB12CD34', 'a typed code is unchanged');
  assert.equal(codeFromPath('AB12CD34'), 'AB12CD34');
});

test('onboarding: a connect link pasted into the provider code field keeps only its code', () => {
  const o = onboarding([]);
  o.render().filter((n) => n.type === 'CP')[0].props.onPress(); // Start a family
  o.find((p) => p.label === 'onboarding.providerCode').onChangeText('https://familybridge-app.vercel.app/connect/ab12cd34');
  assert.equal(o.find((p) => p.label === 'onboarding.providerCode').value, 'AB12CD34');
});

test('savePendingConnect: a pasted connect link is saved as its code', async () => {
  const store = new Map<string, string>();
  const AsyncStorage = { getItem: async (k: string) => store.get(k) ?? null, setItem: async (k: string, v: string) => { store.set(k, v); }, removeItem: async (k: string) => { store.delete(k); } };
  const pc = loadModule('src/lib/pendingConnect.ts', { '@react-native-async-storage/async-storage': { __esModule: true, default: AsyncStorage }, '@/lib/links': loadModule('src/lib/links.ts', {}) });
  await pc.savePendingConnect('HTTPS://FAMILYBRIDGE-APP.VERCEL.APP/CONNECT/AB12CD34');
  assert.equal(await pc.readPendingConnect(), 'AB12CD34');
  await pc.savePendingConnect('ab12-cd99');
  assert.equal(await pc.readPendingConnect(), 'AB12CD99', 'a typed code is cleaned as before');
});

test('round 83: a provider code cut down below six characters is forgotten (not left as the old one) and says so', async () => {
  const saved: string[] = [];
  const o = onboarding([], saved);
  o.render().filter((n) => n.type === 'CP')[0].props.onPress(); // Start a family
  o.find((p) => p.label === 'onboarding.firstName')?.onChangeText('Ana');
  o.find((p) => p.label === 'onboarding.providerCode').onChangeText('AB12');
  assert.ok(o.render().some((n) => n.props?.children === 'onboarding.providerCodeShort'), 'says it is too short');
  await o.find((p) => p.title === 'onboarding.createSubmit').onPress();
  assert.deepEqual(saved, ['cleared'], 'the saved code is cleared, not kept');
  const full: string[] = [];
  const f = onboarding([], full);
  f.render().filter((n) => n.type === 'CP')[0].props.onPress();
  f.find((p) => p.label === 'onboarding.firstName')?.onChangeText('Ana');
  f.find((p) => p.label === 'onboarding.providerCode').onChangeText('AB12CD');
  assert.ok(!f.render().some((n) => n.props?.children === 'onboarding.providerCodeShort'));
  await f.find((p) => p.title === 'onboarding.createSubmit').onPress();
  assert.deepEqual(full, ['AB12CD']);
});

test('round 83: the short-code line exists in en and es', () => {
  for (const l of ['en', 'es']) assert.ok(JSON.parse(readFileSync(`src/locales/${l}/auth.json`, 'utf8')).onboarding.providerCodeShort, l);
});
