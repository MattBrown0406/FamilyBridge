// A drug test a family member logged, whose logger has left (no account) or whose member row was deleted, can be
// removed by a family approver (59f) and reads "Former family member", not "From the program".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const lib = loadModule('src/lib/drugTests.ts', { '@/theme': { colors: {} } });
const base = { memberId: 'sam', day: '2026-10-30', kind: 'urine', source: 'home', result: 'negative', substances: [], observed: true, createdAt: '2026-10-30T10:00:00Z' };
const members = [
  { id: 'ann', name: 'Ann', role: 'parent', userId: 'u1' },
  { id: 'sam', name: 'Sam', role: 'recovery', userId: 'u2' },
  { id: 'kim', name: 'Kim', role: 'sibling', left: true },
  { id: 'lee', name: 'Lee', role: 'sibling', left: true, userId: 'u9' },
  { id: 'bo', name: 'Bo', role: 'sibling', userId: 'u3' },
];

test('familyLoggerGone: left with no account, or no logger (deleted) when synced; never a lab, staff or practice row', () => {
  const gone = (x: any, demo = false) => lib.familyLoggerGone({ id: 't', ...base, ...x }, members, demo);
  assert.equal(gone({ loggedByMemberId: 'kim' }), true, 'left, no account');
  assert.equal(gone({}), true, 'member row deleted');
  assert.equal(gone({}, true), false, "the demo's program screens");
  assert.equal(gone({ loggedByMemberId: 'lee' }), false, 'left but still has an account');
  assert.equal(gone({ loggedByMemberId: 'bo' }), false, 'still here');
  assert.equal(gone({ loggedByMemberId: 'nobody' }), false, 'unknown row');
  assert.equal(gone({ labId: 'lab1' }), false);
  assert.equal(gone({ loggedByStaffId: 's1' }), false);
  assert.equal(gone({ loggedByOrgId: 'o1' }), false);
});

