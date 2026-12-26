// Leaving a screen while its microphone permission prompt is open: once the prompt answers, the screen is gone, so
// nothing may start recognition (no screen is left to stop it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deferred, loadModule, tick } from './helpers/module';

/** A tiny hook runner: effects run after each render, and unmount() runs every cleanup (focus included). */
function runner() {
  const slots: any[] = [];
  let at = 0;
  let pending: (() => void)[] = [];
  const cleanups: (() => void)[] = [];
  const same = (a: any[], b: any[]) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useCallback: (fn: any) => fn,
    useEffect: (fn: any, deps?: any[]) => {
      const k = at++;
      if (!slots[k] || !deps || !same(slots[k].deps, deps)) pending.push(() => { slots[k]?.cleanup?.(); const c = fn(); slots[k] = { deps, cleanup: c }; if (typeof c === 'function') cleanups.push(() => slots[k]?.cleanup === c && c()); });
    },
  };
  let focused = false;
  const useFocusEffect = (fn: () => (() => void) | void) => { if (!focused) { focused = true; const c = fn(); if (c) cleanups.push(c); } };
  return {
    slots, react, useFocusEffect,
    render: (C: () => any) => { at = 0; const tree = C(); const run = pending; pending = []; run.forEach((f) => f()); return tree; },
    unmount: () => cleanups.splice(0).forEach((c) => c()),
  };
}

const find = (n: any, pred: (p: any) => boolean): any => {
  if (!n || typeof n !== 'object') return null;
  if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; }
  if (n.props && pred(n.props)) return n.props;
  return find(n.props?.children, pred);
};
const el = (type: any, props: any) => ({ type, props });
const speech = () => {
  const perm = deferred<{ granted: boolean }>();
  const calls: string[] = [];
  const mod = {
    requestPermissionsAsync: () => perm.promise, isRecognitionAvailable: () => true, supportsOnDeviceRecognition: () => false,
    start: () => calls.push('start'), stop: () => calls.push('stop'), abort: () => calls.push('abort'),
  };
  return { perm, calls, deps: { 'expo-speech-recognition': { ExpoSpeechRecognitionModule: mod, useSpeechRecognitionEvent: () => {} } } };
};
const common = {
  '@expo/vector-icons': { Ionicons: 'I' }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
  'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
  '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/i18n': { language: 'en' },
  '@/components/AiConsent': { useAiConsent: () => ({ request: async () => true }) }, '@/components/PlusUpsell': { PlusUpsell: 'PU', usePlus: () => true },
  '@/lib/coach': { looksLikeCrisis: () => false }, '@/components/safety/CrisisNotice': { CrisisNotice: 'CrisisNotice' }, '@/theme': { colors: {}, radius: {}, space: () => 0 },
  '@react-native-async-storage/async-storage': { getItem: async () => 'yes', setItem: async () => {} },
};

test('live coach: leaving while the mic prompt is open does not start listening afterwards', async () => {
  const r = runner();
  const s = speech();
  const { LiveSession: LiveCoach } = loadModule('app/tools/live-coach.tsx', {
    ...common, ...s.deps, react: r.react,
    '@/components/callNumber': { callNumber: () => {} }, 'expo-router': { Stack: { Screen: 'S' }, router: { push: () => {} }, useFocusEffect: r.useFocusEffect, useLocalSearchParams: () => ({}) },
    'expo-keep-awake': { useKeepAwake: () => {} },
    'react-native': { ActivityIndicator: 'AI', AppState: { addEventListener: () => ({ remove: () => {} }) }, Platform: { OS: 'web' }, Pressable: 'P', StyleSheet: { create: (x: any) => x }, Text: 'T', View: 'V' },
    '@/lib/limits': { clip: (x: string) => x, LIMITS: {} }, '@/lib/liveCoach': { askLive: async () => ({}), demoScript: () => [], LiveError: class extends Error {} },
    '@/lib/earCue': { canSpeakCues: false, routeNow: () => ({ state: 'not_private' }), playTest: async () => 'iphone', deliverCue: async () => ({ how: 'shown' }), readEarbudAnswers: async () => ({}), saveEarbudAnswer: async () => ({}), stopCue: () => {}, withoutSpoken: (x: string) => x },
    '@/lib/talk': { goalText: () => '', planForLive: () => '', readTalkPlan: async () => null },
    '@/lib/scores': { answeringMembers: () => [], familyMembers: () => [] }, '@/lib/dates': { dayKey: () => '2026-11-01' }, '@/lib/familyGuard': { forFamily: (_f: any, fn: any) => fn },
    '@/lib/id': { uid: () => 'id' }, '@/lib/labels': { memberRelation: () => '' },
    '@/store/FamilyStore': { useFamily: () => ({ state: { familyId: 'f', members: [], boundaries: [] }, me: { id: 'm' }, mode: 'synced', update: () => {} }) },
  });
  r.render(LiveCoach);
  await tick(); // the saved consent is read
  const start = find(r.render(LiveCoach), (p) => p.title === 'start' && p.icon === 'mic');
  assert.ok(start && !start.disabled, 'Start is offered');
  const going = start.onPress();
  await tick();
  r.unmount(); // left while the permission prompt is open
  s.perm.resolve({ granted: true });
  await going;
  assert.ok(!s.calls.includes('start'), `recognition not started: ${s.calls}`);
});

test('practice: leaving while the mic prompt is open does not start dictation afterwards', async () => {
  const r = runner();
  const s = speech();
  const { default: Rehearse } = loadModule('app/tools/rehearse.tsx', {
    ...common, ...s.deps, react: r.react,
    'expo-router/react-navigation': { useHeaderHeight: () => 0 },
    'expo-router': { Stack: { Screen: 'S' }, router: { push: () => {} }, useFocusEffect: r.useFocusEffect, useLocalSearchParams: () => ({}) },
    'react-native': { ActivityIndicator: 'AI', KeyboardAvoidingView: 'K', Platform: { OS: 'ios' }, Pressable: 'P', ScrollView: 'SV', StyleSheet: { create: (x: any) => x }, Switch: 'Sw', Text: 'T', TextInput: 'TI', View: 'V' },
    '@/lib/limits': { clip: (x: string) => x }, '@/lib/practiceVoice': { playMp3: async () => {}, speakWithDevice: () => {}, stopVoice: () => {} },
    '@/lib/rehearse': {
      AGES: [], GENDERS: [], TEMPERAMENTS: ['defensive'], MAX_TURNS: 8, demoDebrief: () => null, demoReply: () => '', fetchVoice: async () => null, getDebrief: async () => null,
      guessAge: () => 'adult', guessGender: () => 'male', loadPractice: async () => null, sendLine: async () => null, startPractice: async () => null,
    },
    '@/lib/scores': { recoveryMember: () => undefined },
    '@/store/FamilyStore': { useFamily: () => ({ state: { familyId: 'f' }, me: { id: 'm' }, mode: 'synced' }) },
  });
  r.slots[0] = 'chat'; // the practice is under way
  const mic = find(r.render(Rehearse), (p) => p.accessibilityLabel === 'micStart');
  assert.ok(mic, 'the mic button is shown');
  const going = mic.onPress();
  r.unmount(); // left while the permission prompt is open
  s.perm.resolve({ granted: true });
  await going;
  assert.ok(!s.calls.includes('start'), `dictation not started: ${s.calls}`);
});
