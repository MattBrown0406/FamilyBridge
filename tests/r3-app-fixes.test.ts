// Round 3 (December 2), app side.
//   1. A check-in note is a journal, and the crisis word check is wide on purpose: "A year ago he overdosed and I thought
//      I would lose him" reads as an emergency. Round 2 made such a note Today's safety step for today and tomorrow, with
//      no "Not now" and, on the second day, nothing the person could do (only today's check-in can be edited). Now only
//      TODAY's own note counts, and the step it raises alone has an "I'm okay", remembered on the phone for that note as
//      it reads. Every other safety step (Coach words, the AI check's mark, Family Insights, an overdose-risk window with
//      no naloxone) stays as it was: never put aside. The crisis help on the check-in screen at save time is unchanged.
//   2. Live Coaching: an interruption that arrived while another screen was on top armed the automatic "listen again";
//      back on Live Coaching, the microphone could then start by itself.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { deferred, loadModule, tick } from './helpers/module';

type Row = Record<string, any>;
const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'));

// The real word check (the one the Coach, the check-in screen and Today use).
const { looksLikeCrisis } = loadModule('src/lib/coach.ts', { '@/i18n': { default: { t: (k: string) => k } }, '@/lib/errors': { aiFailureText: () => '' }, '@/lib/supabase': { supabase: null } });
const NS = loadModule('src/lib/nextStep.ts', {});

/** Notes a mother might write in her check-in on a good day: none is an emergency, and the word check flags them all. */
const GRATITUDE_NOTES = [
  'Grateful today. A year ago he overdosed and I thought I would lose him.',
  'So glad he is not suicidal anymore',
  'Worried he will overdose if he relapses',
  'Rough day. Feeling like I want to die of embarrassment',
  'He has a gun safe at his dads',
  'Hoy me siento mejor. Hace un año tuvo una sobredosis.',
];

const TODAY = '2026-12-02';
const YESTERDAY = '2026-12-01';

/** A phone's storage, shared by every Today mounted on it. */
const phone = () => {
  const disk = new Map<string, string>();
  return { disk, storage: { __esModule: true, default: { getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => { disk.set(k, v); } } } };
};

/** Today's focus, mounted over the real next-step rules, the real word check and the real "put aside" storage. */
function today(over: { state?: Row; me?: Row; storage?: Row; off?: string[]; day?: string } = {}) {
  const slots: any[] = []; let at = 0;
  const react = { useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; }, useCallback: (f: any) => f };
  const state: Row = {
    familyId: 'fam', stage: 'active', members: [], chat: [], coach: [], checkIns: [], naloxoneKits: [], pacts: [{ id: 'p' }], boundaries: [{ id: 'b' }],
    relapsePlan: { warningSigns: ['x'], steps: [] }, trustSteps: [], financeRules: { monthlyCap: 1, noCash: true, requireReceipt: true, approvalsNeeded: 2 }, ...over.state,
  };
  const me = over.me ?? { id: 'mom', name: 'Ana', role: 'parent' };
  const storage = over.storage ?? phone().storage;
  const { TodayFocus } = loadModule('src/components/today/TodayFocus.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: { push: () => {} }, useFocusEffect: (fn: () => any) => fn() }, react,
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Pressable: 'Pressable', StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/components/FirstStepCard': { useFirstStep: () => null }, '@/components/today/NextStepCard': { NextStepCard: 'NextStepCard' },
    '@/components/today/useCareTodos': { useCareTodos: () => [] }, '@/lib/dayKeys': { dayKey: () => over.day ?? TODAY },
    '@/lib/featureSwitches': { useFeature: (k: string) => !(over.off ?? []).includes(k) },
    '@/lib/stepAside': loadModule('src/lib/stepAside.ts', { '@react-native-async-storage/async-storage': storage }),
    '@/lib/chatSeen': { readChatSeen: async () => null, unreadCount: () => 0 },
    '@/lib/coach': { looksLikeCrisis }, '@/lib/financeRules': loadModule('src/lib/financeRules.ts', {}),
    '@/lib/firstRun': { readFirstRun: async () => null, typedWithinADay: (when: string, now: number) => now - Date.parse(when) < 864e5 },
    '@/lib/safety': { kitStatus: () => 'ok' }, '@/lib/scores': { canManageFamily: () => true },
    '@/store/FamilyStore': { useFamily: () => ({ state, me, mode: 'synced' }) }, '@/theme': { colors: {}, radius: {}, space: (n: number) => n },
  });
  const todos = [{ key: 'checkin', kind: 'checkIn', icon: 'i', color: 'c', title: 'Daily check-in', sub: 's', href: '/tools/check-in' }];
  const render = () => { at = 0; return all(TodayFocus({ todos, helper: true, hold: false })); };
  /** Rendered once the phone's kept answers are read (and, after a tap, once it is stored). */
  const shown = async () => { render(); await tick(); await tick(); return render(); };
  const card = async () => (await shown()).find((n) => n.type === 'NextStepCard')?.props;
  return { state, render, shown, card };
}
const note = (id: string, day: string, text: string, memberId = 'mom') => ({ id, memberId, day, mood: 3, stress: 3, selfCare: [], note: text });

