// "Before you say yes" and the Radar wait for the save: a refused ask or observation keeps what was typed, with the
// reason, and only a save that went through shows Saved / Noted and clears the form. Save can't be tapped twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
  const box: any = { state, saves: 0, ids: 0, pending: [] as (() => void)[] };
  const save = (fn: any) => new Promise<string | null>((resolve) => {
    box.saves++;
    const answer = refuse.length ? refuse.shift()! : null;
    const before = box.state;
    box.state = fn(box.state);
    // A refusal reloads from the server: the edit is not kept.
    // 'keep:...' is a refusal whose read-back still has the row (one part of the save went through).
    box.pending.push(() => { if (answer && !answer.startsWith('keep:')) box.state = before; resolve(answer); });
  });
  const flush = async () => { while (box.pending.length) { box.pending.shift()!(); await new Promise((r) => setImmediate(r)); } };
  const common = {
    react, 'react-i18next': { useTranslation: () => ({ t: (key: string) => key }) }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'SS' }, router: { push() {}, replace() {} }, useLocalSearchParams: () => ({}) },
    'react-native': { StyleSheet: { create: (o: any) => o }, Pressable: 'Pressable', Switch: 'Switch', Text: 'Text', View: 'View' },
    '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Jordan', helper: true }) },
    '@/components/ui': new Proxy({}, { get: (_o, key) => String(key) }), '@/components/ChoicePressable': { ChoicePressable: 'CP' }, '@/components/DateTimeField': { DateTimeField: 'DTF' },
    '@/lib/errors': { friendlyError: (m: string) => `friendly:${m}` }, '@/lib/id': { uid: () => `x${++box.ids}` }, '@/lib/limits': loadModule('src/lib/limits.ts', {}),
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

// The real hard-date helpers (the screen's "today" is the stubbed dayKey, 2026-11-02).
const dayKeys = loadModule('src/lib/dayKeys.ts', {});
const safety = { ...loadModule('src/lib/safety.ts', { '@/lib/dates': dayKeys, '@/lib/recoveryDays': { savedStartDay: () => null } }), __dayKey: dayKeys.dayKey };
// The person in recovery viewing is the loved one unless opts.loved names someone else (a second person in recovery).
function mountRadar(refuse: (string | null)[], extra: any = {}, opts: { role?: string; windows?: any[]; reasons?: any[]; loved?: any; i18n?: any; scores?: any; me?: any } = {}) {
  const me = opts.me ?? { id: 'm1', name: 'Dana', role: opts.role ?? 'parent' };
  const loved = opts.loved ?? (me.role === 'recovery' ? me : { id: 'r1', name: 'Jordan', role: 'recovery' });
  const h = harness(refuse, { familyId: 'f', members: [me], observations: [], agenda: [], radarShared: false, riskDates: [], relapsePlan: { warningSigns: ['Skipping meals', 'Up all night'], steps: [], whatWeWillNotDo: [] }, ...extra }, me);
  const { default: Radar } = loadModule('app/tools/radar.tsx', {
    ...h.common,
    // A given day keeps its own date; "today" is 2026-11-02.
    '@/lib/dates': { ...h.common['@/lib/dates'], dayKey: (d?: Date) => (d ? safety.__dayKey(d) : '2026-11-02') },
    '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Jordan', helper: true, loved }) },
    ...(opts.i18n ? { 'react-i18next': opts.i18n } : {}),
    '@/lib/safety': { ...safety, radar: (st: any) => ({ level: 'calm', reasons: opts.reasons ?? [], signs: st.observations.map((o: any) => ({ sign: o.sign, count: 1, observers: [o.memberId], last: o.createdAt, selfReported: !!o.selfReport })) }), riskWindows: () => opts.windows ?? [] },
    '@/lib/scores': opts.scores ?? { isApprover: () => true, canManageFamily: () => true },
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

test('ask and radar: a refusal after the row went in, then Save again, keeps one row', async () => {
  const a = mountAsk(['keep:x']);
  fillAsk(a);
  let p = askBtn(a.render()).props.onPress();
  await a.flush(); await p;
  assert.equal(a.box.state.asks.length, 1);
  p = askBtn(a.render()).props.onPress();
  await a.flush(); await p;
  assert.equal(a.box.state.asks.length, 1, 'one ask');
  assert.ok(text(a.render()).includes('ask.saved'));

  const r = mountRadar(['keep:x']);
  pickSign(r);
  p = radarSave(r.render()).props.onPress();
  await r.flush(); await p;
  p = radarSave(r.render()).props.onPress();
  await r.flush(); await p;
  assert.equal(r.box.state.observations.length, 1, 'one observation');
});

