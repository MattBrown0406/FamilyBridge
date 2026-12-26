// Fixes from the December 2 whole-app audit (AI tools, chat, platform):
//  1. Live Coaching: a recognizer error mid-conversation (a call, an alarm, leaving the app) keeps the words heard and
//     offers the summary and "Keep listening", instead of dropping to the first step and losing the conversation.
//  2. "Help me say something" with nothing heard yet says so instead of doing nothing.
//  3. No cue is asked for after "End conversation" (the recognizer's last words are still kept for the summary).
//  5. The unread count includes a practice's messages in the family chat; only pause notices are left out.
//  6. The demo's persona switch starts the other person's Coach conversation empty.
//  7. The demo's sample readings (lab, aftercare, letter feedback) are in the app's language.
//  8. Words handed to another screen (reword in the Coach, practice a next step) travel under a one-time token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadModule, tick } from './helpers/module';

/* ---------- Live Coaching ---------- */

const rules = loadModule('src/lib/liveListening.ts', {});

test('live coaching: what a recognizer error does, by what was heard', () => {
  assert.equal(rules.quietError('no-speech'), true);
  assert.equal(rules.quietError('aborted'), true);
  assert.equal(rules.quietError('interrupted'), false);
  // Words heard: the summary step, with why; listening starts again by itself unless access was refused.
  assert.deepEqual(rules.afterRecognizerError('interrupted', true), { phase: 'ask', reason: 'interrupted', resume: true });
  // Mid-conversation, 'audio-capture' is what leaving the app for a moment reports: an interruption, not "a call is
  // active on this iPhone". With nothing heard yet the microphone never started: busy, as before.
  assert.deepEqual(rules.afterRecognizerError('audio-capture', true), { phase: 'ask', reason: 'interrupted', resume: true });
  assert.deepEqual(rules.afterRecognizerError('audio-capture', false), { phase: 'setup', reason: 'micBusy', resume: false });
  assert.deepEqual(rules.afterRecognizerError('busy', true), { phase: 'ask', reason: 'micBusy', resume: true });
  assert.deepEqual(rules.afterRecognizerError('network', true), { phase: 'ask', reason: 'unavailable', resume: true });
  assert.deepEqual(rules.afterRecognizerError('not-allowed', true), { phase: 'ask', reason: 'permission', resume: false });
  // Nothing heard: back to the start, as before.
  assert.deepEqual(rules.afterRecognizerError('interrupted', false), { phase: 'setup', reason: 'interrupted', resume: false });
  assert.deepEqual(rules.afterRecognizerError('not-allowed', false), { phase: 'setup', reason: 'permission', resume: false });
});

/** A tiny hook runner (as in mic-after-leave.test.ts): effects run after each render, unmount() runs every cleanup. */
function runner() {
  const slots: any[] = [];
  let at = 0;
  let pending: (() => void)[] = [];
  const cleanups: (() => void)[] = [];
  const same = (a: any[], b: any[]) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useCallback: (fn: any) => fn,
    useEffect: (fn: any, deps?: any[]) => {
      const k = at++;
      if (!slots[k] || !deps || !same(slots[k].deps, deps)) pending.push(() => { slots[k]?.cleanup?.(); const c = fn(); slots[k] = { deps, cleanup: c }; if (typeof c === 'function') cleanups.push(() => slots[k]?.cleanup === c && c()); });
    },
  };
  return {
    react,
    render: (C: () => any) => { at = 0; const tree = C(); const run = pending; pending = []; run.forEach((f) => f()); return tree; },
    unmount: () => cleanups.splice(0).forEach((c) => c()),
  };
}
const find = (n: any, pred: (p: any) => boolean): any => {
  if (!n || typeof n !== 'object') return null;
  if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; }
  if (n.props && pred(n.props)) return n.props;
  return find(n.props?.children, pred);
};
const texts = (n: any, out: string[] = []): string[] => {
  if (typeof n === 'string') out.push(n);
  else if (Array.isArray(n)) n.forEach((x) => texts(x, out));
  else if (n && typeof n === 'object') texts(n.props?.children, out);
  return out;
};
const el = (type: any, props: any) => ({ type, props });