test('a gratitude note in today\'s check-in is today\'s safety step, with an "I\'m okay" (and never before the phone\'s kept answers are read)', async () => {
  for (const text of GRATITUDE_NOTES) {
    assert.equal(looksLikeCrisis(text), true, `the word check flags: ${text}`);
    const m = today({ state: { checkIns: [note('c1', TODAY, text)] } });
    // First paint, before storage answered: an answered note must not flash "Get help now" each time Today opens.
    assert.notEqual(m.render().find((n) => n.type === 'NextStepCard').props.step.kind, 'crisisWords');
    const card = await m.card();
    assert.equal(card.step.kind, 'crisisWords', text);
    assert.equal(card.step.href, '/tools/crisis');
    assert.equal(card.step.okKey, NS.checkInOkKey('c1', text), 'the way out is this note\'s own');
    assert.equal(typeof card.onOk, 'function');
  }
});

test('"I\'m okay" clears the step for that note, on this phone, for the rest of the day (Today opened again, too)', async () => {
  const text = GRATITUDE_NOTES[0];
  const p = phone();
  const state = { checkIns: [note('c1', TODAY, text)] };
  const m = today({ state, storage: p.storage });
  (await m.card()).onOk();
  const after = await m.card();
  assert.equal(after.step.kind, 'checkIn', 'on to what was waiting');
  assert.equal((await m.shown()).some((n) => n.type === 'Text' && n.props.children === 'steps.crisisWords.title'), false, 'not in "Also today" either');
  // Kept on the phone: the key only (the check-in's id and a mark of the note), never the words.
  const kept = [...p.disk.values()].join('');
  assert.ok(kept.includes(NS.checkInOkKey('c1', text)));
  assert.ok(!kept.includes('overdosed') && !kept.includes('Grateful'));
  // Today closed and opened again (a new mount, the same phone).
  assert.equal((await today({ state, storage: p.storage }).card()).step.kind, 'checkIn');
  // Another phone of hers was never told: it asks there (the answer is per phone, like "Not now").
  assert.equal((await today({ state }).card()).step.kind, 'crisisWords');
});

test('a note edited to new crisis words raises the step again; the same note saved again does not', async () => {
  const p = phone();
  const first = GRATITUDE_NOTES[0];
  const m = today({ state: { checkIns: [note('c1', TODAY, first)] }, storage: p.storage });
  (await m.card()).onOk();
  assert.equal((await m.card()).step.kind, 'checkIn');
  // Saved again unchanged (Update keeps the check-in's id; a trailing space is trimmed on save): still answered.
  assert.equal((await today({ state: { checkIns: [note('c1', TODAY, `${first} `)] }, storage: p.storage }).card()).step.kind, 'checkIn');
  // Edited later the same day: the same check-in, other words.
  const edited = `${first} Update: he just told me he wants to kill himself.`;
  assert.equal(looksLikeCrisis(edited), true);
  const again = await today({ state: { checkIns: [note('c1', TODAY, edited)] }, storage: p.storage }).card();
  assert.equal(again.step.kind, 'crisisWords', 'read again');
  assert.notEqual(again.step.okKey, NS.checkInOkKey('c1', first));
  // The rule itself: the key follows the check-in and what its note says.
  assert.equal(NS.checkInCrisisKey([note('c1', TODAY, first)], 'mom', TODAY, looksLikeCrisis, [NS.checkInOkKey('c1', first)]), null);
  assert.equal(NS.checkInCrisisKey([note('c1', TODAY, edited)], 'mom', TODAY, looksLikeCrisis, [NS.checkInOkKey('c1', first)]), NS.checkInOkKey('c1', edited));
  assert.notEqual(NS.checkInOkKey('c1', first), NS.checkInOkKey('c2', first), 'another day\'s check-in with the same words is asked about again');
  // Edited to say nothing alarming: no step, nothing to answer.
  assert.equal((await today({ state: { checkIns: [note('c1', TODAY, 'A calm day.')] } }).card()).step.kind, 'checkIn');
});