test('radar: a save that answers after another sign was opened leaves that sheet alone', async () => {
  const m = mountRadar(['offline']);
  pickSign(m);
  const pressed = radarSave(m.render()).props.onPress();
  // Closed and the next sign opened while the first save is still out.
  m.render().find((x) => x.type === 'Sheet' && x.props.title === 'Skipping meals').props.onClose();
  m.render().filter((x) => x.type === 'Pressable' && x.props.accessibilityRole === 'button')[1].props.onPress();
  m.render().find((x) => x.type === 'Field' && x.props.label === 'radar.noteLabel').props.onChangeText('Since Friday');
  await m.flush(); await pressed;
  const nodes = m.render();
  assert.equal(nodes.find((x) => x.type === 'Sheet' && x.props.title === 'Up all night')?.props.visible, true);
  assert.ok(!text(nodes).includes('friendly:offline'), 'the first sign\'s refusal is not shown on this sheet');
  assert.equal(nodes.find((x) => x.type === 'Field' && x.props.label === 'radar.noteLabel').props.value, 'Since Friday');
});

test('radar: a save that went through after its sheet was closed clears its note, so the next sign starts empty', async () => {
  const m = mountRadar([]);
  pickSign(m);
  const pressed = radarSave(m.render()).props.onPress();
  m.render().find((x) => x.type === 'Sheet' && x.props.title === 'Skipping meals').props.onClose();
  await m.flush(); await pressed;
  assert.equal(m.box.state.observations.length, 1);
  m.render().filter((x) => x.type === 'Pressable' && x.props.accessibilityRole === 'button')[1].props.onPress();
  assert.equal(m.render().find((x) => x.type === 'Field' && x.props.label === 'radar.noteLabel').props.value, '', 'not pre-filled with the first sign\'s note');
  // A note typed on the next sign while the first one saved stays.
  const n = mountRadar([]);
  pickSign(n);
  const p = radarSave(n.render()).props.onPress();
  n.render().find((x) => x.type === 'Sheet' && x.props.title === 'Skipping meals').props.onClose();
  n.render().filter((x) => x.type === 'Pressable' && x.props.accessibilityRole === 'button')[1].props.onPress();
  n.render().find((x) => x.type === 'Field' && x.props.label === 'radar.noteLabel').props.onChangeText('Since Friday');
  await n.flush(); await p;
  assert.equal(n.render().find((x) => x.type === 'Field' && x.props.label === 'radar.noteLabel').props.value, 'Since Friday');
});

test('radar: text added to the open sheet during the save keeps the sheet open with it; Save again notes it as a new observation', async () => {
  const m = mountRadar([]);
  pickSign(m);
  const pressed = radarSave(m.render()).props.onPress();
  m.render().find((x) => x.type === 'Field' && x.props.label === 'radar.noteLabel').props.onChangeText('Third day, and not eating');
  await m.flush(); await pressed;
  let nodes = m.render();
  assert.equal(nodes.find((x) => x.type === 'Sheet' && x.props.title === 'Skipping meals')?.props.visible, true, 'stays open');
  assert.equal(nodes.find((x) => x.type === 'Field' && x.props.label === 'radar.noteLabel').props.value, 'Third day, and not eating');
  assert.deepEqual(m.box.state.observations.map((o: any) => o.note), ['Third day']);
  const again = radarSave(nodes).props.onPress();
  await m.flush(); await again;
  nodes = m.render();
  assert.deepEqual(m.box.state.observations.map((o: any) => o.note), ['Third day', 'Third day, and not eating']);
  assert.ok(!nodes.some((x) => x.type === 'Sheet' && x.props.visible && x.props.title === 'Skipping meals'), 'now it closes');
  assert.equal(nodes.find((x) => x.type === 'Field' && x.props.label === 'radar.noteLabel').props.value, '');
});

