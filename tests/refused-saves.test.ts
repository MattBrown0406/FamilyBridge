// A refused save keeps what was typed and says why; only an answer of "saved" closes, clears or shows success. Each test
// runs the real screen with its boundaries replaced, and a store that takes a refused edit back, as FamilyStore does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule, tick } from './helpers/module';

const names = () => new Proxy({}, { get: (_o, k) => (k === '__esModule' ? true : String(k)) });
const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children), ...all(n.props?.action)]);
const ONE_MOMENT = 'common:actions.oneMoment';

/** Answers come from `answer` in the order the saves were made. `keepOnRefusal` is a refusal that left part of the edit saved. */
function familyStore(initial: any, keepOnRefusal?: (before: any, edited: any) => any) {
  const box: any = { state: initial, calls: 0, answers: [] as ((v: string | null) => void)[] };
  box.answer = async (v: string | null) => { box.answers.shift()(v); await tick(); };
  box.save = (fn: any) => {
    box.calls++;
    const before = box.state;
    const edited = fn(before);
    box.state = edited;
    return new Promise((resolve) => box.answers.push(resolve)).then((refused) => {
      if (refused) box.state = keepOnRefusal ? keepOnRefusal(before, edited) : before;
      return refused;
    });
  };
  box.update = (fn: any) => { box.state = fn(box.state); };
  return box;
}

const base = () => ({
  familyId: 'f1', familyName: 'Lee', premium: false, stage: 'recovery',
  members: [{ id: 'dana', name: 'Dana', role: 'parent', userId: 'u1', color: '#000' }, { id: 'jordan', name: 'Jordan', role: 'recovery', userId: 'u2', color: '#111' }],
  goals: [], meetings: [], meetingGoals: {}, appointments: [], medications: [], doseLogs: [], boundaries: [], drugTests: [], labs: [], labKits: [], trustSteps: [], wins: [], agenda: [], asks: [], familyMeetings: [], pacts: [], scripts: [], alignment: [], careTeam: [],
  progress: [], recoveryStartDay: '2026-01-01', relapsePlan: { warningSigns: [], steps: [], whatWeWillNotDo: [] },
});

function mount(path: string, store: any, given: Record<string, any> = {}, mode = 'synced') {
  const slots: any[] = [];
  let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { at++; },
    useCallback: (f: any) => f,
    useMemo: (f: any) => f(),
  };
  const baseDeps: Record<string, any> = {
    react,
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'Fragment' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    '@/theme': { colors: names(), radius: names(), memberPalette: ['#000'], space: (n: number) => n * 4, textColor: (c: string) => c },
    'react-native': new Proxy({ Platform: { OS: 'ios' }, StyleSheet: { create: (x: any) => x, absoluteFill: {} } } as any, { get: (o, k) => (k in o ? o[k] : String(k)) }),
    'expo-router': { Stack: { Screen: 'SS' }, router: { replace() {}, push() {} }, useLocalSearchParams: () => ({}) },
    '@/components/ui': new Proxy({ isPickable: () => true }, { get: (o: any, k) => (k in o ? o[k] : String(k)) }),
    '@/lib/errors': { friendlyError: (m: string) => `friendly:${m}` },
    '@/lib/id': { uid: (() => { let n = 0; return () => `id${n++}`; })() },
    '@/lib/limits': { LIMITS: {}, overLimit: () => false, limitTyped: (_a: string, b: string) => b, clip: (s: string) => s, centsAmount: (n: number) => n, parseRefillDays: () => 30, MAX_REFILL_DAYS: 3650 },
    '@/store/FamilyStore': { useFamily: () => ({ state: store.state, me: store.state.members[0], member: (id: string) => store.state.members.find((m: any) => m.id === id), mode, update: store.update, save: store.save, refresh: async () => {}, reset() {}, signOut() {}, leaveDemo() {}, isAdmin: false }) },
    ...given,
  };
  const deps = new Proxy(baseDeps, { has: () => true, get: (o, k) => (k in o ? o[k as string] : names()) });
  const mod = loadModule(path, deps);
  const nodes = () => { at = 0; return all(mod.default()); };
  const button = (title: string) => nodes().find((n) => n.type === 'Button' && n.props.title === title);
  const shows = (text: string) => nodes().some((n) => n.props?.children === text || n.props?.text === text);
  return { nodes, button, shows };
}