test('yesterday\'s note doesn\'t count (it can no longer be edited), nor anyone else\'s', async () => {
  for (const text of GRATITUDE_NOTES) {
    assert.equal((await today({ state: { checkIns: [note('c0', YESTERDAY, text)] } }).card()).step.kind, 'checkIn', text);
  }
  // A real emergency written last night is no different here: the help came up on the check-in screen when it was saved.
  assert.equal((await today({ state: { checkIns: [note('c0', YESTERDAY, 'I think he overdosed, he is not breathing')] } }).card()).step.kind, 'checkIn');
  // The next morning, with the day turned over, the note that was today's is yesterday's.
  assert.equal((await today({ state: { checkIns: [note('c1', TODAY, GRATITUDE_NOTES[0])] }, day: '2026-12-03' }).card()).step.kind, 'checkIn');
  // Dad's note today is never read for Mom.
  assert.equal((await today({ state: { checkIns: [note('c9', TODAY, GRATITUDE_NOTES[0], 'dad')] } }).card()).step.kind, 'checkIn');
});

test('crisis words to the Coach still can\'t be dismissed: no "I\'m okay", whatever the phone has kept', async () => {
  const p = phone();
  const text = GRATITUDE_NOTES[0];
  // Everything a tap could ever have stored: the step's own key, and this note's "I'm okay".
  p.disk.set('fb.nextStepAside', JSON.stringify({ familyId: 'fam', day: TODAY, keys: ['crisisWords', NS.checkInOkKey('c1', text)] }));
  const coach = [{ id: 'q', from: 'me', text: 'I think he overdosed and he is not breathing', at: new Date().toISOString() }];
  for (const checkIns of [[], [note('c1', TODAY, text)]]) {
    const m = today({ state: { coach, checkIns }, storage: p.storage });
    const card = await m.card();
    assert.equal(card.step.kind, 'crisisWords');
    assert.equal(card.step.okKey, undefined, 'the Coach\'s step has no way out, with or without a check-in note');
    card.onOk();
    card.onSkip();
    assert.equal((await m.card()).step.kind, 'crisisWords', 'still first');
  }
  // The AI check's mark on a Coach question (no crisis words in it) is the same.
  const marked = [{ id: 'q', from: 'me', text: 'he took all of them', at: new Date().toISOString(), crisis: true }];
  const m = today({ state: { coach: marked }, storage: p.storage });
  assert.equal((await m.card()).step.okKey, undefined);
  assert.equal((await m.card()).step.kind, 'crisisWords');
});

