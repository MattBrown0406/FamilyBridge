// 7.0 round-3 audit: the AI crisis check on the Coach screen.
// - Free questions used up and the word check found nothing: the AI check's verdict is awaited (its own 10-second limit)
//   before the upgrade screen; an emergency gets crisis help instead of the upgrade.
// - A verdict that comes in after the person left the Coach opens crisis help itself.
// - The question the AI check called an emergency is marked (CoachMessage.crisis), so Today's safety step and the buttons
//   under the answer see it, as they see the word check's verdict.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;
const tick = () => new Promise((r) => setTimeout(r, 0));

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

function mount(opts: { usedUp: boolean; regex?: (s: string) => boolean; ask?: () => Promise<string>; crisisOpen?: { shown: boolean } }) {
  const crisisOpen = opts.crisisOpen ?? { shown: false };
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => {},
  };
  const el = (type: any, props: any, key?: any) => ({ type, props, key });
  let ids = 0;
  const pushed: any[] = [];
  const checks: { text: string; onCrisis: () => void; verdict: ReturnType<typeof deferred<boolean>> }[] = [];
  let focus: (() => (() => void) | void) | null = null;
  const store: Row = { state: { familyId: 'f1', coach: [], members: [], pacts: [], insights: [], stage: 'active' } };
  class CoachError extends Error { constructor(m: string, readonly code?: string, readonly reason?: string, readonly status = 0) { super(m); } }
  const { default: Coach } = loadModule('app/(tabs)/coach.tsx', {
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    '@/components/AiConsent': { useAiConsent: () => ({ request: async () => true }) },
    '@/components/PlusUpsell': { FreeLeft: 'FreeLeft', PlusUpsell: 'PlusUpsell', usePlus: () => false },
    '@/lib/freeAi': { useFreeAi: () => ({ checkUsedUp: async () => opts.usedUp, usedUp: opts.usedUp, left: opts.usedUp ? 0 : 5, refresh: async () => 0, markUsedUp() {} }) },
    '@/lib/crisisCheck': { useCrisisCheck: () => (text: string, onCrisis: () => void) => { const verdict = deferred<boolean>(); checks.push({ text, onCrisis, verdict }); return verdict.promise; } },
    '@/store/careMap': { isLinkLive: () => false },
    '@/lib/crisisOpen': { crisisShown: () => crisisOpen.shown, setCrisisShown: (v: boolean) => { crisisOpen.shown = v; } },
    'expo-router': { router: { setParams: () => {}, push: (h: any) => pushed.push(h) }, useNavigation: () => ({ setParams: () => {} }), useLocalSearchParams: () => ({}), useFocusEffect: (fn: any) => { focus = fn; } },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'expo-router/react-navigation': { useHeaderHeight: () => 0 },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': new Proxy({ Platform: { OS: 'ios' }, StyleSheet: { create: (s: unknown) => s } }, { get: (o: Row, k) => (k in o ? o[k as string] : String(k)) }),
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    'expo-image-picker': { UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' } },
    '@/lib/webImagePick': { pickWebImages: async () => [], WEB_IMAGE_TYPES: [], webBase64: async () => '' },
    '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' }, '@/components/today/CoachNextTools': { CoachNextTools: 'CoachNextTools' }, '@/components/safety/CrisisNotice': { CrisisNotice: 'CrisisNotice' },
    '@/lib/coach': { MAX_SHOT_BYTES: 3_700_000, askCoach: opts.ask ?? (async () => 'an answer'), coachConfigured: true, CoachError, coachFailureText: () => 'failed', looksLikeCrisis: opts.regex ?? (() => false) },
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
  const render = () => { at = 0; return all(Coach()); };
  const type = (s: string) => render().find((n) => n.type === 'TextInput').props.onChangeText(s);
  const send = () => render().find((n) => n.props?.accessibilityLabel === 'ask').props.onPress();
  const shows = (type: string) => render().some((n) => n.type === type);
  const leave = () => { const cleanup = focus?.(); if (typeof cleanup === 'function') cleanup(); };
  const enter = () => { render(); focus?.(); };
  return { store, render, type, send, shows, pushed, checks, leave, enter };
}

const upgrade = { pathname: '/tools/subscription', params: { from: 'limit' } };

test('free questions used up: the upgrade screen waits for the AI check; no emergency, then the upgrade', async () => {
  const m = mount({ usedUp: true });
  m.enter();
  m.type('He has not answered since yesterday and his car is gone');
  const sending = m.send();
  await tick();
  assert.equal(m.checks.length, 1, 'the AI check runs');
  assert.deepEqual(m.pushed, [], 'not yet: the verdict is awaited');
  assert.ok(m.render().some((n) => n.props?.children === 'thinking'), 'a brief busy state meanwhile');
  m.checks[0].verdict.resolve(false);
  await sending;
  assert.deepEqual(m.pushed, [upgrade]);
  assert.equal(m.shows('CrisisNotice'), false);
});

test('free questions used up and the AI check says emergency: crisis help, never the upgrade screen', async () => {
  const m = mount({ usedUp: true });
  m.enter();
  m.type('I found him on the bathroom floor and he is cold');
  const sending = m.send();
  await tick();
  m.checks[0].onCrisis();
  m.checks[0].verdict.resolve(true);
  await sending;
  assert.deepEqual(m.pushed, [], 'no upgrade screen (and the Coach is in front: its card is the crisis help)');
  assert.ok(m.shows('CrisisNotice'), 'the crisis card');
});

test('the word check found it: crisis help at once, no AI check, and still never the upgrade screen', async () => {
  const m = mount({ usedUp: true, regex: (s) => /overdose/.test(s) });
  m.enter();
  m.type('I think he took an overdose');
  await m.send();
  assert.equal(m.checks.length, 0);
  assert.ok(m.shows('CrisisNotice'));
  assert.deepEqual(m.pushed, []);
});

test('a verdict after the person left the Coach opens crisis help; and the question is marked for Today and the buttons', async () => {
  let answer!: (s: string) => void;
  const m = mount({ usedUp: false, ask: () => new Promise<string>((r) => { answer = r; }) });
  m.enter();
  m.type('She keeps saying everyone would be better off');
  const sending = m.send();
  await tick(); await tick();
  const q = m.store.state.coach.find((x: Row) => x.from === 'me');
  assert.ok(q, 'the question is in');
  assert.equal(q.crisis, undefined);
  m.leave();
  m.checks[0].onCrisis();
  assert.deepEqual(m.pushed, ['/tools/crisis'], 'opens crisis help: the card here is out of sight');
  assert.equal(m.store.state.coach.find((x: Row) => x.id === q.id).crisis, true, 'marked');
  answer('Here is what you can do.');
  await sending;
  // The tools under the answer get the mark.
  const tools = m.render().find((n) => n.type === 'CoachNextTools');
  assert.equal(tools.props.crisis, true);
  // While the Coach is in front, the card shows and nothing opens.
  const here = mount({ usedUp: false });
  here.enter();
  here.type('Something feels very wrong tonight');
  const s2 = here.send();
  await tick();
  here.checks[0].onCrisis();
  await s2;
  assert.deepEqual(here.pushed, []);
  assert.ok(here.shows('CrisisNotice'));
  // The question is marked either way (a verdict before it went in marks it as it goes in).
  assert.equal(here.store.state.coach.find((x: Row) => x.from === 'me').crisis, true);
});

test('flagCrisis marks the latest matching question only (a screenshot note in front of it is fine)', () => {
  const { flagCrisis } = loadModule('src/lib/coachRoutes.ts', {});
  const coach = [{ id: '1', from: 'me', text: 'help', at: '' }, { id: '2', from: 'coach', text: 'help', at: '' }, { id: '3', from: 'me', text: '📎 2 screenshots\nhelp', at: '' }];
  const out = flagCrisis(coach, 'help');
  assert.deepEqual(out.map((x: Row) => !!x.crisis), [false, false, true]);
  assert.equal(coach[2].hasOwnProperty('crisis'), false, 'a new array, the old one untouched');
  assert.deepEqual(flagCrisis(coach, 'nothing like it').map((x: Row) => !!x.crisis), [false, false, false]);
});

// Round 4: the delayed upgrade push only while the Coach is still in front, and a late verdict never stacks crisis screens.
test('left the Coach while the AI check was running, no emergency: no upgrade screen pushed over wherever she went', async () => {
  const m = mount({ usedUp: true });
  m.enter();
  m.type('He has not answered since yesterday and his car is gone');
  const sending = m.send();
  await tick();
  m.leave(); // e.g. she opened Help → Crisis & Safety while the Coach was thinking
  m.checks[0].verdict.resolve(false);
  await sending;
  assert.deepEqual(m.pushed, [], 'no upgrade over another screen (the Coach shows its own upgrade card when she returns)');
});

test('crisis help already in front: a late emergency verdict does not open a second crisis screen', async () => {
  const crisisOpen = { shown: false };
  const m = mount({ usedUp: false, ask: () => new Promise<string>(() => {}), crisisOpen });
  m.enter();
  m.type('She keeps saying everyone would be better off');
  void m.send();
  await tick(); await tick();
  m.leave();
  crisisOpen.shown = true; // she opened Crisis & Safety herself
  m.checks[0].onCrisis();
  assert.deepEqual(m.pushed, [], 'no second crisis screen');
});

test('two late emergency verdicts after leaving the Coach open crisis help once', async () => {
  const m = mount({ usedUp: false, ask: () => new Promise<string>(() => {}) });
  m.enter();
  m.type('first worrying message');
  void m.send();
  await tick(); await tick();
  m.leave();
  m.checks[0].onCrisis();
  m.checks[0].onCrisis();
  assert.deepEqual(m.pushed, ['/tools/crisis']);
});
