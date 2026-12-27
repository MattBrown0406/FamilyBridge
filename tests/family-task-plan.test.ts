import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';
import { miniReact, nodes } from './helpers/miniReact';

function mountTask() {
  const m = miniReact();
  const link = {
    id: 'l1',
    orgId: 'o1',
    status: 'active',
    kind: 'ongoing',
    familyId: 'f1',
    scopes: { plan: true },
    guidance: '',
    aiAllowed: false,
  };
  const task = { id: 'task', familyId: 'f1', orgId: 'o1', title: 'Planning' };
  const care = {
    links: [link],
    orgs: [{ id: 'o1', name: 'Alpha', kind: 'therapist' }],
    staff: [],
    messages: [],
    tasks: [task],
    sessions: [],
    access: [],
    handoffs: [],
  };
  let state: any = { care, familyId: 'f1', goals: [], boundaries: [] };
  const { default: Screen } = loadModule('app/tools/professional/[orgId].tsx', {
    '@/lib/id': { uid: () => 'draft-id' },
    '@expo/vector-icons': { Ionicons: 'I' },
    '@/store/careMap': { isLinkLive: () => link.status === 'active', serverNowMs: (n = Date.now()) => n },
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({ orgId: 'o1' }) },
    react: m.react,
    'react/jsx-runtime': { jsx: m.jsx, jsxs: m.jsx, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, a?: any) => (a?.name ? `${k}:${a.name}` : k) }) },
    'react-native': { Switch: 'Switch', View: 'V' },
    '@/components/care/Segmented': { Segmented: 'Seg' },
    '@/components/care/ScopeToggles': { ScopeToggles: 'ST' },
    '@/components/care/TaskList': { TaskList: 'TL' },
    '@/components/care/Thread': { Thread: 'TH' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { fmtWhen: () => '', relTime: () => '' },
    '@/lib/errors': { friendlyError: () => 'auth:errors.generic' },
    '@/lib/handoffs': { familyPendingHandoffs: () => [] },
    '@/lib/signals': { medianReplyHours: () => null },
    '@/lib/useNow': { useNow: () => Date.now() },
    '@/store/FamilyStore': {
      useFamily: () => ({
        save: async (edit: any) => {
          state = edit(state);
          return null;
        },
        state,
        member: () => undefined,
        me: { id: 'm1' },
      }),
    },
    '@/components/care/HandoffReview': { HandoffReview: 'HR' },
    '@/store/useCare': {
      useCare: () => ({
        care,
        canDecide: true,
        sendMessage: async () => 'saved',
        toggleTask: async () => null,
        canToggleTask: () => true,
        setScopes: async () => null,
        setLinkAi: async () => null,
        disconnect: async () => null,
      }),
    },
    '@/theme': { colors: {}, space: () => 0 },
  });

  const screen = () => m.render(() => Screen());
  nodes(screen())
    .find((n) => n.type === 'Seg')
    .props.onChange('tasks');
  const plan = nodes(screen()).find((n) => n.type === 'TL').props.plan;
  const form = () => nodes(m.render(() => plan(task)));
  const press = (key: string) =>
    form()
      .find((n) => n.props?.title === 'starter.plan.' + key)
      .props.onPress();
  const type = (key: string, value: string) =>
    form()
      .find((n) => n.props?.label === 'starter.plan.' + key)
      .props.onChangeText(value);
  return { state: () => state, press, type, link, form };
}

test('Task suggestions require family review and never complete the task', async () => {
  const g = mountTask();
  g.press('startGoal');
  assert.equal(g.state().goals.length, 0);
  g.type('goalTitle', 'Practice together');
  g.type('step', 'Pick a time');
  g.press('saveGoal');
  await new Promise((r) => setImmediate(r));
  assert.equal(g.state().goals[0].ownerId, 'family');
  assert.deepEqual(g.state().goals[0].steps, [{ text: 'Pick a time', done: false }]);
  assert.equal(g.state().care.tasks[0].doneAt, undefined);
  const b = mountTask();
  b.press('startBoundary');
  b.type('ifLabel', 'A new request comes in');
  b.type('thenLabel', 'Discuss it first');
  b.form().find(n => n.type === 'Chips').props.onChange('money');
  b.press('saveBoundary');
  assert.equal(b.state().boundaries[0].category, 'money');
  assert.deepEqual(b.state().boundaries[0].agreements, { m1: 'agree' });
  assert.deepEqual(b.state().boundaries[0].log, []);
  const lost = mountTask();
  lost.press('startGoal');
  lost.type('step', 'Check in');
  lost.link.status = 'revoked';
  lost.press('saveGoal');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(lost.state().goals, []);
});
