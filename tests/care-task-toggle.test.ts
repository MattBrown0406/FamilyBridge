// Who can tick a practice's task off matches the server's can_act_for: a task for a member with no account (synced),
// or for someone who has left (anyone), no longer stays overdue with nobody able to close it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

const members = [
  { id: 'mom', name: 'Ann', role: 'parent', userId: 'u1' },
  { id: 'dad', name: 'Bo', role: 'parent', userId: 'u2' },
  { id: 'gran', name: 'Cy', role: 'grandparent' },
  { id: 'sam', name: 'Sam', role: 'recovery', userId: 'u3', left: true },
];
const careFor = (mode: string, list: any[] = members) =>
  loadModule('src/store/useCare.ts', {
    react: { useCallback: (f: any) => f },
    '@/i18n': { __esModule: true, default: { t: (s: string) => s } },
    '@/lib/errors': { friendlyError: (m: string) => m },
    '@/lib/id': { uid: () => 'id' },
    '@/lib/scores': { canManageFamily: () => true },
    '@/lib/supabase': { supabase: null },
    '@/store/careMap': { DEFAULT_SCOPES: {}, isLinkLive: () => true, messageTo: () => null, serverNowMs: () => Date.now() },
    '@/lib/purchases': { buyCrisisSession: async () => false, getCrisisPackage: async () => null },
    '@/store/FamilyStore': { useFamily: () => ({ state: { members: list }, me: list[0], mode, update: () => {}, refresh: async () => {}, poll: async () => {} }) },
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

test('round 62: a done task for someone who has left can\'t be reopened (synced and demo); an open one can still be ticked', () => {
  const done = { ...task('sam'), doneAt: '2026-08-30T10:00:00.000Z', doneByMemberId: 'sam' };
  for (const [mode, list] of [['synced', members], ['demo', members.map(({ userId, ...m }) => m)]] as const) {
    const c = careFor(mode, list as any[]);
    assert.equal(c.canToggleTask(done), false, `${mode}: stays done`);
    assert.equal(c.canToggleTask(task('sam')), true, `${mode}: open one can be ticked`);
    assert.equal(c.canToggleTask({ ...task('gone'), doneAt: done.doneAt }), false, `${mode}: assignee row missing, done`);
  }
  // Your own done task, and a whole-family one, can still be reopened.
  const c = careFor('synced');
  assert.equal(c.canToggleTask({ ...task('mom'), doneAt: '2026-08-30T10:00:00.000Z' }), true);
  assert.equal(c.canToggleTask({ ...task(), doneAt: '2026-08-30T10:00:00.000Z' }), true);
});
