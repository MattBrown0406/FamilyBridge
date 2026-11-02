// Today (the real screen, transpiled, with its helpers stubbed): which to-dos and cards it shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const SRC = 'app/(tabs)/index.tsx';
const dayKeys = loadModule('src/lib/dayKeys.ts', {});
const daysBetween = (a: Date, b: Date) => Math.round((dayKeys.parseDay(dayKeys.dayKey(b)).getTime() - dayKeys.parseDay(dayKeys.dayKey(a)).getTime()) / 864e5);
const together = loadModule('src/lib/together.ts', { '@/lib/dates': { ...dayKeys, daysBetween }, '@/lib/recoveryDays': { daysInRecovery: () => null } });
const el = (type: any, props: any, key?: any) => ({ type, props, key });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
const names = new Proxy({}, { get: (_o, k) => (k === '__esModule' ? false : String(k)) });

function mountToday(opts: { plus?: boolean; lesson?: string; state?: any; radar?: any; role?: string } = {}) {
  const me = { id: 'mom', name: 'Ann', role: opts.role ?? 'parent' };
  const state = {
    familyName: 'F', stage: 'active', programStartedAt: '2026-10-01T00:00:00Z', members: [me], naloxoneKits: [], asks: [], financeRequests: [], boundaries: [],
    appointments: [], medications: [], outreach: [], checkIns: [], wins: [], doseLogs: [], financeRules: { monthlyCap: 0 }, pendingMembers: [], insights: [], ...opts.state,
  };
  const deps: Record<string, any> = {};
  for (const m of readFileSync(SRC, 'utf8').matchAll(/from '([^']+)'/g)) deps[m[1]] = names;
  Object.assign(deps, {
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'expo-router': { router: { push: () => {} } },
    'react-native': { Image: 'Image', Pressable: 'Pressable', StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' },
    'react-i18next': { useTranslation: (ns?: string) => ({ t: (k: string, o?: any) => `${ns}:${k}${o && 'count' in o ? `#${o.count}` : ''}` }) },
    '@/components/PlusUpsell': { usePlus: () => opts.plus ?? false },
    '@/lib/dates': { ...dayKeys, fmtDay: () => '', fmtWhen: () => '', money: (n: number) => `$${n}`, relTime: () => '' },
    '@/lib/labels': { apptName: () => '' }, '@/lib/handoffs': { familyPendingHandoffs: () => [] }, '@/lib/recoveryDays': { daysInRecovery: () => null },
    '@/lib/scores': { beforeMedStart: () => false, canManageFamily: () => false, isApprover: () => false, milestone: () => ({ next: 30, prev: 0 }), moneyThisMonth: () => 0, pct: () => '', recoveryMember: () => ({ id: 'sam', name: 'Sam', role: 'recovery' }), unityScore: () => ({ score: null, parts: [] }), visibleMeds: () => [] },
    '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Sam', helper: me.role !== 'recovery', current: null, demo: false, round: null }) },
    '@/lib/together': { ...together, carryingALot: () => false, currentPact: () => null, doneBy: () => [], helpRequest: () => undefined, myResponse: () => true, lessonOfWeek: () => ('lesson' in opts ? opts.lesson : together.LESSONS.active[0]) },
    '@/lib/safety': { kitStatus: () => 'ok', lowerTolerance: () => null, onDuty: () => undefined, radar: () => opts.radar ?? { level: 'calm', signs: [], reasons: [] } },
    '@/lib/todayReminders': { remindsApptCheckIn: () => false, remindsDoses: () => false, remindsKit: () => false },
    '@/lib/useNow': { useNow: () => Date.now() },
    '@/store/FamilyStore': { useFamily: () => ({ state, me, member: () => undefined, mode: 'synced' }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0, textColor: () => '' },
  });
  const { default: Today } = loadModule(SRC, deps);
  const nodes = all(Today());
  const todos = nodes.filter((n) => n.type === 'Pressable' && n.key).map((n) => String(n.key));
  const texts = (root: any = nodes) => all(root).map((n) => n.props?.children).filter((c) => typeof c === 'string');
  const inner = (name: string) => { const n = nodes.find((x) => typeof x.type === 'function' && x.type.name === name); return n ? all(n.type(n.props)) : null; };
  return { todos, texts, nodes, inner };
}

test("Today: this week's lesson only when the family can open it", () => {
  const [, , , fourth] = together.LESSONS.active;
  assert.ok(mountToday({ lesson: together.LESSONS.active[0] }).todos.includes('lesson'), 'a free lesson shows for a free family');
  assert.ok(!mountToday({ lesson: fourth }).todos.includes('lesson'), 'a Plus lesson does not show for a free family');
  assert.ok(mountToday({ lesson: fourth, plus: true }).todos.includes('lesson'), 'a Plus family gets every lesson');
});

const reading = { id: 'i1', createdAt: '2026-11-01T00:00:00Z', data: { headline: 'Window opening', safety: '', window: { state: 'opening' }, coaching: [{ memberId: 'mom', nextLine: 'Say it kindly' }], messengers: [{ memberId: 'mom' }] } };

test('Today: Family Insights turned off shows no old reading', () => {
  const on = mountToday({ state: { insightsEnabled: true, insights: [reading] } });
  assert.ok(on.texts(on.inner('InsightsCard')).includes('Window opening'), 'the latest reading while on');
  assert.equal(on.nodes.find((n) => n.type === 'ConsultOffer').props.window, 'opening');
  const off = mountToday({ state: { insightsEnabled: false, insights: [reading] } });
  const card = off.texts(off.inner('InsightsCard'));
  assert.ok(!card.includes('Window opening') && !card.includes('Say it kindly'), `no old headline or line: ${card}`);
  assert.ok(card.includes('insights:today.empty'));
  assert.equal(off.nodes.find((n) => n.type === 'ConsultOffer').props.window, undefined, 'no insights-window offer from an old reading');
});

test('Today: a huddle with no warning signs says other signals are up, not "0 warning signs"', () => {
  const none = mountToday({ radar: { level: 'huddle', signs: [], reasons: [{ key: 'craving', recent: 8 }, { key: 'missedAppointments', count: 2 }] } });
  assert.ok(none.texts().includes('safety:today.huddleSubOther'));
  assert.ok(!none.texts().some((s) => s.startsWith('safety:today.huddleSub#')));
  const some = mountToday({ radar: { level: 'huddle', signs: [{ sign: 'a' }, { sign: 'b' }, { sign: 'c' }], reasons: [] } });
  assert.ok(some.texts().includes('safety:today.huddleSub#3'));
  for (const l of ['en', 'es']) assert.ok(JSON.parse(readFileSync(`src/locales/${l}/safety.json`, 'utf8')).today.huddleSubOther, l);
});

test('Today: no lesson worked out (a start on a later day) adds no lesson to-do', () => {
  assert.ok(!mountToday({ lesson: undefined }).todos.includes('lesson'));
  assert.ok(!mountToday({ lesson: undefined, plus: true }).todos.includes('lesson'));
});
