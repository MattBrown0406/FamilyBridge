import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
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
    '@/lib/useNow': { useNow: () => now.getTime() },
    '@/lib/scores': { beforeMedStart: () => false, managesMedsFor: () => true, medAdherence: () => null, pct: () => '-', recoveryDefault: () => 'me', visibleMeds: (s: any) => s.medications, ...scores },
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
  const texts = (node: any): string[] => (typeof node === 'string' ? [node] : !node || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(texts) : texts(node.props?.children));
  return { store, render: () => { at = 0; return Meds(); }, all, texts };
}

test('round 45: a medication with no set times says so, and its 7-day row reads no day as taken', () => {
  const state = { members: [{ id: 'me', name: 'A', role: 'recovery' }], medications: [{ id: 'm1', memberId: 'me', name: 'Hydroxyzine', dose: '', purpose: '', times: [], shareWithFamily: true, startDay: '2026-10-01' }], doseLogs: [] };
  const c = mountMeds(state, new Date(2026, 10, 2, 9, 0), { doseSlots: realScores.doseSlots });
  const tree = c.render();
  assert.ok(c.texts(tree).includes('noTimes'));
  const squares = c.all(tree, (p) => p.style?.aspectRatio === 1);
  assert.equal(squares.length, 7);
  assert.ok(squares.every((p) => p.style.backgroundColor === 'bg'), `no day reads as taken: ${squares.map((p) => p.style.backgroundColor)}`);
  for (const l of ['en', 'es']) assert.ok(require(`../src/locales/${l}/medications.json`).noTimes);
});

// A bedtime dose taken just after midnight was filed under the new day: last night read missed, tonight's taken.
const realScores = loadModule('src/lib/scores.ts', { '@/lib/dates': { ...dayKeys, isThisMonth: () => false, isThisWeek: () => false }, './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}), './milestone': { milestone: () => ({}) } });
const med = { id: 'm1', memberId: 'me', name: 'Trazodone', dose: '', purpose: '', times: ['08:00', '22:00'], shareWithFamily: true, startDay: '2026-10-20' };

test('round 45: until 04:00 last night\'s open evening dose is listed and a tap files it under last night', (t) => {
  const now = new Date(2026, 10, 2, 0, 20);
  mock.timers.enable({ apis: ['Date'], now });
  t.after(() => mock.timers.reset());
  const state = { members: [{ id: 'me', name: 'A', role: 'recovery' }], medications: [med], doseLogs: [] as any[] };
  const c = mountMeds(state, now, { doseSlots: realScores.doseSlots });
  const doses = () => c.all(c.render(), (p) => p.accessibilityRole === 'checkbox');
  assert.deepEqual(doses().map((p) => p.accessibilityLabel), ['dose.take|dose.lastNight|22:00', 'dose.take|08:00', 'dose.take|22:00']);
  doses()[0].onPress();
  assert.deepEqual(c.store.state.doseLogs.map((l: any) => [l.day, l.time]), [['2026-11-01', '22:00']]);
  // Still listed (taken) until 04:00, so a mistaken tap can be undone; tonight's 22:00 stays open.
  assert.deepEqual(doses().map((p) => p['aria-checked']), [true, false, false]);
  // Today's doses file under today, as before.
  doses()[2].onPress();
  assert.deepEqual(c.store.state.doseLogs.map((l: any) => [l.day, l.time]), [['2026-11-01', '22:00'], ['2026-11-02', '22:00']]);
});

test('round 45: last night\'s dose is not listed once taken last night, after 04:00, before 18:00, or before the med started', () => {
  const at = (h: number, m = 0) => new Date(2026, 10, 2, h, m);
  const slots = (logs: any[], now: Date, m: any = med) => realScores.doseSlots(m, logs, now).map((s: any) => `${s.day} ${s.time}${s.lastNight ? ' last night' : ''}`);
  assert.deepEqual(slots([{ medId: 'm1', day: '2026-11-01', time: '22:00', takenAt: new Date(2026, 10, 1, 22, 5).toISOString() }], at(0, 20)), ['2026-11-02 08:00', '2026-11-02 22:00']);
  const addedLate = { ...med, startDay: '2026-11-01', startedAt: new Date(2026, 10, 1, 23).toISOString() };
  assert.deepEqual(slots([], at(1), addedLate), ['2026-11-02 08:00', '2026-11-02 22:00']);
  assert.deepEqual(slots([], at(4, 0)), ['2026-11-02 08:00', '2026-11-02 22:00']);
  assert.deepEqual(slots([], at(3, 59)), ['2026-11-01 22:00 last night', '2026-11-02 08:00', '2026-11-02 22:00']);
  assert.deepEqual(slots([], at(1), { ...med, times: ['08:00', '17:30'] }), ['2026-11-02 08:00', '2026-11-02 17:30']);
  assert.deepEqual(slots([], at(1), { ...med, startDay: '2026-11-02' }), ['2026-11-02 08:00', '2026-11-02 22:00']);
});

// Round 48: an appointment time read as "8:30" fell back to 09:00, like no time at all.
test('round 48: an appointment\'s "8:30" or "7:45" is read as that time; 09:00 only when no time can be read', () => {
  const at = (time: any) => {
    const d = aftercare.aftercareDate({ kind: 'therapy', title: 'x', provider: 'p', date: '2026-11-10', time, repeats: null });
    return d && `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  assert.equal(at('8:30'), '08:30');
  assert.equal(at('7:45'), '07:45');
  assert.equal(at('08:30'), '08:30');
  assert.equal(at(' 14:05 '), '14:05');
  for (const unreadable of ['24:00', '8:60', '', null, undefined, 'morning', '8.30', '830']) assert.equal(at(unreadable), '09:00', String(unreadable));
  // Saved at that time on the plan's day.
  const next = aftercare.applyAftercare(base, { ...plan([]), medications: [], appointments: [{ kind: 'therapy', title: 'Therapy', provider: 'Kim', date: '2026-11-10', time: '8:30', repeats: null }] }, { a0: true }, 'me', { setup: 'Set up', setupWhy: '' });
  const d = new Date(next.appointments[0].at);
  assert.deepEqual([dayKeys.dayKey(d), d.getHours(), d.getMinutes()], ['2026-11-10', 8, 30]);
});

test('retrying a newly read plan in a different order preserves the original medication ids', () => {
  let id = 0;
  const { applyAftercare } = loadModule('src/lib/aftercare.ts', { '@/lib/id': { uid: () => String(++id) }, '@/lib/dayKeys': dayKeys });
  const read = (times: string[]) => ({ ...plan([]), medications: times.map((time) => plan([time]).medications[0]) });
  const ids = new Map();
  const pick = { m0: true, m1: true };
  const first = applyAftercare(base, read(['8:00', '22:00']), pick, 'me', {}, true, ids);
  const partial = { ...base, medications: [first.medications[0]] };
  const retry = applyAftercare(partial, read(['22:00', '08:00']), pick, 'me', {}, true, ids);
  assert.deepEqual(retry.medications.map((m: any) => m.id), first.medications.map((m: any) => m.id));
});
