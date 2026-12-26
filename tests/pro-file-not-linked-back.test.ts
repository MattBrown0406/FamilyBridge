// A family file that isn't linked (any more) has a way back: opened from a link or after a refresh on the web there
// is no history, so it goes to the caseload instead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const SRC = 'app/pro/family/[id].tsx';
const names = new Proxy({}, { get: (_o, k) => (k === '__esModule' ? false : String(k)) });
function mount(canGoBack: boolean) {
  const nav: string[] = [];
  const el = (type: any, props: any) => ({ type, props });
  const deps: Record<string, any> = {};
  for (const m of readFileSync(SRC, 'utf8').matchAll(/from '([^']+)'/g)) deps[m[1]] = names;
  Object.assign(deps, {
    '@/lib/featureSwitches': { useFeature: () => false },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro' }) },
    '@/lib/tabDrafts': { useTabDrafts: () => ({ draft: () => ['', () => {}], dirty: false }) },
    '@/components/unsavedChanges': { useUnsavedGuard: () => {} },
    react: { useCallback: (f: any) => f, useEffect: () => {}, useMemo: (f: any) => f(), useRef: (current: any) => ({ current }), useState: (v: any) => [v, () => {}] },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'expo-router': { Stack: { Screen: 'StackScreen' }, useFocusEffect: () => {}, useLocalSearchParams: () => ({ id: 'f9' }), router: { canGoBack: () => canGoBack, back: () => nav.push('back'), replace: (u: string) => nav.push(`replace ${u}`) } },
    '@/store/ProStore': { usePro: () => ({ pro: { cases: [] }, update: () => {}, staffName: () => '', logView: () => {}, loading: false, error: null }) },
    '@/store/useCaseload': { useCaseload: () => ({ rows: [] }) },
    '@/types': { SCOPES: [] },
  });
  const { default: FamilyFile } = loadModule(SRC, deps);
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  return { nodes: all(FamilyFile()), nav };
}

test('not linked: a Back button goes back when there is history, else to the caseload', () => {
  for (const [can, want] of [[true, 'back'], [false, 'replace /pro']] as const) {
    const m = mount(can);
    assert.ok(m.nodes.some((n) => n.props?.children === 'notLinked'));
    const back = m.nodes.find((n) => n.props?.title === 'notLinkedBack');
    assert.ok(back, 'a back button');
    back.props.onPress();
    assert.deepEqual(m.nav, [want]);
  }
  for (const l of ['en', 'es']) assert.ok(JSON.parse(readFileSync(`src/locales/${l}/pro.json`, 'utf8')).notLinkedBack, l);
});