test('the other safety steps are as they were: never put aside, and no "I\'m okay"', () => {
  const base = { role: 'parent', stage: 'active', helper: true, canManage: true, todos: [] as Row[] };
  const everything = ['crisisWords', 'insightSafety', 'risk', 'huddle', NS.checkInOkKey('c1', 'x')];
  const insight = NS.nextStep({ ...base, insightSafety: true, skip: everything });
  assert.deepEqual([insight.kind, insight.okKey], ['insightSafety', undefined]);
  const risk = NS.nextStep({ ...base, todos: [{ key: 'risk', kind: 'overdoseRisk', href: '/tools/naloxone' }], naloxoneReady: false, skip: everything });
  assert.deepEqual([risk.kind, risk.okKey], ['overdoseRisk', undefined]);
  const huddle = NS.nextStep({ ...base, todos: [{ key: 'huddle', kind: 'huddle', href: '/tools/radar' }], skip: everything });
  assert.deepEqual([huddle.kind, huddle.okKey], ['huddle', undefined]);
  // Coach words and a check-in note together: the Coach's step, which has no way out.
  const both = NS.nextStep({ ...base, crisisWords: true, checkInCrisis: 'okCheckIn:c1:0', skip: everything });
  assert.deepEqual([both.kind, both.okKey], ['crisisWords', undefined]);
  // The check-in's own step still comes first, and "Not now" (the step's key in skip) doesn't remove it.
  const mine = NS.rankSteps({ ...base, checkInCrisis: 'okCheckIn:c1:0', insightSafety: true, skip: ['crisisWords'] });
  assert.deepEqual(mine.map((s: Row) => [s.kind, s.okKey]), [['crisisWords', 'okCheckIn:c1:0'], ['insightSafety', undefined]]);
});

test('the card: "I\'m okay" only on the check-in note\'s safety step; in English and Spanish', () => {
  const { NextStepCard } = loadModule('src/components/today/NextStepCard.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'react-i18next': { useTranslation: () => ({ t: (k: string | string[]) => (Array.isArray(k) ? k[0] : k) }) },
    'react-native': { Text: 'Text', View: 'View' }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/nextStep': NS, '@/theme': { colors: {}, space: (n: number) => n, textColor: (c: string) => c },
  });
  const view = { icon: 'warning', color: 'c', title: 'Get help now' };
  const buttons = (step: Row, onOk?: () => void) => all(NextStepCard({ step, view, onStart() {}, onSkip() {}, onOk })).filter((n) => n.type === 'Button').map((n) => n.props);
  let ok = 0;
  const fromNote = buttons({ kind: 'crisisWords', key: 'crisisWords', href: '/tools/crisis', okKey: 'okCheckIn:c1:0' }, () => ok++);
  assert.deepEqual(fromNote.map((b) => b.title), ['cta.crisisWords', 'imOkay'], 'crisis help first, then the way out; no "Not now"');
  fromNote[1].onPress();
  assert.equal(ok, 1);
  assert.deepEqual(buttons({ kind: 'crisisWords', key: 'crisisWords', href: '/tools/crisis' }, () => ok++).map((b) => b.title), ['cta.crisisWords'], 'the Coach\'s: no way out');
  assert.deepEqual(buttons({ kind: 'insightSafety', key: 'insightSafety', href: '/tools/insights' }, () => ok++).map((b) => b.title), ['cta.insightSafety']);
  assert.deepEqual(buttons({ kind: 'checkIn', key: 'checkin', href: '/tools/check-in', okKey: 'never' }, () => ok++).map((b) => b.title), ['cta.checkIn', 'notNow'], 'an ordinary step keeps "Not now"');
  assert.equal(json('src/locales/en/nextStep.json').imOkay, 'I\'m okay');
  assert.equal(json('src/locales/es/nextStep.json').imOkay, 'Estoy bien');
});

test('with the one next step switched off (no card), the check-in note\'s row carries its "I\'m okay"', async () => {
  const p = phone();
  const m = today({ state: { checkIns: [note('c1', TODAY, GRATITUDE_NOTES[0])] }, storage: p.storage, off: ['one_next_step'] });
  const tree = await m.shown();
  assert.equal(tree.some((n) => n.type === 'NextStepCard'), false);
  const okay = tree.find((n) => n.type === 'Pressable' && all(n).some((x) => x.type === 'Text' && x.props.children === 'imOkay'));
  assert.ok(okay, 'offered under the safety row');
  okay.props.onPress();
  const after = await m.shown();
  assert.equal(after.some((n) => n.type === 'Text' && n.props.children === 'steps.crisisWords.title'), false, 'the row is gone');
  // The Coach's row never has one.
  const coach = [{ id: 'q', from: 'me', text: 'I think he overdosed', at: new Date().toISOString() }];
  const c = await today({ state: { coach }, off: ['one_next_step'] }).shown();
  assert.ok(c.some((n) => n.type === 'Text' && n.props.children === 'steps.crisisWords.title'));
  assert.equal(c.some((n) => n.type === 'Text' && n.props.children === 'imOkay'), false);
});