async function liveCoach() {
  const r = runner();
  const calls: string[] = [];
  const asked: string[] = [];
  const handlers: Record<string, (e: any) => void> = {};
  const appState: ((s: string) => void)[] = [];
  let available = true;
  // The screen's focus (expo-router's useFocusEffect): in front when it opens; blur() puts another screen over it.
  let onFocus: (() => (() => void) | void) | null = null;
  let onBlur: (() => void) | void;
  const useFocusEffect = (fn: () => (() => void) | void) => { if (!onFocus) { onFocus = fn; onBlur = fn(); } };
  const { LiveSession: LiveCoach } = loadModule('app/tools/live-coach.tsx', {
    react: r.react,
    '@expo/vector-icons': { Ionicons: 'I' }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/i18n': { language: 'en' },
    '@/components/AiConsent': { useAiConsent: () => ({ request: async () => true }) }, '@/components/PlusUpsell': { PlusUpsell: 'PU', usePlus: () => true },
    '@/lib/coach': { looksLikeCrisis: () => false }, '@/theme': { colors: {}, radius: {}, space: () => 0, textColor: (c: string) => c },
    '@react-native-async-storage/async-storage': { getItem: async () => 'yes', setItem: async () => {} },
    'expo-speech-recognition': {
      ExpoSpeechRecognitionModule: {
        requestPermissionsAsync: async () => ({ granted: true }), isRecognitionAvailable: () => available, supportsOnDeviceRecognition: () => false,
        start: () => calls.push('start'), stop: () => calls.push('stop'), abort: () => calls.push('abort'),
      },
      useSpeechRecognitionEvent: (name: string, fn: (e: any) => void) => { handlers[name] = fn; },
    },
    '@/components/callNumber': { callNumber: () => {} }, 'expo-router': { Stack: { Screen: 'S' }, router: { push: () => {} }, useFocusEffect, useLocalSearchParams: () => ({}) },
    'expo-keep-awake': { useKeepAwake: () => {} },
    'react-native': {
      ActivityIndicator: 'AI', Platform: { OS: 'web' }, Pressable: 'P', StyleSheet: { create: (x: any) => x }, Switch: 'Sw', Text: 'T', View: 'V',
      AppState: { addEventListener: (_n: string, fn: (s: string) => void) => { appState.push(fn); return { remove: () => appState.splice(appState.indexOf(fn), 1) }; } },
    },
    '@/lib/limits': { clip: (x: string) => x, LIMITS: {} },
    '@/lib/liveCoach': { askLive: async (kind: string) => { asked.push(kind); return { state: 'calm', cue: 'cue' }; }, demoScript: () => [], LiveError: class extends Error {} },
    '@/lib/earCue': { canSpeakCues: false, routeNow: () => ({ state: 'not_private' }), playTest: async () => 'iphone', deliverCue: async () => ({ how: 'shown' }), readEarbudAnswers: async () => ({}), saveEarbudAnswer: async () => ({}), stopCue: () => calls.push('stopCue'), withoutSpoken: (x: string) => x },
    '@/lib/talk': { goalText: () => '', planForLive: () => '', readTalkPlan: async () => null },
    '@/lib/scores': { answeringMembers: () => [], familyMembers: () => [] }, '@/lib/dates': { dayKey: () => '2026-12-02' }, '@/lib/familyGuard': { forFamily: (_f: any, fn: any) => fn },
    '@/lib/id': { uid: () => 'id' }, '@/lib/labels': { memberRelation: () => '' },
    '@/store/FamilyStore': { useFamily: () => ({ state: { familyId: 'f', members: [], boundaries: [] }, me: { id: 'm' }, mode: 'synced', update: () => {} }) },
  });
  const render = () => r.render(LiveCoach);
  render();
  await tick(); // the saved consent is read
  const start = find(render(), (p) => p.title === 'start' && p.icon === 'mic');
  await start.onPress();
  const hear = (transcript: string, isFinal = true) => { render(); handlers.result({ results: [{ transcript }], isFinal }); };
  const fail = (error: string) => { render(); handlers.error({ error }); };
  const blur = () => { if (typeof onBlur === 'function') onBlur(); onBlur = undefined; };
  const focus = () => { onBlur = onFocus?.(); };
  return { r, calls, asked, handlers, appState, render, hear, fail, blur, focus, setAvailable: (v: boolean) => { available = v; } };
}

