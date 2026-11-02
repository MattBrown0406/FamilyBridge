// Aftercare: Add waits for the save. A refused Add keeps the plan with the reason and no "Added N"; a retry after a
// refusal that still inserted some rows adds only the missing ones, and "Added N" counts the plan's items once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, tick } from './helpers/module';

const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
const text = (nodes: any[]) => nodes.flatMap((x) => [x.props?.children, x.props?.title]).filter((c) => typeof c === 'string');

const plan = {
  readable: true, summary: 'Plan', meetingsPerWeek: null, meetingTypes: [], cautions: [], warningSigns: [], contacts: [],
  appointments: [{ kind: 'therapy', title: 'Therapy', provider: 'Dr. Lee', date: '2026-11-20', time: '10:00', repeats: null }],
  medications: [{ name: 'Naltrexone', dose: '50 mg', purpose: '', times: ['08:00'] }],
  goals: [{ title: 'Two meetings a week', why: '', steps: [] }],
};

// Each save takes the next answer: a string is a refusal; 'keep:...' is one whose read-back still has the
// appointments (that table's insert went through), any other refusal reloads with nothing.
function mount(refuse: (string | null)[]) {
  const slots: any[] = []; let k = 0;
  const react = {
    useState: (init: any) => { const i = k++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], (v: any) => (slots[i] = typeof v === 'function' ? v(slots[i]) : v)]; },
    useRef: (init: any) => { const i = k++; if (!(i in slots)) slots[i] = { current: init }; return slots[i]; },
    useEffect: () => { k++; },
  };
  const me = { id: 'm1', name: 'Dana', role: 'parent' };
  const box: any = {
    state: { familyId: 'f', members: [me, { id: 'lo', name: 'Jordan', role: 'recovery' }], appointments: [], medications: [], goals: [], careTeam: [], meetingGoals: {}, relapsePlan: { warningSigns: [], steps: [], whatWeWillNotDo: [] } },
    saves: 0, ids: 0,
  };
  const save = async (fn: any) => {
    box.saves++;
    const answer = refuse.length ? refuse.shift()! : null;
    const before = box.state;
    const after = fn(box.state);
    box.state = after;
    await tick();
    if (answer?.startsWith('keep:')) box.state = { ...before, appointments: after.appointments };
    else if (answer) box.state = before;
    return answer;
  };
  const ui = new Proxy({}, { get: (_o, key) => (key === 'isPickable' ? (ms: any[], id: string) => ms.some((m) => m.id === id) : String(key)) });
  const { default: Aftercare } = loadModule('app/tools/aftercare.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, '@/components/AiConsent': { useAiConsent: () => ({ request: async () => true }) },
    '@/components/PlusUpsell': { PlusUpsell: 'PU', usePlus: () => true }, 'expo-router': { router: { push() {} }, Stack: { Screen: 'SS' } },
    react, 'react-i18next': { useTranslation: () => ({ t: (key: string) => key }) }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-native': { View: 'View' }, '@/components/docs/DocSource': { DocSource: 'DocSource' }, '@/components/ui': ui,
    '@/lib/dates': { fmtWhen: () => '' }, '@/lib/errors': { friendlyError: (m: string) => `friendly:${m}` }, '@/lib/labels': { apptName: (a: any) => a.title },
    '@/lib/docAi': { readDocument: async () => plan },
    '@/lib/aftercare': loadModule('src/lib/aftercare.ts', { '@/lib/id': { uid: () => `id${++box.ids}` }, '@/lib/dayKeys': { dayKey: (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` } }),
    '@/lib/scores': { recoveryDefault: () => 'lo' },
    '@/store/FamilyStore': { useFamily: () => ({ state: box.state, me, mode: 'demo', update: (fn: any) => { void save(fn); }, save }) },
    '@/theme': { colors: {}, space: () => 0 }, '@/components/ChoicePressable': { ChoicePressable: 'CP' },
  });
  const render = () => { k = 0; return all(Aftercare()); };
  return { render, box };
}
const addBtn = (nodes: any[]) => nodes.find((x) => x.type === 'Button' && x.props.icon === 'add-circle');
async function read(m: ReturnType<typeof mount>) {
  await m.render().find((x) => x.type === 'DocSource').props.onText('plan text');
}

test('a refused Add keeps the plan with the reason, and no "Added"', async () => {
  const m = mount(['offline']);
  await read(m);
  await addBtn(m.render()).props.onPress();
  const nodes = m.render();
  assert.ok(!text(nodes).includes('done.title'));
  assert.ok(text(nodes).includes('friendly:offline'));
  assert.ok(addBtn(nodes), 'the plan is still there to add');
  assert.equal(m.box.state.medications.length, 0);
});

test('Add is disabled while it saves', async () => {
  const m = mount([]);
  await read(m);
  const pressed = addBtn(m.render()).props.onPress();
  assert.equal(addBtn(m.render()).props.disabled, true);
  await pressed;
  assert.ok(text(m.render()).includes('done.title'));
});

test('a refusal that still inserted the appointment: Add again adds the rest once and no second appointment', async () => {
  const m = mount(['keep:not saved']);
  await read(m);
  await addBtn(m.render()).props.onPress();
  assert.equal(m.box.state.appointments.length, 1);
  assert.equal(m.box.state.medications.length, 0);
  await addBtn(m.render()).props.onPress();
  assert.equal(m.box.state.appointments.length, 1, 'one appointment');
  assert.equal(m.box.state.medications.length, 1);
  assert.equal(m.box.state.goals.length, 1);
  const done = m.render().find((x) => x.type === 'H2' && x.props.children === 'done.title');
  assert.ok(done, 'Added shows');
});