const days = { addDays: (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; }, dayKey: () => '2026-11-01', daysBetween: () => 0, fmtClock: (x: string) => x, fmtDay: () => '', fmtWhen: () => '', parseDay: () => new Date(), relTime: () => '' };
const together = { useTogether: () => ({ lovedName: 'Jordan', helper: true, demo: false, current: null, previous: null, rounds: [], round: 'r' }) };

const SHEETS: { path: string; open: string; sheet: string; fields: string[]; save: string; given?: Record<string, any>; mode?: string }[] = [
  { path: 'app/tools/goals.tsx', open: 'addGoal', sheet: 'newGoal', fields: ['goalLabel', 'whyLabel'], save: 'saveGoal' },
  { path: 'app/tools/meetings.tsx', open: 'logMeeting', sheet: 'logMeeting', fields: ['sheet.name', 'sheet.takeaway'], save: 'common:actions.save',
    given: { '@/lib/dates': days, '@/lib/scores': { familyMembers: (s: any) => s.members, meetingsThisWeek: () => 0 } } },
  { path: 'app/tools/appointments.tsx', open: 'add', sheet: 'add', fields: ['sheet.title', 'sheet.provider'], save: 'common:actions.save',
    given: { '@/lib/dates': days, '@/lib/labels': { apptName: (a: any) => a.title }, '@/lib/scores': { apptAttendance: () => null, canManageFamily: () => true, pct: () => '', recoveryDefault: () => 'jordan', recoveryMember: () => undefined } } },
  { path: 'app/tools/medications.tsx', open: 'add', sheet: 'add', fields: ['sheet.name', 'sheet.dose'], save: 'common:actions.save',
    given: { '@/lib/dates': days, '@/lib/useNow': { useNow: () => Date.now() }, '@/lib/scores': { beforeMedStart: () => false, doseSlots: () => [], managesMedsFor: () => true, medAdherence: () => null, pct: () => '', visibleMeds: () => [] } } },
  { path: 'app/tools/boundaries.tsx', open: 'propose', sheet: 'propose', fields: ['ifLabel', 'thenLabel'], save: 'sendForAgreement',
    given: { '@/lib/dates': days, '@/lib/scores': { canManageFamily: () => true, answeringMembers: () => [], boundaryAlignment: () => null, pct: () => '' } } },
  { path: 'app/tools/drug-tests.tsx', open: 'add', sheet: 'add', fields: ['sheet.note'], save: 'common:actions.save',
    given: { '@/lib/dates': days, '@/components/AiConsent': { useAiConsent: () => ({ request: async () => true }) }, '@/components/PlusUpsell': { PlusUpsell: 'PU', usePlus: () => true }, '@/lib/aftercare': { labDay: () => null }, '@/lib/supabase': { supabase: null },
      '@/lib/scores': { canManageFamily: () => true, recoveryDefault: () => 'jordan', recoveryMember: () => undefined, recoveryMemberIds: () => [] }, '@/lib/drugTests': { familyLoggerGone: () => false, negativeStreak: () => 0, newestFirst: () => 0, RESULT_COLOR: {}, SUBSTANCES: [] } } },
  { path: 'app/tools/trust.tsx', open: 'trust.add', sheet: 'trust.add', fields: ['trust.stepTitle', 'trust.requirement'], save: 'common:actions.save',
    given: { '@/lib/dates': days, '@/components/together/useTogether': together, '@/lib/recoveryDays': { daysInRecovery: () => 0 }, '@/lib/together': { everyoneAgrees: () => false, signers: () => [], trustProgress: () => null } } },
  { path: 'app/tools/family.tsx', open: 'addMember', sheet: 'addMemberSheet', fields: ['name', 'relationLabel'], save: 'common:actions.add', mode: 'demo',
    given: { '@/lib/dates': days, '@/lib/scores': { canManageFamily: () => true }, '@/lib/recoveryDays': { savedStartDay: () => null }, '@/lib/labels': { memberRelation: () => '' }, '@/lib/supabase': { supabase: null } } },
];

