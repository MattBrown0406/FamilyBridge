import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as dayKeys from '../src/lib/dayKeys';
import { loadModule } from './helpers/module';

// Round 45: a discharge plan's dose times read as "8:00" (or none, for an as-needed med) left the medication with no
// times, and the 7-day row then read every day as all taken (every() over no times is true).
const aftercare = loadModule('src/lib/aftercare.ts', { '@/lib/id': { uid: () => 'id' }, '@/lib/dayKeys': dayKeys });
const base: any = { members: [{ id: 'me', name: 'A', role: 'recovery' }], medications: [], doseLogs: [], appointments: [], goals: [], careTeam: [], meetingGoals: {}, relapsePlan: { warningSigns: [], steps: [], whatWeWillNotDo: [] } };
const plan = (times: string[]): any => ({ medications: [{ name: 'Naltrexone', dose: '50 mg', purpose: 'x', times }], appointments: [], goals: [], warningSigns: [], contacts: [], meetingsPerWeek: 0 });

test('round 45: a plan\'s "8:00" is kept as 08:00, each time once and in order; unreadable times are left out', () => {
  const next = aftercare.applyAftercare(base, plan(['22:00', '8:00', '08:00', ' 9:30 ', '24:00', '7:5', 'morning']), { m0: true }, 'me', { setup: 'Set up', setupWhy: '' });
  assert.deepEqual(next.medications[0].times, ['08:00', '09:30', '22:00']);
});

test('round 45: a plan\'s medication with no readable times is still added, with no times', () => {
  const next = aftercare.applyAftercare(base, plan(['as needed']), { m0: true }, 'me', { setup: 'Set up', setupWhy: '' });
  assert.equal(next.medications.length, 1);
  assert.deepEqual(next.medications[0].times, []);
});

function mountMeds(state: any, now: Date, scores: any) {
  const slots: any[] = [];
  let at = 0;
  const react = { useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; } };
  const el = (type: any, props: any, key?: string) => ({ type, props, key });
  const store: any = { state, me: state.members[0], mode: 'local', member: (id: string) => state.members.find((m: any) => m.id === id), update: (fn: any) => { store.state = fn(store.state); } };
  const colors = new Proxy({}, { get: (_o, k) => String(k) });
  const Meds = loadModule('app/tools/medications.tsx', {
    '@expo/vector-icons': { Ionicons: 'Ionicons' }, 'expo-router': { Stack: { Screen: 'Screen' } },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'Fragment' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o?.time ? `${k}|${o.time}` : k) }) },
    'react-native': { Pressable: 'Pressable', Switch: 'Switch', Text: 'Text', View: 'View' },
    '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' },
    '@/components/ui': new Proxy({ isPickable: () => true }, { get: (o: any, k) => (k in o ? o[k] : String(k)) }),
    '@/lib/dates': { ...dayKeys, daysBetween: () => 0, fmtClock: (x: string) => x },
    '@/lib/id': { uid: () => 'new' },
    '@/lib/limits': { MAX_REFILL_DAYS: 3650, parseRefillDays: () => 30 },
    '@/lib/useNow': { useNow: () => now.getTime() },
    '@/lib/scores': { managesMedsFor: () => true, medAdherence: () => null, pct: () => '-', recoveryDefault: () => 'me', visibleMeds: (s: any) => s.medications, ...scores },
    '@/store/FamilyStore': { useFamily: () => store },
    '@/theme': { colors, radius: {}, space: () => 0 },
  }).default;
  const all = (node: any, hit: (p: any) => boolean, acc: any[] = []): any[] => {
    if (!node || typeof node !== 'object') return acc;
    if (Array.isArray(node)) { node.forEach((n) => all(n, hit, acc)); return acc; }
    if (node.props && hit(node.props)) acc.push(node.props);
    all(node.props?.children, hit, acc);
    return acc;
  };
  const texts = (node: any): string[] => (typeof node === 'string' ? [node] : !node || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(texts) : texts(node.props?.children));
  return { store, render: () => { at = 0; return Meds(); }, all, texts };
}

test('round 45: a medication with no set times says so, and its 7-day row reads no day as taken', () => {
  const state = { members: [{ id: 'me', name: 'A', role: 'recovery' }], medications: [{ id: 'm1', memberId: 'me', name: 'Hydroxyzine', dose: '', purpose: '', times: [], shareWithFamily: true, startDay: '2026-10-01' }], doseLogs: [] };
  const c = mountMeds(state, new Date(2026, 10, 2, 9, 0), {});
  const tree = c.render();
  assert.ok(c.texts(tree).includes('noTimes'));
  const squares = c.all(tree, (p) => p.style?.aspectRatio === 1);
  assert.equal(squares.length, 7);
  assert.ok(squares.every((p) => p.style.backgroundColor === 'bg'), `no day reads as taken: ${squares.map((p) => p.style.backgroundColor)}`);
  for (const l of ['en', 'es']) assert.ok(require(`../src/locales/${l}/medications.json`).noTimes);
});
