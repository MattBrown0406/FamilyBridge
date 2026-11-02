// The practice's tests view with no results: staff read their own line, not the family's ("you" wording).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

test('ProTests: an empty history speaks to the practice (pro:testsEmpty, en and es)', () => {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { at++; },
  };
  const el = (type: any, props: any, key?: string) => ({ type, props, key });
  const row: any = { c: { link: { id: 'l', familyId: 'f', scopes: { tests: true } }, family: { members: [{ id: 'r', name: 'Sam', role: 'recovery' }], drugTests: [], labKits: [] } }, lovedOne: { id: 'r', name: 'Sam', role: 'recovery' } };
  const { ProTests } = loadModule('src/components/pro/ProTests.tsx', {
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'Fragment' },
    'react-i18next': { useTranslation: (ns: string) => ({ t: (k: string) => `${ns}:${k}` }) },
    'react-native': { Switch: 'Switch', View: 'View' },
    '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { addDays: (d: Date) => d, dayKey: () => '2026-11-01', fmtDay: (d: string) => d },
    '@/lib/limits': { LIMITS: { testNote: 500 }, limitTyped: (_a: string, b: string) => b },
    '@/lib/drugTests': new Proxy({}, { get: () => () => ({}) }),
    '@/lib/scores': { recoveryMemberIds: () => ['r'] },
    '@/lib/id': { uid: () => 'new' },
    '@/store/ProStore': { usePro: () => ({ pro: { meId: 'st', org: { id: 'o' }, cases: [row.c] }, update: () => {}, staffName: () => '' }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const texts = (n: any): string[] => (typeof n === 'string' ? [n] : !n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(texts) : texts(n.props?.children));
  const shown = texts(ProTests({ row }));
  assert.ok(shown.includes('pro:testsEmpty'), `${shown}`);
  assert.ok(!shown.includes('tests:empty.body'), 'not the family\'s own line');
  const want: Record<string, string> = { en: 'No test results yet for this family.', es: 'Esta familia aún no tiene resultados.' };
  for (const l of ['en', 'es']) assert.equal(JSON.parse(readFileSync(`src/locales/${l}/pro.json`, 'utf8')).testsEmpty, want[l]);
});
