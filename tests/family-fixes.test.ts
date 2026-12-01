// Year-end audit, family screens: each test runs the real module with its boundaries replaced.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadModule, tick } from './helpers/module';
import * as dayKeys from '../src/lib/dayKeys';

const names = (prefix = '') => new Proxy({}, { get: (_o, k) => (k === '__esModule' ? true : `${prefix}${String(k)}`) });
const el = (type: any, props: any, key?: any) => ({ type, props, key });

/** A screen with a small hooks runtime: anything not given is a stub module whose exports are their own names. */
function mount(path: string, given: Record<string, any>, globals: Record<string, any> = {}) {
  const slots: any[] = [];
  let at = 0;
  const effects: (() => any)[] = [];
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: (f: () => any) => { at++; effects.push(f); },
    useCallback: (f: any) => f,
    useMemo: (f: any) => f(),
    createContext: (v: any) => ({ v }),
    useContext: (c: any) => c.v,
  };
  const base: Record<string, any> = {
    react,
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'Fragment' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }) },
    '@/theme': { colors: names(), radius: names(), space: (n: number) => n * 4, textColor: (c: string) => c },
    'react-native': new Proxy({ Platform: { OS: 'ios' }, StyleSheet: { create: (x: any) => x, absoluteFill: {} }, Linking: { openURL() {} } } as any, { get: (o, k) => (k in o ? o[k] : String(k)) }),
    '@/lib/locationRules': loadModule('src/lib/locationRules.ts', {}),
    // Proof for money requests: the receipt rules are plain functions (the real ones).
    '@/lib/moneyTypes': loadModule('src/lib/moneyTypes.ts', {}),
    '@/lib/ratingPrompt': { noteGoodMoment: async () => false, markFirstUse: async () => {} },
    '@/lib/serverClock': { serverNowMs: (ms: number = Date.now()) => ms },
    '@/components/useBusy': { useOncePerRender: () => (fn: any) => fn, useBusy: () => ({ busy: false, isBusy: () => false, guard: (fn: any) => fn() }) },
    '@/lib/shifts': { familyShifts: () => ({ shifts: [], trajectory: 'unknown', enough: false }), shiftsToRaise: () => [] },
    '@/components/EasyView': { useEasyView: () => ({ on: false, scale: 1, set: async () => null }), EasyViewSwitch: 'EasyViewSwitch', EasyHomeButton: 'EasyHomeButton' },
    ...given,
  };
  const deps = new Proxy(base, { has: () => true, get: (o, k) => (k in o ? o[k as string] : names()) });
  const mod = loadModule(path, deps, globals);
  const run = (fn: () => any) => { at = 0; effects.length = 0; return fn(); };
  const render = () => run(() => mod.default());
  return { render, run, effects, mod };
}
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children), ...all(n.props?.action)]);
const textOf = (tree: any): string => JSON.stringify(all(tree).map((n) => [n.props?.title, n.props?.text, n.props?.body, typeof n.props?.children === 'string' ? n.props.children : Array.isArray(n.props?.children) ? n.props.children.filter((c: any) => typeof c === 'string') : null]));

const family = (over: any = {}) => ({
  familyId: 'f1', familyName: 'Lee', members: [{ id: 'dana', name: 'Dana', role: 'parent', userId: 'u1' }, { id: 'jordan', name: 'Jordan', role: 'recovery', userId: 'u2' }],
  agenda: [], wins: [], familyMeetings: [], asks: [], boundaries: [], locationSharing: [], locationRequests: [], locationCheckins: [], documents: [], releases: [], outreach: [], outreachRotation: {}, conversations: [], observations: [], riskDates: [], naloxoneKits: [], training: [], moments: [],
  relapsePlan: { warningSigns: [], steps: [], whatWeWillNotDo: [] }, financeRequests: [], financeRules: { monthlyCap: 600, noCash: true, requireReceipt: true, approvalsNeeded: 2 }, drugTests: [], labKits: [], labs: [], letters: [], ...over,
});

/* ---------- 1. Drug tests: nothing presents over an open sheet ---------- */

function drugTests(plus: boolean, consent: boolean) {
  const pushes: string[] = [];
  const state = family();
  const h = mount('app/tools/drug-tests.tsx', {
    'expo-router': { Stack: { Screen: 'S' }, router: { push: (p: string) => pushes.push(p) }, useLocalSearchParams: () => ({}) },
    '@/components/AiConsent': { useAiConsent: () => ({ request: async () => consent }) },
    '@/components/PlusUpsell': { PlusUpsell: 'PU', usePlus: () => plus },
    '@/components/ui': new Proxy({ isPickable: () => true }, { get: (o: any, k) => (k in o ? o[k] : String(k)) }),
    '@/lib/aftercare': { labDay: () => null },
    '@/lib/dates': { addDays: (d: Date) => d, dayKey: () => '2026-11-01', fmtDay: () => '', relTime: () => '' },
    '@/lib/docAi': { readDocument: async () => ({ readable: true, kind: 'urine', result: 'negative', substances: [], summary: 's', day: null }) },
    '@/lib/scores': { recoveryDefault: () => 'jordan', recoveryMember: () => state.members[1], recoveryMemberIds: () => ['jordan'] },
    '@/lib/limits': { LIMITS: {}, limitTyped: (_a: string, b: string) => b },
    '@/lib/drugTests': { negativeStreak: () => 0, newestFirst: () => 0, RESULT_COLOR: {}, SUBSTANCES: [] },
    '@/store/FamilyStore': { useFamily: () => ({ state, me: state.members[0], member: () => undefined, update() {}, mode: 'synced', refresh: async () => {} }) },
  });
  const sheets = () => all(h.render()).filter((n) => n.type === 'Sheet');
  const scanButton = () => all(h.render()).find((n) => n.props?.title === 'scan.button');
  return { h, pushes, sheets, scanButton };
}

test('scan a lab report: a free family goes to the upgrade screen, and no sheet opens behind it', async () => {
  const x = drugTests(false, true);
  await x.scanButton().props.onPress();
  assert.deepEqual(x.pushes, [{ pathname: '/tools/subscription', params: { why: 'docs' } }], 'and that page says why');
  assert.ok(x.sheets().every((s) => !s.props.visible));
});

test('scan a lab report: consent is asked before any sheet opens, and "not now" opens none', async () => {
  const x = drugTests(true, false);
  await x.scanButton().props.onPress();
  assert.ok(x.sheets().every((s) => !s.props.visible));
});

test('scan a lab report: the reading moves on inside the one open sheet, so iOS is never asked for a second modal', async () => {
  const x = drugTests(true, true);
  await x.scanButton().props.onPress();
  const open = () => x.sheets().filter((s) => s.props.visible);
  assert.equal(open().length, 1);
  assert.equal(open()[0].props.title, 'scan.title');
  const source = all(open()[0]).find((n) => n.type === 'DocSource');
  source.props.onText('report text');
  await tick();
  assert.equal(open().length, 1);
  assert.equal(open()[0].props.title, 'add');
  assert.ok(all(open()[0]).some((n) => n.props?.children === 's'), 'the reading is shown for checking');
});

/* ---------- AiConsent ---------- */

