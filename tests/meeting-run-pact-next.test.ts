// Family meeting run: a decision longer than a pact line (200) can't be ticked for the pact and says so, and a ticked
// one is kept to 200 while typing (it used to be cut at save with no message). Finishing on the scheduled day, even
// a little early, moves the next meeting a week on at the same time of day.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadModule } from './helpers/module';

const source = (p: string) => (process.env.AUDIT_BASELINE ? execFileSync('git', ['show', `${process.env.AUDIT_BASELINE}:${p}`], { encoding: 'utf8' }) : readFileSync(p, 'utf8'));
const exists = (p: string) => { try { source(p); return true; } catch { return false; } };
const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
const at = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(y, mo - 1, d, h, mi);

function mount(nextFamilyMeeting: string | null, now: Date) {
  const slots: any[] = []; let k = 0;
  const react = {
    useState: (init: any) => { const i = k++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], (v: any) => (slots[i] = typeof v === 'function' ? v(slots[i]) : v)]; },
    useRef: (init: any) => { const i = k++; if (!(i in slots)) slots[i] = { current: init }; return slots[i]; },
    useEffect: () => { k++; },
  };
  const me = { id: 'm1', name: 'Dana', color: '#000', role: 'parent' };
  const pact = { id: 'p', version: 1, body: { will: ['a'], wont: [] } };
  const box: any = { state: { familyId: 'f', members: [me], agenda: [], familyMeetings: [], pacts: [pact], wins: [], nextFamilyMeeting } };
  const limits = loadModule('src/lib/limits.ts', {});
  const RealDate = Date;
  const FixedDate: any = class extends RealDate { constructor(...a: any[]) { super(...((a.length ? a : [now.getTime()]) as [])); } static now() { return now.getTime(); } };
  const { default: MeetingRun } = loadModule('app/tools/meeting-run.tsx', {
    react, 'react-i18next': { useTranslation: () => ({ t: (key: string) => key }) }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'SS' }, router: { replace() {} } },
    '@/components/ui': new Proxy({}, { get: (_o, key) => String(key) }), '@/theme': { colors: {}, radius: {}, space: () => 0, textColor: (c: string) => c }, '@/components/ChoicePressable': { ChoicePressable: 'CP' },
    'react-native': { Text: 'Text', View: 'View' }, '@/components/together/WeekSummaryCard': { WeekSummaryCard: 'WS' },
    '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Jordan', helper: true, current: null }) },
    '@/lib/dates': { addDays: (d: Date, n: number) => new RealDate(d.getTime() + n * 864e5), relTime: () => '' }, '@/lib/id': { uid: () => 'id' }, '@/lib/limits': limits,
    ...(exists('src/lib/meetingNext.ts') ? { '@/lib/meetingNext': loadModule('src/lib/meetingNext.ts', {}) } : {}),
    '@/lib/scores': { familyMembers: (st: any) => st.members },
    '@/lib/together': { currentPact: (st: any) => st.pacts[0], PACT_LINES: 20, splitTopic: () => null },
    '@/store/FamilyStore': { useFamily: () => ({ state: box.state, me, member: () => me, update: (fn: any) => { box.state = fn(box.state); }, save: async (fn: any) => { box.state = fn(box.state); return null; } }) }, '@/lib/errors': { friendlyError: (m: string) => m },
  }, { Date: FixedDate });
  const render = () => { k = 0; return all(MeetingRun()); };
  return { render, box };
}
const toDecide = (m: ReturnType<typeof mount>) => { for (let i = 0; i < 4; i++) m.render().find((x) => x.props?.title === 'check.next').props.onPress(); return m.render(); };

test('a decision longer than a pact line cannot be ticked and says why; a ticked one is held to 200', () => {
  const m = mount(null, at(2026, 11, 2, 19));
  toDecide(m).find((x) => x.type === 'Field').props.onChangeText('x'.repeat(250));
  let nodes = m.render();
  const box = nodes.find((x) => x.type === 'CP' && x.props.accessibilityRole === 'checkbox');
  assert.equal(box.props.disabled, true);
  assert.ok(nodes.some((x) => x.type === 'Small' && x.props.children === 'meeting.pactTooLong'));
  // Short enough: ticked, and the field then takes no more than a pact line.
  nodes.find((x) => x.type === 'Field').props.onChangeText('Weekly dinner');
  m.render().find((x) => x.type === 'CP' && x.props.accessibilityRole === 'checkbox').props.onPress();
  nodes = m.render();
  assert.equal(nodes.find((x) => x.type === 'Field').props.maxLength, 200);
  assert.ok(!nodes.some((x) => x.props?.children === 'meeting.pactTooLong'));
  for (const l of ['en', 'es']) assert.match(JSON.parse(source(`src/locales/${l}/together.json`)).meeting.pactTooLong, /\{\{max\}\}/);
});

test('finishing just before the scheduled time today moves the next meeting a week on, same time', async () => {
  const m = mount(at(2026, 11, 2, 19).toISOString(), at(2026, 11, 2, 18, 30));
  toDecide(m);
  m.render().find((x) => x.props?.title === 'check.next').props.onPress();
  await m.render().find((x) => x.props?.title === 'meeting.finish').props.onPress();
  assert.equal(m.box.state.nextFamilyMeeting, at(2026, 11, 9, 19).toISOString());
});

test('the next meeting after finishing: a later day stays; today or past moves on by weeks; none is a week on at 7 PM', () => {
  if (!exists('src/lib/meetingNext.ts')) assert.fail('nextMeetingAfter');
  const { nextMeetingAfter } = loadModule('src/lib/meetingNext.ts', {});
  const now = at(2026, 11, 2, 18, 30);
  assert.equal(nextMeetingAfter(at(2026, 11, 4, 19).toISOString(), now), at(2026, 11, 4, 19).toISOString(), 'still ahead');
  assert.equal(nextMeetingAfter(at(2026, 11, 2, 19).toISOString(), now), at(2026, 11, 9, 19).toISOString(), 'today, a little later');
  assert.equal(nextMeetingAfter(at(2026, 11, 2, 17).toISOString(), now), at(2026, 11, 9, 17).toISOString(), 'today, earlier');
  assert.equal(nextMeetingAfter(at(2026, 10, 29, 19).toISOString(), now), at(2026, 11, 5, 19).toISOString(), 'last week: the next one ahead');
  // Weeks ago, on the same weekday: not tonight (that is the meeting just held), the week after.
  assert.equal(nextMeetingAfter(at(2026, 10, 12, 19).toISOString(), now), at(2026, 11, 9, 19).toISOString(), 'weeks ago');
  assert.equal(nextMeetingAfter(at(2026, 10, 13, 19).toISOString(), now), at(2026, 11, 3, 19).toISOString(), 'weeks ago, another weekday');
  assert.equal(nextMeetingAfter(undefined, now), at(2026, 11, 9, 19).toISOString(), 'none');
});
