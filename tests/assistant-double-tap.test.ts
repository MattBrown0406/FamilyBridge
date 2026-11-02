// Practice AI Assistant: a quick second tap while the consent check is still open runs no second ask (busy is only set
// after it), and the typed question leaves the composer only once the ask starts, so a declined consent keeps it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

function mount(consent: () => Promise<boolean>) {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { at++; },
  };
  const runs: string[] = [];
  const el = (type: any, props: any) => ({ type, props });
  const rows = [{ c: { link: { familyId: 'A' }, family: { familyName: 'A' } } }];
  const pro: any = { assistant: [], org: { id: 'o1', plan: 'solo', planUntil: '2099-01-01' } };
  const { default: Assistant } = loadModule('app/pro/(tabs)/assistant.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' },
    '@/components/AiConsent': { useAiConsent: () => ({ request: consent }) },
    'expo-router': { router: { setParams: () => {}, push: () => {} }, useLocalSearchParams: () => ({}) },
    react, '@react-navigation/elements': { useHeaderHeight: () => 0 },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { ActivityIndicator: 'AI', KeyboardAvoidingView: 'K', Platform: { OS: 'ios' }, Pressable: 'P', ScrollView: 'SV', StyleSheet: { create: (x: any) => x }, Text: 'T', TextInput: 'TI', View: 'V' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/brief': { buildBrief: () => '' }, '@/lib/id': { uid: () => Math.random().toString() }, '@/lib/serverClock': { serverNowMs: (n = Date.now()) => n },
    '@/lib/proAssistant': { askProAssistant: async (fam: string, task: string, q?: string) => { runs.push(`${fam}:${task}:${q}`); return 'ok'; } },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro' }) },
    '@/store/ProStore': { usePro: () => ({ pro, me: { role: 'owner' }, update: async (fn: any) => { Object.assign(pro, fn(pro)); return 'saved'; } }) },
    '@/store/useCaseload': { useCaseload: () => ({ rows }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 }, '@/components/pro/ProNotLoaded': { ProNotLoaded: 'ProNotLoaded' },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; return all(Assistant()); };
  const box = () => render().find((n) => n.type === 'TI');
  const send = () => render().find((n) => n.type === 'P' && n.props.accessibilityLabel === 'common:actions.send');
  return { box, send, runs };
}
const flush = () => new Promise((r) => setImmediate(r));

test('a second tap while consent is open runs one ask, not two', async () => {
  let answer!: (v: boolean) => void;
  const m = mount(() => new Promise<boolean>((r) => (answer = r)));
  m.box().props.onChangeText('What changed this week?');
  m.send().props.onPress();
  m.send().props.onPress();
  answer(true);
  await flush(); await flush(); await flush();
  assert.equal(m.runs.length, 1);
  assert.equal(m.runs[0], 'A:null:What changed this week?');
});

test('a declined consent keeps the question in the composer; an accepted one clears it', async () => {
  let ok = false;
  const m = mount(async () => ok);
  m.box().props.onChangeText('Plan for Friday');
  m.send().props.onPress();
  await flush(); await flush();
  assert.equal(m.box().props.value, 'Plan for Friday');
  assert.equal(m.runs.length, 0);
  ok = true;
  m.send().props.onPress();
  await flush(); await flush(); await flush();
  assert.equal(m.box().props.value, '');
  assert.equal(m.runs.length, 1);
});