function consent(os: string) {
  const timers: (() => void)[] = [];
  const h = mount('src/components/AiConsent.tsx', {
    'react-native': new Proxy({ Platform: { OS: os }, Linking: {} } as any, { get: (o, k) => (k in o ? o[k] : String(k)) }),
    '@react-native-async-storage/async-storage': { __esModule: true, default: { getItem: async () => null, setItem: async () => {} } },
    '@/lib/legal': { PRIVACY_URL: 'p' }, '@/lib/supabase': { supabase: { auth: { updateUser: async () => ({}), refreshSession: async () => ({}) } } },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'synced', session: { user: { user_metadata: {} } } }) },
  }, { setTimeout: (f: () => void) => { timers.push(f); return timers.length; }, clearTimeout: (id: number) => { timers[id - 1] = () => {}; } });
  const tree = () => h.run(() => h.mod.AiConsentProvider({ children: null }));
  const modal = () => all(tree()).find((n) => n.type === 'Modal');
  const agree = () => all(tree()).find((n) => n.props?.title === 'agree').props.onPress();
  const answers: boolean[] = [];
  const ask = () => tree().props.value.request().then((ok: boolean) => answers.push(ok));
  return { modal, agree, ask, answers, timers };
}

test('AI consent: a later request settles the earlier one and presents the sheet afresh, so a sheet that never showed cannot stick', async () => {
  const c = consent('ios');
  void c.ask();
  await tick();
  assert.equal(c.modal().props.visible, true);
  const first = c.modal().key ?? c.modal().props.key;
  void c.ask();
  await tick();
  assert.deepEqual(c.answers, [false]);
  assert.equal(c.modal().props.visible, true);
  assert.notEqual(c.modal().key ?? c.modal().props.key, first);
});

test('AI consent: on iOS the answer waits until the sheet has gone, so the caller can open a sheet of its own', async () => {
  const c = consent('ios');
  void c.ask();
  await tick();
  await c.agree();
  await tick();
  assert.equal(c.modal().props.visible, false);
  assert.deepEqual(c.answers, [], 'still going away');
  c.modal().props.onDismiss();
  await tick();
  assert.deepEqual(c.answers, [true]);
  c.modal().props.onDismiss();
  c.timers.forEach((f) => f());
  await tick();
  assert.deepEqual(c.answers, [true], 'answered once');
});

test('AI consent: if iOS never reports the dismissal the answer still goes out; other platforms answer at once', async () => {
  const c = consent('ios');
  void c.ask();
  await tick();
  await c.agree();
  c.timers.forEach((f) => f());
  await tick();
  assert.deepEqual(c.answers, [true]);
  const web = consent('web');
  void web.ask();
  await tick();
  await web.agree();
  await tick();
  assert.deepEqual(web.answers, [true]);
});

/* ---------- 2. Helpers-only agenda items ---------- */

const usable = { lovedName: 'Jordan', helper: true, current: null, demo: true };

test('radar and alignment write their agenda items as helpers-only', () => {
  assert.match(readFileSync('app/tools/radar.tsx', 'utf8'), /source: 'manual', helpersOnly: true/);
  assert.match(readFileSync('app/tools/alignment.tsx', 'utf8'), /source: 'alignment', helpersOnly: true/);
});

function meetingScreen(me: any, agenda: any[]) {
  const updates: any[] = [];
  let state = family({ agenda });
  return mount('app/tools/family-meeting.tsx', {
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({}) },
    '@/lib/dates': { addDays: (d: Date) => d, fmtWhen: () => '', meetingIsPast: () => false },
    '@/store/FamilyStore': { useFamily: () => ({ state, me, member: () => undefined, update: (f: any) => { state = f(state); updates.push(state); } }) },
  });
}

test('family meeting: helpers-only items carry a label for helpers and are not shown to the person in recovery', () => {
  const agenda = [{ id: 'a', text: 'Radar: signs', addedBy: 'dana', done: false, helpersOnly: true }, { id: 'b', text: 'Chores', addedBy: 'dana', done: false }];
  const helperView = all(meetingScreen({ id: 'dana', role: 'parent' }, agenda).render());
  assert.ok(helperView.some((n) => n.props?.accessibilityLabel === 'Radar: signs'));
  assert.ok(helperView.some((n) => n.props?.text === 'helpersOnly'));
  const jordanView = all(meetingScreen({ id: 'jordan', role: 'recovery' }, agenda).render());
  assert.ok(!jordanView.some((n) => n.props?.accessibilityLabel === 'Radar: signs'));
  assert.ok(jordanView.some((n) => n.props?.accessibilityLabel === 'Chores'));
  assert.ok(!jordanView.some((n) => n.props?.text === 'helpersOnly'));
});

test('family meeting: an item ticked by mistake stays in view and one more tap brings it back', () => {
  const h = meetingScreen({ id: 'dana', role: 'parent' }, [{ id: 'b', text: 'Chores', addedBy: 'dana', done: false }]);
  const row = () => all(h.render()).find((n) => n.props?.accessibilityLabel === 'Chores');
  assert.equal(row().props['aria-checked'], false);
  row().props.onPress();
  assert.equal(row().props['aria-checked'], true);
  row().props.onPress();
  assert.equal(row().props['aria-checked'], false);
});

test('family meeting: the done count opens the rest of the done list', () => {
  const h = meetingScreen({ id: 'dana', role: 'parent' }, [{ id: 'old', text: 'Old one', addedBy: 'dana', done: true }]);
  assert.ok(!all(h.render()).some((n) => n.props?.accessibilityLabel === 'Old one'));
  all(h.render()).find((n) => n.props?.title === 'doneCount').props.onPress();
  assert.ok(all(h.render()).some((n) => n.props?.accessibilityLabel === 'Old one'));
});

function meetingRun(me: any, agenda: any[], helper: boolean) {
  let state: any = family({ agenda, pacts: [] });
  const h = mount('app/tools/meeting-run.tsx', {
    '@/lib/meetingNext': { nextMeetingAfter: () => null },
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({}) },
    '@/components/together/useTogether': { useTogether: () => ({ ...usable, helper }) },
    '@/lib/dates': { addDays: (d: Date) => d, relTime: () => '' }, '@/lib/id': { uid: () => 'm' }, '@/lib/limits': { clip: (s: string) => s, overLimit: () => false },
    '@/lib/scores': { familyMembers: (s: any) => s.members },
    '@/lib/together': { currentPact: () => null, PACT_LINES: 12, splitTopic: () => null },
    '@/components/unsavedChanges': { useUnsavedGuard() {} }, '@/lib/errors': { friendlyError: (m: string) => m },
    '@/store/FamilyStore': { useFamily: () => ({ state, me, member: () => undefined, save: async (f: any) => { state = f(state); return null; } }) },
  });
  return { h, saved: () => state.familyMeetings };
}
const toEnd = (x: { h: any }) => {
  for (let i = 0; i < 5; i++) all(x.h.render()).find((n) => n.props?.title === 'check.next').props.onPress();
};

test('meeting run: a helpers-only item is never the default topic, and never reaches the person in recovery', () => {
  const agenda = [{ id: 'a', text: 'Radar: signs', addedBy: 'dana', done: false, helpersOnly: true }, { id: 'b', text: 'Chores', addedBy: 'dana', done: false }];
  const helperRun = meetingRun({ id: 'dana', role: 'parent' }, agenda, true);
  toEnd(helperRun);
  all(helperRun.h.render()).find((n) => n.props?.title === 'meeting.finish').props.onPress();
  assert.equal(helperRun.saved()[0].topic, 'Chores');
  const jordanRun = meetingRun({ id: 'jordan', role: 'recovery' }, [agenda[0]], false);
  toEnd(jordanRun);
  all(jordanRun.h.render()).find((n) => n.props?.title === 'meeting.finish').props.onPress();
  assert.equal(jordanRun.saved()[0].topic, '');
});