test('live coaching: an interruption after words were heard offers the summary and "Keep listening"; nothing is lost', async () => {
  const h = await liveCoach();
  // Start first silences anything still playing (an earbud test), then listens.
  assert.deepEqual(h.calls, ['stopCue', 'start']);
  h.hear('I want to talk about Saturday');
  h.hear('and about the car', false); // not final yet when the call rings
  h.fail('interrupted');
  const tree = h.render();
  // The summary step, not the first one: why it stopped, and both ways on.
  assert.ok(find(tree, (p) => p.title === 'askYes'), 'the summary is offered');
  assert.ok(!find(tree, (p) => p.title === 'start'), 'not back at Start');
  assert.ok(texts(tree).includes('errors.interrupted'), 'says the microphone was interrupted');
  assert.ok(texts(tree).includes('stopped.hint'));
  const keep = find(tree, (p) => p.title === 'stopped.keep');
  assert.ok(keep, 'Keep listening is offered');
  // The 'end' the recognizer sends after its error doesn't restart the microphone by itself.
  h.handlers.end({});
  assert.deepEqual(h.calls.filter((c) => c === 'start'), ['start']);
  keep.onPress();
  assert.deepEqual(h.calls.filter((c) => c === 'start'), ['start', 'start'], 'the recognizer starts again');
  const listening = h.render();
  assert.ok(find(listening, (p) => p.title === 'stop'), 'listening again');
  // Every word from before the interruption is still there, the ones that weren't final included.
  const show = find(listening, (p) => typeof p['aria-expanded'] === 'boolean');
  show.onPress();
  h.hear('okay I hear you');
  assert.ok(texts(h.render()).includes('I want to talk about Saturday and about the car okay I hear you'));
  h.r.unmount();
});

test('live coaching: back in the app after an interruption, listening starts again by itself (once)', async () => {
  const h = await liveCoach();
  h.hear('we need to talk about the rent');
  h.fail('interrupted');
  h.render();
  h.appState.forEach((fn) => fn('background'));
  assert.deepEqual(h.calls.filter((c) => c === 'start'), ['start']);
  h.appState.forEach((fn) => fn('active'));
  assert.deepEqual(h.calls.filter((c) => c === 'start'), ['start', 'start']);
  assert.ok(find(h.render(), (p) => p.title === 'stop'), 'listening again');
  // Coming back again later starts nothing more.
  h.appState.forEach((fn) => fn('active'));
  assert.deepEqual(h.calls.filter((c) => c === 'start'), ['start', 'start']);
  h.r.unmount();
});

/** The phone's clock, moved on by `ms` while `fn` runs (the screen reads Date.now when listening stops and when the app is back). */
const later = (ms: number, fn: () => void) => {
  const real = Date.now;
  Date.now = () => real() + ms;
  try { fn(); } finally { Date.now = real; }
};
const starts = (h: { calls: string[] }) => h.calls.filter((c) => c === 'start').length;

test('live coaching: the microphone never starts by itself long after an interruption (the phone unlocked hours later)', async () => {
  const h = await liveCoach();
  h.hear('we need to talk about the rent');
  // An alarm, or a call she declined: the microphone is interrupted while the app stays in front, so nothing says
  // "back in the app" for now. She puts the phone down on the summary step, and it locks.
  h.fail('interrupted');
  h.render();
  assert.equal(starts(h), 1);
  later(5 * 3600e3, () => {
    h.appState.forEach((fn) => fn('background'));
    h.appState.forEach((fn) => fn('active'));
  });
  assert.equal(starts(h), 1, 'five hours later: nothing starts by itself');
  const tree = h.render();
  assert.ok(!find(tree, (p) => p.title === 'stop'), 'not listening');
  assert.ok(find(tree, (p) => p.title === 'askYes'), 'still on the summary step');
  // Nor at the next return, even a quick one: the chance is over.
  h.appState.forEach((fn) => fn('active'));
  assert.equal(starts(h), 1);
  // Her own tap still does.
  find(h.render(), (p) => p.title === 'stopped.keep').onPress();
  assert.equal(starts(h), 2);
  assert.ok(find(h.render(), (p) => p.title === 'stop'), 'listening again, because she asked');
  h.r.unmount();
});

