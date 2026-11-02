// Family meeting: Enter plus the Add button (both before the field clears) add one agenda item, and a second
// tap on Finish before the saved screen shows saves one meeting record.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

function hooks() {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { at++; },
  };
  return { react, slots, reset: () => { at = 0; } };
}
const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
const common = { 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
  '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'SS' }, router: { push() {}, replace() {} } },
  '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/theme': { colors: {}, radius: {}, space: () => 0, textColor: (c: string) => c }, '@/components/ChoicePressable': { ChoicePressable: 'CP' } };
let n = 0;
function store() {
  const box = { state: { familyId: 'f', members: [{ id: 'm1', name: 'Dana', color: '#000', role: 'helper' }], agenda: [] as any[], familyMeetings: [] as any[], pacts: [], wins: [], nextFamilyMeeting: null as string | null } };
  const me = box.state.members[0];
  return { box, family: { useFamily: () => ({ state: box.state, me, member: () => me, update: (fn: any) => { box.state = fn(box.state); }, save: async (fn: any) => { box.state = fn(box.state); return null; } }) } };
}

test('agenda: Enter and the Add button on the same text add it once; typing it again adds it again', () => {
  const h = hooks(); const s = store();
  const { default: FamilyMeeting } = loadModule('app/tools/family-meeting.tsx', {
    ...common, react: h.react, 'react-native': { View: 'View' }, '@/components/together/PastMeetings': { PastMeetings: 'PM' }, '@/components/together/WeekSummaryCard': { WeekSummaryCard: 'WS' },
    '@/lib/dates': { addDays: (d: Date) => d, fmtWhen: () => '', meetingIsPast: () => false }, '@/lib/errors': { friendlyError: (m: string) => m }, '@/lib/id': { uid: () => `id${n++}` }, '@/store/FamilyStore': s.family,
  });
  const render = () => { h.reset(); return all(FamilyMeeting()); };
  render().find((x) => x.type === 'Field').props.onChangeText('Curfew');
  const nodes = render();
  nodes.find((x) => x.type === 'Field').props.onSubmitEditing();
  nodes.find((x) => x.props?.title === 'common:actions.add').props.onPress();
  assert.equal(s.box.state.agenda.length, 1);
  render().find((x) => x.type === 'Field').props.onChangeText('Curfew');
  render().find((x) => x.props?.title === 'common:actions.add').props.onPress();
  assert.equal(s.box.state.agenda.length, 2, 'a new entry with the same words is still added');
});

test('meeting run: two taps on Finish save one meeting', () => {
  const h = hooks(); const s = store();
  const { default: MeetingRun } = loadModule('app/tools/meeting-run.tsx', {
    ...common, react: h.react, 'react-native': { Text: 'Text', View: 'View' }, '@/components/together/WeekSummaryCard': { WeekSummaryCard: 'WS' },
    '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Jordan', helper: true, current: null }) },
    '@/lib/dates': { addDays: (d: Date, k: number) => new Date(d.getTime() + k * 864e5), relTime: () => '' }, '@/lib/id': { uid: () => `id${n++}` }, '@/lib/limits': { clip: (x: string) => x, overLimit: () => false }, '@/lib/meetingNext': { nextMeetingAfter: () => '' }, '@/lib/errors': { friendlyError: (m: string) => m },
    '@/lib/scores': { familyMembers: (st: any) => st.members }, '@/lib/together': { currentPact: () => null, PACT_LINES: 10, splitTopic: () => null }, '@/store/FamilyStore': s.family,
  });
  const render = () => { h.reset(); return all(MeetingRun()); };
  for (let i = 0; i < 5; i++) render().find((x) => x.props?.title === 'check.next').props.onPress();
  const finish = render().find((x) => x.props?.title === 'meeting.finish').props.onPress;
  finish(); finish();
  assert.equal(s.box.state.familyMeetings.length, 1);
});