test('meeting run: a helpers-only topic picked on purpose is saved under a plain label, since everyone can read the history', () => {
  const x = meetingRun({ id: 'dana', role: 'parent' }, [{ id: 'a', text: 'Radar: signs', addedBy: 'dana', done: false, helpersOnly: true }], true);
  for (let i = 0; i < 3; i++) all(x.h.render()).find((n) => n.props?.title === 'check.next').props.onPress();
  const picks = all(x.h.render()).filter((n) => n.props?.accessibilityRole === 'radio');
  picks[0].props.onPress();
  assert.ok(all(x.h.render()).some((n) => n.props?.text === 'meeting.helpersOnly'));
  assert.ok(all(x.h.render()).some((n) => n.props?.children === 'meeting.topicPrivate'));
  for (let i = 0; i < 2; i++) all(x.h.render()).find((n) => n.props?.title === 'check.next').props.onPress();
  all(x.h.render()).find((n) => n.props?.title === 'meeting.finish').props.onPress();
  assert.equal(x.saved()[0].topic, 'meeting.helpersTopic');
});

function weekCard(helper: boolean) {
  const { WeekSummaryCard } = mount('src/components/together/WeekSummaryCard.tsx', {
    '@/components/together/useTogether': { useTogether: () => ({ ...usable, helper }) },
    '@/lib/together': { trackFor: () => 't', weekSummary: () => ({ asks: { total: 2, together: 1 }, held: 1, slipped: 1, wins: 0, split: { key: 'money' }, unsigned: 1, lesson: 'l' }) },
    '@/store/FamilyStore': { useFamily: () => ({ state: family() }) },
    '@/components/ui': names(),
  }).mod;
  return WeekSummaryCard();
}

test('week summary: the helpers read it all; the person in recovery does not see asks, splits or signatures', () => {
  assert.ok(all(weekCard(true)).length > 1);
  assert.equal(weekCard(false), null);
});

/* ---------- 3. Radar and naloxone in the person in recovery's words ---------- */

function radarScreen(me: any, over: any, windows: any[], helper: boolean) {
  const state = family(over);
  return mount('app/tools/radar.tsx', {
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({}) },
    '@/components/together/useTogether': { useTogether: () => ({ ...usable, helper }) },
    '@/lib/dates': { dayKey: () => '', fmtDay: () => '', relTime: () => '' }, '@/lib/limits': { clip: (s: string) => s },
    '@/lib/safety': { radar: () => ({ level: 'huddle', signs: [], reasons: [{ key: 'missedAppointments', count: 2 }, { key: 'signs', count: 3 }] }), riskWindows: () => windows },
    '@/lib/scores': { canManageFamily: () => helper },
    '@/store/FamilyStore': { useFamily: () => ({ state, me, member: () => undefined, update() {}, mode: 'demo' }) },
    '@/types': { CAME_HOME_FROM: [] },
  });
}
const WINDOWS = [
  { kind: 'cameHome', from: 'treatment', daysIn: 0, active: true },
  { kind: 'relapse', day: 'd', active: true },
  { kind: 'early', daysIn: 4, active: true },
  { kind: 'holiday', key: 'christmas', daysAway: 3, active: false },
  { kind: 'custom', id: 'c', label: "Anniversary of Jordan's DUI arrest", daysAway: 4, active: false },
];
const jordan = { id: 'jordan', role: 'recovery' };

test('radar: unless shared, the person in recovery does not see hard dates, a homecoming or a possible return to use', () => {
  const seen = textOf(radarScreen(jordan, { radarShared: false }, WINDOWS, false).render());
  assert.ok(!seen.includes('DUI'));
  assert.ok(!seen.includes('windows.cameHome'));
  assert.ok(!seen.includes('windows.relapse'));
  assert.ok(seen.includes('radar.self.windows.early'));
  assert.ok(seen.includes('radar.self.windows.holidayTip'));
  assert.ok(!seen.includes('radar.windows.'));
});

test('radar: shared with them, it is all there in the second person (and "came home today" for day 0)', () => {
  const seen = textOf(radarScreen(jordan, { radarShared: true }, WINDOWS, false).render());
  assert.ok(seen.includes('DUI'));
  assert.ok(seen.includes('radar.self.windows.cameHomeToday'));
  assert.ok(seen.includes('radar.self.level.huddle.body'));
  assert.ok(seen.includes('radar.self.reasons.missedAppointments'));
  assert.ok(seen.includes('radar.reasons.signs'));
  assert.ok(!seen.includes('"radar.level.huddle.body"'));
});

test('radar: helpers keep their own words', () => {
  const seen = textOf(radarScreen({ id: 'dana', role: 'parent' }, { radarShared: false }, WINDOWS, true).render());
  assert.ok(seen.includes('radar.windows.cameHomeToday'));
  assert.ok(seen.includes('DUI'));
  assert.ok(!seen.includes('radar.self.'));
});

function naloxoneScreen(me: any, over: any = {}) {
  const state = family(over);
  return mount('app/tools/naloxone.tsx', {
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({}) },
    '@/components/together/useTogether': { useTogether: () => usable },
    '@/components/safety/SafetyBits': { KIT_STATUS_COLOR: { ok: 'g' }, OverdoseSteps: 'OS' },
    '@/data/naloxone': { NALOXONE_NATIONAL: {}, NALOXONE_STATES: {}, nextDistroFor: () => null, RESOURCES_VERIFIED_ON: '2026-11-01', STATE_CODES: [] },
    '@/lib/dates': { addDays: (d: Date) => d, dayKey: () => '2027-09-17', fmtDayYear: () => 'Sep 17, 2027', parseDay: () => new Date(0) },
    '@/lib/limits': { clip: (s: string) => s },
    '@/lib/safety': { kitStatus: () => 'ok', lowerTolerance: () => ({ since: 'd', reason: 'relapse' }), naloxoneReadiness: () => ({ people: [], trained: [], attention: [] }) },
    '@/store/FamilyStore': { useFamily: () => ({ state, me, member: () => undefined, update() {} }) },
  });
}

test('tolerance warning: the person in recovery gets the fact in their own words, and not the reason behind the window', () => {
  const mine = textOf(naloxoneScreen(jordan).render());
  assert.ok(mine.includes('naloxone.lowTitleSelf'));
  assert.ok(mine.includes('naloxone.lowSelf'));
  assert.ok(!mine.includes('naloxone.lowRelapse'));
  const helper = textOf(naloxoneScreen({ id: 'dana', role: 'parent' }).render());
  assert.ok(helper.includes('naloxone.lowRelapse'));
  assert.ok(!helper.includes('lowSelf'));
});