test('crisis help on the check-in screen at save time is unchanged: shown at once, before the save is awaited', () => {
  const src = readFileSync('app/tools/check-in.tsx', 'utf8');
  const shown = src.indexOf('setCrisis(looksLikeCrisis(note));');
  assert.ok(shown > 0);
  assert.ok(shown < src.indexOf('refused = await saveFamily('), 'before the save');
  assert.match(src, /\{crisis \? <CrisisNotice onDismiss=\{\(\) => setCrisis\(false\)\} \/> : null\}/);
});

/* ---------- 2. Live Coaching: nothing arms "listen again" underneath another screen ---------- */

function liveCoach() {
  const slots: any[] = []; let at = 0;
  let pending: (() => void)[] = [];
  const same = (a: any[], b: any[]) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useCallback: (fn: any) => fn,
    useEffect: (fn: any, deps?: any[]) => { const k = at++; if (!slots[k] || !deps || !same(slots[k].deps, deps)) pending.push(() => { slots[k]?.cleanup?.(); slots[k] = { deps, cleanup: fn() }; }); },
  };
  // The screen's focus: in front when mounted; blur() puts another screen over it, focus() brings it back.
  let focusFn: (() => (() => void) | void) | null = null; let focusCleanup: (() => void) | void; let inFront = false;
  const useFocusEffect = (fn: () => (() => void) | void) => { if (!focusFn) { focusFn = fn; inFront = true; focusCleanup = fn(); } };
  const events: Record<string, (e: any) => void> = {};
  const appState: ((s: string) => void)[] = [];
  const perm = deferred<{ granted: boolean }>();
  const calls: string[] = [];
  const { LiveSession: LiveCoach } = loadModule('app/tools/live-coach.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, react,
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/i18n': { language: 'en' },
    '@/components/AiConsent': { useAiConsent: () => ({ request: async () => true }) }, '@/components/PlusUpsell': { PlusUpsell: 'PU', usePlus: () => true },
    '@/lib/coach': { looksLikeCrisis: () => false }, '@/components/safety/CrisisNotice': { CrisisNotice: 'CrisisNotice' }, '@/theme': { colors: {}, radius: {}, space: () => 0 },
    '@react-native-async-storage/async-storage': { getItem: async () => 'yes', setItem: async () => {} },
    'expo-speech-recognition': {
      ExpoSpeechRecognitionModule: { requestPermissionsAsync: () => perm.promise, isRecognitionAvailable: () => true, supportsOnDeviceRecognition: () => false, start: () => calls.push('start'), stop: () => calls.push('stop'), abort: () => calls.push('abort') },
      useSpeechRecognitionEvent: (name: string, fn: (e: any) => void) => { events[name] = fn; },
    },
    '@/components/callNumber': { callNumber: () => {} }, 'expo-router': { Stack: { Screen: 'S' }, router: { push: () => {} }, useFocusEffect, useLocalSearchParams: () => ({}) },
    'expo-keep-awake': { useKeepAwake: () => {} },
    'react-native': { ActivityIndicator: 'AI', AppState: { addEventListener: (_e: string, fn: (s: string) => void) => { appState.push(fn); return { remove: () => {} }; } }, Platform: { OS: 'ios' }, Pressable: 'P', StyleSheet: { create: (x: any) => x }, Text: 'T', View: 'V' },
    '@/lib/limits': { clip: (x: string) => x, LIMITS: {} }, '@/lib/liveCoach': { askLive: async () => ({ state: 'calm', cue: '' }), demoScript: () => [], LiveError: class extends Error {} },
    '@/lib/earCue': { canSpeakCues: false, routeNow: () => ({ state: 'not_private' }), playTest: async () => 'iphone', deliverCue: async () => ({ how: 'shown' }), readEarbudAnswers: async () => ({}), saveEarbudAnswer: async () => ({}), stopCue: () => {}, withoutSpoken: (x: string) => x },
    '@/lib/talk': { goalText: () => '', planForLive: () => '', readTalkPlan: async () => null },
    '@/lib/scores': { answeringMembers: () => [], familyMembers: () => [] }, '@/lib/dates': { dayKey: () => TODAY }, '@/lib/familyGuard': { forFamily: (_f: any, fn: any) => fn },
    '@/lib/id': { uid: () => 'id' }, '@/lib/labels': { memberRelation: () => '' },
    '@/store/FamilyStore': { useFamily: () => ({ state: { familyId: 'f', members: [], boundaries: [] }, me: { id: 'm' }, mode: 'synced', update: () => {} }) },
  });
  const render = () => { at = 0; const tree = LiveCoach(); const run = pending; pending = []; run.forEach((f) => f()); return tree; };
  const find = (n: any, pred: (p: any) => boolean): any => all(n).map((x) => x.props).find((p) => p && pred(p)) ?? null;
  return {
    calls, events, render, find,
    starts: () => calls.filter((c) => c === 'start').length,
    /** Listening, with words heard: where an interruption keeps the words and offers "Keep listening". */
    listen: async () => {
      render();
      await tick(); // the saved consent is read
      const going = find(render(), (p) => p.title === 'start' && p.icon === 'mic').onPress();
      perm.resolve({ granted: true });
      await going;
      render();
      events.result({ results: [{ transcript: 'I found the bottle in your room' }], isFinal: true });
      render();
    },
    /** The recognizer stops by itself (a call rang, an alarm). */
    interrupt: () => { events.error({ error: 'audio-capture' }); render(); },
    blur: () => { if (inFront) { inFront = false; if (typeof focusCleanup === 'function') focusCleanup(); } },
    focus: () => { if (!inFront && focusFn) { inFront = true; focusCleanup = focusFn(); } },
    /** The app is back in front. */
    active: () => { appState.forEach((fn) => fn('active')); render(); },
    /** The screen is left: every effect's clean-up runs (the "listening for" clock among them). */
    unmount: () => { if (typeof focusCleanup === 'function' && inFront) focusCleanup(); slots.forEach((x) => typeof x?.cleanup === 'function' && x.cleanup()); },
  };
}