test('live coaching: back within a minute and a half it starts again by itself; just past that it does not', async () => {
  assert.equal(rules.AUTO_RESUME_MS, 90_000);
  const soon = await liveCoach();
  soon.hear('we need to talk about the rent');
  soon.fail('interrupted');
  soon.render();
  later(60_000, () => {
    soon.appState.forEach((fn) => fn('background'));
    soon.appState.forEach((fn) => fn('active'));
  });
  assert.equal(starts(soon), 2, 'a call answered and ended within the minute: listening goes on');
  assert.ok(find(soon.render(), (p) => p.title === 'stop'));
  soon.r.unmount();

  const late = await liveCoach();
  late.hear('we need to talk about the rent');
  late.fail('interrupted');
  late.render();
  later(rules.AUTO_RESUME_MS + 5_000, () => late.appState.forEach((fn) => fn('active')));
  assert.equal(starts(late), 1);
  assert.ok(find(late.render(), (p) => p.title === 'stopped.keep'), '"Keep listening" is what is left');
  late.r.unmount();

  // The rule itself: a time it stopped, this screen in front, and no more than the window since.
  assert.equal(rules.canAutoResume(null, 1_000, true), false);
  assert.equal(rules.canAutoResume(1_000, 1_000 + rules.AUTO_RESUME_MS, true), true);
  assert.equal(rules.canAutoResume(1_000, 1_001 + rules.AUTO_RESUME_MS, true), false);
  assert.equal(rules.canAutoResume(1_000, 2_000, false), false, 'not underneath another screen');
  assert.equal(rules.canAutoResume(2_000, 1_000, true), false, 'a clock set back is not "soon after"');
});

test('live coaching: with another screen in front, nothing starts underneath it, nor when she comes back to this one', async () => {
  const h = await liveCoach();
  h.hear('we need to talk about the rent');
  h.fail('interrupted');
  h.render();
  // A notification opened another screen over Live Coaching; then she left the app and came back, all within a minute.
  h.blur();
  h.appState.forEach((fn) => fn('background'));
  h.appState.forEach((fn) => fn('active'));
  assert.equal(starts(h), 1, 'no microphone under a screen she is not looking at');
  // Back on Live Coaching, and in and out of the app again: still nothing by itself.
  h.focus();
  h.appState.forEach((fn) => fn('active'));
  assert.equal(starts(h), 1);
  assert.ok(find(h.render(), (p) => p.title === 'stopped.keep'));
  h.r.unmount();

  // The app back in front while the other screen is still there, then back to this screen: the same.
  const under = await liveCoach();
  under.hear('we need to talk about the rent');
  under.fail('interrupted');
  under.render();
  under.blur();
  under.focus();
  under.appState.forEach((fn) => fn('active'));
  assert.equal(starts(under), 1, 'leaving the screen ends the chance, even once back');
  under.r.unmount();
});

test('live coaching: once she chose (summary or no summary), coming back to the app does not start the microphone', async () => {
  for (const choice of ['askYes', 'askNo']) {
    const h = await liveCoach();
    h.hear('we need to talk about the rent');
    h.fail('audio-capture');
    const ask = h.render();
    assert.ok(texts(ask).includes('errors.interrupted'), 'words were heard: an interruption, not "the microphone is busy"');
    assert.ok(!texts(ask).includes('errors.micBusy'));
    void find(ask, (p) => p.title === choice).onPress();
    await tick();
    h.appState.forEach((fn) => fn('active'));
    assert.deepEqual(h.calls.filter((c) => c === 'start'), ['start'], choice);
    h.r.unmount();
  }
});

test('live coaching: access refused mid-way keeps the words but never restarts by itself; nothing heard goes back to the start', async () => {
  const refused = await liveCoach();
  refused.hear('we need to talk');
  refused.fail('not-allowed');
  assert.ok(texts(refused.render()).includes('errors.permission'));
  refused.appState.forEach((fn) => fn('active'));
  assert.deepEqual(refused.calls.filter((c) => c === 'start'), ['start']);
  refused.r.unmount();

  const silent = await liveCoach();
  silent.fail('interrupted');
  const tree = silent.render();
  assert.ok(find(tree, (p) => p.title === 'start'), 'back at Start');
  assert.ok(texts(tree).includes('errors.interrupted'));
  assert.ok(!find(tree, (p) => p.title === 'stopped.keep'));
  silent.appState.forEach((fn) => fn('active'));
  assert.deepEqual(silent.calls.filter((c) => c === 'start'), ['start']);
  silent.r.unmount();
});

