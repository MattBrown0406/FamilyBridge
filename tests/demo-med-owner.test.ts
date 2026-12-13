// Demo medications: the viewer (Dana) adds a med. It's hers by default and only hers can be picked, so a private
// one doesn't vanish and a shared one keeps its dose ticks, share switch and Remove.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as dayKeys from '../src/lib/dayKeys';
import { loadModule, tick } from './helpers/module';

const scores = loadModule('src/lib/scores.ts', { '@/lib/dates': { ...dayKeys, isThisMonth: () => false, isThisWeek: () => false }, './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}), './milestone': { milestone: () => ({}) } });

function mount(mode: string) {
  const slots: any[] = []; let at = 0;
  const react = { useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; }, useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; } };
  const el = (type: any, props: any) => ({ type, props });
  const state = { members: [{ id: 'dana', name: 'Dana', role: 'helper' }, { id: 'jordan', name: 'Jordan', role: 'recovery' }], recoveries: [], medications: [] as any[], doseLogs: [] };
  const store: any = { state, me: state.members[0], mode, member: (id: string) => store.state.members.find((m: any) => m.id === id), update: (fn: any) => { store.state = fn(store.state); }, save: async (fn: any) => { store.state = fn(store.state); return null; } };
  const Meds = loadModule('app/tools/medications.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'SS' } }, react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, '@/components/ChoicePressable': { ChoicePressable: 'CP' },
    'react-native': { Switch: 'Switch', Text: 'Text', View: 'View' }, '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' },
    '@/components/ui': new Proxy({ isPickable: (ms: any[], id: string) => ms.some((m) => m.id === id) }, { get: (o: any, k) => (k in o ? o[k] : String(k)) }),
    '@/lib/dates': { ...dayKeys, daysBetween: () => 0, fmtClock: (x: string) => x, fmtDay: (d: string) => d }, '@/lib/id': { uid: () => `new${store.state.medications.length}` },
    '@/lib/limits': { MAX_REFILL_DAYS: 3650, parseRefillDays: () => 30 }, '@/lib/useNow': { useNow: () => Date.now() },
    '@/lib/errors': { friendlyError: (m: string) => m }, '@/lib/scores': scores, '@/store/FamilyStore': { useFamily: () => ({ ...store, state: store.state }) }, '@/theme': { colors: new Proxy({}, { get: (_o, k) => String(k) }), radius: {}, space: () => 0 },
  }).default;
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; return all(Meds()); };
  const add = async (share: boolean) => {
    render().find((n) => n.props?.title === 'add').props.onPress();
    render().find((n) => n.props?.label === 'sheet.name').props.onChangeText(share ? 'Shared med' : 'Private med');
    render().find((n) => n.props?.accessibilityLabel === 'sheet.shareProgress').props.onValueChange(share);
    render().find((n) => n.props?.title === 'common:actions.save').props.onPress();
    await tick();
  };
  return { store, render, add };
}

for (const mode of ['demo', 'offline']) {
  test(`${mode}: Whose defaults to the viewer and offers only them`, () => {
    const m = mount(mode);
    m.render().find((n) => n.props?.title === 'add').props.onPress();
    const picker = m.render().find((n) => n.type === 'MemberPicker').props;
    assert.equal(picker.value, 'dana');
    assert.deepEqual(picker.only, ['dana']);
  });

  test(`${mode}: a med the viewer adds stays listed with its controls, shared or not`, async () => {
    const m = mount(mode);
    await m.add(false);
    await m.add(true);
    assert.deepEqual(m.store.state.medications.map((x: any) => x.memberId), ['dana', 'dana']);
    const nodes = m.render();
    assert.equal(nodes.filter((n) => n.type === 'ConfirmButton').length, 2, 'Remove on both');
    assert.equal(nodes.filter((n) => n.type === 'Switch' && n.props.accessibilityLabel === 'shareWithFamily').length, 2, 'share switch on both');
    assert.ok(nodes.filter((n) => n.props?.accessibilityRole === 'checkbox').every((n) => !n.props.disabled), 'dose ticks are hers to tick');
  });
}

test('feature reads expose dose logs only for medications visible to the viewer', () => {
  const { visibleRows } = loadModule('src/data/familyQuery.ts', {
    react: {}, '@/lib/errors': {}, '@/lib/scores': scores, '@/store/FamilyStore': {},
  });
  const me = { id: 'me', userId: 'owner' };
  const state = {
    members: [me, { id: 'other', userId: 'other-user' }],
    medications: [{ id: 'a', memberId: 'me' }, { id: 'b', memberId: 'other' }, { id: 'c', memberId: 'other', shareWithFamily: true }],
    doseLogs: ['a', 'b', 'c', 'gone'].map((medId) => ({ medId })),
  };
  for (const synced of [true, false]) {
    assert.deepEqual(visibleRows('doseLogs', state, me, synced).map((x: any) => x.medId), ['a', 'c']);
    assert.deepEqual(visibleRows('doseLogs', state, undefined, synced), []);
    assert.deepEqual(visibleRows('medications', state, undefined, synced), []);
  }
});
