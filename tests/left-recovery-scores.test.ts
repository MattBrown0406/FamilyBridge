// A person in recovery who has left the family isn't scored on the family file or in the brief: meetings and
// medication show '—' on the tiles and are left out of the brief (the name and days still come from them).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const dk = loadModule('src/lib/dayKeys.ts', {});
const rr = loadModule('src/lib/recoveryRows.ts', {});
const scores = loadModule('src/lib/scores.ts', { './recoveryRows': rr, '@/lib/dates': { ...dk, isThisMonth: () => false, isThisWeek: () => true }, './milestone': loadModule('src/lib/milestone.ts', {}) });
const brief = loadModule('src/lib/brief.ts', { '@/components/care/signalText': { signalText: (_t: any, x: any) => x.key }, '@/lib/scores': scores });
const NOW = new Date();

function family(left: boolean) {
  const sam = { id: 'sam', name: 'Sam', role: 'recovery', ...(left ? { left: true } : {}) };
  const mom = { id: 'mom', name: 'Ann', role: 'parent', userId: 'u1' };
  const med = { id: 'm', memberId: 'sam', name: 'Bup', dose: '', purpose: '', times: ['08:00'], shareWithFamily: true, startDay: dk.dayKey(dk.addDays(NOW, -40)), startedAt: dk.addDays(NOW, -40).toISOString() };
  const f: any = { familyName: 'F', members: [sam, mom], medications: [med], doseLogs: [], checkIns: [], appointments: [], meetings: [], financeRequests: [], boundaries: [], wins: [], chat: [], drugTests: [], meetingGoals: { sam: 4 }, insights: [], financeRules: { monthlyCap: 0 } };
  const row: any = { messages: [], c: { family: f, link: { familyId: 'f1', id: 'l1', scopes: { meds: true, meetings: true, appointments: false, plan: false, checkins: false, money: false } } }, lovedOne: sam, status: 'green', daysSober: 12, signals: [], tasks: [], overdue: 0 };
  return row;
}

test('brief: no meetings or medication line for a person in recovery who left; the days line stays', () => {
  const t = (k: string) => k;
  const gone = brief.buildBrief(family(true), t);
  assert.doesNotMatch(gone, /pro:metrics\.meds/);
  assert.doesNotMatch(gone, /pro:metrics\.meetings/);
  assert.match(gone, /pro:brief\.days/);
  const here = brief.buildBrief(family(false), t);
  assert.match(here, /pro:metrics\.meds/);
  assert.match(here, /pro:metrics\.meetings: 0\/4/);
});

function overviewTiles(row: any) {
  const SRC = 'app/pro/family/[id].tsx';
  const el = (type: any, props: any, key?: any) => ({ type, props, key });
  const names = new Proxy({}, { get: (_o, k) => (k === '__esModule' ? false : String(k)) });
  const deps: Record<string, any> = {};
  for (const m of readFileSync(SRC, 'utf8').matchAll(/from '([^']+)'/g)) deps[m[1]] = names;
  Object.assign(deps, {
    '@/lib/featureSwitches': { useFeature: () => false },
    '@/lib/tabDrafts': { useTabDrafts: () => ({ draft: () => ['', () => {}], dirty: false }) },
    '@/components/unsavedChanges': { useUnsavedGuard: () => {} },
    react: { useCallback: (f: any) => f, useEffect: () => {}, useMemo: (f: any) => f(), useRef: (current: any) => ({ current }), useState: (v: any) => [typeof v === 'function' ? v() : v, () => {}] },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'expo-router': { Stack: { Screen: 'StackScreen' }, useFocusEffect: () => {}, useLocalSearchParams: () => ({ id: 'f1' }), router: {} },
    '@/store/ProStore': { usePro: () => ({ pro: { cases: [] }, update: () => {}, staffName: () => '', logView: () => {}, loading: false, error: null }) },
    '@/store/useCaseload': { useCaseload: () => ({ rows: [row] }) }, '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro' }) },
    '@/lib/scores': scores, '@/lib/dates': { ...dk, isThisMonth: () => false, money: (n: number) => `$${n}`, fmtDay: () => '', fmtWhen: () => '', relTime: () => '' },
    '@/lib/messageAudience': { replyAudience: () => ({ auto: 'everyone', options: [] }) },
    '@/lib/accessLog': { viewLogAction: () => null }, '@/lib/shownFile': { fileShown: () => undefined }, '@/lib/serverClock': { serverNowMs: () => Date.now() },
    '@/components/care/signalText': { signalText: () => '' }, '@/theme': { colors: {}, radius: {}, space: () => 0 }, '@/types': { SCOPES: [] },
    '@/lib/chatRelease': { everyoneReleased: () => true, orgPaid: () => true },
  });
  const { default: FamilyFile } = loadModule(SRC, deps);
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const ov = all(FamilyFile()).find((n) => typeof n.type === 'function' && n.type.name === 'Overview');
  assert.ok(ov, 'the overview is shown');
  const nodes = all(ov.type(ov.props));
  const tile = (key: string) => {
    const box = nodes.find((n) => n.key === key);
    return all(box).find((n) => n.type === 'Text')?.props.children;
  };
  return { meds: tile('meds'), meetings: tile('meetings') };
}

test("family file: a person in recovery who left shows '—' for meetings and medication", () => {
  assert.deepEqual(overviewTiles(family(true)), { meds: '—', meetings: '—' });
  const here = overviewTiles(family(false));
  assert.equal(here.meetings, '0/4');
  assert.notEqual(here.meds, '—');
});
