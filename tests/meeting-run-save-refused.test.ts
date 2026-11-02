// Family meeting run: Finish waits for the save. A refused meeting stays on the run with the reason and everything
// typed, so Finish can be tried again; Finish can't be tapped twice while it saves; a meeting that saved while the
// pact lines were refused (another helper changed the pact) says the decisions weren't added.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadModule } from './helpers/module';

const source = (p: string) => (process.env.AUDIT_BASELINE ? execFileSync('git', ['show', `${process.env.AUDIT_BASELINE}:${p}`], { encoding: 'utf8' }) : readFileSync(p, 'utf8'));
const exists = (p: string) => { try { source(p); return true; } catch { return false; } };
const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
const text = (nodes: any[]) => nodes.flatMap((x) => [x.props?.children, x.props?.title]).filter((c) => typeof c === 'string');

// `refuse` answers each save in turn: a string is a refusal (the store reloads, so the edit is not kept), null saves.
// 'keep:...' is a refusal whose read-back still has the edit (one part of the save went through, another didn't).
function mount(refuse: (string | null)[]) {
  const slots: any[] = []; let k = 0;
  const react = {
    useState: (init: any) => { const i = k++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], (v: any) => (slots[i] = typeof v === 'function' ? v(slots[i]) : v)]; },
    useRef: (init: any) => { const i = k++; if (!(i in slots)) slots[i] = { current: init }; return slots[i]; },
    useEffect: () => { k++; },
  };
  const me = { id: 'm1', name: 'Dana', color: '#000', role: 'parent' };
  const pact = { id: 'p', version: 1, body: { will: ['a'], wont: [] } };
  const box: any = { state: { familyId: 'f', members: [me], agenda: [], familyMeetings: [], pacts: [pact], wins: [], nextFamilyMeeting: null }, saves: 0, ids: 0, pending: [] as (() => void)[] };
  const save = (fn: any) => new Promise<string | null>((resolve) => {
    box.saves++;
    const answer = refuse.length ? refuse.shift()! : null;
    const before = box.state;
    box.state = fn(box.state);
    box.pending.push(() => { if (answer && !answer.startsWith('keep:')) box.state = before; resolve(answer); });
  });
  const flush = async () => { while (box.pending.length) { box.pending.shift()!(); await new Promise((r) => setImmediate(r)); } };
  const { default: MeetingRun } = loadModule('app/tools/meeting-run.tsx', {
    react, 'react-i18next': { useTranslation: () => ({ t: (key: string) => key }) }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'SS' }, router: { replace() {} } },
    '@/components/ui': new Proxy({}, { get: (_o, key) => String(key) }), '@/theme': { colors: {}, radius: {}, space: () => 0, textColor: (c: string) => c }, '@/components/ChoicePressable': { ChoicePressable: 'CP' },
    'react-native': { Text: 'Text', View: 'View' }, '@/components/together/WeekSummaryCard': { WeekSummaryCard: 'WS' },
    '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Jordan', helper: true, current: null }) },
    '@/lib/dates': { addDays: (d: Date, n: number) => new Date(d.getTime() + n * 864e5), relTime: () => '' }, '@/lib/id': { uid: () => `id${++box.ids}` }, '@/lib/limits': loadModule('src/lib/limits.ts', {}),
    ...(exists('src/lib/meetingNext.ts') ? { '@/lib/meetingNext': loadModule('src/lib/meetingNext.ts', {}) } : {}),
    '@/lib/scores': { familyMembers: (st: any) => st.members },
    '@/lib/together': { currentPact: (st: any) => st.pacts[0], PACT_LINES: 20, splitTopic: () => null },
    // The old screen used the fire-and-forget update: it goes through the same answers, so a refusal is just as lost.
    '@/store/FamilyStore': { useFamily: () => ({ state: box.state, me, member: () => me, update: (fn: any) => { save(fn); }, save }) },
    '@/lib/errors': { friendlyError: (m: string) => `friendly:${m}` },
  });
  const render = () => { k = 0; return all(MeetingRun()); };
  return { render, box, flush };
}