test('naloxone kits: editing a shared-spot kit keeps it shared and shows "no one" as chosen; a new kit starts with you', () => {
  const kit = { id: 'k', location: 'Hall closet', kind: 'nasal', createdAt: 'x', expiresOn: '2027-09-17' };
  const h = naloxoneScreen({ id: 'dana', role: 'parent' }, { naloxoneKits: [kit] });
  const sheet = () => all(h.render()).find((n) => n.type === 'Sheet' && n.props.title !== 'naloxone.chooseState');
  const noOne = () => all(sheet()).find((n) => n.props?.title === 'naloxone.sharedSpot');
  const picker = () => all(sheet()).find((n) => n.type === 'MemberPicker');
  const pill = all(h.render()).find((n) => n.type === 'Pill');
  assert.equal(pill.props.text, 'naloxone.status.ok', 'the status is built with the year formatter');
  all(h.render()).find((n) => n.props?.accessibilityHint === 'naloxone.edit').props.onPress();
  assert.equal(picker().props.value, '');
  assert.equal(noOne().props.kind, 'secondary');
  assert.equal(noOne().props.icon, 'checkmark');
  all(h.render()).find((n) => n.props?.title === 'naloxone.add').props.onPress();
  assert.equal(picker().props.value, 'dana');
  assert.equal(noOne().props.kind, 'ghost');
});

test('dates: fmtDayYear shows the year; fmtDay stays as it was', () => {
  const dates = loadModule('src/lib/dates.ts', { '@/i18n': { language: 'en', t: (k: string) => k }, './dayKeys': dayKeys });
  assert.match(dates.fmtDayYear('2027-09-17'), /2027/);
  assert.doesNotMatch(dates.fmtDay('2027-09-17'), /2027/);
});

/* ---------- 7. Unsaved work ---------- */

test('leaving with unsaved work asks: confirm on the web, an Alert on a phone', async () => {
  const load = (os: string, globals = {}) => {
    const alerts: any[] = [];
    const m = loadModule('src/components/unsavedChanges.ts', {
      'expo-router': { usePreventRemove() {} }, react: { useEffect() {}, useRef: (current: any) => ({ current }) },
      'react-native': { Alert: { alert: (...a: any[]) => alerts.push(a) }, Platform: { OS: os } }, '@/i18n': { __esModule: true, default: { t: (k: string) => k } },
    }, globals);
    return { m, alerts };
  };
  assert.equal(await load('web', { globalThis: { confirm: () => false } }).m.confirmLeave(), false);
  assert.equal(await load('web', { globalThis: { confirm: () => true } }).m.confirmLeave(), true);
  const phone = load('ios');
  const answer = phone.m.confirmLeave();
  phone.alerts[0][2].find((b: any) => b.style === 'destructive').onPress();
  assert.equal(await answer, true);
  const stay = load('ios');
  const kept = stay.m.confirmLeave();
  stay.alerts[0][3].onDismiss();
  assert.equal(await kept, false);
});

function lettersScreen(confirm: () => Promise<boolean>) {
  const guards: boolean[] = [];
  const state = family();
  const h = mount('app/tools/letters.tsx', {
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({}) },
    '@/components/AiConsent': { useAiConsent: () => ({}) }, '@/components/PlusUpsell': { PlusUpsell: 'PU', usePlus: () => true },
    '@/components/unsavedChanges': { confirmLeave: confirm, useUnsavedGuard: (d: boolean) => guards.push(d) },
    '@/lib/dates': { relTime: () => '' }, '@/lib/familyGuard': { forFamily: (_f: any, x: any) => x },
    '@/lib/limits': { LIMITS: {}, limitTyped: (_a: string, b: string) => b, overLimit: () => false },
    '@/lib/scores': { canManageFamily: () => false, recoveryMember: () => state.members[1] }, '@/lib/id': { uid: () => 'l' },
    '@/store/FamilyStore': { useFamily: () => ({ state, me: state.members[0], member: () => undefined, mode: 'demo', update() {} }) },
  });
  return { h, guards };
}

test('letters: words not saved hold both ways out; "keep editing" keeps them, and a blank new letter just leaves', async () => {
  let answer = false;
  const { h, guards } = lettersScreen(async () => answer);
  all(h.render()).find((n) => n.props?.title === 'new').props.onPress();
  const back = () => all(h.render()).find((n) => n.props?.title === 'back');
  back();
  assert.equal(guards.at(-1), false, 'nothing typed yet');
  all(h.render()).find((n) => n.props?.multiline).props.onChangeText('Dear Jordan, all of these words matter');
  back();
  assert.equal(guards.at(-1), true);
  await back().props.onPress();
  assert.ok(back(), 'stayed in the editor');
  answer = true;
  await back().props.onPress();
  assert.ok(!back(), 'left when they chose to');
});

test('treatment plan: an option or bag item is unsaved until Save, and leaving is guarded while it is', () => {
  const source = readFileSync('app/tools/treatment-plan.tsx', 'utf8');
  assert.match(source, /useUnsavedGuard\(flight\.edits !== flight\.clean && !samePactBody/);
  assert.match(source, /flight\.clean = sentAt;/);
  assert.match(source, /flight\.clean = flight\.edits;/);
});

test('leaving with unsaved work: "leave" lets the held back go through (repeat), "stay" keeps the screen', async () => {
  let held: ((e: { data: { action: unknown }; repeat: () => void }) => void) | undefined;
  let prevent: boolean | undefined;
  let answer = true;
  const m = loadModule('src/components/unsavedChanges.ts', {
    'expo-router': { usePreventRemove(on: boolean, cb: typeof held) { prevent = on; held = cb; } },
    react: { useEffect() {}, useRef: (current: any) => ({ current }) },
    'react-native': { Alert: { alert: (_q: string, _m: unknown, buttons: any[]) => buttons.find((b) => (answer ? b.style === 'destructive' : b.style === 'cancel')).onPress() }, Platform: { OS: 'ios' } },
    '@/i18n': { __esModule: true, default: { t: (k: string) => k } },
  });
  m.useUnsavedGuard(true);
  assert.equal(prevent, true);
  let repeated = 0;
  held!({ data: { action: { type: 'GO_BACK' } }, repeat: () => { repeated += 1; } });
  await new Promise<void>((r) => setImmediate(r));
  assert.equal(repeated, 1, 'leaving replays the back that was held');
  answer = false;
  held!({ data: { action: { type: 'GO_BACK' } }, repeat: () => { repeated += 1; } });
  await new Promise<void>((r) => setImmediate(r));
  assert.equal(repeated, 1, 'staying keeps the screen');
  m.useUnsavedGuard(false);
  assert.equal(prevent, false);
});

test('package.json declares the router the guard imports (the lock file agrees); app code imports no @react-navigation package', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  assert.equal(pkg.dependencies['expo-router'], lock.packages[''].dependencies['expo-router']);
  assert.match(readFileSync('src/components/unsavedChanges.ts', 'utf8'), /import \{ usePreventRemove \} from 'expo-router';/);
  // Since Expo SDK 56 the router carries its own navigation core: a direct @react-navigation import is a second,
  // unconnected copy (its hooks would find no navigator).
  const files = execFileSync('git', ['ls-files', 'app', 'src'], { encoding: 'utf8' }).split('\n').filter((f) => /\.tsx?$/.test(f));
  for (const f of files) assert.doesNotMatch(readFileSync(f, 'utf8'), /from '@react-navigation\//, f);
  assert.equal(pkg.dependencies['@react-navigation/native'], undefined);
});

/* ---------- 9. Outreach ---------- */

function outreach(navigator: any, os = 'web', rotation: any = {}, share: any = async () => ({ action: 'sharedAction' })) {
  let state: any = family({ outreachRotation: rotation, members: [{ id: 'dana', name: 'Dana', role: 'parent', userId: 'u1' }, { id: 'gone', name: 'Gone', role: 'sibling', left: true }, { id: 'jordan', name: 'Jordan', role: 'recovery', userId: 'u2' }] });
  const h = mount('app/tools/outreach.tsx', {
    '@/components/safety/CrisisNotice': { CrisisNotice: 'CrisisNotice' },
    '@/lib/coach': { looksLikeCrisis: () => false },
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({}) },
    'react-native': new Proxy({ Platform: { OS: os }, StyleSheet: { create: (x: any) => x }, Share: { share, dismissedAction: 'dismissedAction' } } as any, { get: (o, k) => (k in o ? o[k] : String(k)) }),
    '@/components/AiConsent': { useAiConsent: () => ({ request: async () => true }) }, '@/components/PlusUpsell': { FreeLeft: 'FL', PlusUpsell: 'PU', usePlus: () => true },
    '@/lib/freeAi': { useFreeAi: () => ({ checkUsedUp: async () => false, left: null, usedUp: false, refresh: async () => 1, markUsedUp() {} }) },
    '@/components/together/useTogether': { useTogether: () => usable },
    '@/lib/dates': { dayKey: () => 'd', relTime: () => '' }, '@/lib/limits': { clip: (s: string) => s }, '@/lib/id': { uid: () => 'o' },
    '@/lib/outreach': { demoSuggestion: () => ({}), suggestTexts: async () => { throw new Error('unavailable'); } },
    '@/lib/safety': { contactLoad: () => ({ busy: false }), contactsSince: () => [], onDuty: () => undefined, textTips: () => [] },
    '@/store/FamilyStore': { useFamily: () => ({ state, me: { id: 'dana', role: 'parent' }, member: (id: string) => state.members.find((m: any) => m.id === id), save: async (f: any) => { state = f(state); return null; }, update: (f: any) => { state = f(state); }, mode: 'demo' }) },
  }, { globalThis: { navigator } });
  const type = (v: string) => all(h.render()).find((n) => n.props?.placeholder === 'outreach.placeholder').props.onChangeText(v);
  const button = (title: string) => all(h.render()).find((n) => n.props?.title === title);
  return { h, type, button, sent: () => state.outreach };
}

