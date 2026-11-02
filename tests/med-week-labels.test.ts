// Medications: the Last 7 days grid says each day in words as well as colour (screen readers).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as dayKeys from '../src/lib/dayKeys';
import { loadModule } from './helpers/module';

const scores = loadModule('src/lib/scores.ts', { '@/lib/dates': { ...dayKeys, isThisMonth: () => false, isThisWeek: () => false }, './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}), './milestone': { milestone: () => ({}) } });

test('each day cell is one accessible element with a label: not started, missed, all/some taken, not yet', () => {
  const slots: any[] = []; let at = 0;
  const react = { useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; }, useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; } };
  const el = (type: any, props: any, key?: any) => ({ type, props, key });
  const day = (n: number) => dayKeys.dayKey(dayKeys.addDays(new Date(), n));
  const start = day(-3);
  const med = { id: 'm1', memberId: 'dana', name: 'Med', dose: '', purpose: '', times: ['08:00', '20:00'], shareWithFamily: true, startDay: start, startedAt: `${start}T00:00:00` };
  const state = { members: [{ id: 'dana', name: 'Dana', role: 'helper' }], recoveries: [], medications: [med],
    doseLogs: [{ medId: 'm1', day: day(-1), time: '08:00' }, { medId: 'm1', day: day(-1), time: '20:00' }, { medId: 'm1', day: day(-2), time: '08:00' }] };
  const Meds = loadModule('app/tools/medications.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'SS' } }, react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o?.day ? `${k}|${o.day}` : k) }) }, '@/components/ChoicePressable': { ChoicePressable: 'CP' },
    'react-native': { Switch: 'Switch', Text: 'Text', View: 'View' }, '@/components/ConfirmButton': { ConfirmButton: 'CB' },
    '@/components/ui': new Proxy({ isPickable: () => true }, { get: (o: any, k) => (k in o ? o[k] : String(k)) }),
    '@/lib/dates': { ...dayKeys, daysBetween: () => 0, fmtClock: (x: string) => x, fmtDay: (d: string) => d }, '@/lib/id': { uid: () => 'x' },
    '@/lib/limits': { MAX_REFILL_DAYS: 3650, parseRefillDays: () => 30 }, '@/lib/useNow': { useNow: () => Date.now() }, '@/lib/scores': scores,
    '@/lib/errors': { friendlyError: (m: string) => m }, '@/store/FamilyStore': { useFamily: () => ({ state, me: state.members[0], mode: 'demo', member: () => state.members[0], update: () => {} }) },
    '@/theme': { colors: new Proxy({}, { get: (_o, k) => String(k) }), radius: {}, space: () => 0 },
  }).default;
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const cells = all(Meds()).filter((n) => n.type === 'View' && n.props.accessible && String(n.props.accessibilityLabel).startsWith('last7Day.'));
  assert.deepEqual(cells.map((c) => c.props.accessibilityLabel), [
    `last7Day.notStarted|${day(-6)}`, `last7Day.notStarted|${day(-5)}`, `last7Day.notStarted|${day(-4)}`,
    `last7Day.missed|${day(-3)}`, `last7Day.someTaken|${day(-2)}`, `last7Day.allTaken|${day(-1)}`, `last7Day.notYet|${day(0)}`,
  ]);
  for (const l of ['en', 'es']) {
    const keys = JSON.parse(readFileSync(`src/locales/${l}/medications.json`, 'utf8')).last7Day;
    for (const k of ['allTaken', 'someTaken', 'missed', 'notYet', 'notStarted', 'noTimes']) assert.match(keys[k], /\{\{day\}\}/, `${l} ${k}`);
  }
});
