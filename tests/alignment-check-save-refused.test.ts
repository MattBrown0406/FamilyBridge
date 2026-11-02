// Alignment Check: Save waits for the store. A refused save stays on the check with the reason and the answers, and
// Save works again; it leaves for the results only once the answers are saved, and can't be tapped twice meanwhile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
const text = (nodes: any[]) => nodes.flatMap((x) => [x.props?.children, x.props?.title]).filter((c) => typeof c === 'string');

function mount(refuse: (string | null)[]) {
  const slots: any[] = []; let k = 0;
  const react = {
    useState: (init: any) => { const i = k++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], (v: any) => (slots[i] = typeof v === 'function' ? v(slots[i]) : v)]; },
    useRef: (init: any) => { const i = k++; if (!(i in slots)) slots[i] = { current: init }; return slots[i]; },
    // Each effect runs once (these screens' effects have [] deps); `leave` runs their clean-ups, as on unmount.
    useEffect: (fn: any) => { const i = k++; if (!(i in slots)) { slots[i] = true; const undo = fn(); if (typeof undo === 'function') cleanups.push(undo); } },
  };
  const cleanups: (() => void)[] = [];
  const me = { id: 'm1', name: 'Dana' };
  const box: any = { state: { familyId: 'f', stage: 'active', members: [me], alignment: [] }, saves: 0, routes: [] as string[], pending: [] as (() => void)[] };
  const save = (fn: any) => new Promise<string | null>((resolve) => {
    box.saves++;
    const answer = refuse.length ? refuse.shift()! : null;
    const before = box.state;
    box.state = fn(box.state);
    // A refusal reloads from the server: the edit is not kept.
    box.pending.push(() => { if (answer) box.state = before; resolve(answer); });
  });
  const flush = async () => { while (box.pending.length) { box.pending.shift()!(); await new Promise((r) => setImmediate(r)); } };
  const { default: AlignmentCheck } = loadModule('app/tools/alignment-check.tsx', {
    react, 'react-i18next': { useTranslation: () => ({ t: (key: string) => key }) }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'expo-router': { Stack: { Screen: 'SS' }, router: { replace: (r: string) => box.routes.push(r) } },
    'react-native': { StyleSheet: { create: (o: any) => o }, Switch: 'Switch', Text: 'Text', View: 'View' },
    '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Jordan', helper: true, round: '2026-11', demo: false }) },
    '@/components/ui': new Proxy({}, { get: (_o, key) => String(key) }),
    '@/lib/errors': { friendlyError: (m: string) => `friendly:${m}` }, '@/lib/id': { uid: () => 'r1' }, '@/lib/limits': loadModule('src/lib/limits.ts', {}),
    '@/lib/together': {
      alignmentQuestions: () => [{ key: 'a' }, { key: 'b' }],
      checkTakers: () => [me, { id: 'm2' }, { id: 'm3' }],
      myResponse: (st: any, id: string, round: string) => st.alignment.find((r: any) => r.memberId === id && r.round === round),
    },
    // The old screen used the fire-and-forget update: it goes through the same answers, so a refusal is just as lost.
    '@/store/FamilyStore': { useFamily: () => ({ state: box.state, me, update: (fn: any) => { save(fn); }, save }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 }, '@/components/ChoicePressable': { ChoicePressable: 'CP' },
  });
  const render = () => { k = 0; return all(AlignmentCheck()); };
  return { render, box, flush, leave: () => cleanups.forEach((c) => c()) };
}

// Answer both questions (4 and 2), then the last step.
function toSave(m: ReturnType<typeof mount>) {
  m.render().filter((x) => x.type === 'CP')[3].props.onPress();
  m.render().find((x) => x.props?.title === 'check.next').props.onPress();
  m.render().filter((x) => x.type === 'CP')[1].props.onPress();
  m.render().find((x) => x.props?.title === 'check.next').props.onPress();
  m.render().find((x) => x.type === 'Field').props.onChangeText('More help on weekends');
}
const saveBtn = (nodes: any[]) => nodes.find((x) => x.type === 'Button' && x.props.icon === 'checkmark');

test('a refused save stays on the check with the reason and the answers; Save again then leaves', async () => {
  const m = mount(['offline']);
  toSave(m);
  const pressed = saveBtn(m.render()).props.onPress();
  await m.flush(); await pressed;
  let nodes = m.render();
  assert.deepEqual(m.box.routes, [], 'still on the check');
  assert.ok(text(nodes).includes('friendly:offline'));
  assert.equal(m.box.state.alignment.length, 0);
  assert.equal(nodes.find((x) => x.type === 'Field').props.value, 'More help on weekends');
  assert.equal(saveBtn(nodes).props.disabled, false);
  const again = saveBtn(nodes).props.onPress();
  await m.flush(); await again;
  assert.deepEqual(m.box.routes, ['/tools/alignment']);
  assert.deepEqual(m.box.state.alignment[0].answers, { a: 4, b: 2 });
  assert.equal(m.box.state.alignment[0].need, 'More help on weekends');
});

test('Save is disabled while it saves; a second tap saves nothing more and it leaves only once saved', async () => {
  const m = mount([]);
  toSave(m);
  const pressed = saveBtn(m.render()).props.onPress();
  const btn = saveBtn(m.render());
  assert.equal(btn.props.disabled, true);
  assert.deepEqual(m.box.routes, [], 'not before the save answers');
  btn.props.onPress();
  await m.flush(); await pressed;
  assert.equal(m.box.saves, 1);
  assert.deepEqual(m.box.routes, ['/tools/alignment']);
});

test('a save that answers after they left the check does not send them to the results', async () => {
  const m = mount([]);
  toSave(m);
  const pressed = saveBtn(m.render()).props.onPress();
  m.leave();
  await m.flush(); await pressed;
  assert.equal(m.box.state.alignment.length, 1, 'saved');
  assert.deepEqual(m.box.routes, []);
});
