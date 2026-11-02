// Who can tick a practice's task off matches the server's can_act_for: a task for a member with no account (synced),
// or for someone who has left (anyone), no longer stays overdue with nobody able to close it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';
import * as careMap from '../src/store/careMap';

const members = [
  { id: 'mom', name: 'Ann', role: 'parent', userId: 'u1' },
  { id: 'dad', name: 'Bo', role: 'parent', userId: 'u2' },
  { id: 'gran', name: 'Cy', role: 'grandparent' },
  { id: 'sam', name: 'Sam', role: 'recovery', userId: 'u3', left: true },
];
const careFor = (mode: string, list: any[] = members, update: (fn: any) => void = () => {}) =>
  loadModule('src/store/useCare.ts', {
    react: { useCallback: (f: any) => f },
    '@/i18n': { __esModule: true, default: { t: (s: string) => s } },
    '@/lib/errors': { friendlyError: (m: string) => m },
    '@/lib/id': { uid: () => 'id' },
    '@/lib/scores': { canManageFamily: () => true },
    '@/lib/supabase': { supabase: null },
    '@/store/careMap': { DEFAULT_SCOPES: {}, isLinkLive: () => true, messageTo: () => null, serverNowMs: () => Date.now() },
    '@/lib/purchases': { buyCrisisSession: async () => false, getCrisisPackage: async () => null },
    '@/store/FamilyStore': { useFamily: () => ({ state: { members: list }, me: list[0], mode, update, refresh: async () => {}, poll: async () => {} }) },
  }).useCare();
const task = (assignedMemberId?: string) => ({ id: 't', familyId: 'f', orgId: 'o', title: 'x', assignedMemberId, dueDay: '2026-01-01' }) as any;

test('synced: your own, whole-family, a no-account member\'s and a left member\'s tasks can be ticked; another account holder\'s cannot', () => {
  const c = careFor('synced');
  assert.equal(c.canToggleTask(task()), true);
  assert.equal(c.canToggleTask(task('mom')), true);
  assert.equal(c.canToggleTask(task('gran')), true, 'no account: the family acts for them');
  assert.equal(c.canToggleTask(task('sam')), true, 'left: a whole-family task now');
  assert.equal(c.canToggleTask(task('dad')), false, 'has their own account');
});

test('a no-account member who has left: anyone can tick it', () => {
  const c = careFor('synced', [...members, { id: 'kid', name: 'Di', role: 'sibling', left: true }]);
  assert.equal(c.canToggleTask(task('kid')), true);
});

test('offline demo: only your own (nobody has an account there), but a left member\'s task is the family\'s', () => {
  const demo = members.map(({ userId, ...m }) => m);
  const c = careFor('demo', demo);
  assert.equal(c.canToggleTask(task('mom')), true);
  assert.equal(c.canToggleTask(task('gran')), false);
  assert.equal(c.canToggleTask(task('sam')), true);
});

test('round 63: a done task for someone who has left can be reopened, and reopens as a whole-family task (synced and demo)', async () => {
  const done = { ...task('sam'), doneAt: '2026-08-30T10:00:00.000Z', doneByMemberId: 'sam' };
  const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/store/careMap': careMap });
  for (const [mode, list] of [['synced', members], ['demo', members.map(({ userId, ...m }) => m)]] as const) {
    const c = careFor(mode, list as any[]);
    assert.equal(c.canToggleTask(done), true, `${mode}: can be reopened`);
    assert.equal(c.canToggleTask(task('sam')), true, `${mode}: open one can be ticked`);
    assert.equal(c.canToggleTask({ ...task('gone'), doneAt: done.doneAt }), true, `${mode}: assignee row missing`);
    let state: any = { members: list, care: { links: [], orgs: [], staff: [], tasks: [done, { ...done, id: 'mine', assignedMemberId: 'mom', doneByMemberId: 'mom' }], messages: [], sessions: [], access: [] } };
    const live = careFor(mode, list as any[], (fn: any) => { state = fn(state); });
    const before = state;
    live.toggleTask(done);
    const reopened = state.care.tasks[0];
    assert.equal(reopened.doneAt, undefined, `${mode}: reopened`);
    assert.equal(reopened.assignedMemberId, undefined, `${mode}: now the whole family's`);
    live.toggleTask(state.care.tasks[1]);
    assert.equal(state.care.tasks[1].assignedMemberId, 'mom', `${mode}: a current member's task keeps its assignee`);
    if (mode === 'synced') {
      // The save sends only done_at: the server clears the assignee itself, and refuses one sent by the family.
      const sent: any[] = [];
      const q: any = { update: (row: any) => { sent.push(row); return q; }, eq: () => q, select: async () => ({ error: null, data: [{ id: 't' }] }), then: (r: any) => r({ error: null }) };
      const base: any = {
        stage: 'active', alignment: [], asks: [], pacts: [], signatures: [], scripts: [], treatmentPlans: [], trustSteps: [], progress: [], familyMeetings: [],
        moments: [], outreach: [], observations: [], naloxoneKits: [], training: [], outreachRotation: {}, radarShared: false, riskDates: [],
        version: 1, familyName: 'F', currentMemberId: 'mom', financeRules: { monthlyCap: 0, noCash: true, requireReceipt: true, approvalsNeeded: 1 },
        financeRequests: [], meetingGoals: {}, meetings: [], appointments: [], medications: [], doseLogs: [], chat: [], chatBlockedCount: 0, boundaries: [],
        goals: [], relapsePlan: { warningSigns: [], steps: [], whatWeWillNotDo: [] }, agenda: [], wins: [], checkIns: [], careTeam: [], drugTests: [],
        letters: [], conversations: [], coach: [], familyId: 'f',
      };
      await sync.pushDiff({ from: () => q, rpc: async () => ({ error: null }) } as any, { ...base, ...before }, { ...base, ...state });
      assert.deepEqual(sent, [{ done_at: null }, { done_at: null }]);
    }
  }
  // Only another current member with their own account keeps it to themselves.
  assert.equal(careFor('synced').canToggleTask({ ...task('dad'), doneAt: done.doneAt }), false);
  assert.equal(careFor('synced').canToggleTask(task('dad')), false);
});
