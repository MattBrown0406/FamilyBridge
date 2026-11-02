// The practice's Tests tab can stay open while the family turns test sharing off and on again. Every hook runs above
// the "not shared" return, so the hook count never changes between renders (React would throw "Rendered fewer hooks"
// and, with no error boundary, take the app down).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

test('Tests tab: shared, then not shared, then shared again renders without a hook-count change', () => {
  // Like React: the same hooks in the same order on every render of the same component, or it throws.
  const slots: any[] = []; let at = 0; let count: number | null = null;
  const hook = () => at++;
  const react = {
    useState: (init: any) => { const k = hook(); if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = hook(); if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { hook(); },
  };
  const el = (type: any, props: any) => ({ type, props });
  const { ProTests } = loadModule('src/components/pro/ProTests.tsx', {
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { Switch: 'Switch', View: 'V' },
    '@/components/ConfirmButton': { ConfirmButton: 'CB' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { addDays: (d: Date) => d, dayKey: () => '2026-11-02', fmtDay: (d: string) => d },
    '@/lib/limits': { LIMITS: { testNote: 500 }, limitTyped: (_a: string, b: string) => b },
    '@/lib/drugTests': { negativeStreak: () => 0, newestFirst: () => 0, practiceCanCorrect: () => true, RESULT_COLOR: {}, SUBSTANCES: [], testLogger: () => ({ by: 'staff', name: 'Kim' }) },
    '@/lib/scores': { recoveryMemberIds: () => ['r1'] }, '@/lib/id': { uid: () => 'new' },
    '@/store/ProStore': { usePro: () => ({ pro: { org: { id: 'o1' }, meId: 's1' }, update: async () => 'saved', staffName: () => 'Kim' }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const row = (tests: boolean): any => ({ c: { link: { id: 'l1', scopes: { tests } }, family: { members: [{ id: 'r1', name: 'Sam' }], drugTests: [], labKits: [] } }, lovedOne: { id: 'r1', name: 'Sam' } });
  const render = (tests: boolean) => {
    at = 0;
    const out = ProTests({ row: row(tests) });
    if (count === null) count = at;
    else if (at !== count) throw new Error(`Rendered ${at < count ? 'fewer' : 'more'} hooks than during the previous render`);
    return out;
  };
  assert.doesNotThrow(() => render(true));
  const off = render(false);
  assert.equal(off.type, 'Intro', 'not shared: the lock note');
  assert.doesNotThrow(() => render(true));
});
