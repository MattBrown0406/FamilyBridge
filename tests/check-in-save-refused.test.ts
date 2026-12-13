// Daily check-in: "Saved" shows only once the store's save went through. A refused save keeps what was picked and
// typed, says why, and offers Save again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, tick } from './helpers/module';

function mount() {
  let day = '2026-11-02';
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: (fn: () => void, deps: unknown[]) => {
      const k = at++;
      if (slots[k]?.every((d: unknown, i: number) => d === deps[i])) return;
      slots[k] = deps;
      fn();
    },
  };
  const el = (type: any, props: any, key?: any) => ({ type, props, key });
  const me = { id: 'dana', name: 'Dana', role: 'parent', color: '#000' };
  let state: any = { familyId: 'f1', members: [me], checkIns: [] };
  const answers: ((v: string | null) => void)[] = [];
  const { default: CheckIn } = loadModule('app/tools/check-in.tsx', {
    'expo-router': { Stack: { Screen: 'S' } }, react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Text: 'Text', View: 'View' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/useNow': { useNow: Date.now }, '@/lib/dates': { dayKey: () => day, fmtDay: (d: string) => d }, '@/lib/errors': { friendlyError: (m: string) => `friendly(${m})` }, '@/lib/id': { uid: () => 'c1' },
    '@/store/FamilyStore': { useFamily: () => ({
      state, me, member: () => me,
      save: (fn: any) => { const prev = state; state = fn(state); return new Promise((resolve) => answers.push((v) => { if (v) state = prev; resolve(v); })); },
    }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0, textColor: (c: string) => c }, '@/components/ChoicePressable': { ChoicePressable: 'CP' },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; return all(CheckIn()); };
  const button = () => render().find((n) => n.type === 'Button' && ['save', 'saved', 'update'].includes(n.props.title));
  const answer = async (v: string | null) => { answers.shift()!(v); await tick(); };
  return { render, button, answer, state: () => state, setDay: (d: string) => { day = d; } };
}

test('a refused check-in keeps the note, says why, and offers Save again', async () => {
  const m = mount();
  m.render().find((n) => n.type === 'Field').props.onChangeText('Long day');
  void m.button().props.onPress();
  assert.notEqual(m.button().props.title, 'saved', 'not Saved before the store answers');
  assert.equal(m.button().props.disabled, true, 'waits while saving');
  await m.answer('network request failed');
  const nodes = m.render();
  assert.equal(m.button().props.title, 'save');
  assert.ok(nodes.some((n) => n.type === 'Small' && n.props.children === 'friendly(network request failed)'));
  assert.equal(nodes.find((n) => n.type === 'Field').props.value, 'Long day');
  assert.deepEqual(m.state().checkIns, []);
  void m.button().props.onPress();
  await m.answer(null);
  assert.equal(m.button().props.title, 'saved');
  assert.ok(!m.render().some((n) => n.type === 'Small' && String(n.props.children).startsWith('friendly(')));
});

test('a change made while the save is on its way: no Saved', async () => {
  const m = mount();
  void m.button().props.onPress();
  m.render().find((n) => n.type === 'Field').props.onChangeText('more');
  await m.answer(null);
  assert.notEqual(m.button().props.title, 'saved');
});

test('a saved check-in follows a newer copy, then resets for a new day without losing an unsaved draft', async () => {
  const m = mount();
  const note = () => m.render().find((n) => n.type === 'Field').props;
  note().onChangeText('Monday');
  void m.button().props.onPress();
  await m.answer(null);
  assert.equal(m.button().props.title, 'saved');
  m.state().checkIns[0] = { ...m.state().checkIns[0], note: 'Updated elsewhere' };
  m.render();
  assert.equal(note().value, 'Updated elsewhere');
  m.setDay('2026-11-03');
  assert.equal(m.button().props.title, 'save');
  assert.equal(note().value, '');
  note().onChangeText('Still typing');
  m.setDay('2026-11-04');
  m.render();
  assert.equal(note().value, 'Still typing');
});
