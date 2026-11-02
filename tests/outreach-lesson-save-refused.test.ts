// Outreach and a lesson's "Add to the meeting" no longer claim a save the store refused: a shared message whose log
// was refused says it went out but wasn't logged (not "Logged"), a refused reply keeps the form with the reason, and
// a lesson shows "Added" only once the agenda has it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadModule, tick } from './helpers/module';

const source = (p: string) => (process.env.AUDIT_BASELINE ? execFileSync('git', ['show', `${process.env.AUDIT_BASELINE}:${p}`], { encoding: 'utf8' }) : readFileSync(p, 'utf8'));
const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);

// Each save takes the next answer: a string is a refusal (the store reloads, so the edit is not kept), null saves.
function store(initial: any, refuse: (string | null)[]) {
  const box: any = { state: initial, saves: 0 };
  const save = async (fn: any) => {
    box.saves++;
    const answer = refuse.length ? refuse.shift()! : null;
    const before = box.state;
    box.state = fn(box.state);
    await tick();
    if (answer) box.state = before;
    return answer;
  };
  // The old screens used the fire-and-forget update: it goes through the same answers, so a refusal is just as lost.
  return { box, save, update: (fn: any) => { void save(fn); } };
}
const hooks = () => {
  const slots: any[] = []; let at = 0;
  return {
    reset: () => { at = 0; },
    react: {
      useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
      useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
      useEffect: () => { at++; },
    },
  };
};

function outreach(refuse: (string | null)[]) {
  const h = hooks();
  const me = { id: 'dana', name: 'Dana', role: 'parent' };
  const s = store({ familyId: 'f1', members: [me], outreach: [], conversations: [], outreachRotation: {} }, refuse);
  const deps: Record<string, any> = {};
  for (const m of source('app/tools/outreach.tsx').matchAll(/from '([^']+)'/g)) deps[m[1]] = new Proxy({}, { get: (_o, k) => String(k) });
  Object.assign(deps, {
    react: h.react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }) },
    'expo-router': { Stack: { Screen: 'S' }, router: {} },
    'react-native': { Platform: { OS: 'ios' }, Pressable: 'Pressable', Share: { share: async () => ({ action: 'sharedAction' }), dismissedAction: 'dismissedAction' }, StyleSheet: { create: (x: any) => x }, Switch: 'Switch', Text: 'Text', View: 'View' },
    '@/components/AiConsent': { useAiConsent: () => ({}) }, '@/components/PlusUpsell': { FreeLeft: 'FL', PlusUpsell: 'PU', usePlus: () => true },
    '@/lib/freeAi': { useFreeAi: () => ({ left: null }) }, '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Jo', helper: true }) },
    '@/lib/dates': { dayKey: () => '2026-11-02', relTime: () => '' }, '@/lib/id': { uid: () => 'o1' }, '@/lib/limits': { clip: (x: string) => x },
    '@/lib/errors': { friendlyError: (m: string) => `friendly:${m}` },
    '@/lib/safety': { contactLoad: () => ({ busy: false }), contactsSince: () => [], onDuty: () => undefined, textTips: () => [] },
    '@/store/FamilyStore': { useFamily: () => ({ state: s.box.state, me, member: () => me, update: s.update, save: s.save, mode: 'synced' }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const { default: Outreach } = loadModule('app/tools/outreach.tsx', deps);
  const render = () => { h.reset(); return all(Outreach()); };
  const smalls = () => render().filter((n) => n.type === 'Small').map((n) => n.props.children);
  return { render, smalls, box: s.box };
}

test('outreach: a message that went out but whose log was refused says so, not "Logged"', async () => {
  const m = outreach(['offline']);
  m.render().find((n) => n.type === 'Field' && n.props.placeholder === 'outreach.placeholder').props.onChangeText('Thinking of you.');
  await m.render().find((n) => n.type === 'Button' && n.props.title === 'outreach.send').props.onPress();
  await tick(); await tick();
  assert.ok(!m.smalls().includes('outreach.sent'));
  assert.ok(m.smalls().includes('outreach.sentNotLogged'));
  assert.deepEqual(m.box.state.outreach, []);
  for (const l of ['en', 'es']) assert.match(JSON.parse(source(`src/locales/${l}/safety.json`)).outreach.sentNotLogged, /\{\{reason\}\}/);
});

test('outreach: a refused reply keeps the form with the reason; Log again then says it is saved', async () => {
  const m = outreach(['offline']);
  m.render().find((n) => n.type === 'Field' && n.props.placeholder === 'outreach.repliedPlaceholder').props.onChangeText('ok thanks');
  m.render().find((n) => n.type === 'Chips').props.onChange('calm');
  const pressed = m.render().find((n) => n.type === 'Button' && n.props.icon === 'bookmark').props.onPress();
  assert.equal(m.render().find((n) => n.type === 'Button' && n.props.icon === 'bookmark').props.disabled, true, 'disabled while saving');
  await pressed; await tick();
  assert.ok(!m.smalls().includes('outreach.logged'));
  assert.ok(m.smalls().includes('friendly:offline'));
  assert.deepEqual(m.box.state.conversations, []);
  await m.render().find((n) => n.type === 'Button' && n.props.icon === 'bookmark').props.onPress();
  await tick();
  assert.ok(m.smalls().includes('outreach.logged'));
  assert.equal(m.box.state.conversations.length, 1);
});

function lesson(refuse: (string | null)[]) {
  const h = hooks();
  const me = { id: 'm1', role: 'parent' };
  const s = store({ stage: 'x', progress: [], agenda: [] }, refuse);
  const { default: Lesson } = loadModule('app/tools/lesson/[key].tsx', {
    '@react-native-async-storage/async-storage': { default: { getItem: async () => null, setItem: async () => {} } },
    '@expo/vector-icons': { Ionicons: 'I' },
    'expo-router': { Stack: { Screen: 'S' }, router: { replace: () => {}, push: () => {} }, useLocalSearchParams: () => ({ key: 'a1' }) },
    react: h.react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { View: 'V' },
    '@/components/PlusUpsell': { PlusUpsell: 'PU', usePlus: () => true },
    '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Jordan', helper: true }) },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/errors': { friendlyError: (m: string) => `friendly:${m}` }, '@/lib/id': { uid: () => 'id' }, '@/lib/limits': { clip: (x: string) => x },
    '@/lib/together': { doneBy: () => [], lessonOpen: () => true, LESSONS: { early: ['a1'] }, trackFor: () => 'early' },
    '@/store/FamilyStore': { useFamily: () => ({ state: s.box.state, me, member: () => undefined, update: s.update, save: s.save }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const render = () => { h.reset(); return all(Lesson()); };
  return { render, box: s.box };
}

test('lesson: a refused "Add to the meeting" shows the reason and the button, not "Added"; again then adds it', async () => {
  const l = lesson(['offline']);
  const btn = () => l.render().find((n) => n.type === 'Button' && n.props.icon === 'people-circle');
  await btn().props.onPress(); await tick();
  let nodes = l.render();
  assert.ok(!nodes.some((n) => n.type === 'Pill' && n.props.text === 'program.added'));
  assert.ok(nodes.some((n) => n.type === 'Small' && n.props.children === 'friendly:offline'));
  assert.deepEqual(l.box.state.agenda, []);
  await btn().props.onPress(); await tick();
  nodes = l.render();
  assert.ok(nodes.some((n) => n.type === 'Pill' && n.props.text === 'program.added'));
  assert.equal(l.box.state.agenda.length, 1);
});