for (const c of SHEETS) {
  test(`${c.path}: the sheet stays with what was typed until the answer, a refusal says why, a double tap saves once`, async () => {
    const store = familyStore(base());
    const s = mount(c.path, store, c.given, c.mode);
    const sheet = () => s.nodes().find((n) => n.type === 'Sheet' && n.props.title === c.sheet).props;
    const field = (label: string) => s.nodes().find((n) => n.props?.label === label).props;
    s.button(c.open).props.onPress();
    assert.equal(sheet().visible, true);
    for (const f of c.fields) field(f).onChangeText(`typed ${f}`);

    const firstTap = s.button(c.save).props.onPress;
    firstTap();
    firstTap(); // before any re-render
    assert.equal(store.calls, 1, 'a double tap saves once');
    assert.equal(s.button(ONE_MOMENT).props.disabled, true);
    sheet().onClose();
    assert.equal(sheet().visible, true, 'it can\'t be closed out from under the answer');

    await store.answer('refused');
    assert.equal(sheet().visible, true, 'still open after the refusal');
    for (const f of c.fields) assert.equal(field(f).value, `typed ${f}`, 'what was typed is kept');
    const reason = s.nodes().find((n) => n.props?.children === 'friendly:refused');
    assert.ok(reason, 'says why');
    assert.equal(reason.props.style.color, 'coralDeep');
    assert.equal(s.button(c.save).props.disabled, false, 'ready to try again');

    s.button(c.save).props.onPress();
    assert.ok(!s.shows('friendly:refused'), 'the old reason goes when trying again');
    await store.answer(null);
    assert.equal(store.calls, 2);
    assert.equal(sheet().visible, false, 'closes once saved');
    for (const f of c.fields) assert.equal(field(f).value, '', 'cleared once saved');
  });
}

const meetingRun = (store: any, guard: boolean[] = []) => mount('app/tools/meeting-run.tsx', store, {
  '@/lib/meetingNext': { nextMeetingAfter: () => null },
  '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Jordan', helper: true, current: null }) },
  '@/components/unsavedChanges': { useUnsavedGuard: (dirty: boolean) => guard.push(dirty) },
  '@/lib/dates': days,
  '@/lib/scores': { familyMembers: (st: any) => st.members },
  '@/lib/together': { currentPact: (st: any) => st.pacts[0] ?? null, PACT_LINES: 12, splitTopic: () => null },
});

test('meeting run: no "saved" on a refusal; the last step and the typed decision stay; trying again saves it', async () => {
  const store = familyStore(base());
  const s = meetingRun(store);
  for (let i = 0; i < 4; i++) s.button('check.next').props.onPress();
  s.nodes().find((n) => n.props?.placeholder === 'meeting.decisionPlaceholder').props.onChangeText('Curfew at ten');
  s.button('check.next').props.onPress();

  s.button('meeting.finish').props.onPress();
  assert.ok(!s.shows('meeting.saved'), 'not before the answer');
  assert.equal(s.button(ONE_MOMENT).props.disabled, true);
  assert.equal(s.button('check.back').props.disabled, true);
  await store.answer('refused');
  assert.ok(!s.shows('meeting.saved'), 'not on a refusal');
  assert.ok(s.shows('friendly:refused'));
  assert.ok(s.button('meeting.finish'), 'still on the last step');
  assert.equal(store.state.familyMeetings.length, 0);
  s.button('check.back').props.onPress();
  assert.ok(!s.shows('friendly:refused'), 'the reason is gone when going back to change something');
  assert.equal(s.nodes().find((n) => n.props?.placeholder === 'meeting.decisionPlaceholder').props.value, 'Curfew at ten');
  s.button('check.next').props.onPress();

  s.button('meeting.finish').props.onPress();
  await store.answer(null);
  assert.ok(s.shows('meeting.saved'));
  assert.deepEqual(store.state.familyMeetings[0].decisions, ['Curfew at ten']);
});

