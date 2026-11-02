// A loved one's name with a $ in it ("Jo $& Ann", "$$") shows as typed in a lesson and in the pact (replace read
// $& and $$ as patterns).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

test('a lesson shows the name as typed', () => {
  const SRC = 'app/tools/lesson/[key].tsx';
  const el = (type: any, props: any, key?: any) => ({ type, props, key });
  const names = new Proxy({}, { get: (_o, k) => (k === '__esModule' ? false : String(k)) });
  const deps: Record<string, any> = {};
  for (const m of readFileSync(SRC, 'utf8').matchAll(/from '([^']+)'/g)) deps[m[1]] = names;
  const lovedName = "Jo $& Ann $$ $'";
  Object.assign(deps, {
    '@react-native-async-storage/async-storage': { __esModule: true, default: { getItem: async () => null, setItem: async () => {} } },
    react: { useEffect: () => {}, useRef: (v: any) => ({ current: v }), useState: (v: any) => [v, () => {}] },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o?.returnObjects ? ['Talk with {{name}} today.'] : k) }) },
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({ key: 'k1' }) },
    '@/components/PlusUpsell': { PlusUpsell: 'PU', usePlus: () => true },
    '@/components/together/useTogether': { useTogether: () => ({ lovedName, helper: true }) },
    '@/lib/together': { doneBy: () => [], lessonOpen: () => true, LESSONS: { early: ['k1'] }, trackFor: () => 'early' },
    '@/lib/limits': { clip: (s: string) => s }, '@/lib/id': { uid: () => 'x' },
    '@/lib/errors': { friendlyError: (m: string) => m }, '@/store/FamilyStore': { useFamily: () => ({ state: { stage: 'recovery', progress: [], agenda: [] }, me: { id: 'me', role: 'parent' }, member: () => undefined, update: () => {} }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const { default: Lesson } = loadModule(SRC, deps);
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  assert.ok(all(Lesson()).some((n) => n.props?.children === `Talk with ${lovedName} today.`));
});

test('the pact writes the name with a function replacement', () => {
  assert.match(readFileSync('app/tools/pact.tsx', 'utf8'), /const name = \(s: string\) => s\.replace\(\/\\\{\\\{name\\\}\\\}\/g, \(\) => lovedName\);/);
});
