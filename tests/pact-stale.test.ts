// Round 55: a save from a stale pact or treatment-plan sheet overwrote another helper's save. The sheet's edit was
// taken when Edit (or Start) was pressed, but the update was built on the store's copy, which a realtime or foreground
// reload had already replaced with the other helper's version, so the server's version check matched and their change
// was erased. The sheet now remembers what it was opened from and saves nothing if the pact moved on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';
import * as types from '../src/types';

const together = loadModule('src/lib/together.ts', { '@/lib/dates': { addDays: () => new Date(), dayKey: () => '', daysBetween: () => 0 }, '@/lib/recoveryDays': { daysInRecovery: () => 0 } });
const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
const text = (n: any): string[] => (n == null || n === false ? [] : typeof n === 'string' ? [n] : Array.isArray(n) ? n.flatMap(text) : typeof n === 'object' ? text(n.props?.children) : []);

function mount(path: string, family: { state: any }) {
  const slots: any[] = []; let at = 0;
  const react = { useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; } };
  const updates: any[] = [];
  const me = { id: 'a', role: 'parent', name: 'A' };
  const { default: Screen } = loadModule(path, {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'S' }, router: { push() {} } }, react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o?.returnObjects ? [] : k) }) }, 'react-native': { Pressable: 'P', View: 'V', Linking: {} },
    '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' }, '@/components/callNumber': { callNumber() {} },
    '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Sam', helper: true, demo: false }) },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': { fmtWhen: () => '', money: () => '', relTime: () => '' },
    '@/lib/financeRules': { neededWith: () => 1 }, '@/lib/id': { uid: () => 'new-id' }, '@/lib/limits': { clip: (s: string) => s },
    '@/lib/scores': { agreedBoundaryCount: () => 0, isApprover: () => true }, '@/lib/together': together,
    '@/store/FamilyStore': { useFamily: () => ({ state: family.state, me, member: () => me, mode: 'synced', update: (fn: any) => { updates.push(fn); family.state = fn(family.state); } }) },
    '@/theme': { colors: {}, space: () => 0 }, '@/types': types,
  });
  const render = () => { at = 0; return Screen(); };
  const find = (pred: (n: any) => boolean) => all(render()).find(pred);
  return { render, find, updates, nodes: () => all(render()), words: () => text(render()) };
}

const v3 = { goal: 'original', will: ['a'], wont: [], answers: {}, invitation: '' };
const fam = (pacts: any[]) => ({ state: { members: [], signatures: [], scripts: [], boundaries: [], financeRules: {}, pacts } });
const press = (h: ReturnType<typeof mount>, title: string) => h.find((n) => n.props?.title === title).props.onPress();

test('round 55: a pact sheet whose pact another helper saved meanwhile saves nothing and shows theirs', () => {
  for (const change of [true, false]) {
    const f = fam([{ id: 'p1', body: v3, version: 3, updatedAt: '' }]);
    const h = mount('app/tools/pact.tsx', f);
    press(h, 'pact.edit');
    if (change) h.find((n) => n.props?.label === 'pact.goal').props.onChangeText('mine');
    // Helper B saved; a reload put version 4 into the store while the sheet was open.
    f.state = { ...f.state, pacts: [{ id: 'p1', body: { ...v3, will: ['a', 'B added this'] }, version: 4, updatedAt: '' }] };
    press(h, 'pact.save');
    assert.equal(h.updates.length, 0, `nothing saved (${change ? 'edited' : 'unchanged'})`);
    assert.ok(h.words().includes('common:errors.changedElsewhere'));
    // The sheet stays open on B's version, so the edit can be made again on top of it, and then it saves.
    assert.ok(h.nodes().some((n) => n.props?.value === 'B added this'));
    h.find((n) => n.props?.label === 'pact.goal').props.onChangeText('mine');
    press(h, 'pact.save');
    assert.equal(h.updates.length, 1);
    assert.deepEqual(f.state.pacts[0].body.will, ['a', 'B added this']);
    assert.equal(f.state.pacts[0].body.goal, 'mine');
    assert.equal(f.state.pacts[0].version, 5);
  }
});

test('round 55: Start from the template saves nothing if another helper created the pact meanwhile', () => {
  const f = fam([]);
  const h = mount('app/tools/pact.tsx', f);
  press(h, 'pact.start');
  h.find((n) => n.props?.label === 'pact.goal').props.onChangeText('ours');
  f.state = { ...f.state, pacts: [{ id: 'p1', body: v3, version: 1, updatedAt: '' }] };
  press(h, 'pact.save');
  assert.equal(h.updates.length, 0);
  assert.equal(f.state.pacts[0].body.goal, 'original');
  assert.ok(h.words().includes('common:errors.changedElsewhere'));
});

test('round 55: with no one else saving, an unchanged pact saves nothing and an edit saves the next version', () => {
  const f = fam([{ id: 'p1', body: v3, version: 3, updatedAt: '' }]);
  const h = mount('app/tools/pact.tsx', f);
  press(h, 'pact.edit');
  press(h, 'pact.save');
  assert.equal(h.updates.length, 0);
  assert.ok(!h.nodes().some((n) => n.props?.title === 'pact.save'), 'sheet closed');
  press(h, 'pact.edit');
  h.find((n) => n.props?.label === 'pact.goal').props.onChangeText('mine');
  press(h, 'pact.save');
  assert.equal(f.state.pacts[0].version, 4);
  assert.equal(f.state.pacts[0].body.goal, 'mine');
  // Round 55 (a11y): each will/won't line field has a name.
  press(h, 'pact.edit');
  const lines = h.nodes().filter((n) => n.type === 'Field' && n.props?.maxLength === 200);
  assert.deepEqual(lines.map((n) => n.props.accessibilityLabel), ['pact.will 1']);
});

test('round 55: a treatment-plan draft whose plan another helper saved meanwhile saves nothing and shows theirs', () => {
  const plan = (driver: string, at: string) => ({ id: 'tp', data: { options: [], insurance: '', driver, bag: [], invitation: '' }, updatedAt: at });
  const f = { state: { members: [], asks: [], treatmentPlans: [plan('Ann', '2026-11-01T10:00:00.000Z')] } };
  const h = mount('app/tools/treatment-plan.tsx', f);
  h.render();
  f.state = { ...f.state, treatmentPlans: [plan('Bo', '2026-11-01T11:00:00.000Z')] };
  press(h, 'treatment.save');
  assert.equal(h.updates.length, 0);
  assert.equal(f.state.treatmentPlans[0].data.driver, 'Bo');
  assert.ok(h.words().includes('common:errors.changedElsewhere'));
  // The draft is now theirs; saving again (nothing changed meanwhile) goes through.
  press(h, 'treatment.save');
  assert.equal(h.updates.length, 1);
  assert.equal(f.state.treatmentPlans[0].data.driver, 'Bo');
});