test('meeting run: leaving asks while a typed decision is unsaved, and not after it saved', async () => {
  const guard: boolean[] = [];
  const store = familyStore(base());
  const s = meetingRun(store, guard);
  const last = () => { s.nodes(); return guard[guard.length - 1]; };
  assert.equal(last(), false, 'nothing typed');
  for (let i = 0; i < 4; i++) s.button('check.next').props.onPress();
  s.nodes().find((n) => n.props?.placeholder === 'meeting.decisionPlaceholder').props.onChangeText('Curfew');
  assert.equal(last(), true);
  s.button('check.next').props.onPress();
  s.button('meeting.finish').props.onPress();
  await store.answer('refused');
  assert.equal(last(), true, 'still unsaved after a refusal');
  s.button('meeting.finish').props.onPress();
  await store.answer(null);
  assert.equal(last(), false);
});

test('meeting run: a refusal that left the meeting and a pact line saved adds neither again on the next try', async () => {
  const pact = { id: 'p', version: 1, body: { will: ['Old line'], wont: [], answers: {} } };
  // The read back after the refusal shows what did save: here the meeting and the pact, not the rest.
  const store = familyStore({ ...base(), pacts: [pact] }, (before, edited) => ({ ...before, familyMeetings: edited.familyMeetings, pacts: edited.pacts }));
  const s = meetingRun(store);
  for (let i = 0; i < 4; i++) s.button('check.next').props.onPress();
  s.nodes().find((n) => n.props?.placeholder === 'meeting.decisionPlaceholder').props.onChangeText('Curfew');
  s.nodes().find((n) => n.props?.accessibilityRole === 'checkbox').props.onPress();
  s.button('check.next').props.onPress();
  s.button('meeting.finish').props.onPress();
  await store.answer('refused');
  assert.equal(store.state.familyMeetings.length, 1);
  s.button('meeting.finish').props.onPress();
  await store.answer(null);
  assert.equal(store.state.familyMeetings.length, 1, 'one meeting');
  assert.deepEqual(store.state.pacts[0].body.will, ['Old line', 'Curfew'], 'one pact line');
});

test('before you say yes: "logged" only once saved; a refusal keeps the note', async () => {
  const store = familyStore(base());
  const s = mount('app/tools/ask.tsx', store, {
    '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Jordan', helper: true }) }, '@/lib/dates': days,
    '@/components/amount': { parseAmount: () => 5 }, '@/lib/together': { asksSince: () => [], currentPact: () => null },
    '@/types': { ASK_KINDS: ['help'], PACT_ANSWER_KINDS: [] },
  });
  s.nodes().find((n) => n.props?.accessibilityRole === 'radio').props.onPress();
  s.nodes().find((n) => n.props?.label === 'ask.note').props.onChangeText('Needs a ride');
  // The last radio group: how she responded.
  const radios = s.nodes().filter((n) => n.props?.accessibilityRole === 'radio');
  radios[radios.length - 1].props.onPress();
  s.button('ask.save').props.onPress();
  assert.ok(!s.shows('ask.saved'));
  await store.answer('refused');
  assert.ok(!s.shows('ask.saved'));
  assert.ok(s.shows('friendly:refused'));
  assert.equal(s.nodes().find((n) => n.props?.label === 'ask.note').props.value, 'Needs a ride');
  s.button('ask.save').props.onPress();
  await store.answer(null);
  assert.ok(s.shows('ask.saved'));
  assert.equal(store.state.asks.length, 1);
});

test('alignment check: stays on the screen until the answer, and a refusal keeps the private need', async () => {
  const replaced: string[] = [];
  const store = familyStore(base());
  const s = mount('app/tools/alignment-check.tsx', store, {
    'expo-router': { Stack: { Screen: 'SS' }, router: { replace: (p: string) => replaced.push(p) } },
    '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Jordan', helper: true, round: 'r', demo: false }) },
    '@/lib/together': { alignmentQuestions: () => [], checkTakers: () => [], myResponse: () => null },
  });
  s.nodes().find((n) => n.props?.label === 'check.needLabel').props.onChangeText('Someone to listen');
  s.button('check.save').props.onPress();
  assert.deepEqual(replaced, [], 'not before the answer');
  await store.answer('refused');
  assert.deepEqual(replaced, [], 'not on a refusal');
  assert.ok(s.shows('friendly:refused'));
  assert.equal(s.nodes().find((n) => n.props?.label === 'check.needLabel').props.value, 'Someone to listen');
  s.button('check.save').props.onPress();
  await store.answer(null);
  assert.deepEqual(replaced, ['/tools/alignment']);
});

