// Letters: "Saved" shows only once the store's save went through. A refused save (the store undoes it) keeps the
// draft open with the reason and the Save button, and a share or ready switch goes back to how it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, tick } from './helpers/module';

function mount() {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { at++; },
  };
  const el = (type: any, props: any, key?: any) => ({ type, props, key });
  const members: any[] = [{ id: 'dana', name: 'Dana', role: 'parent', userId: 'u1' }, { id: 'jordan', name: 'Jordan', role: 'recovery', userId: 'u2' }];
  let state: any = { familyId: 'f1', members, letters: [] };
  const answers: { resolve: (v: string | null) => void; prev: any }[] = [];
  const { default: Letters } = loadModule('app/tools/letters.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, '@/components/AiConsent': { useAiConsent: () => ({ request: async () => true }) }, '@/components/PlusUpsell': { PlusUpsell: 'PU', usePlus: () => ({}) },
    'expo-router': { Stack: { Screen: 'S' }, router: {} }, react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { ActivityIndicator: 'AI', Pressable: 'Pressable', Switch: 'Switch', View: 'View' }, '@/components/ConfirmButton': { ConfirmButton: 'CB' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': { relTime: () => '' }, '@/lib/familyGuard': { forFamily: (_f: any, fn: any) => fn },
    '@/lib/limits': { LIMITS: { letterBody: 10000, letterRecipient: 100 }, limitTyped: (_a: string, b: string) => b, overLimit: () => false }, '@/lib/docAi': { readDocument: async () => ({ tone: 'loving', readMinutes: 1, overall: 'Warm.', strengths: [], concerns: [], missing: [] }) }, '@/lib/id': { uid: () => 'L1' },
    '@/lib/letters': loadModule('src/lib/letters.ts', {}), '@/lib/errors': { friendlyError: (m: string) => `friendly(${m})` },
    '@/lib/scores': { recoveryMember: () => members[1], canManageFamily: () => true }, '@/lib/supabase': { supabase: null },
    '@/store/FamilyStore': { useFamily: () => ({
      state, me: members[0], member: (id: string) => members.find((m) => m.id === id), mode: 'synced', update: (fn: any) => { state = fn(state); },
      // Like FamilyStore.save: shows the edit at once, resolves with the refusal (then the edit is undone) or null.
      save: (fn: any) => { const prev = state; state = fn(state); return new Promise((resolve) => answers.push({ prev, resolve: (v) => { if (v) state = prev; resolve(v); } })); },
      poll: async () => {},
    }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; return all(Letters()); };
  const find = (pred: (n: any) => boolean) => render().find(pred);
  const saveButton = () => find((n) => n.type === 'Button' && (n.props.title === 'save' || n.props.title === 'saved'));
  const answer = async (v: string | null) => { answers.shift()!.resolve(v); await tick(); };
  return { render, find, saveButton, answer, answers, state: () => state };
}
const write = (m: ReturnType<typeof mount>, body: string) => {
  m.find((n) => n.type === 'Button' && n.props.title === 'new').props.onPress();
  m.find((n) => n.type === 'Field' && n.props.placeholder === 'bodyPlaceholder').props.onChangeText(body);
};

test('a refused save of a new letter keeps it open with the reason and Save; nothing says Saved', async () => {
  const m = mount();
  write(m, 'Dear Jordan, I love you.');
  void m.saveButton().props.onPress();
  assert.equal(m.saveButton().props.title, 'save', 'not Saved before the store answers');
  await m.answer('network request failed');
  const nodes = m.render();
  assert.equal(m.saveButton().props.title, 'save');
  assert.ok(nodes.some((n) => n.type === 'Small' && n.props.children === 'friendly(network request failed)'));
  assert.ok(nodes.some((n) => n.type === 'Field' && n.props.value === 'Dear Jordan, I love you.'), 'the draft is kept');
  assert.deepEqual(m.state().letters, [], 'the store undid it');
  // Retry: saved.
  void m.saveButton().props.onPress();
  await m.answer(null);
  assert.equal(m.saveButton().props.title, 'saved');
  assert.equal(m.state().letters.length, 1);
});

test('a share switch whose save is refused goes back off', async () => {
  const m = mount();
  write(m, 'Dear Jordan.');
  const sw = () => m.find((n) => n.type === 'Switch' && n.props.accessibilityLabel === 'share.family');
  void sw().props.onValueChange(true);
  assert.equal(sw().props.value, true);
  await m.answer('new row violates row-level security');
  assert.equal(sw().props.value, false);
  assert.equal(m.saveButton().props.title, 'save');
  assert.ok(m.render().some((n) => n.type === 'Small' && n.props.children === 'friendly(new row violates row-level security)'));
  // A switch that saves shows it on, and Saved.
  void sw().props.onValueChange(true);
  await m.answer(null);
  assert.equal(sw().props.value, true);
  assert.equal(m.saveButton().props.title, 'saved');
});

test('typing while a save is on its way: no Saved for text that was not in it', async () => {
  const m = mount();
  write(m, 'First');
  void m.saveButton().props.onPress();
  m.find((n) => n.type === 'Field' && n.props.placeholder === 'bodyPlaceholder').props.onChangeText('First, more');
  await m.answer(null);
  assert.equal(m.saveButton().props.title, 'save');
});

// Round 70: the AI feedback is stored through the same awaited save.
test('feedback whose save is refused stays on the open draft with the reason and Save; a stored one shows Saved', async () => {
  const m = mount();
  write(m, 'Dear Jordan, I love you and I am here for you.');
  void m.find((n) => n.type === 'Button' && n.props.title === 'getFeedback').props.onPress();
  await new Promise((r) => setImmediate(r));
  await m.answer('network request failed');
  let nodes = m.render();
  assert.equal(m.saveButton().props.title, 'save');
  assert.ok(nodes.some((n) => n.type === 'Small' && n.props.children === 'friendly(network request failed)'));
  assert.ok(nodes.some((n) => n.type === 'Body' && n.props.children === 'Warm.'), 'the feedback is still shown on the draft');
  assert.deepEqual(m.state().letters, [], 'the store undid it');
  // Save now stores the letter with its feedback.
  void m.saveButton().props.onPress();
  await m.answer(null);
  assert.equal(m.saveButton().props.title, 'saved');
  assert.equal(m.state().letters[0].feedback.overall, 'Warm.');
  // Feedback again, stored: Saved.
  void m.find((n) => n.type === 'Button' && n.props.title === 'getFeedback').props.onPress();
  await new Promise((r) => setImmediate(r));
  await m.answer(null);
  nodes = m.render();
  assert.equal(m.saveButton().props.title, 'saved');
});