test('radar: reopening the same sign and typing during the save keeps the new text; unchanged text closes and clears', async () => {
  const m = mountRadar([]);
  pickSign(m);
  const pressed = radarSave(m.render()).props.onPress();
  m.render().find((x) => x.type === 'Sheet' && x.props.title === 'Skipping meals').props.onClose();
  m.render().find((x) => x.type === 'Pressable' && x.props.accessibilityRole === 'button').props.onPress();
  m.render().find((x) => x.type === 'Field' && x.props.label === 'radar.noteLabel').props.onChangeText('Fourth day');
  await m.flush(); await pressed;
  let nodes = m.render();
  assert.equal(nodes.find((x) => x.type === 'Sheet' && x.props.title === 'Skipping meals')?.props.visible, true);
  assert.equal(nodes.find((x) => x.type === 'Field' && x.props.label === 'radar.noteLabel').props.value, 'Fourth day');
  // Unchanged: closes and clears.
  const n = mountRadar([]);
  pickSign(n);
  const p = radarSave(n.render()).props.onPress();
  await n.flush(); await p;
  nodes = n.render();
  assert.ok(!nodes.some((x) => x.type === 'Sheet' && x.props.visible && x.props.title === 'Skipping meals'));
  assert.equal(nodes.find((x) => x.type === 'Field' && x.props.label === 'radar.noteLabel').props.value, '');
});

const otherBox = (nodes: any[]) => nodes.find((x) => x.type === 'Field' && x.props.placeholder === 'radar.otherPlaceholder');

test('radar: a chip sign\'s save leaves a draft in the Other box alone (it was not sent)', async () => {
  const m = mountRadar([]);
  otherBox(m.render()).props.onChangeText('Pacing');
  pickSign(m);
  const pressed = radarSave(m.render()).props.onPress();
  await m.flush(); await pressed;
  const nodes = m.render();
  assert.equal(otherBox(nodes).props.value, 'Pacing');
  assert.ok(!nodes.some((x) => x.type === 'Sheet' && x.props.visible && x.props.title === 'Skipping meals'), 'the chip sheet closes');
  assert.equal(nodes.find((x) => x.type === 'Field' && x.props.label === 'radar.noteLabel').props.value, '');
});

test('radar: typing in the Other box during a chip sign\'s save does not hold its sheet open; the Other text stays', async () => {
  const m = mountRadar([]);
  pickSign(m);
  const pressed = radarSave(m.render()).props.onPress();
  m.render().find((x) => x.type === 'Sheet' && x.props.title === 'Skipping meals').props.onClose();
  otherBox(m.render()).props.onChangeText('Pacing');
  m.render().find((x) => x.type === 'Pressable' && x.props.accessibilityRole === 'button').props.onPress();
  await m.flush(); await pressed;
  const nodes = m.render();
  assert.ok(!nodes.some((x) => x.type === 'Sheet' && x.props.visible && x.props.title === 'Skipping meals'), 'its note was saved unchanged: closed');
  assert.equal(nodes.find((x) => x.type === 'Field' && x.props.label === 'radar.noteLabel').props.value, '');
  assert.equal(otherBox(nodes).props.value, 'Pacing');
  assert.deepEqual(m.box.state.observations.map((o: any) => [o.sign, o.note]), [['Skipping meals', 'Third day']]);
});

test('radar: a sign typed in the Other box clears that box once saved, unless it was changed meanwhile', async () => {
  const m = mountRadar([]);
  otherBox(m.render()).props.onChangeText('Pacing');
  m.render().find((x) => x.type === 'Button' && x.props.title === 'radar.noticed').props.onPress();
  const pressed = radarSave(m.render()).props.onPress();
  await m.flush(); await pressed;
  let nodes = m.render();
  assert.equal(otherBox(nodes).props.value, '');
  assert.ok(!nodes.some((x) => x.type === 'Sheet' && x.props.visible && x.props.title === 'Pacing'));
  const n = mountRadar([]);
  otherBox(n.render()).props.onChangeText('Pacing');
  n.render().find((x) => x.type === 'Button' && x.props.title === 'radar.noticed').props.onPress();
  const p = radarSave(n.render()).props.onPress();
  n.render().find((x) => x.type === 'Sheet' && x.props.title === 'Pacing').props.onClose();
  otherBox(n.render()).props.onChangeText('Pacing at night');
  await n.flush(); await p;
  nodes = n.render();
  assert.equal(otherBox(nodes).props.value, 'Pacing at night');
  assert.deepEqual(n.box.state.observations.map((o: any) => o.sign), ['Pacing']);
});

// Hard dates ("today" is 2026-11-02 here).
const dateSheet = (nodes: any[]) => nodes.find((x) => x.type === 'Sheet' && x.props.title === 'radar.addDate');
const openDates = (m: ReturnType<typeof mountRadar>) => m.render().find((x) => x.type === 'Button' && x.props.title === 'radar.addDate').props.onPress();
const inSheet = (m: ReturnType<typeof mountRadar>) => all(dateSheet(m.render()).props.children);