test('aftercare: the plan stays on a refusal, "added" only once saved, and trying again adds only what didn\'t save', async () => {
  const plan = {
    readable: true, summary: 's', cautions: [], meetingsPerWeek: null, meetingTypes: [], warningSigns: [], contacts: [],
    appointments: [{ title: 'Therapy', kind: 'therapy', provider: 'Dr. A', date: '2027-01-05', time: '09:00', repeats: null }],
    medications: [{ name: 'Naltrexone', dose: '50 mg', purpose: '', times: ['08:00'] }],
    goals: [],
  };
  const aftercare = loadModule('src/lib/aftercare.ts', { '@/lib/id': { uid: (() => { let n = 0; return () => `row${n++}`; })() }, '@/lib/dayKeys': { dayKey: (d: Date = new Date()) => d.toISOString().slice(0, 10) } });
  // Each table saves on its own: here the appointment saved and the medication didn't.
  const store = familyStore(base(), (before, edited) => ({ ...before, appointments: edited.appointments }));
  const s = mount('app/tools/aftercare.tsx', store, {
    'expo-router': { Stack: { Screen: 'SS' }, router: { push() {} } },
    '@/components/AiConsent': { useAiConsent: () => ({ request: async () => true }) }, '@/components/PlusUpsell': { PlusUpsell: 'PU', usePlus: () => true },
    '@/components/docs/DocSource': { DocSource: 'DocSource' }, '@/lib/docAi': { readDocument: async () => plan }, '@/lib/aftercare': aftercare,
    '@/lib/dates': days, '@/lib/labels': { apptName: (a: any) => a.title }, '@/lib/scores': { recoveryDefault: () => 'dana' },
  });
  await s.nodes().find((n) => n.type === 'DocSource').props.onText('the plan');
  await tick();
  s.button('apply').props.onPress();
  assert.ok(!s.shows('done.title'));
  assert.ok(s.nodes().some((n) => n.type === 'Button' && n.props.title === 'startOver' && n.props.disabled), 'the plan can\'t be dropped while it saves');
  await store.answer('refused');
  assert.ok(!s.shows('done.title'));
  assert.ok(s.shows('friendly:refused'));
  assert.ok(s.button('apply'), 'the plan is still there');
  assert.equal(store.state.medications.length, 0);
  s.button('apply').props.onPress();
  await store.answer(null);
  assert.ok(s.shows('done.title'));
  assert.equal(store.state.appointments.length, 1, 'the appointment that saved isn\'t added twice');
  assert.equal(store.state.medications.length, 1);
});

test('talk about it at the meeting: "added" only once saved (alignment map and lesson)', async () => {
  const store = familyStore(base());
  const topic = { key: 'money', kind: 'approach', status: 'split', counts: [0, 0, 0, 0, 0], min: 1, max: 5 };
  const s = mount('app/tools/alignment.tsx', store, {
    'react-native': new Proxy({ StyleSheet: { create: (x: any) => x }, useWindowDimensions: () => ({ fontScale: 1 }) } as any, { get: (o, k) => (k in o ? o[k] : String(k)) }),
    '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Jordan', helper: true, current: { respondents: 3, score: 50, topics: [topic], needs: [] }, previous: null, rounds: [], round: 'r' }) },
    '@/lib/together': { analyzeRound: () => null, myResponse: () => null },
  });
  s.button('map.talkAbout').props.onPress();
  assert.ok(!s.shows('map.added'));
  assert.equal(s.button(ONE_MOMENT).props.disabled, true);
  await store.answer('refused');
  assert.ok(!s.shows('map.added'));
  assert.ok(s.shows('friendly:refused'));
  s.button('map.talkAbout').props.onPress();
  await store.answer(null);
  assert.ok(s.shows('map.added'));

  const store2 = familyStore(base());
  const lesson = mount('app/tools/lesson/[key].tsx', store2, {
    '@react-native-async-storage/async-storage': { __esModule: true, default: { getItem: async () => null, setItem: async () => {} } },
    'expo-router': { Stack: { Screen: 'SS' }, router: {}, useLocalSearchParams: () => ({ key: 'k' }) },
    '@/components/PlusUpsell': { PlusUpsell: 'PU', usePlus: () => true }, '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Jordan', helper: true }) },
    '@/lib/together': { doneBy: () => [], lessonOpen: () => true, LESSONS: { t: ['k'] }, trackFor: () => 't' },
  });
  lesson.button('program.addToMeeting').props.onPress();
  assert.ok(!lesson.shows('program.added'));
  await store2.answer('refused');
  assert.ok(!lesson.shows('program.added'));
  assert.ok(lesson.shows('friendly:refused'));
  lesson.button('program.addToMeeting').props.onPress();
  await store2.answer(null);
  assert.ok(lesson.shows('program.added'));
});