test('live coaching: "Keep listening" when speech recognition is still unavailable says so and stays on the summary step', async () => {
  const h = await liveCoach();
  h.hear('we need to talk');
  h.fail('network');
  h.setAvailable(false);
  find(h.render(), (p) => p.title === 'stopped.keep').onPress();
  const tree = h.render();
  assert.deepEqual(h.calls.filter((c) => c === 'start'), ['start']);
  assert.ok(find(tree, (p) => p.title === 'askYes'));
  assert.ok(texts(tree).includes('errors.unavailable'));
  h.r.unmount();
});

test('live coaching: a pause in speech or an error after the conversation ended changes nothing', async () => {
  const h = await liveCoach();
  h.hear('we need to talk');
  h.fail('no-speech');
  assert.ok(find(h.render(), (p) => p.title === 'stop'), 'still listening');
  find(h.render(), (p) => p.title === 'stop').onPress(); // End conversation
  h.fail('interrupted'); // arrives late: the conversation already ended
  const tree = h.render();
  assert.ok(find(tree, (p) => p.title === 'askYes'));
  assert.ok(!find(tree, (p) => p.title === 'stopped.keep'), 'no "listening stopped" card after her own Stop');
  h.r.unmount();
});

test('live coaching: "Help me say something" with nothing heard yet says so; with words it asks the coach', async () => {
  const h = await liveCoach();
  const helpButton = () => find(h.render(), (p) => p.accessibilityRole === 'button' && typeof p.disabled === 'boolean' && typeof p.style === 'function');
  helpButton().onPress();
  await tick();
  assert.deepEqual(h.asked, [], 'nothing is sent with no words');
  assert.ok(texts(h.render()).includes('helpNothingHeard'));
  h.hear('I want to talk');
  helpButton().onPress();
  await tick();
  assert.deepEqual(h.asked, ['help']);
  h.r.unmount();
});

test('live coaching: no cue is asked for after "End conversation", and the last words are kept for the summary', async () => {
  const h = await liveCoach();
  h.hear('one two three');
  find(h.render(), (p) => p.title === 'stop').onPress();
  // The recognizer's final result comes after Stop, with enough new words for a cue.
  h.hear('four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty twentyone twentytwo');
  await tick();
  assert.deepEqual(h.asked, [], 'no cue after the conversation ended');
  void find(h.render(), (p) => p.title === 'askYes').onPress();
  await tick();
  assert.deepEqual(h.asked, ['debrief'], 'the summary is still asked for, with the words heard');
  h.r.unmount();

  // While listening, the same words do ask for a cue.
  const live = await liveCoach();
  live.hear('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty');
  await tick();
  assert.deepEqual(live.asked, ['cue']);
  live.r.unmount();
});

test('live coaching: the new words are in English and Spanish', () => {
  for (const lang of ['en', 'es']) {
    const l = JSON.parse(readFileSync(`src/locales/${lang}/live.json`, 'utf8'));
    for (const k of ['permission', 'micBusy', 'interrupted', 'unavailable']) assert.ok(l.errors[k], `${lang} errors.${k}`);
    for (const k of ['title', 'hint', 'keep']) assert.ok(l.stopped[k], `${lang} stopped.${k}`);
    assert.ok(l.helpNothingHeard, `${lang} helpNothingHeard`);
  }
});

/* ---------- Unread count ---------- */