test('hard dates: every saved date is listed in the sheet, far out ones too, and each can be removed', async () => {
  const riskDates = [
    { id: 'far', day: '2027-03-01', label: 'Court date', yearly: false },
    { id: 'yr', day: '2019-01-15', label: 'Dad died', yearly: true },
    { id: 'soon', day: '2026-11-05', label: 'Hearing', yearly: false },
  ];
  const m = mountRadar([], { riskDates });
  openDates(m);
  const labels = inSheet(m).filter((x) => x.type === 'Body').map((x) => x.props.children);
  assert.deepEqual(labels.filter((l) => ['Court date', 'Dad died', 'Hearing'].includes(l)), ['Hearing', 'Dad died', 'Court date'], 'in the order they next come round');
  inSheet(m).find((x) => x.type === 'IconButton' && x.props.label === 'common:actions.remove: Court date').props.onPress();
  await m.flush();
  assert.deepEqual(m.box.state.riskDates.map((d: any) => d.id), ['yr', 'soon']);
});

test('hard dates: a one-time date can\'t be in the past; saving drops one-time dates that passed', async () => {
  const m = mountRadar([], { riskDates: [{ id: 'old', day: '2026-10-01', label: 'Old', yearly: false }, { id: 'yr', day: '2019-01-15', label: 'Dad died', yearly: true }] });
  openDates(m);
  inSheet(m).find((x) => x.type === 'Field' && x.props.label === 'radar.dateLabel').props.onChangeText('Sentencing');
  inSheet(m).find((x) => x.type === 'Switch').props.onValueChange(false);
  assert.ok(inSheet(m).find((x) => x.type === 'DTF').props.minimumDate instanceof Date, 'one-time: from today');
  inSheet(m).find((x) => x.type === 'DTF').props.onChange(new Date(2026, 9, 20));
  assert.ok(inSheet(m).some((x) => x.type === 'Small' && x.props.children === 'radar.datePast'));
  assert.equal(inSheet(m).find((x) => x.type === 'Button' && x.props.icon === 'calendar').props.disabled, true);
  inSheet(m).find((x) => x.type === 'DTF').props.onChange(new Date(2026, 11, 1));
  const saved = inSheet(m).find((x) => x.type === 'Button' && x.props.icon === 'calendar').props.onPress();
  await m.flush(); await saved;
  assert.deepEqual(m.box.state.riskDates.map((d: any) => d.label), ['Dad died', 'Sentencing'], 'the passed one-time date is dropped');
  // Yearly: any day, no minimum.
  const y = mountRadar([]);
  openDates(y);
  assert.equal(all(dateSheet(y.render()).props.children).find((x) => x.type === 'DTF').props.minimumDate, undefined);
});

test('hard dates: at 30 Save says why it is off; passed one-time dates don\'t count', () => {
  const many = (n: number, day: string, yearly: boolean) => Array.from({ length: n }, (_x, i) => ({ id: `${day}${i}`, day, label: `D${i}`, yearly }));
  const full = mountRadar([], { riskDates: many(30, '2027-01-01', false) });
  openDates(full);
  inSheet(full).find((x) => x.type === 'Field' && x.props.label === 'radar.dateLabel').props.onChangeText('One more');
  assert.ok(inSheet(full).some((x) => x.type === 'Small' && x.props.children === 'radar.dateLimit'));
  assert.equal(inSheet(full).find((x) => x.type === 'Button' && x.props.icon === 'calendar').props.disabled, true);
  const stale = mountRadar([], { riskDates: [...many(29, '2027-01-01', false), ...many(5, '2026-01-01', false)] });
  openDates(stale);
  inSheet(stale).find((x) => x.type === 'Field' && x.props.label === 'radar.dateLabel').props.onChangeText('One more');
  assert.ok(!inSheet(stale).some((x) => x.type === 'Small' && x.props.children === 'radar.dateLimit'));
  assert.equal(inSheet(stale).find((x) => x.type === 'Button' && x.props.icon === 'calendar').props.disabled, false);
  for (const l of ['en', 'es']) {
    const r = JSON.parse(readFileSync(`src/locales/${l}/safety.json`, 'utf8')).radar;
    for (const k of ['datesTitle', 'datePast', 'dateLimit']) assert.ok(r[k], `${l} ${k}`);
  }
});