test('wins and the agenda: a refusal keeps the text; once saved it clears, but not what was typed on top', async () => {
  const store = familyStore(base());
  const wins = mount('app/tools/wins.tsx', store, { '@/lib/dates': days, '@/lib/moderation': { moderate: () => ({ level: 'ok' }) } });
  const field = () => wins.nodes().find((n) => n.type === 'Field').props;
  field().onChangeText('Slept well');
  const tap = wins.button('post').props.onPress;
  tap(); tap();
  assert.equal(store.calls, 1);
  await store.answer('refused');
  assert.equal(field().value, 'Slept well');
  assert.ok(wins.shows('friendly:refused'));
  wins.button('post').props.onPress();
  field().onChangeText('Slept well, and');
  await store.answer(null);
  assert.equal(field().value, 'Slept well, and', 'typing on top of it is not wiped');

  const store2 = familyStore(base());
  const fm = mount('app/tools/family-meeting.tsx', store2, { '@/lib/dates': { ...days, meetingIsPast: () => false } });
  const box = () => fm.nodes().find((n) => n.type === 'Field').props;
  box().onChangeText('Curfew');
  box().onSubmitEditing();
  assert.equal(fm.button(ONE_MOMENT).props.disabled, true);
  box().onSubmitEditing();
  assert.equal(store2.calls, 1);
  await store2.answer('refused');
  assert.equal(box().value, 'Curfew');
  assert.ok(fm.shows('friendly:refused'));
  fm.button('common:actions.add').props.onPress();
  await store2.answer(null);
  assert.equal(box().value, '');
  assert.equal(store2.state.agenda.length, 1);
});

const appointments = (store: any, canManage = true) => mount('app/tools/appointments.tsx', store, {
  '@/lib/dates': days,
  '@/lib/scores': { apptAttendance: () => null, canManageFamily: () => canManage, pct: () => '', recoveryDefault: () => 'jordan', recoveryMember: () => undefined },
  '@/lib/labels': { apptName: (a: any) => a.title },
});

test('appointments: half-hour times, and a warning in the sheet when the time has passed', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 2, 12, 15) });
  const s = appointments(familyStore(base()));
  s.button('add').props.onPress();
  const chips = () => s.nodes().filter((n) => n.type === 'Chips');
  const byOption = (o: string) => chips().find((n) => n.props.options.includes(o)).props;
  const past = () => s.shows('sheet.pastTime');
  assert.equal(past(), false, 'tomorrow is the default');
  byOption('today').onChange('today');
  byOption('7').onChange('12');
  assert.equal(byOption('7').labels['12'], '12:00');
  assert.equal(past(), true, '12:00 today is past at 12:15');
  byOption('00').onChange('30');
  assert.equal(byOption('7').labels['12'], '12:30', 'the hours read as the times they pick');
  assert.equal(past(), false, '12:30 today is still ahead');
  byOption('today').onChange('tomorrow');
  byOption('7').onChange('7');
  assert.equal(past(), false);
});