test('live coach: interrupted with the screen in front, the app back soon after: listening starts again by itself (as before)', async () => {
  const s = liveCoach();
  await s.listen();
  assert.equal(s.starts(), 1);
  s.interrupt();
  s.active();
  assert.equal(s.starts(), 2, 'one chance, taken');
  s.interrupt();
  s.active();
  s.active();
  assert.equal(s.starts(), 3, 'once per interruption');
  s.unmount();
});

test('live coach: an interruption that arrives underneath another screen never arms "listen again", back on the screen or not', async () => {
  const s = liveCoach();
  await s.listen();
  // A notification is opened: another screen goes over Live Coaching (the microphone stays on underneath).
  s.blur();
  // A call rings: the recognizer stops by itself, with Live Coaching not in front.
  s.interrupt();
  // She goes back to Live Coaching, and the app comes to the front again (Control Center closed, a banner dismissed)
  // within the minute and a half.
  s.focus();
  s.active();
  assert.equal(s.starts(), 1, 'the microphone does not switch itself on');
  // "Keep listening" is still hers to tap.
  const keep = s.find(s.render(), (p) => p.title === 'stopped.keep');
  assert.ok(keep, 'the button is there');
  keep.onPress();
  assert.equal(s.starts(), 2);
  s.unmount();

  // The same interruption, with the app back in front while the other screen is still on top, and Live Coaching
  // uncovered only after that: nothing starts at either moment.
  const t = liveCoach();
  await t.listen();
  t.blur();
  t.interrupt();
  t.active();
  assert.equal(t.starts(), 1);
  t.focus();
  t.active();
  assert.equal(t.starts(), 1);
  t.unmount();
});

test('live coach: interrupted in front, then covered and uncovered: coming back to the screen clears the chance', async () => {
  const s = liveCoach();
  await s.listen();
  s.interrupt();
  s.blur();
  s.focus();
  s.active();
  assert.equal(s.starts(), 1);
  s.unmount();
  const src = readFileSync('app/tools/live-coach.tsx', 'utf8');
  assert.match(src, /resumeOnActive\.current = next\.resume && focused\.current \? Date\.now\(\) : null;/);
  assert.match(src, /focused\.current = true;\n\s+resumeOnActive\.current = null;\n\s+return \(\) => \{/);
});
