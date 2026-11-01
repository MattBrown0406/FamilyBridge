import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as careMap from '../src/store/careMap';
import { loadModule } from './helpers/module';

// Round 43 follow-up to d980908: a drug test a professional logged keeps its practice (logged_by_org), and any active
// staff of that practice can correct or remove it while the family shares tests, also after the staff member who
// logged it was removed (logged_by_staff is then empty).
const dt = loadModule('src/lib/drugTests.ts', { '@/theme': { colors: {} } });
const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-11-01' }, '@/store/careMap': careMap });
const { pushProDiff } = loadModule('src/store/proSync.ts', { '@/store/careMap': careMap, '@/store/sync': { loadFamily: async () => ({}) } });

const base = { memberId: 'r', day: '2026-10-31', kind: 'urine', source: 'program', result: 'negative', substances: [], observed: true, createdAt: '2026-10-31T00:00:00Z' };
const colleague = { ...base, id: 't-colleague', loggedByStaffId: 'st-other', loggedByOrgId: 'org-a' };
const former = { ...base, id: 't-former', loggedByOrgId: 'org-a' };
const own = { ...base, id: 't-own', loggedByStaffId: 'st-me', loggedByOrgId: 'org-a' };
const otherPractice = { ...base, id: 't-b', loggedByStaffId: 'st-b', loggedByOrgId: 'org-b' };
const lab = { ...base, id: 't-lab', labId: 'lab1', loggedByOrgId: 'org-a' };
const family = { ...base, id: 't-fam', loggedByMemberId: 'mom' };

function recordingSb(log: any[]) {
  const q = (table: string, op: string, value?: any) => {
    const entry: any = { table, op, value, where: {} };
    log.push(entry);
    const chain: any = { eq: (c: string, v: any) => { entry.where[c] = v; return chain; }, select: () => chain, then: (r: any) => r({ error: null }) };
    return chain;
  };
  return { from: (t: string) => ({ insert: (v: any) => q(t, 'insert', v), update: (v: any) => q(t, 'update', v), delete: () => q(t, 'delete') }), rpc: async () => ({ error: null }) };
}

test('round 43: logged_by_org is read with a test', async () => {
  const row = { id: 't', family_id: 'f', member_id: 'r', day: '2026-10-31', kind: 'urine', source: 'program', result: 'negative', substances: [], observed: true, note: null, logged_by_member: null, logged_by_staff: null, logged_by_org: 'org-a', lab_id: null, report_url: null, created_at: '2026-10-31T00:00:00Z' };
  const tables: Record<string, any[]> = { families: [{ id: 'f', name: 'F' }], family_members: [], drug_tests: [row] };
  const db = {
    rpc: async () => ({ data: [], error: null }),
    from(t: string) {
      const rows = () => tables[t] ?? [];
      const q: any = {
        select: () => q, eq: () => q, in: () => q, order: () => q, limit: () => q, range: () => q, or: () => q, gt: () => q, gte: () => q, lt: () => q, neq: () => q, is: () => q,
        single: async () => ({ data: rows()[0] ?? null, error: null }), maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (ok: any, bad: any) => Promise.resolve({ data: rows(), error: null }).then(ok, bad),
      };
      return q;
    },
  } as any;
  const s = await sync.loadFamily(db, 'f', 'u1', { coach: [], chatBlockedCount: 0 });
  assert.equal(s.drugTests[0].loggedByOrgId, 'org-a');
  assert.equal(s.drugTests[0].loggedByStaffId, undefined);
});

test('round 43: a practice\'s staff correct or remove its tests, also a removed colleague\'s; never another practice\'s or a lab\'s', async () => {
  const tests = [colleague, former, own, otherPractice, lab, family];
  const caseOf = (drugTests: any[]) => ({ link: { id: 'l', familyId: 'f', guidance: '' }, family: { drugTests, chat: [] } });
  const st = (cases: any[]) => ({ meId: 'st-me', org: { id: 'org-a' }, tasks: [], messages: [], sessions: [], notes: [], cases });
  const log: any[] = [];
  const corrected = tests.map((x) => ({ ...x, result: 'dilute' }));
  const { errors } = await pushProDiff(recordingSb(log), st([caseOf(tests)]), st([caseOf(corrected)]));
  assert.deepEqual(errors, []);
  assert.deepEqual(log.filter((e) => e.op === 'update').map((e) => e.where.id).sort(), ['t-colleague', 't-former', 't-own']);
  assert.deepEqual(log.find((e) => e.where.id === 't-former').value, { result: 'dilute' });
  const removed: any[] = [];
  await pushProDiff(recordingSb(removed), st([caseOf(tests)]), st([caseOf([])]));
  assert.deepEqual(removed.filter((e) => e.op === 'delete').map((e) => e.where.id).sort(), ['t-colleague', 't-former', 't-own']);
  // What the screen offers follows the same rule.
  assert.deepEqual(tests.filter((x) => dt.practiceCanCorrect(x, 'org-a', 'st-me')).map((x) => x.id), ['t-colleague', 't-former', 't-own']);
});

