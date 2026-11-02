// Correcting a test older than a week: the day chips (the last 7 days) also hold its own day, chosen, so the
// professional sees which day it is and can pick it again after trying another.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

test("the day chips include an older test's own day when correcting it", () => {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { at++; },
  };
  const old = { id: 't1', memberId: 'r1', day: '2026-10-10', kind: 'urine', result: 'negative', substances: [], observed: true, source: 'program', loggedByStaffId: 's1', createdAt: '2026-10-10T00:00:00Z' };
  const row: any = { c: { link: { id: 'l1', scopes: { tests: true } }, family: { members: [{ id: 'r1', name: 'Sam' }], drugTests: [old], labKits: [] } }, lovedOne: { id: 'r1', name: 'Sam' } };
  const el = (type: any, props: any) => ({ type, props });
  // "Today" is 2026-11-01; addDays/dayKey work on real dates here.
  const pad = (n: number) => String(n).padStart(2, '0');
  const dayKey = (d: Date = new Date(2026, 10, 1)) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const addDays = (_d: Date, n: number) => new Date(2026, 10, 1 + n);
  const { ProTests } = loadModule('src/components/pro/ProTests.tsx', {
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { Switch: 'Switch', View: 'V' },
    '@/components/ConfirmButton': { ConfirmButton: 'CB' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { addDays, dayKey, fmtDay: (d: string) => d },
    '@/lib/limits': { LIMITS: { testNote: 500 }, limitTyped: (_a: string, b: string) => b },
    '@/lib/drugTests': { negativeStreak: () => 0, newestFirst: () => 0, practiceCanCorrect: () => true, RESULT_COLOR: {}, SUBSTANCES: ['opioids'], testLogger: () => ({ by: 'staff', name: 'Kim' }) },
    '@/lib/scores': { recoveryMemberIds: () => ['r1'] }, '@/lib/id': { uid: () => 'new' },
    '@/store/ProStore': { usePro: () => ({ pro: { org: { id: 'o1' }, meId: 's1' }, update: () => {}, staffName: () => 'Kim' }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find(n.props?.children, pred); };
  const render = () => { at = 0; return ProTests({ row }); };
  const dayChips = () => find(render(), (p) => Array.isArray(p.options) && p.options.includes('2026-11-01'));
  // A new test: the last 7 days only.
  find(render(), (p) => p.title === 'logProgramTest').onPress();
  assert.deepEqual(dayChips().options, ['2026-11-01', '2026-10-31', '2026-10-30', '2026-10-29', '2026-10-28', '2026-10-27', '2026-10-26']);
  find(render(), (p) => 'visible' in p && typeof p.onClose === 'function').onClose();
  // Correcting the three-week-old test: its day is there, last, and chosen.
  find(render(), (p) => p.title === 'correctTest').onPress();
  let chips = dayChips();
  assert.equal(chips.value, '2026-10-10');
  assert.equal(chips.options.at(-1), '2026-10-10');
  assert.equal(chips.options.length, 8);
  assert.equal(chips.labels['2026-10-10'], '2026-10-10');
  // Try another day and come back to it.
  chips.onChange('2026-10-31');
  chips = dayChips();
  assert.equal(chips.value, '2026-10-31');
  assert.equal(chips.options.at(-1), '2026-10-10', 'still offered after moving off it');
  chips.onChange('2026-10-10');
  assert.equal(dayChips().value, '2026-10-10', 'and can be picked again');
  // Closed, a new test is back to the last 7 days.
  find(render(), (p) => 'visible' in p && typeof p.onClose === 'function').onClose();
  find(render(), (p) => p.title === 'logProgramTest').onPress();
  assert.equal(dayChips().options.length, 7);
});
