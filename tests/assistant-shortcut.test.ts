// A shortcut from a family file (Weekly summary, etc.) selects its family and runs its task, also when it's the family
// of the last shortcut and another chip was picked since; a task the screen doesn't know runs nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

function mount() {
  const slots: any[] = []; let at = 0; const effects: any[] = [];
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: (fn: any, deps: any[]) => { const k = at++; const prev = slots[k]; if (!prev || !deps || deps.some((d, i) => d !== prev[i])) { slots[k] = deps; effects.push(fn); } },
  };
  let params: any = {};
  const runs: string[] = [];
  const el = (type: any, props: any) => ({ type, props });
  const rows = ['A', 'B'].map((id) => ({ c: { link: { familyId: id, aiAllowed: true }, family: { familyName: id } } }));
  const pro: any = { assistant: [], org: { plan: 'solo', planUntil: '2099-01-01' } };
  const { default: Assistant } = loadModule('app/pro/(tabs)/assistant.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' },
    '@/components/AiConsent': { useAiConsent: () => ({ request: async () => true }) },
    'expo-router': { router: { setParams: (p: any) => { params = { ...params, ...p }; }, push: () => {} }, useLocalSearchParams: () => params },
    react, 'expo-router/react-navigation': { useHeaderHeight: () => 0 },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { ActivityIndicator: 'AI', KeyboardAvoidingView: 'K', Platform: { OS: 'ios' }, Pressable: 'P', ScrollView: 'SV', StyleSheet: { create: (x: any) => x }, Text: 'T', TextInput: 'TI', View: 'V' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/brief': { buildBrief: () => '' }, '@/lib/id': { uid: () => Math.random().toString() }, '@/lib/serverClock': { serverNowMs: (n = Date.now()) => n },
    '@/lib/proAssistant': { FAMILY_AI_OFF: 'family_ai_off', askProAssistant: async (fam: string, task: string) => { runs.push(`${fam}:${task}`); return 'ok'; } },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro' }) },
    '@/components/pro/ProNotLoaded': { ProNotLoaded: 'ProNotLoaded' }, '@/store/ProStore': { usePro: () => ({ pro, me: { role: 'owner' }, logView: () => {}, update: () => {}, refresh: async () => {} }) },
    '@/store/useCaseload': { useCaseload: () => ({ rows }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const find = (n: any, pred: (x: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (pred(n)) return n; return find(n.props?.children, pred); };
  const render = async () => { for (let i = 0; i < 4; i++) { at = 0; const tree = Assistant(); while (effects.length) effects.shift()(); await new Promise((r) => setImmediate(r)); if (i === 3) return tree; } };
  return { render, find, runs, setParams: (p: any) => { params = p; }, params: () => params };
}

test('a second shortcut for the same family runs after another chip was picked', async () => {
  const m = mount();
  m.setParams({ family: 'A', task: 'summary' });
  await m.render();
  assert.deepEqual(m.runs, ['A:summary']);
  let tree = await m.render();
  m.find(tree, (n: any) => n.type === 'Chips').props.onChange('B');
  tree = await m.render();
  assert.equal(m.find(tree, (n: any) => n.type === 'Chips').props.value, 'B');
  m.setParams({ family: 'A', task: 'next_steps' }); // family A's file again
  tree = await m.render();
  assert.deepEqual(m.runs, ['A:summary', 'A:next_steps']);
  assert.equal(m.find(tree, (n: any) => n.type === 'Chips').props.value, 'A', 'the shortcut selects its family');
  assert.deepEqual(m.params(), { family: undefined, task: undefined }, 'the shortcut is cleared once run');
});

test('an unknown task in the link runs nothing, on a fresh load too (navigation isn\'t ready yet to clear it)', async () => {
  const m = mount();
  m.setParams({ family: 'B', task: 'drop_tables' });
  const tree = await m.render();
  assert.deepEqual(m.runs, []);
  assert.equal(m.find(tree, (n: any) => n.type === 'Chips').props.value, 'B', 'the family is still selected');
});