test('round 43: a test whose professional was removed reads as this practice\'s former team member, or another practice\'s', () => {
  const staff = (id: string) => (id === 'st-me' ? 'Dr. Lee' : '');
  const member = () => undefined;
  assert.deepEqual(dt.testLogger(former, staff, member, 'org-a'), { by: 'formerStaff' });
  assert.deepEqual(dt.testLogger(former, staff, member, 'org-b'), { by: 'otherPro' });
  assert.deepEqual(dt.testLogger(own, staff, member, 'org-a'), { by: 'staff', name: 'Dr. Lee' });
});

test('round 43: the practice\'s tests view offers Correct and Remove on its tests and saves the corrected result', () => {
  const slots: any[] = [];
  let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { at++; },
  };
  const el = (type: any, props: any, key?: string) => ({ type, props, key });
  let state: any = { meId: 'st-me', org: { id: 'org-a' }, cases: [] };
  const row: any = { c: { link: { id: 'l', familyId: 'f', scopes: { tests: true } }, family: { members: [{ id: 'r', name: 'Sam', role: 'recovery' }], drugTests: [colleague, former, otherPractice, lab, family], labKits: [] } }, lovedOne: { id: 'r', name: 'Sam', role: 'recovery' } };
  state.cases = [row.c];
  const { ProTests } = loadModule('src/components/pro/ProTests.tsx', {
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'Fragment' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Switch: 'Switch', View: 'View' },
    '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { addDays: (d: Date) => d, dayKey: () => '2026-11-01', fmtDay: (d: string) => d },
    '@/lib/limits': { LIMITS: { testNote: 500 }, limitTyped: (_a: string, b: string) => b },
    '@/lib/drugTests': dt,
    '@/lib/scores': { recoveryMemberIds: () => ['r'] },
    '@/lib/id': { uid: () => 'new' },
    '@/store/ProStore': { usePro: () => ({ pro: state, update: (fn: any) => { state = fn(state); }, staffName: (id: string) => (id === 'st-other' ? 'Ana' : '') }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const render = () => { at = 0; return ProTests({ row: { ...row, c: state.cases[0] } }); };
  const all = (node: any, hit: (p: any) => boolean, acc: any[] = []): any[] => {
    if (!node || typeof node !== 'object') return acc;
    if (Array.isArray(node)) { node.forEach((n) => all(n, hit, acc)); return acc; }
    if (node.props && hit(node.props)) acc.push(node);
    all(node.props?.children, hit, acc);
    return acc;
  };
  const texts = (node: any): string[] => (typeof node === 'string' ? [node] : !node || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(texts) : texts(node.props?.children));
  const tree = render();
  const corrects = all(tree, (p) => p.title === 'correctTest');
  const removes = all(tree, (p) => p.title === 'removeTest');
  assert.equal(corrects.length, 2, 'the colleague\'s and the removed colleague\'s test');
  assert.equal(removes.length, 2);
  assert.ok(texts(tree).includes('common:formerStaff'), 'the removed colleague is named as a former team member');
  // Each card is keyed by its test: correct the removed colleague's test.
  const card = (id: string) => { const hits: any[] = []; const walk = (n: any) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) return n.forEach(walk); if (n.key === id) hits.push(n); walk(n.props?.children); }; walk(tree); return hits[0]; };
  assert.equal(all(card('t-b'), (p) => p.title === 'correctTest').length, 0, 'not another practice\'s test');
  assert.equal(all(card('t-lab'), (p) => p.title === 'correctTest').length, 0, 'not a lab result');
  all(card('t-former'), (p) => p.title === 'correctTest')[0].props.onPress();
  const sheet = all(render(), (p) => p.title === 'correctTestTitle')[0];
  assert.ok(sheet?.props.visible, 'the correction sheet is open');
  const resultChips = all(render(), (p) => p.options && p.options.includes('dilute'))[0];
  resultChips.props.onChange('dilute');
  all(render(), (p) => p.title === 'saveResult')[0].props.onPress();
  const changed = state.cases[0].family.drugTests.filter((x: any) => x.result === 'dilute');
  assert.equal(changed.length, 1);
  assert.equal(changed[0].loggedByOrgId, 'org-a');
  assert.equal(changed[0].loggedByStaffId, undefined, 'who logged it stays as it was');
  assert.equal(state.cases[0].family.drugTests.length, 5, 'corrected in place, nothing added');
});
