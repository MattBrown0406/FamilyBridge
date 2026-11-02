// "Before you say yes" and the Radar wait for the save: a refused ask or observation keeps what was typed, with the
// reason, and only a save that went through shows Saved / Noted and clears the form. Save can't be tapped twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
const text = (nodes: any[]) => nodes.flatMap((x) => [x.props?.children, x.props?.title]).filter((c) => typeof c === 'string');

function harness(refuse: (string | null)[], state: any, me: any) {
  const slots: any[] = []; let k = 0;
  const react = {
    useState: (init: any) => { const i = k++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], (v: any) => (slots[i] = typeof v === 'function' ? v(slots[i]) : v)]; },
    useRef: (init: any) => { const i = k++; if (!(i in slots)) slots[i] = { current: init }; return slots[i]; },
    useEffect: () => { k++; },
  };
  const box: any = { state, saves: 0, pending: [] as (() => void)[] };
  const save = (fn: any) => new Promise<string | null>((resolve) => {
    box.saves++;
    const answer = refuse.length ? refuse.shift()! : null;
    const before = box.state;
    box.state = fn(box.state);
    // A refusal reloads from the server: the edit is not kept.
    box.pending.push(() => { if (answer) box.state = before; resolve(answer); });
  });
  const flush = async () => { while (box.pending.length) { box.pending.shift()!(); await new Promise((r) => setImmediate(r)); } };
  const common = {
    react, 'react-i18next': { useTranslation: () => ({ t: (key: string) => key }) }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'SS' }, router: { push() {}, replace() {} }, useLocalSearchParams: () => ({}) },
    'react-native': { StyleSheet: { create: (o: any) => o }, Pressable: 'Pressable', Switch: 'Switch', Text: 'Text', View: 'View' },
    '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Jordan', helper: true }) },
    '@/components/ui': new Proxy({}, { get: (_o, key) => String(key) }), '@/components/ChoicePressable': { ChoicePressable: 'CP' }, '@/components/DateTimeField': { DateTimeField: 'DTF' },
    '@/lib/errors': { friendlyError: (m: string) => `friendly:${m}` }, '@/lib/id': { uid: () => 'x1' }, '@/lib/limits': loadModule('src/lib/limits.ts', {}),
    '@/lib/dates': { money: (n: number) => `$${n}`, relTime: () => '', dayKey: () => '2026-11-02', fmtDay: () => '' },
    // The old screens used the fire-and-forget update: it goes through the same answers, so a refusal is just as lost.
    '@/store/FamilyStore': { useFamily: () => ({ state: box.state, me, member: () => me, update: (fn: any) => { save(fn); }, save }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0, textColor: (c: string) => c },
    '@/types': { ASK_KINDS: ['money', 'ride'], PACT_ANSWER_KINDS: ['money', 'ride'], CAME_HOME_FROM: ['treatment'] },
  };
  return { common, box, flush, reset: () => { k = 0; } };
}

function mountAsk(refuse: (string | null)[]) {
  const me = { id: 'm1', name: 'Dana', role: 'parent' };
  const h = harness(refuse, { familyId: 'f', members: [me], asks: [], scripts: [], pacts: [] }, me);
  const { default: Ask } = loadModule('app/tools/ask.tsx', {
    ...h.common, '@/components/amount': { parseAmount: (v: string) => Number(v) },
    '@/lib/together': { asksSince: (st: any) => st.asks, currentPact: () => null },
  });
  const render = () => { h.reset(); return all(Ask()); };
  return { render, ...h };
}

function mountRadar(refuse: (string | null)[]) {
  const me = { id: 'm1', name: 'Dana', role: 'parent' };
  const h = harness(refuse, { familyId: 'f', members: [me], observations: [], agenda: [], radarShared: false, relapsePlan: { warningSigns: ['Skipping meals'], steps: [], whatWeWillNotDo: [] } }, me);
  const { default: Radar } = loadModule('app/tools/radar.tsx', {
    ...h.common,
    '@/lib/safety': { radar: (st: any) => ({ level: 'calm', reasons: [], signs: st.observations.map((o: any) => ({ sign: o.sign, count: 1, observers: [o.memberId], last: o.createdAt })) }), riskWindows: () => [] },
    '@/lib/scores': { isApprover: () => true },
  });
  const render = () => { h.reset(); return all(Radar()); };
  return { render, ...h };
}

