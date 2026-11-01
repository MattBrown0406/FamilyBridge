// A practice's drug-test sheet: logging a new test after correcting one starts from the last new test's kind and
// observed choice, not from the corrected test's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

test("Log a test after Correct opens with the last new test's kind and observed, not the corrected test's", () => {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { at++; },
  };
  const corrected = { id: 't1', memberId: 'r1', day: '2026-10-30', kind: 'hair', result: 'positive', substances: ['opioids'], observed: false, source: 'program', loggedByStaffId: 's1', createdAt: '2026-10-30T00:00:00Z' };
  const row: any = { c: { link: { id: 'l1', scopes: { tests: true } }, family: { members: [{ id: 'r1', name: 'Sam' }], drugTests: [corrected], labKits: [] } }, lovedOne: { id: 'r1', name: 'Sam' } };
  const el = (type: any, props: any) => ({ type, props });
  const { ProTests } = loadModule('src/components/pro/ProTests.tsx', {
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { Switch: 'Switch', View: 'V' },
    '@/components/ConfirmButton': { ConfirmButton: 'CB' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { addDays: (d: Date) => d, dayKey: () => '2026-11-01', fmtDay: () => '' },
    '@/lib/limits': { LIMITS: { testNote: 500 }, limitTyped: (_a: string, b: string) => b },
    '@/lib/drugTests': { negativeStreak: () => 0, newestFirst: () => 0, practiceCanCorrect: () => true, RESULT_COLOR: {}, SUBSTANCES: ['opioids'], testLogger: () => ({ by: 'staff', name: 'Kim' }) },
    '@/lib/scores': { recoveryMemberIds: () => ['r1'] }, '@/lib/id': { uid: () => 'new' },
    '@/store/ProStore': { usePro: () => ({ pro: { org: { id: 'o1' }, meId: 's1' }, update: () => {}, staffName: () => 'Kim' }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find(n.props?.children, pred); };
  const render = () => { at = 0; return ProTests({ row }); };
  const kindChips = () => find(render(), (p) => Array.isArray(p.options) && p.options.includes('saliva'));
  const observedSwitch = () => find(render(), (p) => typeof p.onValueChange === 'function');
  // A new saliva test, not observed.
  find(render(), (p) => p.title === 'logProgramTest').onPress();
  kindChips().onChange('saliva');
  observedSwitch().onValueChange(false);
  find(render(), (p) => p.title === 'saveResult').onPress();
  // Correct the hair test (observed false), then close without saving.
  find(render(), (p) => p.title === 'correctTest').onPress();
  assert.equal(kindChips().value, 'hair');
  find(render(), (p) => 'visible' in p && typeof p.onClose === 'function').onClose();
  // A new test starts from the last new one's choices.
  find(render(), (p) => p.title === 'logProgramTest').onPress();
  assert.equal(kindChips().value, 'saliva');
  assert.equal(observedSwitch().value, false);
  // And with no new test logged yet, a new one after a correction starts from the defaults.
  slots.length = 0;
  find(render(), (p) => p.title === 'correctTest').onPress();
  find(render(), (p) => 'visible' in p && typeof p.onClose === 'function').onClose();
  find(render(), (p) => p.title === 'logProgramTest').onPress();
  assert.equal(kindChips().value, 'urine');
  assert.equal(observedSwitch().value, true);
});
