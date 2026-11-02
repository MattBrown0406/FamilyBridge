// Family Insights turned off (the reading rows stay): the Coach isn't told the last reading, the practice side doesn't
// raise "window open" from it (signal and Insights tab badge) or show it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const el = (type: any, props: any, key?: any) => ({ type, props, key });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
const reading = () => ({ id: 'i1', createdAt: new Date().toISOString(), data: { headline: 'Window opening now', stage: 'contemplation', safety: '', window: { state: 'open', why: 'w', move: 'm', confidence: 'low', signals: [] }, drift: [], coaching: [{ memberId: 'me', working: 'Calm', nextLine: 'Say it kindly' }], messengers: [], drivers: [], risks: [], strengths: [], nextSteps: [] } });

function coachContext(insightsEnabled: boolean) {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => {},
  };
  let ids = 0; const sent: string[] = [];
  const store: Row = { state: { familyId: 'f1', coach: [], members: [], pacts: [], insights: [reading()], insightsEnabled, stage: 'active' } };
  class CoachError extends Error {}
  const { default: Coach } = loadModule('app/(tabs)/coach.tsx', {
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    '@/components/AiConsent': { useAiConsent: () => ({ request: async () => true }) },
    '@/components/PlusUpsell': { FreeLeft: 'FreeLeft', PlusUpsell: 'PlusUpsell', usePlus: () => true },
    '@/lib/freeAi': { useFreeAi: () => ({ usedUp: false, left: 5, refresh: async () => 5 }) },
    '@/store/careMap': { isLinkLive: () => false },
    'expo-router': { router: { setParams: () => {}, push: () => {} }, useLocalSearchParams: () => ({}) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    '@react-navigation/elements': { useHeaderHeight: () => 0 },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': new Proxy({ Platform: { OS: 'ios' }, StyleSheet: { create: (s: unknown) => s } }, { get: (o: Row, k) => (k in o ? o[k as string] : String(k)) }),
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    'expo-image-picker': { launchImageLibraryAsync: async () => ({ canceled: true, assets: [] }) },
    '@/lib/webImagePick': { pickWebImages: async () => [], WEB_IMAGE_TYPES: [], webBase64: async () => '' },
    '@/lib/coach': { MAX_SHOT_BYTES: 3_700_000, askCoach: async (_f: string, _h: unknown, ctx: string) => { sent.push(ctx); return 'ok'; }, coachConfigured: true, CoachError, coachFailureText: () => 'failed', looksLikeCrisis: () => false },
    '@/lib/limits': { clip: (s: string) => s },
    '@/lib/recoveryDays': { daysInRecovery: () => 0 },
    '@/lib/familyGuard': { forFamily: (_f: unknown, fn: unknown) => fn },
    '@/lib/id': { uid: () => `m${++ids}` },
    '@/lib/labels': { typedRelation: () => '' },
    '@/lib/scores': { familyMembers: () => [], recoveryMember: () => undefined },
    '@/store/FamilyStore': { useFamily: () => ({ state: store.state, me: { id: 'me', name: 'Pat', role: 'parent' }, mode: 'synced', update: (fn: any) => { store.state = fn(store.state); } }) },
    '@/theme': { colors: {}, radius: {}, space: (n: number) => n * 4 },
  });
  const render = () => { at = 0; return all(Coach()); };
  return {
    sent,
    ask: async () => {
      render().find((n) => n.type === 'TextInput').props.onChangeText('How do I start?');
      await render().find((n) => n.props?.accessibilityLabel === 'ask').props.onPress();
      await wait(20);
    },
  };
}

test('Coach: the last Insights reading is sent only while Family Insights is on', async () => {
  const on = coachContext(true); await on.ask();
  assert.match(on.sent[0] ?? '', /Latest Family Insights: Window opening now/);
  const off = coachContext(false); await off.ask();
  assert.equal(off.sent.length, 1, 'the question was sent');
  assert.doesNotMatch(off.sent[0], /Family Insights|Window opening now|Say it kindly/);
});

test('signals: no "window open" (nor the Insights tab badge) from a reading the family switched off', () => {
  const signals = loadModule('src/lib/signals.ts', { './serverClock': { serverNowMs: (t?: number) => t ?? Date.now() }, './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}), './dayKeys': loadModule('src/lib/dayKeys.ts', {}) });
  const family = (insightsEnabled: boolean) => ({ members: [], meetings: [], meetingGoals: {}, meds: [], doseLogs: [], appointments: [], expenses: [], tests: [], boundaries: [], agenda: [], wins: [], checkIns: [], chat: [], goals: [], insights: [reading()], insightsEnabled });
  const keys = (on: boolean) => signals.computeSignals({ family: family(on), scopes: { chat: true }, tasks: [], messages: [], orgId: 'o', now: new Date() }).map((s: any) => s.key);
  assert.ok(keys(true).includes('windowOpen'));
  assert.ok(!keys(false).includes('windowOpen'));
});

test('ProInsights: a reading the family switched off is not shown', () => {
  const { ProInsights } = loadModule('src/components/pro/ProInsights.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'react-i18next': { useTranslation: (ns: string) => ({ t: (k: string) => `${ns}:${k}` }) }, 'react-native': { View: 'View' },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { dayKey: () => '2026-11-02', fmtDay: () => '', relTime: () => '' }, '@/lib/serverClock': { serverNowMs: () => Date.now() },
    '@/theme': { colors: {}, space: () => 0, textColor: () => '' },
  });
  const scopes = { chat: true, plan: true, checkins: true, money: true, appointments: true, tests: true, meetings: true };
  const texts = (insightsEnabled: boolean) => all(ProInsights({ row: { c: { family: { members: [], letters: [], insights: [reading()], insightsEnabled }, link: { scopes } }, lovedOne: null } })).map((n) => n.props?.children).flat().filter((c) => typeof c === 'string');
  assert.ok(texts(true).includes('Window opening now'));
  const off = texts(false);
  assert.ok(!off.includes('Window opening now'), `${off}`);
  assert.ok(off.includes('pro:insightsNone'));
});