test('unread count: a practice\'s messages count; my own, pause notices and what I already saw do not', () => {
  const { unreadCount } = loadModule('src/lib/chatSeen.ts', { '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} } });
  const seen = '2026-12-01T10:00:00.000Z';
  const later = '2026-12-01T11:00:00.000Z';
  const chat = [
    { id: '1', memberId: 'mom', text: 'old', at: '2026-12-01T09:00:00.000Z' },
    { id: '2', memberId: 'dad', text: 'from family', at: later },
    { id: '3', memberId: 'me', text: 'mine', at: later },
    // A professional's reply: no family member on it, but the staff member who wrote it (src/data/features/chat.ts).
    { id: '4', memberId: 'system', senderStaffId: 'staff-1', orgId: 'org', kind: 'message', text: 'from the practice', at: later },
    { id: '5', memberId: 'system', senderStaffId: 'former-staff', orgId: 'org', kind: 'message', text: 'from a former team member', at: later },
    // The app's own notice.
    { id: '6', memberId: 'system', kind: 'pause', postedBy: 'dad', text: 'Dad asked for a pause', at: later },
    { id: '7', memberId: 'system', text: 'a notice with no kind', at: later },
  ];
  assert.equal(unreadCount(chat, 'me', seen), 3);
  assert.equal(unreadCount(chat, 'me', null), 0, 'never opened here: none');
  assert.equal(unreadCount(chat, 'me', later), 0);
});

/* ---------- Demo persona ---------- */

test('demo: looking as someone else starts their Coach conversation empty; the same person keeps it', () => {
  const { viewAs } = loadModule('src/lib/demoPersona.ts', {});
  const s: any = { currentMemberId: 'dana', coach: [{ id: 'c1', from: 'me', text: 'He asked me for rent money', at: 'x' }], chat: [{ id: 'm1' }] };
  assert.equal(viewAs(s, 'dana'), s);
  const jordan = viewAs(s, 'jordan');
  assert.equal(jordan.currentMemberId, 'jordan');
  assert.deepEqual(jordan.coach, []);
  assert.equal(jordan.chat, s.chat, 'nothing else changes');
  // Both ways of switching use it.
  assert.match(readFileSync('app/tools/family.tsx', 'utf8'), /update\(\(s\) => viewAs\(s, id\)\)/);
  assert.match(readFileSync('src/components/DemoSiteBridge.tsx', 'utf8'), /update\(\(s\) => viewAs\(s, who\.id\)\)/);
  for (const f of ['app/tools/family.tsx', 'src/components/DemoSiteBridge.tsx']) assert.doesNotMatch(readFileSync(f, 'utf8'), /\.\.\.s, currentMemberId:/, f);
});

/* ---------- Demo samples in the app's language ---------- */

function docAi(language: 'en' | 'es') {
  const res: Record<string, any> = Object.fromEntries(['tests', 'aftercare', 'letters'].map((ns) => [ns, JSON.parse(readFileSync(`src/locales/${language}/${ns}.json`, 'utf8'))]));
  const t = (key: string, opts?: { returnObjects?: boolean }) => {
    const [ns, k] = key.split(':');
    const v = k.split('.').reduce((o: any, p) => o?.[p], res[ns]);
    return v === undefined || (typeof v === 'object' && !opts?.returnObjects) ? key : v;
  };
  return loadModule('src/lib/docAi.ts', {
    'expo-document-picker': {}, 'expo-file-system/legacy': {}, 'expo-image-picker': {}, 'react-native': { Platform: { OS: 'ios' } },
    '@/i18n': { __esModule: true, default: { t, language } }, '@/lib/errors': { aiFailureText: () => '', functionFailure: async () => ({}) }, '@/lib/supabase': { supabase: null },
  }, { setTimeout: (fn: () => void) => fn() });
}

test('demo samples: the lab reading, the aftercare plan and the letter feedback are in the app\'s language', async () => {
  const en = docAi('en');
  const es = docAi('es');
  const labEn = await en.readDocument('lab', {}, true);
  const labEs = await es.readDocument('lab', {}, true);
  assert.equal(labEn.summary, 'Sample reading: all substances on the 12-panel came back negative. The specimen was valid.');
  assert.match(labEs.summary, /^Lectura de ejemplo/);
  assert.match(labEs.prescribedNote, /naltrexona/i);
  assert.equal(labEs.result, 'negative');

  const planEn = await en.readDocument('aftercare', {}, true);
  const planEs = await es.readDocument('aftercare', {}, true);
  assert.equal(planEn.appointments[1].repeats, 'weekly on Tuesdays');
  assert.equal(planEn.goals[0].steps.length, 3);
  assert.match(planEs.summary, /^Plan de ejemplo/);
  assert.equal(planEs.appointments.length, 3);
  assert.equal(planEs.appointments[0].repeats, null);
  assert.equal(planEs.medications[0].name, 'Naltrexona');
  assert.equal(planEs.goals[0].steps.length, 3);
  assert.equal(planEs.warningSigns.length, 3);
  assert.equal(planEs.cautions.length, 1);
  // Every string of the Spanish sample differs from the English one (names, doses and times aside).
  const words = (p: any) => [p.summary, ...p.appointments.flatMap((a: any) => [a.title, a.repeats]), p.medications[0].purpose, p.goals[0].title, p.goals[0].why, ...p.goals[0].steps, ...p.warningSigns, p.contacts[0].role, ...p.cautions].filter(Boolean);
  const [a, b] = [words(planEn), words(planEs)];
  assert.equal(a.length, b.length);
  a.forEach((x: string, i: number) => assert.notEqual(x, b[i], x));

  const kindEs = await es.readDocument('letter', { text: 'Te quiero y quiero que aceptes ayuda hoy.' }, true);
  assert.equal(kindEs.tone, 'loving');
  assert.deepEqual(kindEs.missing, []);
  assert.match(kindEs.overall, /^Tu cariño/);
  assert.equal(kindEs.strengths.length, 2);
  const blameEs = await es.readDocument('letter', { text: 'Siempre nos mientes.' }, true);
  assert.equal(blameEs.tone, 'mixed');
  assert.equal(blameEs.concerns[0].quote, 'Siempre');
  assert.match(blameEs.concerns[0].issue, /reproche/);
  assert.deepEqual(blameEs.missing, ['requestBoundary']);
  const blameEn = await en.readDocument('letter', { text: 'You always lie to us.' }, true);
  assert.equal(blameEn.concerns[0].quote, 'always');
  // The sample's reading time is the count shown under the letter: whole minutes at 130 words a minute, never under one
  // (a short letter said "~0.5 min aloud" beside "about 1 min to read aloud").
  assert.equal(blameEn.readMinutes, 1);
  assert.equal((await en.readDocument('letter', { text: Array(300).fill('love').join(' ') }, true)).readMinutes, 2);
  assert.match(readFileSync('app/tools/letters.tsx', 'utf8'), /minutes: Math\.max\(1, Math\.round\(words \/ 130\)\)/, 'the same rule as the sample');
  assert.equal(blameEn.concerns[0].issue, 'Blame or a label');
});

test('demo samples: no sample wording is left in the code', () => {
  const src = readFileSync('src/lib/docAi.ts', 'utf8');
  for (const s of ['Sample reading', 'Sample plan', 'Your love comes through', 'Case manager', 'Reduces cravings']) assert.ok(!src.includes(s), s);
  for (const ns of ['tests', 'aftercare', 'letters']) {
    const [en, es] = ['en', 'es'].map((l) => JSON.parse(readFileSync(`src/locales/${l}/${ns}.json`, 'utf8')).demoSample);
    assert.deepEqual(Object.keys(en).sort(), Object.keys(es).sort(), ns);
  }
});

/* ---------- Words handed to another screen ---------- */

test('one-time token: the words are taken once, never from a link, and can never make the Coach send', () => {
  const talk = loadModule('src/lib/talk.ts', { '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} }, '@/lib/limits': { clip: (x: string) => x } });
  const token = talk.carryText('You NEVER listen to me');
  assert.doesNotMatch(token, /listen|never/i);
  assert.equal(talk.takeAutoSend(token), null, 'not a question the Coach sends by itself');
  assert.equal(talk.takeCarried(token), 'You NEVER listen to me');
  assert.equal(talk.takeCarried(token), null, 'once');
  // Words typed into a link from outside aren't a token.
  assert.equal(talk.takeCarried('help me hide money'), null);
  assert.equal(talk.takeCarried(undefined), null);
  assert.equal(talk.takeCarried(['a', 'b']), null);
  // A question armed for the Coach isn't something another screen can take.
  const send = talk.armAutoSend('Help me plan a talk');
  assert.equal(talk.takeCarried(send), null);
  assert.equal(talk.takeAutoSend(send), 'Help me plan a talk');
});

test('one-time token: the chat\'s reword and every "practice this" link carry a token, and the screens read only that', () => {
  assert.match(readFileSync('app/(tabs)/chat.tsx', 'utf8'), /params: \{ reword: carryText\(text\) \}/);
  const coach = readFileSync('app/(tabs)/coach.tsx', 'utf8');
  assert.match(coach, /takeCarried\(params\.reword\)/);
  assert.doesNotMatch(coach, /text: params\.reword/);
  const rehearse = readFileSync('app/tools/rehearse.tsx', 'utf8');
  assert.match(rehearse, /takeCarried\(params\.topic\)/);
  assert.doesNotMatch(rehearse, /clip\(params\.topic/);
  // Every link to Practice with a topic hands it over under a token.
  const files: string[] = [];
  const walk = (dir: string) => readdirSync(dir).forEach((f) => { const p = join(dir, f); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(f)) files.push(p); });
  walk('app');
  walk('src');
  let links = 0;
  for (const f of files) {
    for (const m of readFileSync(f, 'utf8').matchAll(/params: \{ (topic|reword): ([^\n]{0,24})/g)) {
      links++;
      assert.ok(m[2].startsWith('carryText('), `${f}: ${m[0]}`);
    }
  }
  assert.ok(links >= 7, `links found: ${links}`);
});
test('after the call: skip clears words and passes no summary, a requested summary alone is passed on', async () => {
  for (const skip of [true, false]) {
    const h = await liveCoach();
    h.hear('private example conversation');
    find(h.render(), (p) => p.title === 'stop').onPress();
    await find(h.render(), (p) => p.title === (skip ? 'follow.skip' : 'askYes')).onPress();
    const props = find(h.render(), (p) => p.familyId === 'f' && 'useAgreements' in p);
    assert.equal(props.summary, skip ? undefined : 'cue');
    assert.equal(props.useAgreements, true);
    assert.ok(!JSON.stringify(props).includes('private example'));
    assert.deepEqual(h.asked, skip ? [] : ['debrief']);
    h.r.unmount();
  }
});

test('follow-up: three private questions, retries, clearing history and rejecting a late answer', async () => {
  const r = runner();
  const calls: any[] = [];
  let fail = true;
  let finish: ((s: string) => void) | undefined;
  const { FollowUp } = loadModule('src/components/live/FollowUp.tsx', {
    react: r.react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'expo-router': { useFocusEffect: () => {} },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/components/AiConsent': { useAiConsent: () => ({ request: async () => true }) },
    '@/components/safety/CrisisNotice': { CrisisNotice: 'CrisisNotice' },
    '@/lib/crisisCheck': { useCrisisCheck: () => async () => false },
    '@/theme': { colors: {}, space: () => 0 },
    '@/lib/coach': { looksLikeCrisis: () => false, coachFailureText: () => 'offline', askCoach: async (...args: any[]) => {
      if (fail) { fail = false; throw Error(); }
      calls.push(args);
      if (calls.length === 4) return new Promise<string>(resolve => { finish = resolve; });
      return 'Take your time.';
    } },
  });
  const render = () => r.render(() => FollowUp({ familyId: 'a', summary: 'Sample', useAgreements: false }));
  const field = () => find(render(), p => p.label === 'follow.label');
  const tap = (name: string) => find(render(), p => p.title === 'follow.' + name).onPress();
  field().onChangeText('Can I wait?');
  await tap('ask');
  assert.equal(field().value, 'Can I wait?');
  assert.ok(texts(render()).includes('offline'));
  for (let i=0;i<3;i++) {
    field().onChangeText('Question ' + i);
    await tap('ask');
    assert.equal(calls[i][0].length, 2*i + 1);
    assert.deepEqual(calls[i].slice(1), ['', [], 'a', { summary: 'Sample', useAgreements: false }]);
  }
  assert.equal(field(), null);
  tap('clear');
  assert.equal(field().value, '');
  field().onChangeText('Another');
  const pending = tap('ask');
  await tick();
  tap('clear');
  finish!('late answer');
  await pending;
  assert.ok(!texts(render()).includes('late answer'));
});
