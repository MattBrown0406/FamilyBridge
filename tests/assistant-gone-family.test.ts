// AI Assistant: the saved conversation about a family no longer in the caseload isn't shown (privacy); the first
// family in the caseload is chosen instead. (Harness from the auditor's repro.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

function mount(assistant?: any[], onUpdate: (fn: any) => void = () => {}) {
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
  const pro: any = { assistant: assistant ?? [{ id: 'x', from: 'ai', text: 'GONE-FAMILY BRIEF', at: '2026-10-01', familyId: 'GONE', orgId: 'o1' }], org: { id: 'o1', plan: 'solo', planUntil: '2099-01-01' } };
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
    '@/lib/proAssistant': { askProAssistant: async (fam: string, task: string) => { runs.push(`${fam}:${task}`); return 'ok'; } },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro' }) },
    '@/store/ProStore': { usePro: () => ({ pro, me: { role: 'owner' }, logView: () => {}, update: onUpdate }) },
    '@/store/useCaseload': { useCaseload: () => ({ rows }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 }, '@/components/pro/ProNotLoaded': { ProNotLoaded: 'ProNotLoaded' },
  });
  const find = (n: any, pred: (x: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (pred(n)) return n; return find(n.props?.children, pred); };
  const render = async () => { for (let i = 0; i < 4; i++) { at = 0; const tree = Assistant(); while (effects.length) effects.shift()(); await new Promise((r) => setImmediate(r)); if (i === 3) return tree; } };
  return { render, find, runs, setParams: (p: any) => { params = p; }, params: () => params };
}
test('a link to a family no longer linked does not show its saved AI conversation; the first family is chosen', async () => {
  const m = mount();
  m.setParams({ family: 'GONE' });
  const tree = await m.render();
  assert.equal(m.find(tree, (n: any) => n.type === 'T' && n.props?.children === 'GONE-FAMILY BRIEF'), null);
  assert.equal(m.find(tree, (n: any) => n.type === 'Chips').props.value, 'A');
});

test("a family in the caseload still shows its own conversation", async () => {
  const m = mount([{ id: 'y', from: 'ai', text: 'A BRIEF', at: '2026-10-01', familyId: 'A', orgId: 'o1' }, { id: 'z', from: 'ai', text: 'GONE BRIEF', at: '2026-10-01', familyId: 'GONE', orgId: 'o1' }]);
  const tree = await m.render();
  assert.ok(m.find(tree, (n: any) => n.type === 'T' && n.props?.children === 'A BRIEF'));
  assert.equal(m.find(tree, (n: any) => n.type === 'T' && n.props?.children === 'GONE BRIEF'), null);
});

test('round 66: only what was asked in this practice shows; another practice\'s summaries and older unmarked ones do not', async () => {
  const m = mount([
    { id: 'a', from: 'ai', text: 'THIS PRACTICE', at: '2026-10-01', familyId: 'A', orgId: 'o1' },
    { id: 'b', from: 'ai', text: 'OLD PRACTICE', at: '2026-10-01', familyId: 'A', orgId: 'o0' },
    { id: 'c', from: 'ai', text: 'NO PRACTICE', at: '2026-10-01', familyId: 'A' },
  ]);
  const tree = await m.render();
  assert.ok(m.find(tree, (n: any) => n.type === 'T' && n.props?.children === 'THIS PRACTICE'));
  assert.equal(m.find(tree, (n: any) => n.type === 'T' && n.props?.children === 'OLD PRACTICE'), null);
  assert.equal(m.find(tree, (n: any) => n.type === 'T' && n.props?.children === 'NO PRACTICE'), null);
});

test('round 66: a new message is stored with the practice it was asked in', async () => {
  let state: any = { org: { id: 'o1' }, assistant: [] };
  const m = mount([], (fn: any) => { state = fn(state); });
  const tree = await m.render();
  const chip = m.find(tree, (n: any) => typeof n.props?.onPress === 'function' && n.type === 'Chip');
  const press = chip ?? m.find(tree, (n: any) => typeof n.props?.onPress === 'function');
  await press.props.onPress();
  await new Promise((r) => setImmediate(r));
  assert.ok(state.assistant.length > 0, 'a message was added');
  assert.ok(state.assistant.every((x: any) => x.orgId === 'o1' && x.familyId === 'A'), JSON.stringify(state.assistant));
});
