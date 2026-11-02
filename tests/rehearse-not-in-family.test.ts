// Practice a conversation: a 403 not_in_family (this account is no longer in the family) reads
// common:errors.notInFamily, not "Something went wrong", and Send and Finish are no longer offered in that session.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, tick } from './helpers/module';

const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);

function mount(fail: { send?: string; debrief?: string }) {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useCallback: (fn: any) => fn, useEffect: () => { at++; },
  };
  const { default: Rehearse } = loadModule('app/tools/rehearse.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, react,
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/i18n': { language: 'en' },
    '@/components/AiConsent': { useAiConsent: () => ({ request: async () => true }) }, '@/components/PlusUpsell': { PlusUpsell: 'PU', usePlus: () => true },
    '@/lib/coach': { looksLikeCrisis: () => false }, '@/theme': { colors: {}, radius: {}, space: () => 0 },
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
    'expo-speech-recognition': { ExpoSpeechRecognitionModule: { stop: () => {}, abort: () => {} }, useSpeechRecognitionEvent: () => {} },
    '@react-navigation/elements': { useHeaderHeight: () => 0 },
    'expo-router': { Stack: { Screen: 'S' }, router: { push: () => {} }, useFocusEffect: () => {}, useLocalSearchParams: () => ({}) },
    'react-native': { ActivityIndicator: 'AI', KeyboardAvoidingView: 'K', Platform: { OS: 'web' }, Pressable: 'P', ScrollView: 'SV', StyleSheet: { create: (x: any) => x }, Switch: 'Sw', Text: 'T', TextInput: 'TI', View: 'V' },
    '@/lib/limits': { clip: (x: string) => x }, '@/lib/practiceVoice': { playMp3: async () => {}, speakWithDevice: () => {}, stopVoice: () => {} },
    '@/lib/rehearse': {
      AGES: [], GENDERS: [], TEMPERAMENTS: ['defensive'], MAX_TURNS: 8, demoDebrief: () => null, demoReply: () => '', fetchVoice: async () => null,
      getDebrief: async () => { throw new Error(fail.debrief ?? 'busy'); },
      guessAge: () => 'adult', guessGender: () => 'male', loadPractice: async () => null,
      sendLine: async () => { if (fail.send) throw new Error(fail.send); return { reply: 'ok', turnsLeft: 7, breakCharacter: false }; },
      startPractice: async () => ({ sessionId: 's1' }),
    },
    '@/lib/scores': { recoveryMember: () => undefined },
    '@/store/FamilyStore': { useFamily: () => ({ state: { familyId: 'f' }, me: { id: 'm' }, mode: 'synced' }) },
  });
  const render = () => { at = 0; return all(Rehearse()); };
  return { render };
}

async function chat(m: ReturnType<typeof mount>) {
  await m.render().find((x) => x.type === 'Button' && x.props.icon === 'play').props.onPress();
  await tick();
}
async function sendText(m: ReturnType<typeof mount>, text: string) {
  m.render().find((x) => x.type === 'TI').props.onChangeText(text);
  await m.render().find((x) => x.type === 'P' && x.props.accessibilityLabel === 'send').props.onPress();
  await tick();
}

test('a not_in_family reply says so and stops offering Send and Finish', async () => {
  const m = mount({ send: 'not_in_family' });
  await chat(m);
  await sendText(m, 'I was worried about you');
  const nodes = m.render();
  assert.ok(nodes.some((x) => x.type === 'Body' && x.props.children === 'common:errors.notInFamily'));
  assert.ok(!nodes.some((x) => x.props?.children === 'errors.generic'), 'not the generic try-again line');
  assert.ok(!nodes.some((x) => x.type === 'TI'), 'no composer');
  assert.ok(nodes.filter((x) => x.type === 'Button' && x.props.icon === 'flag').every((x) => x.props.disabled), 'no Finish to retry');
});

test('any other failure still leaves Send to try again', async () => {
  const m = mount({ send: 'busy' });
  await chat(m);
  await sendText(m, 'Hello');
  const nodes = m.render();
  assert.ok(nodes.some((x) => x.type === 'Body' && x.props.children === 'errors.busy'));
  assert.ok(nodes.some((x) => x.type === 'TI'));
});
