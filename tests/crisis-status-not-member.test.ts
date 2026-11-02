// Round 85: crisis_line_status answers null (no error) to someone who isn't a member of the family, e.g. removed on
// another phone while the app is open. The SOS card read that as "crisis messaging isn't available yet".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, tick } from './helpers/module';

const careWith = (rpc: (fn: string, args: any) => Promise<any>, polls: { n: number }) =>
  loadModule('src/store/useCare.ts', {
    react: { useCallback: (f: any) => f },
    '@/i18n': { __esModule: true, default: { t: (s: string) => s } },
    '@/lib/errors': { friendlyError: (m: string) => `friendly:${m}` },
    '@/lib/id': { uid: () => 'id' },
    '@/lib/scores': { canManageFamily: () => true },
    '@/lib/supabase': { supabase: { rpc } },
    '@/store/careMap': { DEFAULT_SCOPES: {}, isLinkLive: () => true, messageTo: () => null, serverNowMs: () => Date.now() },
    '@/lib/purchases': { buyCrisisSession: async () => false, getCrisisPackage: async () => null },
    '@/store/FamilyStore': { useFamily: () => ({ state: { members: [], familyId: 'fam' }, me: { id: 'm1' }, mode: 'synced', update: () => {}, refresh: async () => {}, poll: async () => { polls.n++; } }) },
  }).useCare();

test('round 85: a null crisis_line_status answer is "not in this family" and reads the family again', async () => {
  const polls = { n: 0 };
  const st = await careWith(async () => ({ data: null, error: null }), polls).crisisStatus();
  assert.equal(st.error, 'not-in-family');
  assert.equal(st.configured, false);
  await tick();
  assert.equal(polls.n, 1, 'the family is read again');
});

test('round 85: an unconfigured crisis line reads as before (no error, no extra read)', async () => {
  const polls = { n: 0 };
  const st = await careWith(async () => ({ data: { configured: false, requires_plus: false, premium: true, included_remaining: 1, credits: 0 }, error: null }), polls).crisisStatus();
  assert.deepEqual(st, { configured: false, requiresPlus: false, premium: true, includedRemaining: 1, credits: 0, cycleEndsAt: undefined, live: false });
  await tick();
  assert.equal(polls.n, 0);
  // A failed lookup still throws (callers retry or show an error).
  await assert.rejects(careWith(async () => ({ data: null, error: { message: 'Failed to fetch' } }), polls).crisisStatus());
});

test('round 85: live is passed through from crisis_line_status, and false from a server without it', async () => {
  const polls = { n: 0 };
  const row = { configured: true, requires_plus: false, premium: true, included_remaining: 0, credits: 0 };
  assert.equal((await careWith(async () => ({ data: { ...row, live: true }, error: null }), polls).crisisStatus()).live, true);
  assert.equal((await careWith(async () => ({ data: { ...row, live: false }, error: null }), polls).crisisStatus()).live, false);
  assert.equal((await careWith(async () => ({ data: row, error: null }), polls).crisisStatus()).live, false);
});
