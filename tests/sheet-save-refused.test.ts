// Add sheets wait for the save (goals stands in for the sweep: appointments, boundaries, care team, family, medications,
// meetings, trust and the rest use the same shape). A refused save keeps the sheet open with what was typed and the
// reason; the button is disabled while it waits; a saved one closes the sheet and clears the form.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, tick } from './helpers/module';

function mount(answer: () => Promise<string | null>) {
  const slots: any[] = []; let at = 0;
  const react = { useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; } };
  const box: any = { state: { members: [{ id: 'm1', name: 'Ana' }], goals: [] } };
  const save = async (fn: any) => { const before = box.state; box.state = fn(box.state); const r = await answer(); if (r) box.state = before; return r; };
  const el = (type: any, props: any) => ({ type, props });
  const { default: Goals } = loadModule('app/tools/goals.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'S' } },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    '@/components/ChoicePressable': { ChoicePressable: 'P' }, 'react-native': { Pressable: 'P', View: 'V' },
    '@/components/ConfirmButton': { ConfirmButton: 'CB' },
    '@/components/ui': new Proxy({ isPickable: () => true }, { get: (o: any, k) => (k in o ? o[k] : String(k)) }),
    '@/lib/errors': { friendlyError: (m: string) => `friendly:${m}` }, '@/lib/id': { uid: () => 'g1' },
    '@/store/FamilyStore': { useFamily: () => ({ state: box.state, me: { id: 'm1' }, member: (id: string) => box.state.members.find((m: any) => m.id === id), update: (f: any) => { void save(f); }, save }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; return all(Goals()); };
  const sheet = () => render().find((n) => n.type === 'Sheet').props;
  const field = () => render().find((n) => n.type === 'Field' && n.props.label === 'goalLabel').props;
  const saveBtn = () => render().find((n) => n.type === 'Button' && (n.props.title === 'saveGoal' || n.props.title === 'common:actions.oneMoment')).props;
  const open = () => render().find((n) => n.type === 'Button' && n.props.icon === 'add').props.onPress();
  return { render, sheet, field, saveBtn, open, box };
}

test('a refused goal keeps the sheet and the text, with the reason', async () => {
  const m = mount(async () => 'offline');
  m.open();
  m.field().onChangeText('Two meetings a week');
  await m.saveBtn().onPress(); await tick();
  assert.equal(m.sheet().visible, true);
  assert.equal(m.field().value, 'Two meetings a week');
  assert.ok(m.render().some((n) => n.type === 'Small' && n.props.children === 'friendly:offline'));
  assert.deepEqual(m.box.state.goals, []);
});

test('Save is disabled while it waits; a saved goal closes the sheet and clears the form', async () => {
  let done!: (v: null) => void;
  const m = mount(() => new Promise((r) => (done = r)));
  m.open();
  m.field().onChangeText('Walk daily');
  const pressed = m.saveBtn().onPress();
  assert.equal(m.saveBtn().disabled, true);
  assert.equal(m.sheet().visible, true, 'not closed before the save answers');
  m.saveBtn().onPress();
  done(null); await pressed; await tick();
  assert.equal(m.sheet().visible, false);
  assert.equal(m.field().value, '');
  assert.equal(m.box.state.goals.length, 1);
});