test('outreach on the web: a share that went through logs once, even on a double tap', async () => {
  const x = outreach({ share: async () => {} });
  x.type('Thinking of you today');
  const send = x.button('outreach.send').props.onPress;
  await Promise.all([send(), send()]);
  assert.equal(x.sent().length, 1);
});

test('outreach on the web: a closed share logs nothing; a clipboard copy logs nothing until the person says they sent it', async () => {
  const closed = outreach({ share: async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); } });
  closed.type('Thinking of you today');
  await closed.button('outreach.send').props.onPress();
  assert.equal(closed.sent().length, 0);

  const copy = outreach({ clipboard: { writeText: async () => {} } });
  copy.type('Thinking of you today');
  await copy.button('outreach.send').props.onPress();
  assert.equal(copy.sent().length, 0);
  assert.ok(textOf(copy.h.render()).includes('outreach.copied'));
  copy.button('outreach.markSent').props.onPress();
  assert.equal(copy.sent().length, 1);
  await new Promise((r) => setImmediate(r));
  assert.ok(textOf(copy.h.render()).includes('outreach.sent'));
  assert.ok(!copy.button('outreach.markSent'));
});

test('outreach on the web: a refused share falls back to copying, and a failed copy says so without logging', async () => {
  const x = outreach({ share: async () => { throw Object.assign(new Error('x'), { name: 'NotAllowedError' }); }, clipboard: { writeText: async () => { throw new Error('no'); } } });
  x.type('Thinking of you today');
  await x.button('outreach.send').props.onPress();
  assert.equal(x.sent().length, 0);
  assert.ok(textOf(x.h.render()).includes('outreach.copyFailed'));
});

test('outreach: a removed helper is not shown in the rotation, as onDuty already treats them', () => {
  const tree = outreach({}, 'web', { 1: 'gone', 2: 'dana' }).h.render();
  const days = all(tree).filter((n) => n.props?.accessibilityLabel?.includes?.(': '));
  assert.ok(days.some((n) => n.props.accessibilityLabel.endsWith(': Dana')));
  assert.ok(!days.some((n) => n.props.accessibilityLabel.endsWith(': Gone')));
});

test('outreach: "unavailable" and "forbidden" have their own messages', () => {
  assert.match(readFileSync('app/tools/outreach.tsx', 'utf8'), /'not_configured', 'unavailable', 'forbidden'\]/);
  for (const lang of ['en', 'es']) {
    const e = JSON.parse(readFileSync(`src/locales/${lang}/safety.json`, 'utf8')).outreach.errors;
    assert.ok(e.unavailable && e.forbidden && e.unavailable !== e.offline && e.forbidden !== e.offline, lang);
  }
});

/* ---------- 10, 6 ---------- */

