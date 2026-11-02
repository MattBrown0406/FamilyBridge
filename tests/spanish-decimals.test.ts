// Decimals on the practice's screens read with the app language's decimal mark ("4,5" in Spanish): the family file's
// mood tile and the outcomes report's median days. The stored numbers stay numbers; only the display is formatted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const el = (type: any, props: any, key?: any) => ({ type, props, key });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
const names = new Proxy({}, { get: (_o, k) => (k === '__esModule' ? false : String(k)) });
const stubAll = (src: string) => {
  const deps: Record<string, any> = {};
  for (const m of readFileSync(src, 'utf8').matchAll(/from '([^']+)'/g)) deps[m[1]] = names;
  return deps;
};

test('family file: the mood tile averages with a Spanish decimal comma', () => {
  const dk = loadModule('src/lib/dayKeys.ts', {});
  const rr = loadModule('src/lib/recoveryRows.ts', {});
  const scores = loadModule('src/lib/scores.ts', { './recoveryRows': rr, '@/lib/dates': { ...dk, isThisMonth: () => false, isThisWeek: () => true }, './milestone': loadModule('src/lib/milestone.ts', {}) });
  const sam = { id: 'sam', name: 'Sam', role: 'recovery' };
  const f: any = { familyName: 'F', members: [sam], medications: [], doseLogs: [], appointments: [], meetings: [], financeRequests: [], boundaries: [], wins: [], chat: [], drugTests: [], meetingGoals: {}, insights: [], financeRules: { monthlyCap: 0 },
    checkIns: [{ id: 'a', memberId: 'sam', day: '2026-11-01', mood: 4 }, { id: 'b', memberId: 'sam', day: '2026-11-02', mood: 5 }] };
  const row: any = { c: { family: f, link: { familyId: 'f1', id: 'l1', scopes: { checkins: true } } }, lovedOne: sam, status: 'green', daysSober: 12, signals: [], tasks: [], overdue: 0 };
  const SRC = 'app/pro/family/[id].tsx';
  const { default: FamilyFile } = loadModule(SRC, { ...stubAll(SRC),
    react: { useCallback: (fn: any) => fn, useEffect: () => {}, useMemo: (fn: any) => fn(), useState: (v: any) => [typeof v === 'function' ? v() : v, () => {}], useRef: (v: any) => ({ current: v }) },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'es' } }) },
    'expo-router': { Stack: { Screen: 'StackScreen' }, useFocusEffect: () => {}, useLocalSearchParams: () => ({ id: 'f1' }), router: {} },
    '@/store/ProStore': { usePro: () => ({ pro: { cases: [] }, update: () => {}, staffName: () => '', logView: () => {}, loading: false, error: null }) },
    '@/store/useCaseload': { useCaseload: () => ({ rows: [row] }) },
    '@/lib/scores': scores, '@/lib/dates': { ...dk, isThisMonth: () => false, money: (n: number) => `$${n}`, fmtDay: () => '', fmtWhen: () => '', relTime: () => '' },
    '@/lib/shownFile': { fileShown: () => undefined }, '@/lib/serverClock': { serverNowMs: () => Date.now() },
    '@/components/care/signalText': { signalText: () => '' }, '@/theme': { colors: {}, radius: {}, space: () => 0 }, '@/types': { SCOPES: [] },
  });
  const ov = all(FamilyFile()).find((n) => typeof n.type === 'function' && n.type.name === 'Overview');
  const mood = all(all(ov.type(ov.props)).find((n) => n.key === 'mood')).find((n) => n.type === 'Text')?.props.children;
  assert.equal(mood, '4,5/5');
});

test('outcomes report: the median days line uses a Spanish decimal comma', () => {
  const report = { month: '2026-11', families: 2, newFamilies: 0, sosSessions: 0, engaged: 2, checkIns: 0, meetings: 0, sessions: { attended: 0, missed: 0, rate: null }, tasks: { done: 0, due: 0 }, tests: { total: 0, negative: 0 }, medianReplyHours: null, medianDaysSober: 12.5 };
  const SRC = 'app/pro/report.tsx';
  const { default: Report } = loadModule(SRC, { ...stubAll(SRC),
    react: { useEffect: () => {}, useMemo: (fn: any) => fn(), useState: (v: any) => [typeof v === 'function' ? v() : v, () => {}] },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o && 'days' in o ? `${k}|${o.days}` : k), i18n: { language: 'es' } }) },
    'react-native': { Platform: { OS: 'ios' }, Share: { share: async () => {} }, Text: 'Text', View: 'View' },
    '@/data/integrityCheck': { INTEGRITY_CHECK: [], INTEGRITY_CHECK_READY: false },
    '@/lib/dayKeys': { dayKey: () => '2026-11-02' },
    '@/lib/outcomes': { integrityWeek: () => null, outcomesReport: () => report, shiftMonth: (m: string) => m },
    '@/lib/serverClock': { serverNowMs: () => Date.now() },
    '@/store/ProStore': { usePro: () => ({ pro: { cases: [], org: { name: 'P' } } }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const lines = all(Report()).map((n) => n.props?.children).filter((c) => typeof c === 'string' && c.startsWith('report.line.sober'));
  assert.deepEqual(lines, ['report.line.sober|12,5']);
});
