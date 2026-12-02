// Coach screen (round 61):
// - an earlier conversation opens at its end (once, on first layout);
// - a reply brings the top of the new coach bubble into view, not the very end; someone who scrolled up while the
//   Coach was thinking isn't pulled down;
// - a question that got no answer at all (offline, status 0) goes back into an empty composer, screenshots too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;
const tick = () => new Promise((r) => setTimeout(r, 0));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function mount(opts: { coach?: Row[]; ask?: () => Promise<string> } = {}) {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => {},
  };
  const el = (type: any, props: any, key?: any) => ({ type, props, key });
  let ids = 0;
  const store: Row = { state: { familyId: 'f1', coach: opts.coach ?? [], members: [], pacts: [], insights: [] } };
  class CoachError extends Error { constructor(m: string, readonly code?: string, readonly reason?: string, readonly status = 0) { super(m); } }
  const { default: Coach } = loadModule('app/(tabs)/coach.tsx', {
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    '@/components/AiConsent': { useAiConsent: () => ({ request: async () => true }) },
    '@/components/PlusUpsell': { FreeLeft: 'FreeLeft', PlusUpsell: 'PlusUpsell', usePlus: () => true },
    '@/lib/freeAi': { useFreeAi: () => ({ checkUsedUp: async () => false, usedUp: false, left: 5, refresh: async () => 5 }) },
    '@/store/careMap': { isLinkLive: () => false },
    'expo-router': { router: { setParams: () => {}, push: () => {} }, useNavigation: () => ({ setParams: () => {} }), useLocalSearchParams: () => ({}), useFocusEffect: () => {} },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'expo-router/react-navigation': { useHeaderHeight: () => 0 },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': new Proxy({ Platform: { OS: 'ios' }, StyleSheet: { create: (s: unknown) => s } }, { get: (o: Row, k) => (k in o ? o[k as string] : String(k)) }),
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    'expo-image-picker': { UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' }, launchImageLibraryAsync: async () => ({ canceled: false, assets: [{ uri: 'file:/s1.jpg', base64: 'QUJD', mimeType: 'image/jpeg' }] }) },
    '@/lib/webImagePick': { pickWebImages: async () => [], WEB_IMAGE_TYPES: [], webBase64: async () => '' },
    '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' }, '@/components/safety/CrisisNotice': { CrisisNotice: 'CrisisNotice' }, '@/lib/coach': { MAX_SHOT_BYTES: 3_700_000, askCoach: opts.ask ?? (async () => 'ok'), coachConfigured: true, CoachError, coachFailureText: () => 'failed', looksLikeCrisis: () => false },
    '@/lib/limits': { clip: (s: string) => s },
    '@/lib/recoveryDays': { daysInRecovery: () => 0 },
    '@/lib/familyGuard': { forFamily: (_f: unknown, fn: unknown) => fn },
    '@/lib/id': { uid: () => `m${++ids}` },
    '@/lib/labels': { typedRelation: () => '' },
    '@/lib/scores': { familyMembers: () => [], recoveryMember: () => undefined },
    '@/store/FamilyStore': { useFamily: () => ({ state: store.state, me: { id: 'me', name: 'Pat', role: 'parent' }, mode: 'synced', update: (fn: any) => { store.state = fn(store.state); } }) },
    '@/theme': { colors: {}, radius: {}, space: (n: number) => n * 4 },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const calls: Row[] = [];
  const fakeScroll = { scrollToEnd: (o: Row) => calls.push({ end: o }), scrollTo: (o: Row) => calls.push({ to: o }) };
  const render = () => { at = 0; const nodes = all(Coach()); const sv = nodes.find((n) => n.type === 'ScrollView'); if (sv) sv.props.ref.current = fakeScroll; return nodes; };
  const scrollView = () => render().find((n) => n.type === 'ScrollView').props;
  const input = () => render().find((n) => n.type === 'TextInput').props;
  const sendBtn = () => render().find((n) => n.props?.accessibilityLabel === 'ask').props;
  const bubble = (id: string) => render().find((n) => n.key === id);
  return { store, render, scrollView, input, sendBtn, bubble, calls, CoachError };
}

test('an earlier conversation opens at its end, once', () => {
  const m = mount({ coach: [{ id: 'a', from: 'me', text: 'q' }, { id: 'b', from: 'coach', text: 'a' }] });
  m.scrollView().onContentSizeChange(0, 2000);
  m.scrollView().onContentSizeChange(0, 2100);
  assert.deepEqual(m.calls, [{ end: { animated: false } }]);
});

test('a reply brings the top of the new coach bubble into view (not the end)', async () => {
  const m = mount();
  const sv = m.scrollView();
  sv.onLayout({ nativeEvent: { layout: { height: 600 } } });
  m.input().onChangeText('How do I start?');
  await m.sendBtn().onPress();
  await wait(80);
  const reply = m.store.state.coach.find((x: Row) => x.from === 'coach');
  assert.ok(reply);
  m.calls.length = 0;
  m.bubble(reply.id).props.onLayout({ nativeEvent: { layout: { y: 900, height: 1200 } } });
  assert.deepEqual(m.calls, [{ to: { y: 900 - 12, animated: true } }]);
  assert.equal(m.bubble(reply.id).props.onLayout, undefined, 'only once');
});

test('someone who scrolled up while the Coach was thinking is not pulled down', async () => {
  let answer: (s: string) => void = () => {};
  const m = mount({ ask: () => new Promise((r) => { answer = r; }) });
  m.scrollView().onLayout({ nativeEvent: { layout: { height: 600 } } });
  m.input().onChangeText('How do I start?');
  const done = m.sendBtn().onPress();
  await tick();
  m.scrollView().onContentSizeChange(0, 3000);
  m.scrollView().onScroll({ nativeEvent: { contentOffset: { y: 400 }, layoutMeasurement: { height: 600 } } });
  answer('ok'); await done; await wait(80);
  const reply = m.store.state.coach.find((x: Row) => x.from === 'coach');
  assert.equal(m.bubble(reply.id).props.onLayout, undefined);
  assert.ok(!m.calls.some((c) => c.to), 'no scroll to the reply');
});

test('no answer at all (status 0): the question and its screenshots go back into an empty composer', async () => {
  let fail: () => Error = () => new Error('x');
  const m = mount({ ask: async () => { throw fail(); } });
  fail = () => new m.CoachError('offline', undefined, undefined, 0);
  await m.render().find((n) => n.props?.accessibilityLabel === 'live:shots.attach').props.onPress();
  m.input().onChangeText('What does this text mean?');
  await m.sendBtn().onPress();
  assert.equal(m.input().value, 'What does this text mean?');
  assert.ok(m.render().some((n) => n.type === 'Image' && n.props.source?.uri === 'file:/s1.jpg'), 'the screenshot is back');
  assert.ok(m.store.state.coach.some((x: Row) => x.text === 'failed'), 'the failure still says so');
});

test('a server answer (status 500) does not refill the composer, nor does a failure once something new was typed', async () => {
  let release: () => void = () => {};
  const m = mount({ ask: async () => { throw new m.CoachError('server', undefined, undefined, 500); } });
  m.input().onChangeText('Q1');
  await m.sendBtn().onPress();
  assert.equal(m.input().value, '');
  const n = mount({ ask: () => new Promise((_r, rej) => { release = () => rej(new n.CoachError('offline', undefined, undefined, 0)); }) });
  n.input().onChangeText('Q1');
  const done = n.sendBtn().onPress();
  await tick();
  n.input().onChangeText('Something else');
  n.render();
  release(); await done;
  assert.equal(n.input().value, 'Something else');
});