// To the decisions step, one ticked for the pact, then the last step with Finish.
function toFinish(m: ReturnType<typeof mount>) {
  for (let i = 0; i < 4; i++) m.render().find((x) => x.props?.title === 'check.next').props.onPress();
  m.render().find((x) => x.type === 'Field').props.onChangeText('Weekly dinner');
  m.render().find((x) => x.type === 'CP' && x.props.accessibilityRole === 'checkbox').props.onPress();
  m.render().find((x) => x.props?.title === 'check.next').props.onPress();
}
const finishBtn = (nodes: any[]) => nodes.find((x) => x.type === 'Button' && x.props.icon === 'checkmark');

test('a refused meeting stays on the run with the reason; Finish works again and then saves', async () => {
  const m = mount(['offline']);
  toFinish(m);
  const pressed = finishBtn(m.render()).props.onPress();
  await m.flush(); await pressed;
  let nodes = m.render();
  assert.ok(!text(nodes).includes('meeting.saved'), 'not the saved screen');
  assert.ok(text(nodes).includes('friendly:offline'), 'the reason is shown');
  assert.equal(m.box.state.familyMeetings.length, 0);
  // Back on the decisions step, what was typed is still there.
  nodes.find((x) => x.props?.title === 'check.back').props.onPress();
  assert.equal(m.render().find((x) => x.type === 'Field').props.value, 'Weekly dinner');
  m.render().find((x) => x.props?.title === 'check.next').props.onPress();
  const again = finishBtn(m.render()).props.onPress();
  await m.flush(); await again;
  nodes = m.render();
  assert.ok(text(nodes).includes('meeting.saved'));
  assert.equal(m.box.state.familyMeetings.length, 1);
  assert.deepEqual(m.box.state.pacts[0].body.will, ['a', 'Weekly dinner']);
  assert.ok(!text(nodes).includes('meeting.pactNotSaved'));
});

test('Finish is disabled while the meeting saves, and a second tap saves nothing more', async () => {
  const m = mount([]);
  toFinish(m);
  const pressed = finishBtn(m.render()).props.onPress();
  const btn = finishBtn(m.render());
  assert.equal(btn.props.disabled, true);
  assert.ok(!text(m.render()).includes('meeting.saved'), 'nothing claims saved before the save answers');
  btn.props.onPress();
  await m.flush(); await pressed;
  assert.equal(m.box.state.familyMeetings.length, 1);
  assert.ok(text(m.render()).includes('meeting.saved'));
});

test('the meeting saved but the pact lines were refused: the saved screen says the decisions were not added', async () => {
  const m = mount([null, 'stale pact']);
  toFinish(m);
  const pressed = finishBtn(m.render()).props.onPress();
  await m.flush(); await pressed;
  const nodes = m.render();
  assert.ok(text(nodes).includes('meeting.saved'));
  assert.ok(text(nodes).includes('meeting.pactNotSaved'));
  assert.equal(m.box.state.familyMeetings.length, 1, 'the meeting is kept');
  assert.deepEqual(m.box.state.pacts[0].body.will, ['a'], 'the pact is as the server has it');
  for (const l of ['en', 'es']) assert.match(JSON.parse(source(`src/locales/${l}/together.json`)).meeting.pactNotSaved, /\{\{reason\}\}/);
});

test('a refusal after the meeting row went in (another part of the save failed): Finish again keeps one meeting', async () => {
  const m = mount(['keep:not saved']);
  toFinish(m);
  const pressed = finishBtn(m.render()).props.onPress();
  await m.flush(); await pressed;
  assert.equal(m.box.state.familyMeetings.length, 1, 'the server has the meeting row');
  assert.ok(text(m.render()).includes('friendly:keep:not saved'));
  const again = finishBtn(m.render()).props.onPress();
  await m.flush(); await again;
  assert.equal(m.box.state.familyMeetings.length, 1, 'not saved twice');
  assert.ok(text(m.render()).includes('meeting.saved'));
  assert.deepEqual(m.box.state.pacts[0].body.will, ['a', 'Weekly dinner']);
});