test('risk windows: day 0 reads as today, and the person in recovery reads them about themselves', () => {
  const windows = [
    { kind: 'cameHome', from: 'treatment', day: '2026-11-02', daysIn: 0, active: true },
    { kind: 'early', daysIn: 0, active: true },
    { kind: 'relapse', day: '2026-11-01', active: true },
    { kind: 'holiday', key: 'thanksgiving', day: '2026-11-26', daysAway: 3, active: false },
    { kind: 'custom', id: 'c', label: 'Court', day: '2026-11-04', daysAway: 2, active: false },
  ];
  const titles = (role: string) => {
    const nodes = mountRadar([], {}, { role, windows }).render();
    return nodes.filter((x) => x.type === 'Body' && x.props.style?.fontWeight === '700').map((x) => x.props.children)
      .concat(nodes.filter((x) => x.type === 'Small').map((x) => x.props.children)).filter((c) => typeof c === 'string');
  };
  const helper = titles('parent');
  for (const k of ['radar.windows.cameHomeToday', 'radar.windows.earlyToday', 'radar.windows.relapse', 'radar.windows.holidayTip', 'radar.windows.customTip']) assert.ok(helper.includes(k), k);
  const self = titles('recovery');
  for (const k of ['radar.windows.cameHomeSelfToday', 'radar.windows.earlySelfToday', 'radar.windows.relapseSelf', 'radar.windows.holidayTipSelf', 'radar.windows.customTipSelf']) assert.ok(self.includes(k), k);
  for (const l of ['en', 'es']) {
    const w = JSON.parse(readFileSync(`src/locales/${l}/safety.json`, 'utf8')).radar.windows;
    for (const k of ['cameHomeToday', 'cameHomeSelf_one', 'cameHomeSelf_other', 'cameHomeSelfToday', 'earlyToday', 'earlySelf_one', 'earlySelf_other', 'earlySelfToday', 'relapseSelf', 'holidayTipSelf', 'customTipSelf']) assert.ok(w[k], `${l} ${k}`);
  }
});

test('radar: the person in recovery gets their own intro and level text when the radar is shared', () => {
  const nodes = mountRadar([], { radarShared: true }, { role: 'recovery' }).render();
  assert.ok(nodes.some((x) => x.type === 'Intro' && x.props.children === 'radar.selfIntroShared'));
  assert.ok(nodes.some((x) => x.type === 'Body' && x.props.children === 'radar.level.calm.bodySelf'));
  const helper = mountRadar([]).render();
  assert.ok(helper.some((x) => x.type === 'Intro' && x.props.children === 'radar.intro'));
  assert.ok(helper.some((x) => x.type === 'Body' && x.props.children === 'radar.level.calm.body'));
});

test('radar: the warning-sign lines speak to the person in recovery when the radar is shared', () => {
  const reasons = [{ key: 'signs', count: 2 }, { key: 'craving', recent: 6, prior: 3 }, { key: 'missedAppointments', count: 1 }, { key: 'selfReport', count: 2 }];
  const lines = (role: string) => mountRadar([], { radarShared: true }, { role, reasons }).render()
    .filter((x) => x.type === 'Small' && typeof x.props.children === 'string' && x.props.children.startsWith('radar.reasons.')).map((x) => x.props.children);
  assert.deepEqual(lines('recovery'), ['radar.reasons.signs', 'radar.reasons.cravingSelf', 'radar.reasons.missedAppointmentsSelf', 'radar.reasons.selfReportSelf']);
  assert.deepEqual(lines('parent'), ['radar.reasons.signs', 'radar.reasons.craving', 'radar.reasons.missedAppointments', 'radar.reasons.selfReport']);
  const fresh = mountRadar([], { radarShared: true }, { role: 'recovery', reasons: [{ key: 'craving', recent: 4 }] }).render();
  assert.ok(fresh.some((x) => x.type === 'Small' && x.props.children === 'radar.reasons.cravingNewSelf'));
  for (const l of ['en', 'es']) {
    const r = JSON.parse(readFileSync(`src/locales/${l}/safety.json`, 'utf8')).radar.reasons;
    for (const k of ['cravingSelf', 'cravingNewSelf', 'missedAppointmentsSelf_one', 'missedAppointmentsSelf_other', 'selfReportSelf_one', 'selfReportSelf_other']) assert.ok(r[k] && !r[k].includes('{{name}}'), `${l} ${k}`);
  }
});

