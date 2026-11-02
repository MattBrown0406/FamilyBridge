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