// A ride ask, a note and the "holding" answer.
function fillAsk(m: ReturnType<typeof mountAsk>) {
  m.render().filter((x) => x.type === 'CP' && x.props.accessibilityRole === 'radio')[1].props.onPress();
  m.render().find((x) => x.type === 'Field').props.onChangeText('Wants a ride to work');
  m.render().filter((x) => x.type === 'CP' && x.props.accessibilityRole === 'radio')[2].props.onPress();
}
const askBtn = (nodes: any[]) => nodes.find((x) => x.type === 'Button' && x.props.icon === 'people');

test('ask: a refused save keeps the form with the reason and no Saved; Save again then shows Saved and clears', async () => {
  const m = mountAsk(['offline']);
  fillAsk(m);
  const pressed = askBtn(m.render()).props.onPress();
  await m.flush(); await pressed;
  let nodes = m.render();
  assert.ok(!text(nodes).includes('ask.saved'));
  assert.ok(text(nodes).includes('friendly:offline'));
  assert.equal(m.box.state.asks.length, 0);
  assert.equal(nodes.find((x) => x.type === 'Field').props.value, 'Wants a ride to work');
  const again = askBtn(nodes).props.onPress();
  await m.flush(); await again;
  nodes = m.render();
  assert.ok(text(nodes).includes('ask.saved'));
  assert.equal(m.box.state.asks.length, 1);
  assert.ok(!nodes.some((x) => x.type === 'Field'), 'the form is cleared');
});

test('ask: Save is disabled while it saves and shows nothing saved until it answers', async () => {
  const m = mountAsk([]);
  fillAsk(m);
  const pressed = askBtn(m.render()).props.onPress();
  const btn = askBtn(m.render());
  assert.equal(btn.props.disabled, true);
  assert.ok(!text(m.render()).includes('ask.saved'));
  btn.props.onPress();
  await m.flush(); await pressed;
  assert.equal(m.box.saves, 1);
  assert.ok(text(m.render()).includes('ask.saved'));
});

const radarSave = (nodes: any[]) => nodes.find((x) => x.type === 'Button' && x.props.icon === 'eye');
function pickSign(m: ReturnType<typeof mountRadar>) {
  m.render().find((x) => x.type === 'Pressable' && x.props.accessibilityRole === 'button').props.onPress();
  m.render().find((x) => x.type === 'Field' && x.props.label === 'radar.noteLabel').props.onChangeText('Third day');
}

test('radar: a refused observation keeps the sheet and the note, with the reason and no Noted; Save again then notes it', async () => {
  const m = mountRadar(['offline']);
  pickSign(m);
  const pressed = radarSave(m.render()).props.onPress();
  await m.flush(); await pressed;
  let nodes = m.render();
  assert.equal(nodes.find((x) => x.type === 'Sheet' && x.props.title === 'Skipping meals')?.props.visible, true, 'the sheet stays open');
  assert.ok(!text(nodes).includes('radar.saved'));
  assert.ok(text(nodes).includes('friendly:offline'));
  assert.equal(nodes.find((x) => x.type === 'Field' && x.props.label === 'radar.noteLabel').props.value, 'Third day');
  assert.equal(m.box.state.observations.length, 0);
  const again = radarSave(nodes).props.onPress();
  await m.flush(); await again;
  nodes = m.render();
  assert.ok(text(nodes).includes('radar.saved'));
  assert.equal(m.box.state.observations.length, 1);
  assert.equal(m.box.state.observations[0].note, 'Third day');
  assert.ok(!nodes.some((x) => x.type === 'Sheet' && x.props.visible && x.props.title === 'Skipping meals'), 'the sheet closes');
});

test('radar: Save is disabled while the observation saves; a second tap notes nothing more', async () => {
  const m = mountRadar([]);
  pickSign(m);
  const pressed = radarSave(m.render()).props.onPress();
  const btn = radarSave(m.render());
  assert.equal(btn.props.disabled, true);
  btn.props.onPress();
  await m.flush(); await pressed;
  assert.equal(m.box.saves, 1);
  assert.equal(m.box.state.observations.length, 1);
});