test('radar: a second person in recovery reads the loved one\'s facts by name, not as "you"', () => {
  const sibling = { loved: { id: 'r1', name: 'Jordan', role: 'recovery' } };
  const reasons = [{ key: 'signs', count: 2 }, { key: 'craving', recent: 6, prior: 3 }, { key: 'missedAppointments', count: 1 }, { key: 'selfReport', count: 2 }];
  const lines = mountRadar([], { radarShared: true }, { role: 'recovery', reasons, ...sibling }).render()
    .filter((x) => x.type === 'Small' && typeof x.props.children === 'string' && x.props.children.startsWith('radar.reasons.')).map((x) => x.props.children);
  assert.deepEqual(lines, ['radar.reasons.signs', 'radar.reasons.craving', 'radar.reasons.missedAppointments', 'radar.reasons.selfReport']);
  const windows = [{ kind: 'cameHome', from: 'treatment', daysIn: 0, active: true }, { kind: 'relapse', day: '2026-11-01', active: true }];
  const nodes = mountRadar([], {}, { role: 'recovery', windows, ...sibling }).render();
  const texts = nodes.map((x) => x.props?.children).filter((c) => typeof c === 'string');
  assert.ok(texts.includes('radar.windows.cameHomeToday') && texts.includes('radar.windows.relapse'), 'named windows');
  assert.ok(!texts.some((c) => /Self/.test(c) && c.startsWith('radar.windows.')), 'no "you" windows');
});

test('radar: "{{name}} said so too" shows only for the loved one\'s own report, and never to the loved one', () => {
  const at = new Date().toISOString();
  const obs = (memberId: string) => [{ id: 'o1', memberId, sign: 'Up all night', note: '', selfReport: true, createdAt: at }];
  const pills = (role: string, memberId: string, loved?: any) => mountRadar([], { radarShared: true, observations: obs(memberId) }, { role, loved }).render()
    .filter((x) => x.type === 'Pill' && x.props.text === 'radar.selfReported').length;
  assert.equal(pills('parent', 'r1'), 1, 'a parent sees that the loved one said so too');
  assert.equal(pills('recovery', 'm1'), 0, 'the loved one is not told about their own words');
  assert.equal(pills('parent', 's2'), 0, 'a sibling\'s own report is not the loved one\'s');
});

test('radar: obsessive-thinking averages read with the app language\'s decimal mark', () => {
  const i18n = { useTranslation: () => ({ t: (k: string, o?: any) => (o && 'recent' in o ? `${k}|${o.recent}|${o.prior ?? ''}` : k), i18n: { language: 'es' } }) };
  const lines = mountRadar([], {}, { reasons: [{ key: 'craving', recent: 6.5, prior: 3.2 }, { key: 'craving', recent: 7.1 }], i18n }).render()
    .map((x) => x.props?.children).filter((c) => typeof c === 'string' && c.startsWith('radar.reasons.craving'));
  assert.deepEqual(lines, ['radar.reasons.craving|6,5|3,2', 'radar.reasons.cravingNew|7,1|']);
});

// Round 84: the server lets a stand-in change radar sharing (is_family_approver), so the screen offers it to them too.
test('radar sharing: offered to who the server lets change it (approver, or a stand-in with no approver signed in)', () => {
  const scores = loadModule('src/lib/scores.ts', { './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}), '@/lib/dates': loadModule('src/lib/dayKeys.ts', {}), './milestone': loadModule('src/lib/milestone.ts', {}) });
  const loved = { id: 'r1', name: 'Jordan', role: 'recovery', userId: 'u-r' };
  const shown = (me: any, members: any[]) => mountRadar([], { members }, { scores, me, loved }).render().some((x) => x.type === 'Switch' && x.props.accessibilityLabel === 'radar.share');
  // A stand-in: no approver in the family has an account.
  const standIn = { id: 'm1', name: 'Dana', role: 'sibling', userId: 'u-d' };
  const unclaimedApprover = { id: 'm0', name: 'Pat', role: 'parent', userId: null };
  assert.equal(scores.isApprover(standIn), false);
  assert.equal(shown(standIn, [standIn, loved, unclaimedApprover]), true, 'a stand-in can change it');
  // An approver with an account is the one who decides.
  const approver = { ...unclaimedApprover, userId: 'u-p' };
  assert.equal(shown(standIn, [standIn, loved, approver]), false, 'not to a sibling once a parent has an account');
  assert.equal(shown(approver, [approver, loved, standIn]), true);
});
