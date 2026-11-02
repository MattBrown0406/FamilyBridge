// A dose slot files under the day it shows. The screen redraws once a minute, so in the first minute after midnight
// it still shows yesterday's slots as today's: a tap there (or an undo) must go to that day, not to the clock's.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import * as dayKeys from '../src/lib/dayKeys';
import { loadModule } from './helpers/module';

const scores = loadModule('src/lib/scores.ts', { '@/lib/dates': { ...dayKeys, isThisMonth: () => false, isThisWeek: () => false }, './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}), './milestone': { milestone: () => ({}) } });
const med = { id: 'm1', memberId: 'me', name: 'Trazodone', dose: '', purpose: '', times: ['08:00', '22:00'], shareWithFamily: true, startDay: '2026-10-01' };

function mountMeds(state: any, now: Date) {
  const slots: any[] = [];
  let at = 0;
  const react = { useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; }, useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; } };
  const el = (type: any, props: any, key?: string) => ({ type, props, key });
  const store: any = { state, me: state.members[0], mode: 'local', member: (id: string) => state.members.find((m: any) => m.id === id), update: (fn: any) => { store.state = fn(store.state); } };
  const colors = new Proxy({}, { get: (_o, k) => String(k) });
  const Meds = loadModule('app/tools/medications.tsx', {
    '@expo/vector-icons': { Ionicons: 'Ionicons' }, 'expo-router': { Stack: { Screen: 'Screen' } },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'Fragment' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o?.time ? `${k}|${o.time}` : k) }) },
    '@/components/ChoicePressable': { ChoicePressable: 'Pressable' }, 'react-native': { Pressable: 'Pressable', Switch: 'Switch', Text: 'Text', View: 'View' },
    '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' },
    '@/components/ui': new Proxy({ isPickable: () => true }, { get: (o: any, k) => (k in o ? o[k] : String(k)) }),
    '@/lib/dates': { ...dayKeys, daysBetween: () => 0, fmtClock: (x: string) => x, fmtDay: (d: string) => d },
    '@/lib/id': { uid: () => 'new' },
    '@/lib/limits': { MAX_REFILL_DAYS: 3650, parseRefillDays: () => 30 },
    // useNow re-renders once a minute: the rendered `now` can be up to a minute behind the clock.
    '@/lib/useNow': { useNow: () => now.getTime() },
    '@/lib/scores': { ...scores, managesMedsFor: () => true, visibleMeds: (s: any) => s.medications },
    '@/lib/errors': { friendlyError: (m: string) => m }, '@/store/FamilyStore': { useFamily: () => store },
    '@/theme': { colors, radius: {}, space: () => 0 },
  }).default;
  const all = (node: any, hit: (p: any) => boolean, acc: any[] = []): any[] => {
    if (!node || typeof node !== 'object') return acc;
    if (Array.isArray(node)) { node.forEach((n) => all(n, hit, acc)); return acc; }
    if (node.props && hit(node.props)) acc.push(node.props);
    all(node.props?.children, hit, acc);
    return acc;
  };
  return { store, doses: () => { at = 0; return all(Meds(), (p) => p.accessibilityRole === 'checkbox'); } };
}

test('in the minute after midnight, tapping the 22:00 still shown for Nov 1 files it under Nov 1', (t) => {
  const rendered = new Date(2026, 10, 1, 23, 59, 30); // last useNow tick
  mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 2, 0, 0, 20) }); // the clock when tapped
  t.after(() => mock.timers.reset());
  const state = { members: [{ id: 'me', name: 'A', role: 'recovery' }], medications: [med], doseLogs: [] as any[] };
  const c = mountMeds(state, rendered);
  const ds = c.doses();
  assert.deepEqual(ds.map((p) => p.accessibilityLabel), ['dose.take|08:00', 'dose.take|22:00']);
  ds[1].onPress(); // "Take 22:00 dose" - the bedtime dose of Nov 1 as shown
  assert.deepEqual(c.store.state.doseLogs.map((l: any) => [l.day, l.time]), [['2026-11-01', '22:00']], 'filed under the day the slot showed');
});

test("in the minute after midnight, un-ticking the 22:00 still shown for Nov 1 removes Nov 1's log", (t) => {
  const rendered = new Date(2026, 10, 1, 23, 59, 30);
  mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 2, 0, 0, 20) });
  t.after(() => mock.timers.reset());
  const state = { members: [{ id: 'me', name: 'A', role: 'recovery' }], medications: [med], doseLogs: [{ medId: 'm1', day: '2026-11-01', time: '22:00', takenAt: new Date(2026, 10, 1, 22, 5).toISOString() }] };
  const c = mountMeds(state, rendered);
  const ds = c.doses();
  assert.equal(ds[1]['aria-checked'], true);
  ds[1].onPress(); // meant as "undo"
  assert.deepEqual(c.store.state.doseLogs, [], 'the undo removes the log it showed, and adds none for tonight');
});