function screen(me: any, tests: any[], mode = 'synced') {
  const SRC = 'app/tools/drug-tests.tsx';
  const el = (type: any, props: any, key?: any) => ({ type, props, key });
  const names = new Proxy({}, { get: (_o, k) => (k === '__esModule' ? false : String(k)) });
  const deps: Record<string, any> = {};
  for (const m of readFileSync(SRC, 'utf8').matchAll(/from '([^']+)'/g)) deps[m[1]] = names;
  const scores = loadModule('src/lib/scores.ts', { './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}), '@/lib/dates': loadModule('src/lib/dayKeys.ts', {}), './milestone': loadModule('src/lib/milestone.ts', {}) });
  Object.assign(deps, {
    react: { useRef: (v: any) => ({ current: v }), useState: (v: any) => [typeof v === 'function' ? v() : v, () => {}] },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'expo-router': { Stack: { Screen: 'S' }, router: {} },
    '@/components/AiConsent': { useAiConsent: () => ({}) }, '@/components/PlusUpsell': { PlusUpsell: 'PU', usePlus: () => true },
    '@/lib/dates': { ...loadModule('src/lib/dayKeys.ts', {}), fmtDay: (d: string) => d, relTime: () => '' },
    '@/lib/scores': scores, '@/lib/drugTests': lib, '@/lib/limits': { LIMITS: {}, limitTyped: (_a: string, b: string) => b },
    '@/lib/supabase': { supabase: null }, '@/lib/aftercare': { labDay: () => '' },
    '@/store/FamilyStore': { useFamily: () => ({ state: { members, drugTests: tests, labKits: [], stage: 'recovery' }, me, member: (id: string) => members.find((m) => m.id === id), update: () => {}, mode, refresh: async () => {} }) },
    '@/theme': { colors: {}, space: () => 0 },
    '@/components/ui': new Proxy({ isPickable: () => true }, { get: (o: any, k) => (k in o ? o[k] : String(k)) }),
  });
  const { default: DrugTests } = loadModule(SRC, deps);
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const nodes = all(DrugTests());
  const card = (id: string) => all(nodes.find((n) => n.type === 'Card' && n.key === id));
  return {
    stat: (key: string) => nodes.find((n) => n.type === 'Stat' && n.props.label === key).props.value,
    canDelete: (id: string) => card(id).some((n) => n.type === 'ConfirmButton' && n.props.title === 'common:actions.delete'),
    shows: (id: string, s: string) => card(id).some((n) => n.props?.children === s),
    shield: (id: string) => card(id).some((n) => n.type === 'Pill' && n.props.icon === 'shield-checkmark'),
  };
}

test('an approver sees Delete on a gone logger\'s test, labelled Former family member; others and real rows unchanged', () => {
  const tests = [
    { id: 'left', ...base, loggedByMemberId: 'kim' },
    { id: 'deleted', ...base },
    { id: 'pro', ...base, loggedByOrgId: 'o1' },
    { id: 'lab', ...base, labId: 'lab1' },
    { id: 'bos', ...base, loggedByMemberId: 'bo' },
  ];
  const ann = screen(members[0], tests);
  assert.equal(ann.canDelete('left'), true);
  assert.equal(ann.canDelete('deleted'), true);
  assert.equal(ann.shows('left', 'common:formerMember'), true);
  assert.equal(ann.shows('deleted', 'common:formerMember'), true);
  for (const id of ['pro', 'lab', 'bos']) assert.equal(ann.canDelete(id), false, id);
  // Not an approver (a sibling, with a parent account in the family): no Delete.
  const bo = screen(members[4], tests);
  assert.equal(bo.canDelete('left'), false);
  assert.equal(bo.canDelete('bos'), true, 'their own, as before');
  // The demo's program screen (no logger) stays "From the program", with no Delete.
  const demo = screen(members[0], [{ id: 'prog', ...base, source: 'program' }], 'demo');
  assert.equal(demo.shows('prog', 'by.program'), true);
  assert.equal(demo.canDelete('prog'), false);
});

// Round 65: a lab result whose lab partner was deleted (lab_id cleared, external_ref kept) is still a lab result.
test('a lab result whose lab partner was deleted is not a gone logger: no Delete, labelled as lab-verified', () => {
  const orphan = { id: 'orphan', ...base, externalRef: 'LAB-123' };
  assert.equal(lib.familyLoggerGone(orphan, members), false);
  assert.deepEqual(lib.testLogger(orphan, () => undefined, () => undefined), { by: 'lab' });
  const ann = screen(members[0], [orphan]);
  assert.equal(ann.canDelete('orphan'), false);
  assert.equal(ann.shows('orphan', 'by.lab'), true);
  // The family's read carries external_ref into the test (and never writes it).
  const { execFileSync } = require('node:child_process');
  const sync = process.env.AUDIT_BASELINE ? execFileSync('git', ['show', `${process.env.AUDIT_BASELINE}:src/store/sync.ts`], { encoding: 'utf8' }) : readFileSync('src/store/sync.ts', 'utf8');
  const spec = sync.slice(sync.indexOf("table: 'drug_tests'"), sync.indexOf('const letters'));
  assert.match(spec, /externalRef: opt\(r\.external_ref\)/);
  assert.doesNotMatch(spec.slice(0, spec.indexOf('fromRow')), /external_ref/);
});

// Round 66: the lab shield stays on such a result, in the family's view and the practice's.
test('a lab result whose lab partner was deleted keeps the lab shield (family and practice views)', () => {
  const orphan = { id: 'orphan', ...base, externalRef: 'LAB-123' };
  const own = { id: 'own', ...base, loggedByMemberId: 'bo' };
  const ann = screen(members[0], [orphan, own]);
  assert.equal(ann.shield('orphan'), true);
  assert.equal(ann.shield('own'), false);
  const el = (type: any, props: any, key?: string) => ({ type, props, key });
  const { ProTests } = loadModule('src/components/pro/ProTests.tsx', {
    react: { useState: (v: any) => [typeof v === 'function' ? v() : v, () => {}], useRef: (v: any) => ({ current: v }), useEffect: () => {} },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Switch: 'Switch', View: 'View' }, '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { addDays: (d: Date) => d, dayKey: () => '2026-11-02', fmtDay: (d: string) => d },
    '@/lib/limits': { LIMITS: { testNote: 500 }, limitTyped: (_a: string, b: string) => b }, '@/lib/drugTests': lib,
    '@/lib/scores': { recoveryMemberIds: () => ['kim'] }, '@/lib/id': { uid: () => 'new' },
    '@/store/ProStore': { usePro: () => ({ pro: { meId: 's', org: { id: 'o1' }, cases: [] }, update: () => {}, staffName: () => '' }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const tree = all(ProTests({ row: { c: { link: { id: 'l', familyId: 'f', scopes: { tests: true } }, family: { members, drugTests: [orphan, own], labKits: [] } }, lovedOne: members[0] } }));
  const shield = (id: string) => all(tree.find((n) => n.type === 'Card' && n.key === id)).some((n) => n.type === 'Pill' && n.props.icon === 'shield-checkmark');
  assert.equal(shield('orphan'), true);
  assert.equal(shield('own'), false);
});

test('test statistics include exactly 30 local dates and keep future records out of the streak', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 2, 12) });
  const view = screen(members[0], ['2026-10-03', '2026-10-04', '2026-11-02', '2026-11-03'].map((day) => ({
    ...base, id: day, day, result: day === '2026-11-03' ? 'positive' : 'negative',
  })));
  assert.equal(view.stat('stats.month'), '2');
  assert.equal(view.stat('stats.streak'), '3');
  assert.equal(view.stat('stats.last'), '2026-11-02');
});