test('appointments: Remove asks first, is offered as the server allows, and a refusal says why', async () => {
  const at = '2027-01-01T10:00:00.000Z';
  const rows = [
    { id: 'mine', memberId: 'dana', kind: 'therapy', title: 'Mine', provider: '', at, status: 'upcoming' },
    { id: 'noAccount', memberId: 'gran', kind: 'therapy', title: 'No account', provider: '', at, status: 'upcoming' },
    { id: 'theirs', memberId: 'jordan', kind: 'therapy', title: 'Theirs', provider: '', at, status: 'upcoming' },
    { id: 'kept', memberId: 'dana', kind: 'therapy', title: 'Kept', provider: '', at, status: 'attended' },
  ];
  const members = [...base().members, { id: 'gran', name: 'Gran', role: 'grandparent', color: '#222' }];
  const member = appointments(familyStore({ ...base(), members, appointments: rows }), false);
  assert.equal(member.nodes().filter((n) => n.type === 'ConfirmButton').length, 2, 'her own and a no-account member\'s, while still upcoming');

  const store = familyStore({ ...base(), members, appointments: rows });
  const manager = appointments(store);
  assert.equal(manager.nodes().filter((n) => n.type === 'ConfirmButton').length, 4);
  const removed = manager.nodes().find((n) => n.type === 'ConfirmButton').props.onConfirm();
  await tick();
  store.answers.shift()('refused');
  await removed;
  assert.ok(manager.shows('friendly:refused'));
  assert.equal(store.state.appointments.length, 4, 'back on the list');
  const again = manager.nodes().find((n) => n.type === 'ConfirmButton').props.onConfirm();
  await tick();
  store.answers.shift()(null);
  await again;
  assert.equal(store.state.appointments.length, 3);
  assert.ok(!manager.shows('friendly:refused'));
});

test('appointments: the "I went" sheet keeps the note on a refusal', async () => {
  const store = familyStore({ ...base(), appointments: [{ id: 'a', memberId: 'dana', kind: 'therapy', title: 'A', provider: '', at: '2020-01-01T10:00:00.000Z', status: 'upcoming' }] });
  const s = appointments(store);
  s.button('checkIn.went').props.onPress();
  const note = () => s.nodes().find((n) => n.props?.placeholder === 'attended.placeholder').props;
  note().onChangeText('Good session');
  s.button('attended.confirm').props.onPress();
  await store.answer('refused');
  assert.equal(note().value, 'Good session');
  assert.ok(s.shows('friendly:refused'));
  assert.equal(s.nodes().find((n) => n.type === 'Sheet' && n.props.title === 'attended.title').props.visible, true);
  s.button('attended.confirm').props.onPress();
  await store.answer(null);
  assert.equal(s.nodes().find((n) => n.type === 'Sheet' && n.props.title === 'attended.title').props.visible, false);
  assert.equal(store.state.appointments[0].status, 'attended');
  assert.equal(store.state.appointments[0].note, 'Good session');
});

test('meetings: photo and location read as what the person says, with no green check', () => {
  const rows = ['self', 'sponsor', 'photo', 'location'].map((verification, i) => ({ id: `m${i}`, memberId: 'dana', type: 'AA', name: 'Group', date: '2026-11-01', verification }));
  const s = mount('app/tools/meetings.tsx', familyStore({ ...base(), meetings: rows }), { '@/lib/dates': days, '@/lib/scores': { familyMembers: () => [], meetingsThisWeek: () => 0 } });
  const pill = (v: string) => s.nodes().find((n) => n.type === 'Pill' && n.props.text === `verify.${v}`).props;
  for (const v of ['photo', 'location', 'self']) {
    assert.notEqual(pill(v).icon, 'checkmark-circle', v);
    assert.equal(pill(v).color, 'muted', v);
  }
  for (const lang of ['en', 'es']) {
    const { verify } = JSON.parse(readFileSync(`src/locales/${lang}/meetings.json`, 'utf8'));
    for (const v of ['photo', 'location']) assert.match(verify[v], lang === 'en' ? /^Says / : /^Dice /, `${lang} ${v} is a claim`);
  }
});

test('the new strings are in both languages', () => {
  for (const lang of ['en', 'es']) {
    const a = JSON.parse(readFileSync(`src/locales/${lang}/appointments.json`, 'utf8'));
    assert.ok(a.sheet.pastTime);
    assert.ok(a.removeConfirm);
  }
  assert.equal(JSON.parse(readFileSync('src/locales/en/appointments.json', 'utf8')).sheet.pastTime, 'That time has already passed.');
});
