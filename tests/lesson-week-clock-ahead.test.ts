// A program start stamped by a helper whose clock runs ahead can be a later day than this phone's today: the lesson
// of the week is still the first one (not week -1's undefined), no lesson is "open" when none was worked out, and the
// Program screen says week 1, not week 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const dk = loadModule('src/lib/dayKeys.ts', {});
const together = loadModule('src/lib/together.ts', { '@/lib/dates': dk, '@/lib/recoveryDays': { daysInRecovery: () => 0 } });
const now = new Date(2026, 10, 2, 23, 0);
const tomorrow = new Date(2026, 10, 3, 0, 30).toISOString();

test('lessonOfWeek: a start on a later day than today is week 1', () => {
  assert.equal(together.lessonOfWeek({ stage: 'active', progress: [], programStartedAt: tomorrow }, now), 'a1');
  assert.equal(together.lessonOfWeek({ stage: 'recovery', progress: [], programStartedAt: new Date(2026, 10, 20).toISOString() }, now), 'r1');
});

test('lessonOpen: no lesson is never open', () => {
  assert.equal(together.lessonOpen('active', undefined, false), false);
  assert.equal(together.lessonOpen('active', undefined, true), false);
  assert.equal(together.lessonOpen('active', 'a1', false), true);
});

test('Program: the week shown is never below 1', () => {
  const el = (type: any, props: any, key?: any) => ({ type, props, key });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const names = new Proxy({}, { get: (_o, k) => (k === '__esModule' ? false : String(k)) });
  const deps: Record<string, any> = {};
  for (const m of readFileSync('app/tools/program.tsx', 'utf8').matchAll(/from '([^']+)'/g)) deps[m[1]] = names;
  const shown: any[] = [];
  const { default: Program } = loadModule('app/tools/program.tsx', { ...deps,
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'expo-router': { Stack: { Screen: 'S' }, router: { push: () => {} } },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => { if (k === 'program.started') shown.push(o.week); return k; } }) },
    '@/components/PlusUpsell': { usePlus: () => false },
    '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Sam', helper: true }) },
    '@/lib/dates': { ...dk, fmtWhen: () => '' },
    '@/lib/together': together,
    '@/store/FamilyStore': { useFamily: () => ({ state: { stage: 'active', progress: [], programStartedAt: new Date(Date.now() + 2 * 864e5).toISOString() }, me: { id: 'mom', role: 'parent' }, member: () => undefined, update: () => {} }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  all(Program());
  assert.deepEqual(shown, [1]);
});