test('practice: a plus_required answer shows the upgrade card, not an error', () => {
  const src = readFileSync('app/tools/rehearse.tsx', 'utf8');
  assert.match(src, /if \(code === 'plus_required'\) setUpsell\(true\);/);
  assert.match(src, /plus && !upsell \? <Button/);
  assert.doesNotMatch(src, /setErr\(errorText\(e instanceof Error/);
});

test('live coach: the sample conversation offers no log to Family Insights', () => {
  assert.match(readFileSync('app/tools/live-coach.tsx', 'utf8'), /\{canLog && debrief && !sample \? <Button/);
});

/* ---------- 12. The waiting screen ---------- */

function pendingScreen(rpc: () => any, refresh = async () => {}, mode = 'pending') {
  const forgot: string[] = [];
  const h = mount('app/pending.tsx', {
    '@/lib/pendingRequest': { rememberPendingRequest: async (u: string, f: string) => forgot.push(`remember ${u} ${f}`), forgetPendingRequest: async () => forgot.push('forget') },
    '@/lib/supabase': { supabase: { rpc } },
    '@/store/FamilyStore': { useFamily: () => ({ mode, pendingFamilyName: 'Lee', refresh, poll: async () => {}, signOut() {}, session: { user: { id: 'u9' } } }) },
  });
  return { h, forgot, cancel: () => all(h.render()).find((n) => n.props?.title === 'cancelRequest') };
}

test('waiting to join: the screen remembers the request only while waiting, so a Cancel is not undone on the way out', async () => {
  const waiting = pendingScreen((() => Promise.resolve({ error: null })) as any);
  waiting.h.render();
  waiting.h.effects[0]();
  assert.ok(waiting.forgot.includes('remember u9 Lee'));
  // The mode change after a Cancel remounts this screen for a moment before the route changes.
  const leaving = pendingScreen((() => Promise.resolve({ error: null })) as any, async () => {}, 'noFamily');
  leaving.h.render();
  leaving.h.effects[0]();
  assert.deepEqual(leaving.forgot, []);
});

test('waiting to join: cancelling calls the server, forgets the request and reloads, which goes on to onboarding', async () => {
  const called: string[] = [];
  let reloaded = 0;
  const x = pendingScreen((() => { called.push('cancel_pending_request'); return Promise.resolve({ error: null }); }) as any, async () => { reloaded++; });
  await x.cancel().props.onConfirm();
  assert.deepEqual(called, ['cancel_pending_request']);
  assert.ok(x.forgot.includes('forget'));
  assert.equal(reloaded, 1);
});

test('waiting to join: a failed cancel, refused or thrown, says so and keeps waiting', async () => {
  for (const rpc of [async () => ({ error: { message: 'x' } }), async () => { throw new Error('offline'); }]) {
    let reloaded = 0;
    const x = pendingScreen(rpc as any, async () => { reloaded++; });
    await x.cancel().props.onConfirm();
    assert.ok(all(x.h.render()).some((n) => n.props?.children === 'cancelFailed'));
    assert.equal(reloaded, 0);
    assert.ok(!x.forgot.includes('forget'));
  }
});

test('a request that ended without the person is told once, to that account only', async () => {
  const store = new Map<string, string>();
  const AsyncStorage = { setItem: async (k: string, v: string) => { store.set(k, v); }, getItem: async (k: string) => store.get(k) ?? null, removeItem: async (k: string) => { store.delete(k); } };
  const m = loadModule('src/lib/pendingRequest.ts', { '@react-native-async-storage/async-storage': { __esModule: true, default: AsyncStorage } });
  await m.rememberPendingRequest('u1', 'Lee');
  assert.deepEqual(await m.takeEndedRequest('u1'), { family: 'Lee' });
  assert.equal(await m.takeEndedRequest('u1'), null);
  await m.rememberPendingRequest('u1', 'Lee');
  assert.equal(await m.takeEndedRequest('someone-else'), null);
  await m.rememberPendingRequest('u1', 'Lee');
  await m.forgetPendingRequest();
  assert.equal(await m.takeEndedRequest('u1'), null);
});

/* ---------- 13. Approvers ---------- */

const scores = () => loadModule('src/lib/scores.ts', { '@/lib/dates': { addDays: (d: Date) => d, dayKey: () => 'd', isThisMonth: () => true, isThisWeek: () => true }, './recoveryRows': {}, './milestone': { milestone: () => ({}) } });
const person = (id: string, role: string, extra: any = {}) => ({ id, name: id, role, relation: '', color: '', userId: `u-${id}`, ...extra });

test('approvers: in a family of only recovery accounts the earliest to join stands in, and only them', () => {
  const s = scores();
  const first = person('first', 'recovery');
  const second = person('second', 'recovery');
  assert.equal(s.canManageFamily(first, [first, second]), true);
  assert.equal(s.canManageFamily(second, [first, second]), false);
  // A removed or waiting member doesn't change who that is, or end the stand-in.
  assert.equal(s.canManageFamily(second, [person('gone', 'recovery', { left: true }), second]), true);
  assert.equal(s.canManageFamily(first, [first, person('w', 'parent', { status: 'pending' })]), true);
  // Any other account takes over.
  const sib = person('sib', 'sibling');
  assert.equal(s.canManageFamily(first, [first, sib]), false);
  assert.equal(s.canManageFamily(sib, [first, sib]), true);
  // The founder alone, with a no-account placeholder, still manages.
  assert.equal(s.canManageFamily(first, [first, { ...person('kid', 'child'), userId: undefined }]), true);
});

test('money votes: stand-in approvers can vote, parents otherwise; no-account members never (outside the demo)', () => {
  const s = scores();
  const ids = (ms: any[]) => ms.map((m) => m.id);
  const dad = person('dad', 'parent');
  const sib = person('sib', 'sibling');
  const r = person('r', 'recovery');
  assert.deepEqual(ids(s.moneyApprovers([dad, sib, r])), ['dad']);
  assert.deepEqual(ids(s.moneyApprovers([sib, r])), ['sib']);
  assert.deepEqual(ids(s.moneyApprovers([r, person('r2', 'recovery')])), ['r']);
  assert.deepEqual(ids(s.moneyApprovers([{ ...dad, userId: undefined }, r])), ['r']);
  assert.deepEqual(ids(s.moneyApprovers([{ ...dad, userId: undefined }, { ...r, userId: undefined }], true)), ['dad']);
});

/* ---------- 14, 16 ---------- */

test('relapse plan: Add step with one field filled keeps what was typed', () => {
  let state: any = family();
  const h = mount('app/tools/relapse-plan.tsx', {
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({}) }, '@/lib/dates': { relTime: () => '' },
    '@/store/FamilyStore': { useFamily: () => ({ state, update: (f: any) => { state = f(state); } }) },
  });
  const field = (p: string) => all(h.render()).find((n) => n.props?.placeholder === p);
  const add = () => all(h.render()).find((n) => n.props?.title === 'addStep').props.onPress();
  field('whoPlaceholder').props.onChangeText('Mom');
  add();
  assert.equal(field('whoPlaceholder').props.value, 'Mom');
  assert.equal(state.relapsePlan.steps.length, 0);
  field('actionPlaceholder').props.onChangeText('Calls the counselor');
  add();
  assert.equal(field('whoPlaceholder').props.value, '');
  assert.deepEqual(state.relapsePlan.steps, [{ who: 'Mom', action: 'Calls the counselor' }]);
});

test('dialing: letters are keypad digits, an extension is cut, and words around a number are not dialed', () => {
  const { dialDigits } = loadModule('src/components/callNumber.ts', { 'react-native': { Alert: {}, Linking: {}, Platform: { OS: 'ios' } }, '@/i18n': { __esModule: true, default: { t: (k: string) => k } } });
  for (const [raw, want] of [
    ['1-800-NEW-LIFE', '18006395433'],
    ['1 800 NEW LIFE', '18006395433'],
    ['800-FLOWERS', '8003569377'],
    ['1-800-FLOWERS-NOW', '18003569377'],
    ['503-555-1212 ext 33', '5035551212'],
    ['503-555-1212 EXT. 33', '5035551212'],
    ['503-555-1212 x33', '5035551212'],
    ['503-555-1212 extensión 33', '5035551212'],
    ['tel:+15035551212;ext=33', '+15035551212'],
    ['503-555-1212, 33', '5035551212'],
    ['503-555-1212 or 503-555-1313', '5035551212'],
    ['911 or 988', '911'],
    ['Call 503-555-1212', '5035551212'],
    ['(503) 555-1212', '5035551212'],
    ['18006624357', '18006624357'],
    ['+44 20 7946 0958', '+442079460958'],
    ['988', '988'],
    ['988 Lifeline', '988'],
    ['911 emergency', '911'],
    ['988 press 1', '988'],
    ['988 then press 1', '988'],
    ['1 800 662 HELP', '18006624357'],
    ['1 800 799 SAFE', '18007997233'],
    ['1 800 273 TALK', '18002738255'],
    ['1-800-CONTACTS', '18002668228'],
    ['503 Main Street', '503'],
    ['555-1212x33', '5551212'],
    ['24/7 800-555-1212', '8005551212'],
    ['503-555-1212 / 503-555-1313', '5035551212'],
    ['503-555-1212 503-555-1313', '5035551212'],
    ['+44 (0)20 7946 0958', '+442079460958'],
    ['011 52 55 1234 5678', '011525512345678'],
    ['call mom', ''],
    ['', ''],
  ] as const) assert.equal(dialDigits(raw), want, raw);
});

/* ---------- 21. Subscription ---------- */

function subscription(over: { buy?: () => Promise<any>; restore?: () => Promise<any> }) {
  const state = family({ plan: {} });
  const h = mount('app/tools/subscription.tsx', {
    '@/lib/chatRelease': { licensedPractice: () => null },
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({}) },
    '@expo/vector-icons': { Ionicons: 'I' },
    '@/lib/dates': { dayKey: () => 'd', fmtDay: () => '' }, '@/lib/legal': { PRIVACY_URL: 'p', TERMS_URL: 't' },
    '@/lib/purchases': { isPaymentPending: (e: any) => String(e?.code) === '20', buy: over.buy ?? (async () => true), getPackages: async () => [{ identifier: 'm', packageType: 'MONTHLY', product: { title: 'T', priceString: '$', description: '' } }], purchasesAvailable: true, restore: over.restore ?? (async () => true) },
    '@/lib/serverClock': { serverNowMs: () => 0 },
    '@/store/FamilyStore': { useFamily: () => ({ state, mode: 'synced', refresh: async () => {} }) },
  });
  return h;
}

test('subscription: a failed restore and an Ask to Buy each say what happened, and neither says "not charged"', async () => {
  const restored = subscription({ restore: async () => { throw new Error('offline'); } });
  await all(restored.render()).find((n) => n.props?.title === 'restore').props.onPress();
  const seen = textOf(restored.render());
  assert.ok(seen.includes('restoreFailed'));
  assert.ok(!seen.includes('"failed"'));

  const asked = subscription({ buy: async () => { throw Object.assign(new Error('x'), { code: '20' }); } });
  for (const f of asked.effects.splice(0)) f();
  asked.render();
  for (const f of asked.effects.splice(0)) f();
  await tick();
  await all(asked.render()).find((n) => n.props?.title === 'subscribe').props.onPress();
  const shown = textOf(asked.render());
  assert.ok(shown.includes('paymentPending'));
  assert.ok(!shown.includes('"failed"'));
  const legal = all(asked.render()).find((n) => n.type === 'Row' && all(n).some((c) => c.props?.title === 'eula'));
  assert.equal(legal.props.style.flexWrap, 'wrap');
});

/* ---------- 24. Join link ---------- */

function joinLink(mode: string, code = 'ABC12345') {
  const moved: string[] = [];
  const saved: string[] = [];
  const h = mount('app/join/[code].tsx', {
    'expo-router': { router: { replace: (p: string) => moved.push(p) }, useLocalSearchParams: () => ({ code }) },
    '@/lib/links': { codeFromPath: (c: string) => c },
    '@/lib/pendingConnect': { savePendingInvite: async (c: string) => { saved.push(c); } },
    '@/store/FamilyStore': { useFamily: () => ({ mode }) },
  });
  return { h, moved, saved };
}
const runEffects = async (h: any) => { const t = h.render(); for (const f of h.effects.splice(0)) f(); await tick(); return t; };

test('join link: someone already in a family is told it was not used, and goes on only when they tap', async () => {
  const x = joinLink('synced');
  const tree = await runEffects(x.h);
  assert.ok(all(tree).some((n) => n.props?.children === 'join.alreadyInFamily'));
  assert.deepEqual(x.moved, []);
  assert.deepEqual(x.saved, []);
  all(tree).find((n) => n.props?.title === 'common:actions.continue').props.onPress();
  assert.deepEqual(x.moved, ['/']);
});

test('join link: the demo says the code is saved (and saves it); a person with no family goes straight on', async () => {
  const demo = joinLink('demo');
  const tree = await runEffects(demo.h);
  assert.ok(all(tree).some((n) => n.props?.children === 'join.demo'));
  assert.deepEqual(demo.saved, ['ABC12345']);
  assert.deepEqual(demo.moved, []);
  const fresh = joinLink('noFamily');
  await runEffects(fresh.h);
  assert.deepEqual(fresh.moved, ['/onboarding']);
  assert.deepEqual(fresh.saved, ['ABC12345']);
});

/* ---------- 25. App Store link ---------- */

test('the App Store link is the real listing, and the web welcome always offers it', async () => {
  const { APP_STORE_URL } = loadModule('src/lib/links.ts', {});
  assert.equal(APP_STORE_URL, 'https://apps.apple.com/app/id6757375159');
  const welcome = (os: string, invite: string | null) => mount('app/welcome.tsx', {
    'react-native': new Proxy({ Platform: { OS: os }, StyleSheet: { create: (x: any) => x }, Linking: { openURL() {} } } as any, { get: (o, k) => (k in o ? o[k] : String(k)) }),
    'expo-linking': {}, 'expo-linear-gradient': { LinearGradient: 'LG' }, '@/lib/links': { APP_STORE_URL },
    '@/lib/legal': { PRIVACY_URL: 'p', TERMS_URL: 't' }, '@/lib/authErrors': { CONFIRM_EMAIL: 'c', friendlyAuthError: (m: string) => m },
    '@/lib/pendingConnect': { readPendingInvite: async () => invite, readPendingConnect: async () => null }, '@/lib/supabase': { supabase: null },
    '@/store/FamilyStore': { useFamily: () => ({ signIn() {}, signUp() {}, startDemo() {} }) },
    'react-native-keyboard-controller': { KeyboardAwareScrollView: 'KA' }, 'react-native-safe-area-context': { SafeAreaView: 'SA' },
  });
  const shows = async (os: string, invite: string | null) => {
    const h = welcome(os, invite);
    await runEffects(h);
    return all(h.render()).some((n) => n.props?.title === 'welcome.getApp');
  };
  assert.equal(await shows('web', 'ABC12345'), true);
  assert.equal(await shows('web', null), true);
  assert.equal(await shows('ios', 'ABC12345'), false);
});

/* ---------- 11, 23. Today ---------- */

function today(over: any, me: any = { id: 'dana', name: 'Dana', role: 'parent', userId: 'u1' }, days: number | null = 12) {
  const state = family({ pacts: [], checkIns: [], appointments: [], medications: [], doseLogs: [], insights: [], ...over });
  const finance = loadModule('src/lib/financeRules.ts', {});
  // Home shows Today unless Easy view is on (easy-view.test.ts): Today itself is mounted here.
  const m = mount('app/(tabs)/index.tsx', {
    '@/components/PlusUpsell': { usePlus: () => true },
    '@/components/together/useTogether': { useTogether: () => ({ ...usable, lovedName: 'your loved one', round: 'r' }) },
    '@/lib/dates': { addDays: (d: Date) => d, dayKey: () => 'd', fmtDay: () => '', fmtDayYear: () => '', fmtWhen: () => '', money: (n: number) => `$${n}`, parseDay: () => new Date(0), relTime: () => '' },
    '@/lib/financeRules': finance, '@/lib/handoffs': { familyPendingHandoffs: () => [] }, '@/lib/labels': { apptName: () => '' },
    '@/lib/pendingRequest': { forgetPendingRequest: async () => {} }, '@/lib/recoveryDays': { daysInRecovery: () => days },
    '@/lib/scores': { beforeMedStart: () => false, canManageFamily: () => false, milestone: () => ({ next: 30, prev: 0 }), moneyApprovers: () => [], moneyThisMonth: () => 0, pct: () => '', recoveryMember: (s: any) => s.members.find((m: any) => m.role === 'recovery'), unityScore: () => ({ score: null, parts: [] }), visibleMeds: () => [] },
    '@/lib/together': { carryingALot: () => false, currentPact: () => null, doneBy: () => [], hasSignedLatest: () => true, helpRequest: () => undefined, lessonOfWeek: () => 'l', myResponse: () => true, signers: () => [], trackFor: () => 't' },
    '@/lib/safety': { kitStatus: () => 'ok', lowerTolerance: () => null, onDuty: () => undefined, radar: () => ({ level: 'calm', signs: [] }) },
    '@/store/FamilyStore': { useFamily: () => ({ state, me, member: () => undefined, mode: 'synced' }) },
    'expo-router': { router: {} }, 'expo-linear-gradient': { LinearGradient: 'LG' },
    '@/components/StartDetailsCard': { StartDetailsCard: () => null, useStartDetails: () => ({ pending: false, finish() {} }) },
  });
  return { ...m, render: () => m.run(() => m.mod.Today()) };
}

test('Today: a family a parent started counts the days without a recovery member; no saved start day, no counter', () => {
  const parentOnly = { members: [{ id: 'dana', name: 'Dana', role: 'parent', userId: 'u1' }] };
  const has = (t: any) => all(t).some((n) => n.type === 'LG');
  assert.equal(has(today(parentOnly).render()), true);
  assert.equal(has(today(parentOnly, undefined, null).render()), false);
  assert.equal(has(today({}).render()), true);
});

test('Today: the money card calls the starting rules suggested until they are changed', () => {
  const start = textOf(today({}).render());
  assert.ok(start.includes('money.ofSuggested'));
  assert.ok(start.includes('money.noCashSuggested'));
  const changed = textOf(today({ financeRules: { monthlyCap: 400, noCash: true, requireReceipt: true, approvalsNeeded: 2 } }).render());
  assert.ok(changed.includes('money.ofLimit'));
  assert.ok(changed.includes('"money.noCash"'));
});

/* ---------- 17, 19, 20, 22, 8: strings and data ---------- */

const es = (ns: string) => JSON.parse(readFileSync(`src/locales/es/${ns}.json`, 'utf8'));
const en = (ns: string) => JSON.parse(readFileSync(`src/locales/en/${ns}.json`, 'utf8'));

test('Before You Say Yes: its note to the person in recovery does not mention the Alignment Check', () => {
  assert.match(readFileSync('app/tools/ask.tsx', 'utf8'), /t\('ask\.helpersOnly'/);
  for (const t of [en('together').ask.helpersOnly, es('together').ask.helpersOnly]) assert.doesNotMatch(t, /Alignment|alineaci/i);
});

test('Spanish: "came home" reads "volvió del hospital", and naloxone is an application, not a shot', () => {
  const r = es('safety').radar;
  assert.equal(r.windows.cameHome_other.replace('{{name, cap}}', 'Ana').replace('{{from}}', r.from.hospital).replace('{{count}}', '3'), 'Ana volvió del hospital hace 3 días');
  assert.equal(r.windows.cameHomeToday.replace('{{name, cap}}', 'Ana').replace('{{from}}', r.from.treatment), 'Ana volvió del tratamiento hoy');
  assert.equal(r.self.windows.cameHomeToday.replace('{{from}}', r.from.detox), 'Volviste de la desintoxicación hoy');
  assert.doesNotMatch(JSON.stringify(es('crisis')), /disparo/);
});

test('Spanish: the reviewers\' masculine forms about the reader or the loved one are gone', () => {
  const safety = JSON.stringify(es('safety'));
  for (const bad of ['está enojado', 'esté sobrio', 'estar herido', 'más abierto', 'orgulloso', 'estés seguro', 'Estás listo', 'no estás seguro']) assert.ok(!safety.includes(bad), bad);
});

test('every key added for these fixes exists in both languages, with the same placeholders', () => {
  const dig = (o: any, path: string) => path.split('.').reduce((x, k) => x?.[k], o);
  const keys: [string, string][] = [
    ['safety', 'radar.self.introShared'], ['safety', 'radar.self.level.huddle.body'], ['safety', 'radar.self.windows.cameHome_other'], ['safety', 'radar.self.windows.cameHomeToday'], ['safety', 'radar.windows.cameHomeToday'],
    ['safety', 'radar.self.reasons.craving'], ['safety', 'radar.self.selfReported'], ['safety', 'naloxone.lowSelf'], ['safety', 'naloxone.lowTitleSelf'], ['safety', 'naloxone.noneYetSelf'],
    ['safety', 'outreach.copied'], ['safety', 'outreach.markSent'], ['safety', 'outreach.copyFailed'], ['familyMeeting', 'helpersOnly'], ['together', 'meeting.helpersOnly'], ['together', 'meeting.helpersTopic'], ['together', 'meeting.topicPrivate'],
    ['subscription', 'paymentPending'], ['subscription', 'restoreFailed'], ['approval', 'cancelRequest'], ['approval', 'cancelConfirm'], ['approval', 'keepWaiting'], ['approval', 'cancelFailed'],
    ['auth', 'join.alreadyInFamily'], ['auth', 'join.alreadyPro'], ['auth', 'join.demo'], ['auth', 'onboarding.requestEnded'], ['auth', 'welcome.getApp'], ['today', 'money.ofSuggested'], ['today', 'money.noCashSuggested'],
    ['common', 'unsaved.question'], ['common', 'unsaved.leave'], ['common', 'unsaved.stay'], ['common', 'actions.continue'],
  ];
  const vars = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort().join();
  for (const [ns, key] of keys) {
    const a = dig(en(ns), key);
    const b = dig(es(ns), key);
    assert.equal(typeof a, 'string', `en ${ns}:${key}`);
    assert.equal(typeof b, 'string', `es ${ns}:${key}`);
    assert.equal(vars(a), vars(b), `${ns}:${key}`);
  }
});

test('narrow phones: the Insights headline and a section\'s action can wrap, and the chat tab label fits', () => {
  assert.match(readFileSync('src/components/ui.tsx', 'utf8'), /sectionHead: \{ flexDirection: 'row', flexWrap: 'wrap'/);
  // 7.0: Today's Insights card is the small "What's going on" card now (until track D1's hub card replaces it).
  assert.match(readFileSync('src/components/today/WhatsGoingOnPlaceholder.tsx', 'utf8'), /<Row style=\{\{ flexWrap: 'wrap' \}\}>\s*<Ionicons name="sparkles"/);
  assert.equal(en('common').tabs.chat, 'Chat');
});

test('naloxone links: the dead ones are gone and the three blocked states have their state page', () => {
  const src = readFileSync('src/data/naloxone.ts', 'utf8');
  for (const dead of ['msdh.ms.gov/page/44,0,382.html', 'opioid-overdose-prevention-ems-providers', 'dhs.state.il.us']) assert.ok(!src.includes(dead), dead);
  for (const live of ['kdads.ks.gov/services-programs/behavioral-health/kansas-naloxone-program', 'mass.gov/info-details/where-to-get-naloxone-in-massachusetts', 'thedoorway.nh.gov/avoid-overdose']) assert.ok(src.includes(live), live);
});
