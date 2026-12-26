import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';
import { todayReminders } from './helpers/todayReminders';
import * as serverClock from '../src/lib/serverClock';

const i18n = { t: (k: string) => k, language: 'es' };
const errors = loadModule('src/lib/errors.ts', { '@/i18n': { __esModule: true, default: i18n } });

/** The coach client with a stubbed fetch: each call answers with `answer()` (a Response, or a throw for no answer). */
const coachWith = (answer: () => Promise<Response>) =>
  loadModule(
    'src/lib/coach.ts',
    {
      '@/i18n': { __esModule: true, default: i18n },
      '@/lib/errors': errors,
      '@/lib/supabase': { supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) } } },
    },
    { process: { env: { EXPO_PUBLIC_SUPABASE_URL: 'https://example.test', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon' } }, fetch: () => answer() },
  );
const reply = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const failureOf = async (coach: any) => {
  const history = [{ id: '1', from: 'me', text: 'hola', at: '' }];
  const e = await coach.askCoach(history, '').then(() => null, (err: unknown) => err);
  assert.ok(e instanceof coach.CoachError, 'a coach failure is a CoachError');
  return { e, text: coach.coachFailureText(e) };
};

test('round 8: a failed coach question shows translated text, never the server sentence or a raw network error', async () => {
  // Offline: fetch throws, the person sees the network text (status 0), not "Network request failed".
  const offline = await failureOf(coachWith(async () => { throw new TypeError('Network request failed'); }));
  assert.equal(offline.e.status, 0);
  assert.equal(offline.text, 'auth:errors.network');
  // The server's English limit / busy / unavailable sentences.
  assert.equal((await failureOf(coachWith(reply(429, { error: "You've reached today's coach limit. It resets tomorrow." })))).text, 'common:errors.aiLimit');
  assert.equal((await failureOf(coachWith(reply(429, { error: 'The coach is busy. Try again in a minute.' })))).text, 'common:errors.aiBusy');
  assert.equal((await failureOf(coachWith(reply(503, { error: 'The coach is busy. Try again in a minute.' })))).text, 'common:errors.aiNotReady');
  assert.equal((await failureOf(coachWith(reply(502, { error: 'The coach is unavailable right now.' })))).text, 'common:errors.aiUnavailable');
  assert.equal((await failureOf(coachWith(reply(500, { error: 'Something went wrong.' })))).text, 'common:errors.aiUnavailable');
  assert.equal((await failureOf(coachWith(reply(403, { error: 'ai_consent_required' })))).text, 'common:errors.aiConsent');
  assert.equal((await failureOf(coachWith(reply(401, { error: 'Please sign in to use the coach.' })))).text, 'auth:errors.signInFirst');
  // A 200 without a reply is a failed answer too.
  assert.equal((await failureOf(coachWith(reply(200, {})))).text, 'common:errors.aiUnavailable');
  // A non-JSON error page.
  assert.equal((await failureOf(coachWith(async () => new Response('<html>Bad gateway</html>', { status: 502 })))).text, 'common:errors.aiUnavailable');
});

test('round 8: the coach free limit still carries its code, reason and server sentence for the upgrade card', async () => {
  const sentence = 'Usaste tus preguntas gratis de hoy.';
  const { e, text } = await failureOf(coachWith(reply(403, { error: sentence, code: 'plus_required', reason: 'free_limit' })));
  assert.equal(e.code, 'plus_required');
  assert.equal(e.reason, 'free_limit');
  assert.equal(e.message, sentence);
  assert.equal(text, sentence);
  const plus = await failureOf(coachWith(reply(403, { error: 'AI features are part of Family Plus.', code: 'plus_required' })));
  assert.equal(plus.e.code, 'plus_required');
  assert.equal(plus.e.reason, undefined);
});

const handoffs = loadModule('src/lib/handoffs.ts', { '@/i18n': { __esModule: true, default: i18n }, '@/lib/errors': errors, '@/lib/serverClock': serverClock });

test('round 8: practice handoff errors are friendly text, never raw server or Postgres text', () => {
  assert.equal(handoffs.handoffError(new Error('TypeError: Failed to fetch')), 'auth:errors.network');
  assert.equal(handoffs.handoffError(new Error('permission denied for table family_links')), 'auth:errors.generic');
  assert.equal(handoffs.handoffError(new Error('invalid connect code')), 'pro:journey.codeNotFound');
  assert.equal(handoffs.handoffError(new Error('a handoff to that practice is already pending')), 'pro:journey.alreadyPending');
  // cancel_handoff throws the PostgrestError itself, which is not an Error.
  assert.equal(handoffs.handoffError({ message: 'permission denied for table care_handoffs', code: '42501' }), 'auth:errors.generic');
  assert.equal(handoffs.handoffError('boom'), 'auth:errors.generic');
});

test('round 8: a practice-code lookup that failed (offline) shows that error, not "no practice matches"', () => {
  const offline = handoffs.previewOutcome(null, { message: 'TypeError: Failed to fetch' }, 'me');
  assert.deepEqual({ ...offline }, { target: null, err: 'auth:errors.network' });
  assert.deepEqual({ ...handoffs.previewOutcome([], null, 'me') }, { target: null, err: 'pro:journey.codeNotFound' });
  assert.deepEqual({ ...handoffs.previewOutcome([{ id: 'me', name: 'Mine', kind: 'outpatient' }], null, 'me') }, { target: null, err: 'pro:journey.notYourself' });
  assert.deepEqual({ ...handoffs.previewOutcome([{ id: 'o2', name: 'Pathways', kind: 'outpatient' }], null, 'me') }, { target: { id: 'o2', name: 'Pathways', kind: 'outpatient' }, err: null });
});

const react = { createContext: (v: unknown) => ({ _default: v }), useCallback: (f: unknown) => f, useContext: () => null, useRef: (v: unknown) => ({ current: v }), useState: (v: unknown) => [v, () => {}] };
const admin = loadModule('src/components/admin/useAdmin.ts', {
  'expo-router': { useFocusEffect: () => {} }, react, '@/i18n': { __esModule: true, default: i18n },
  '@/lib/adminApi': { demoAdmin: {}, liveAdmin: {} }, '@/store/FamilyStore': { useFamily: () => ({}) },
});

test('round 8: admin screens load when the admin layout verified the account, even if the store\'s own check failed', () => {
  // Store says not an admin (its check failed once, no reload in noFamily mode), the layout's check passed: ready.
  assert.equal(admin.adminReady('noFamily', 'u1', false, 'u1'), true);
  // The store alone still works.
  assert.equal(admin.adminReady('synced', 'u1', true, null), true);
  // The demo needs no account.
  assert.equal(admin.adminReady('adminDemo', null, false, null), true);
  // Neither check passed, the layout verified another account, or nobody is signed in: not ready.
  assert.equal(admin.adminReady('noFamily', 'u1', false, null), false);
  assert.equal(admin.adminReady('noFamily', 'u2', false, 'u1'), false);
  assert.equal(admin.adminReady('noFamily', null, true, null), false);
});

const resetLink = loadModule('src/lib/resetLink.ts', {});

test('round 8: a reset link that fails never offers a new password for whoever is already signed in', async () => {
  const other = { user: { email: 'someone-else@example.test' } };
  const mine = { user: { email: 'me@example.test' } };
  const calls: string[] = [];
  const auth = (outcome: 'ok' | 'error' | 'throw') => ({
    setSession: async () => { calls.push('setSession'); if (outcome === 'throw') throw new Error('offline'); return outcome === 'ok' ? { data: { session: mine }, error: null } : { data: { session: null }, error: { message: 'Invalid Refresh Token' } }; },
    exchangeCodeForSession: async () => { calls.push('exchange'); if (outcome === 'throw') throw new Error('offline'); return outcome === 'ok' ? { data: { session: mine }, error: null } : { data: { session: null }, error: { message: 'code verifier not found' } }; },
    // Someone else is signed in on this shared browser: never asked.
    getSession: async () => { calls.push('getSession'); return { data: { session: other } }; },
  });
  const code = resetLink.parseResetLink('https://app.test/reset-password?code=abc123');
  const tokens = resetLink.parseResetLink('https://app.test/reset-password#access_token=at&refresh_token=rt&type=recovery');
  assert.equal(resetLink.resetLinkKey(code), 'code:abc123');
  assert.equal(resetLink.resetLinkKey(tokens), 'tokens:at');
  assert.equal(resetLink.resetLinkKey(resetLink.parseResetLink('https://app.test/reset-password')), null);
  for (const link of [code, tokens]) {
    assert.equal(await resetLink.sessionFromResetLink(auth('error'), link), null);
    assert.equal(await resetLink.sessionFromResetLink(auth('throw'), link), null);
    assert.equal(await resetLink.sessionFromResetLink(auth('ok'), link), mine);
  }
  assert.ok(!calls.includes('getSession'));
  assert.equal(resetLink.parseResetLink('https://app.test/reset-password#error_description=Email+link+is+invalid').error, 'Email link is invalid');
});

test('round 9: the reset page picks the link that carries the sign-in, from useLinkingURL then getLinkingURL', () => {
  const hook = 'familybridge://reset-password?code=fresh';
  const latest = 'familybridge://reset-password#access_token=at&refresh_token=rt';
  // The hook's URL wins when it carries the sign-in.
  assert.equal(resetLink.pickResetLink(hook, latest).code, 'fresh');
  // The hook has nothing yet (or a plain URL): the latest link the app was opened with (opened while running) is used.
  assert.equal(resetLink.pickResetLink(null, latest).access, 'at');
  assert.equal(resetLink.pickResetLink('familybridge://', latest).access, 'at');
  // A link error counts as the link (the page then says invalid).
  assert.equal(resetLink.pickResetLink('familybridge://reset-password#error_description=Link+expired', latest).error, 'Link expired');
  // Opened from the icon / no link at all: no sign-in key, so the page is invalid rather than using the signed-in account.
  const none = resetLink.pickResetLink(null, '');
  assert.equal(resetLink.resetLinkKey(none), null);
  assert.equal(resetLink.resetLinkKey(resetLink.pickResetLink(undefined, 'https://app.test/reset-password')), null);
});

test('round 9: a failed handoff cancel says why, and reloads when the family already decided', () => {
  // cancel_handoff raises 'not found' once the handoff is no longer pending.
  assert.deepEqual({ ...handoffs.cancelFailure({ message: 'not found', code: 'P0001' }) }, { text: 'common:errors.alreadyHandled', reload: true });
  assert.deepEqual({ ...handoffs.cancelFailure(new Error('not pending')) }, { text: 'common:errors.alreadyHandled', reload: true });
  // Offline: the network text, no reload.
  assert.deepEqual({ ...handoffs.cancelFailure(new Error('TypeError: Failed to fetch')) }, { text: 'auth:errors.network', reload: false });
  assert.deepEqual({ ...handoffs.cancelFailure({ message: 'permission denied for function cancel_handoff' }) }, { text: 'auth:errors.generic', reload: false });
});

const careMap = loadModule('src/store/careMap.ts', { '@/lib/serverClock': serverClock });

test('round 9: an SOS row that took over ended care keeps that care on the family journey', () => {
  const base = { family_id: 'f', scopes: {}, guidance: '', created_at: '2026-05-01T00:00:00Z' };
  // Older server: no care_ended_* columns.
  const old = careMap.linkFrom({ ...base, id: 'a', org_id: 'o1', status: 'revoked', kind: 'ongoing', revoked_at: '2026-06-01T00:00:00Z', ended_by: 'practice', end_note: 'Graduated' });
  assert.equal(old.careEndedAt, undefined);
  assert.equal(old.careEndedBy, undefined);
  assert.equal(old.careEndNote, undefined);
  // The crisis line's ongoing care ended, then an SOS session took the row over.
  const crisis = careMap.linkFrom({ ...base, id: 'b', org_id: 'o2', status: 'active', kind: 'crisis', created_at: '2026-03-01T00:00:00Z', expires_at: '2026-11-02T00:00:00Z',
    revoked_at: null, ended_by: null, end_note: null, care_ended_at: '2026-04-15T00:00:00Z', care_ended_by: 'family', care_end_note: 'Moved away' });
  assert.equal(crisis.careEndedAt, '2026-04-15T00:00:00.000Z');
  assert.equal(crisis.careEndedBy, 'family');
  assert.equal(crisis.careEndNote, 'Moved away');
  // An SOS session with no earlier care is not a journey step; ongoing rows show as before.
  const sosOnly = careMap.linkFrom({ ...base, id: 'c', org_id: 'o3', status: 'active', kind: 'crisis', care_ended_at: null });
  const current = careMap.linkFrom({ ...base, id: 'd', org_id: 'o4', status: 'active', kind: 'ongoing', created_at: '2026-07-01T00:00:00Z' });
  const steps = careMap.journeySteps([current, sosOnly, old, crisis]).map((s: any) => ({ ...s }));
  assert.deepEqual(steps.map((s: any) => s.id), ['b', 'a', 'd']);
  assert.deepEqual(steps[0], { id: 'b', orgId: 'o2', createdAt: '2026-03-01T00:00:00.000Z', current: false, endedAt: '2026-04-15T00:00:00.000Z', endedBy: 'family', endNote: 'Moved away' });
  assert.deepEqual(steps[1], { id: 'a', orgId: 'o1', createdAt: '2026-05-01T00:00:00.000Z', current: false, endedAt: '2026-06-01T00:00:00.000Z', endedBy: 'practice', endNote: 'Graduated' });
  assert.equal(steps[2].current, true);
  assert.equal(steps[2].endedAt, undefined);
});

test('round 10: a 24-hour SOS (crisis) link offers neither Refer nor Complete care; ongoing care does', () => {
  assert.equal(handoffs.offersReferAndComplete({ kind: 'crisis' }), false);
  assert.equal(handoffs.offersReferAndComplete({ kind: 'ongoing' }), true);
  // Older rows without a kind are ongoing.
  assert.equal(handoffs.offersReferAndComplete({}), true);
  // Backstop: the server's refusal for a non-ongoing link is a clear message, not "Something went wrong".
  assert.equal(handoffs.handoffError(new Error('not your family')), 'pro:journey.notOngoing');
  assert.equal(handoffs.handoffError({ message: 'not your family', code: 'P0001' }), 'pro:journey.notOngoing');
});

test('round 10: the Care journey section shows when the only past practice was taken over by an SOS session', () => {
  const tookOver = { id: 'x', familyId: 'f', orgId: 'crisisline', status: 'revoked', kind: 'crisis', createdAt: '2026-01-01T00:00:00.000Z', revokedAt: '2026-06-02T00:00:00.000Z',
    expiresAt: '2026-06-02T00:00:00.000Z', careEndedAt: '2026-05-01T00:00:00.000Z', careEndedBy: 'practice', careEndNote: 'Done', scopes: {}, guidance: '' };
  assert.equal(careMap.hasCareJourney([tookOver]), true);
  // A plain SOS session (no earlier care) and no links: nothing to show.
  assert.equal(careMap.hasCareJourney([{ ...tookOver, careEndedAt: undefined }]), false);
  assert.equal(careMap.hasCareJourney([]), false);
  assert.equal(careMap.hasCareJourney([{ ...tookOver, kind: 'ongoing', status: 'active', careEndedAt: undefined }]), true);
});

test('round 11: an invite refusal says the family is already invited or a client, and any pending handoff to the practice counts', () => {
  for (const raw of ['already pending', 'already a client']) {
    assert.deepEqual({ ...handoffs.inviteFailure(new Error(raw)) }, { text: 'pro:invite.already', reload: true });
    assert.deepEqual({ ...handoffs.inviteFailure({ message: raw, code: 'P0001' }) }, { text: 'pro:invite.already', reload: true });
  }
  assert.deepEqual({ ...handoffs.inviteFailure(new Error('TypeError: Failed to fetch')) }, { text: 'auth:errors.network', reload: false });
  assert.deepEqual({ ...handoffs.inviteFailure(new Error('not your family')) }, { text: 'auth:errors.generic', reload: false });
  const h = (over: Record<string, unknown>) => ({ id: 'h', familyId: 'f', fromOrgId: 'other', toOrgId: 'me', status: 'pending', kind: 'handoff', ...over });
  // Another practice's referral to this practice counts, not only this practice's own invite.
  assert.equal(handoffs.pendingToPractice([h({})], 'f', 'me')?.id, 'h');
  assert.equal(handoffs.pendingToPractice([h({ kind: 'invite', fromOrgId: 'me' })], 'f', 'me')?.kind, 'invite');
  // Not pending, another family, or a handoff away from this practice: none.
  assert.equal(handoffs.pendingToPractice([h({ status: 'declined' }), h({ familyId: 'g' }), h({ fromOrgId: 'me', toOrgId: 'next' })], 'f', 'me'), undefined);
  assert.equal(handoffs.pendingToPractice(undefined, 'f', 'me'), undefined);
});

test('round 11: an SOS case points to the invite, or says the invite is waiting once one is pending', () => {
  const pending = { id: 'h', familyId: 'f', fromOrgId: 'me', toOrgId: 'me', status: 'pending', kind: 'invite' };
  assert.equal(handoffs.crisisJourneyKey([], 'f', 'me'), 'journey.crisisOnly');
  assert.equal(handoffs.crisisJourneyKey([pending], 'f', 'me'), 'journey.crisisPending');
  assert.equal(handoffs.crisisJourneyKey([{ ...pending, kind: 'handoff', fromOrgId: 'other' }], 'f', 'me'), 'journey.crisisPending');
  assert.equal(handoffs.crisisJourneyKey([{ ...pending, status: 'declined' }], 'f', 'me'), 'journey.crisisOnly');
});

test('round 12: another practice\'s hidden pending referral, revealed by "already pending", counts as waiting until a read shows it', () => {
  handoffs.forgetToldPending();
  const at = { familyId: 'f', orgId: 'me' };
  // Live mode: the receiving practice can't see the other practice's pending referral (RLS), so nothing waits yet.
  assert.equal(handoffs.waitingAtPractice([], 'f', 'me', 'crisis'), undefined);
  assert.equal(handoffs.crisisJourneyKey([], 'f', 'me', 'crisis'), 'journey.crisisOnly');
  // The invite is refused with 'already pending': remembered for this family and practice.
  const told = Date.parse('2026-11-01T12:00:00Z');
  assert.deepEqual({ ...handoffs.inviteFailure(new Error('already pending'), at, told) }, { text: 'pro:invite.already', reload: true });
  assert.deepEqual({ ...handoffs.waitingAtPractice([], 'f', 'me', 'crisis') }, { kind: 'handoff' });
  assert.equal(handoffs.crisisJourneyKey([], 'f', 'me', 'crisis'), 'journey.crisisPending');
  // Another family or practice is unaffected; 'already a client' remembers nothing.
  assert.equal(handoffs.waitingAtPractice([], 'g', 'me', 'crisis'), undefined);
  handoffs.inviteFailure(new Error('already a client'), { familyId: 'g', orgId: 'me' }, told);
  assert.equal(handoffs.waitingAtPractice([], 'g', 'me', 'crisis'), undefined);
  // An old accepted handoff from before the refusal doesn't clear it.
  const old = { id: 'o', familyId: 'f', fromOrgId: 'x', toOrgId: 'me', status: 'accepted', kind: 'handoff', createdAt: '2026-01-01T00:00:00Z', decidedAt: '2026-01-02T00:00:00Z' };
  assert.deepEqual({ ...handoffs.waitingAtPractice([old], 'f', 'me', 'crisis') }, { kind: 'handoff' });
  // The referral shows up accepted after the refusal: the read takes over (nothing pending any more).
  assert.equal(handoffs.waitingAtPractice([{ ...old, id: 'n', decidedAt: '2026-11-01T13:00:00Z' }], 'f', 'me', 'crisis'), undefined);
  assert.equal(handoffs.waitingAtPractice([], 'f', 'me', 'crisis'), undefined);
  // The link turned ongoing: forgotten too.
  handoffs.inviteFailure(new Error('already pending'), at, told);
  assert.equal(handoffs.waitingAtPractice([], 'f', 'me', 'ongoing'), undefined);
  assert.equal(handoffs.waitingAtPractice([], 'f', 'me', 'crisis'), undefined);
  // A visible pending own invite wins as itself.
  handoffs.inviteFailure(new Error('already pending'), at, told);
  assert.deepEqual({ ...handoffs.waitingAtPractice([{ ...old, id: 'i', fromOrgId: 'me', status: 'pending', kind: 'invite' }], 'f', 'me', 'crisis') }, { kind: 'invite' });
  handoffs.forgetToldPending();
});

test('round 12: the practice\'s own accepted invite is not "Referred by" itself nor a handoff it sent', () => {
  const base = { familyId: 'f', status: 'accepted', createdAt: '2026-10-01T00:00:00Z' };
  const ownInvite = { ...base, id: 'inv', fromOrgId: 'me', toOrgId: 'me', kind: 'invite' };
  const receivedRef = { ...base, id: 'in', fromOrgId: 'other', toOrgId: 'me', kind: 'handoff' };
  const sentRef = { ...base, id: 'out', fromOrgId: 'me', toOrgId: 'next', status: 'pending' };
  const otherFamily = { ...receivedRef, id: 'g', familyId: 'g' };
  const { received, sent } = handoffs.journeyHandoffs([ownInvite, receivedRef, sentRef, otherFamily], 'f', 'me');
  assert.deepEqual(received.map((h: any) => h.id), ['in']);
  assert.deepEqual(sent.map((h: any) => h.id), ['out']);
  // A pending referral received is not shown as received until accepted.
  assert.equal(handoffs.journeyHandoffs([{ ...receivedRef, status: 'pending' }], 'f', 'me').received.length, 0);
});

test('round 12: cancelling a sent handoff or own invite reloads on success, and on "already handled" says so and reloads', async () => {
  let reloads = 0;
  const refresh = async () => { reloads++; };
  const called: string[] = [];
  // Success: no message, one reload (the invite card offers the invite button again).
  assert.equal(await handoffs.cancelSent('inv', async (id: string) => { called.push(id); return { error: null }; }, refresh), null);
  assert.deepEqual(called, ['inv']);
  assert.equal(reloads, 1);
  // The family already decided: cancel_handoff raises 'not found' (a PostgrestError, not an Error).
  assert.equal(await handoffs.cancelSent('inv', async () => ({ error: { message: 'not found', code: 'P0001' } }), refresh), 'common:errors.alreadyHandled');
  assert.equal(reloads, 2);
  // Offline: the network text, no reload; a failing reload after "already handled" still shows the message.
  assert.equal(await handoffs.cancelSent('inv', async () => { throw new TypeError('Failed to fetch'); }, refresh), 'auth:errors.network');
  assert.equal(reloads, 2);
  assert.equal(await handoffs.cancelSent('inv', async () => ({ error: { message: 'not found' } }), async () => { throw new Error('offline'); }), 'common:errors.alreadyHandled');
});

test('round 13: a practice\'s own pending invite stays cancellable once the link is ongoing; the family stops seeing it then', () => {
  const inv = { id: 'i', familyId: 'f', fromOrgId: 'A', toOrgId: 'A', status: 'pending', kind: 'invite', createdAt: '2026-10-01T00:00:00Z' };
  // Ongoing link (the family connected with A's code): the pending invite is listed under sent, so it can be cancelled.
  assert.deepEqual(handoffs.journeyHandoffs([inv], 'f', 'A', 'ongoing').sent.map((h: any) => h.id), ['i']);
  assert.equal(handoffs.journeyHandoffs([inv], 'f', 'A', 'ongoing').received.length, 0);
  // SOS link: the invite card owns it; and an accepted own invite is never listed.
  assert.equal(handoffs.journeyHandoffs([inv], 'f', 'A', 'crisis').sent.length, 0);
  assert.equal(handoffs.journeyHandoffs([{ ...inv, status: 'accepted' }], 'f', 'A', 'ongoing').sent.length, 0);
  // Family side: hidden once a live ongoing link to A exists; shown during the SOS or after the link ended.
  const link = (over: Record<string, unknown>) => ({ id: 'l', familyId: 'f', orgId: 'A', status: 'active', kind: 'ongoing', scopes: {}, guidance: '', createdAt: '2026-10-01T00:00:00Z', ...over });
  const referral = { ...inv, id: 'r', fromOrgId: 'B', toOrgId: 'A', kind: 'handoff' };
  const now = Date.parse('2026-11-01T00:00:00Z');
  assert.deepEqual(handoffs.familyPendingHandoffs([inv, referral], [link({})], now).map((h: any) => h.id), ['r']);
  assert.deepEqual(handoffs.familyPendingHandoffs([inv], [link({ kind: 'crisis', expiresAt: '2026-11-01T12:00:00Z' })], now).map((h: any) => h.id), ['i']);
  assert.deepEqual(handoffs.familyPendingHandoffs([inv], [link({ status: 'revoked' })], now).map((h: any) => h.id), ['i']);
  assert.deepEqual(handoffs.familyPendingHandoffs([{ ...inv, status: 'declined' }], [], now), []);
});

test('round 13: a cancel that worked is not reported as failed when the reload after it fails', async () => {
  let cancelled = 0;
  const shown = await handoffs.cancelSent('inv', async () => { cancelled++; return { error: null }; }, async () => { throw { message: 'TypeError: Failed to fetch' }; });
  assert.equal(cancelled, 1);
  assert.equal(shown, null);
});

test('round 13: "already pending" right after the practice\'s own invite is not remembered as another practice\'s referral', () => {
  handoffs.forgetToldPending();
  const now = Date.parse('2026-11-01T12:00:00Z');
  // Just sent (the read hasn't caught up): not remembered.
  handoffs.noteOwnInvite('f', 'me', true, now);
  handoffs.inviteFailure(new Error('already pending'), { familyId: 'f', orgId: 'me', handoffs: [] }, now + 1000);
  // It waits as the practice's own invite (round 14), not as another practice's referral.
  assert.deepEqual({ ...handoffs.waitingAtPractice([], 'f', 'me', 'crisis', now + 1000) }, { kind: 'invite' });
  // The own invite is visible as pending: not remembered either.
  handoffs.forgetToldPending();
  const own = { id: 'i', familyId: 'f', fromOrgId: 'me', toOrgId: 'me', status: 'pending', kind: 'invite', createdAt: '2026-11-01T11:00:00Z' };
  handoffs.inviteFailure(new Error('already pending'), { familyId: 'f', orgId: 'me', handoffs: [own] }, now);
  assert.equal(handoffs.waitingAtPractice([], 'f', 'me', 'crisis'), undefined);
  // Own invite cancelled (or long ago): an 'already pending' is another practice's referral again.
  handoffs.noteOwnInvite('f', 'me', true, now);
  handoffs.noteOwnInvite('f', 'me', false);
  handoffs.inviteFailure(new Error('already pending'), { familyId: 'f', orgId: 'me', handoffs: [] }, now);
  assert.deepEqual({ ...handoffs.waitingAtPractice([], 'f', 'me', 'crisis') }, { kind: 'handoff' });
  handoffs.forgetToldPending();
  handoffs.noteOwnInvite('f', 'me', true, now);
  handoffs.inviteFailure(new Error('already pending'), { familyId: 'f', orgId: 'me', handoffs: [] }, now + 60 * 60e3);
  assert.deepEqual({ ...handoffs.waitingAtPractice([], 'f', 'me', 'crisis', now + 60 * 60e3) }, { kind: 'handoff' });
  handoffs.forgetToldPending();
});

test('round 14: a sent invite or cancel holds until the reload is done, and the screen can\'t fall back to the old state', async () => {
  handoffs.forgetToldPending();
  // cancelSent waits for the reload before it answers (busy and the sheet hold until the list shows it).
  let reloaded = false;
  const r = await handoffs.cancelSent('h', async () => ({ error: null }), () => new Promise<void>((done) => setTimeout(() => { reloaded = true; done(); }, 20)));
  assert.equal(r, null);
  assert.equal(reloaded, true);
  // The reload failed: the stale list still has it pending, but it reads as cancelled (no Cancel to tap again).
  const own = { id: 'h', familyId: 'f', fromOrgId: 'me', toOrgId: 'me', status: 'pending', kind: 'invite', createdAt: '2026-11-01T11:00:00Z' };
  assert.equal(await handoffs.cancelSent('h', async () => ({ error: null }), async () => { throw new Error('offline'); }), null);
  assert.equal(handoffs.pendingToPractice([own], 'f', 'me'), undefined);
  assert.equal(handoffs.journeyHandoffs([own], 'f', 'me', 'ongoing').sent.length, 0);
  // Once a read shows it no longer pending, the server's answer is used again.
  assert.equal(handoffs.journeyHandoffs([{ ...own, status: 'cancelled' }], 'f', 'me', 'ongoing').sent.length, 0);
  assert.equal(handoffs.pendingToPractice([own], 'f', 'me')?.id, 'h');
  // A referral sent to another practice and cancelled with a failed reload shows as Cancelled (no Cancel button).
  const ref = { ...own, id: 'ref', toOrgId: 'next', kind: 'handoff' };
  await handoffs.cancelSent('ref', async () => ({ error: null }), async () => { throw new Error('offline'); });
  assert.equal(handoffs.journeyHandoffs([ref], 'f', 'me', 'ongoing').sent[0]?.status, 'cancelled');
  // An invite just sent, before (or without) a read showing it: waits as the practice's own invite, so no second invite button.
  const now = Date.parse('2026-11-01T12:00:00Z');
  handoffs.noteOwnInvite('g', 'me', true, now);
  assert.deepEqual({ ...handoffs.waitingAtPractice([], 'g', 'me', 'crisis', now + 1000) }, { kind: 'invite' });
  // A read showing that invite decided, or the window passing, ends it.
  const decided = { ...own, id: 'x', familyId: 'g', status: 'declined', createdAt: '2026-11-01T12:00:01Z' };
  assert.equal(handoffs.waitingAtPractice([decided], 'g', 'me', 'crisis', now + 2000), undefined);
  handoffs.noteOwnInvite('g', 'me', true, now);
  assert.equal(handoffs.waitingAtPractice([], 'g', 'me', 'crisis', now + 11 * 60e3), undefined);
  handoffs.forgetToldPending();
});

test('round 15: a re-invite whose reload failed still waits, though an earlier invite cancelled minutes ago is listed', () => {
  handoffs.forgetToldPending();
  const t0 = Date.parse('2026-11-01T12:00:00Z');
  const old = { id: 'old', familyId: 'f', fromOrgId: 'me', toOrgId: 'me', status: 'cancelled', kind: 'invite', createdAt: '2026-11-01T12:00:00Z' };
  // Re-invite at 12:03 with the old cancelled invite in the list; the reload after it failed.
  handoffs.noteOwnInvite('f', 'me', true, t0 + 3 * 60e3, [old]);
  assert.deepEqual({ ...handoffs.waitingAtPractice([old], 'f', 'me', 'crisis', t0 + 3 * 60e3 + 1000) }, { kind: 'invite' });
  // The new invite read back as declined ends it.
  const fresh = { ...old, id: 'new', status: 'declined', createdAt: '2026-11-01T12:03:00Z' };
  assert.equal(handoffs.waitingAtPractice([old, fresh], 'f', 'me', 'crisis', t0 + 4 * 60e3), undefined);
  handoffs.forgetToldPending();
});

test('round 15: an is_app_admin call that failed offline is "couldn\'t check", not "admins only"', () => {
  // supabase.rpc resolves with { data: null, error } offline; it doesn't reject.
  assert.equal(admin.adminCheckResult({ data: null, error: { message: 'TypeError: Failed to fetch' } }), 'failed');
  assert.equal(admin.adminCheckResult(null), 'failed');
  assert.equal(admin.adminCheckResult({ data: true, error: null }), 'admin');
  assert.equal(admin.adminCheckResult({ data: false, error: null }), 'notAdmin');
  assert.equal(admin.adminCheckResult({ data: null, error: null }), 'notAdmin');
});

const letters = loadModule('src/lib/letters.ts', {});

test('round 16: letter feedback lands on the latest text, and after Back on the stored letter without reopening', () => {
  const fb = { tone: 'loving', at: 'T' };
  const asked = { id: 'L', authorId: 'me', recipient: 'Sam', body: 'old text', status: 'draft', shareFamily: false, sharePro: false, updatedAt: 'A' };
  // Typed more during the read: the latest text is kept.
  const typed = { ...asked, body: 'old text plus more' };
  const r1 = letters.withFeedback([asked], typed, asked, fb, 'T');
  assert.equal(r1.open.body, 'old text plus more');
  assert.equal(r1.open.feedback, fb);
  assert.equal(r1.letters[0].body, 'old text plus more');
  // Back during the read: the stored letter gets the feedback; the editor stays closed.
  const r2 = letters.withFeedback([{ ...asked, body: 'stored' }], null, asked, fb, 'T');
  assert.equal(r2.open, null);
  assert.equal(r2.letters[0].body, 'stored');
  assert.equal(r2.letters[0].feedback, fb);
  // Another letter open meanwhile: it is left as it is.
  const other = { ...asked, id: 'M', body: 'other' };
  const r3 = letters.withFeedback([asked], other, asked, fb, 'T');
  assert.equal(r3.open, other);
  assert.equal(r3.letters[0].feedback, fb);
  // Never saved and closed: stored as it was sent for feedback.
  const r4 = letters.withFeedback([], null, asked, fb, 'T', false);
  assert.deepEqual(r4.letters.map((x: any) => [x.id, x.body, x.feedback]), [['L', 'old text', fb]]);
});

test('round 16: the pact\'s "Also agreed: Boundaries" counts only members who can answer', () => {
  const scores = loadModule('src/lib/scores.ts', { './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}), 
    '@/lib/dates': { addDays: () => '', dayKey: () => '', isThisMonth: () => false, isThisWeek: () => false }, './milestone': { milestone: () => ({}) },
  });
  const m = (id: string, role: string, userId?: string) => ({ id, name: id, role, relation: '', color: '#000', userId });
  const state: any = {
    members: [m('mom', 'parent', 'u1'), m('dad', 'parent', 'u2'), m('grandma', 'grandparent'), m('sam', 'recovery', 'u3')],
    boundaries: [{ id: 'b1', agreements: { mom: 'agree', dad: 'agree', sam: 'agree' } }, { id: 'b2', agreements: { mom: 'agree', sam: 'agree' } }],
  };
  // Grandma has no account, so she can't answer and doesn't hold the count at 0.
  assert.equal(scores.agreedBoundaryCount(state), 1);
  // No accounts at all (demo): everyone counts.
  const demo: any = { members: state.members.map((x: any) => ({ ...x, userId: undefined })), boundaries: state.boundaries };
  assert.equal(scores.agreedBoundaryCount(demo), 0);
  assert.equal(scores.agreedBoundaryCount({ ...demo, boundaries: [{ id: 'b', agreements: { mom: 'agree', dad: 'agree', grandma: 'agree', sam: 'agree' } }] }), 1);
});

test('round 16: complete care leaves for the caseload only while that family\'s file is in front', () => {
  const shownFile = loadModule('src/lib/shownFile.ts', {});
  const leaveA = shownFile.fileShown('A');
  assert.equal(shownFile.isFileShown('A'), true);
  // Moved on to family B's file: A's result must not pull them back.
  leaveA();
  const leaveB = shownFile.fileShown('B');
  assert.equal(shownFile.isFileShown('A'), false);
  // A late cleanup from A doesn't clear B.
  leaveA();
  assert.equal(shownFile.isFileShown('B'), true);
  leaveB();
  assert.equal(shownFile.isFileShown('B'), false);
});

test('round 17: a letter deleted during its AI read stays deleted', () => {
  const fb = { tone: 'loving', at: 'T' };
  const asked = { id: 'L1', authorId: 'me', recipient: 'Sam', body: 'dear sam', status: 'draft', shareFamily: true, sharePro: false, updatedAt: 'A' };
  const other = { ...asked, id: 'L2', body: 'other' };
  // Saved when the read started, deleted meanwhile (here or on another device): not re-added, feedback dropped.
  const r = letters.withFeedback([other], null, asked, fb, 'T', true);
  assert.deepEqual(r.letters.map((x: any) => x.id), ['L2']);
  assert.equal(r.letters[0].feedback, undefined);
  // Even with the editor still open on it.
  assert.deepEqual(letters.withFeedback([], asked, asked, fb, 'T', true).letters, []);
  // Never saved: stored as sent.
  assert.deepEqual(letters.withFeedback([], null, asked, fb, 'T', false).letters.map((x: any) => x.id), ['L1']);
});

test('round 17: removed members are not part of the family the Coach is told about', () => {
  const scores = loadModule('src/lib/scores.ts', { './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}), 
    '@/lib/dates': { addDays: () => '', dayKey: () => '', isThisMonth: () => false, isThisWeek: () => false }, './milestone': { milestone: () => ({}) },
  });
  const state: any = { members: [
    { id: 'a', role: 'parent', userId: 'u1' }, { id: 'b', role: 'sibling', left: true }, { id: 'c', role: 'professional', userId: 'u2' }, { id: 'd', role: 'recovery' },
  ] };
  assert.deepEqual(scores.familyMembers(state).map((m: any) => m.id), ['a', 'd']);
});

test('round 17: the person in recovery is not asked for a family stage that is never saved', () => {
  const form = loadModule('src/lib/onboardingForm.ts', {});
  assert.equal(form.asksStage('recovery'), false);
  assert.equal(form.asksStage('parent'), true);
  // Shorter setup (November 24): nobody picks a stage to create a family; helpers answer it on Today afterwards.
  assert.equal(form.createReady('Sam', 'The Lees'), true);
  assert.equal(form.createReady('Ana', 'The Lees'), true);
  assert.equal(form.createReady(' ', 'The Lees'), false);
  assert.equal(form.createReady('Ana', ' '), false);
  // A stale pick from before switching to recovery is not sent.
  assert.equal(form.stageFor('recovery', 'treatment'), null);
  assert.equal(form.stageFor('spouse', 'treatment'), 'treatment');
});

test('round 18: after a remove-and-rejoin the current person in recovery is used, not the old removed row', () => {
  const dk = loadModule('src/lib/dayKeys.ts', {});
  const scores = loadModule('src/lib/scores.ts', { './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}),  '@/lib/dates': { ...dk, isThisMonth: () => false, isThisWeek: () => false }, './milestone': loadModule('src/lib/milestone.ts', {}) });
  const signals = loadModule('src/lib/signals.ts', { './serverClock': serverClock, './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}),  './dayKeys': dk });
  const now = new Date();
  const old = { id: 'old', name: 'Sam', role: 'recovery', relation: 'son', color: '#000', left: true };
  const cur = { id: 'new', name: 'Sam', role: 'recovery', relation: 'son', color: '#000', userId: 'u2' };
  const mom = { id: 'mom', name: 'Ann', role: 'parent', relation: 'mom', color: '#000', userId: 'u1' };
  const s: any = { members: [old, mom, cur], medications: [], doseLogs: [], checkIns: [{ memberId: 'new', day: dk.dayKey(now), mood: 4 }],
    appointments: [], meetings: [], financeRequests: [], boundaries: [], wins: [], chat: [], drugTests: [], meetingGoals: {}, insights: [] };
  assert.equal(scores.recoveryMember(s)?.id, 'new');
  // Only ever a removed row: still found (its history stays).
  assert.equal(scores.recoveryMember({ ...s, members: [old, mom] })?.id, 'old');
  // The caseload doesn't call a person who checked in today "never checked in".
  const keys = signals.computeSignals({ family: s, scopes: { checkins: true }, tasks: [], messages: [], orgId: 'o', now }).map((x: any) => x.key);
  assert.ok(!keys.some((k: string) => /checkin/i.test(k)), keys.join(','));
  const pro = { org: { id: 'o' }, tasks: [], messages: [], sessions: [], cases: [{ link: { familyId: 'f', scopes: {} }, family: { ...s, checkIns: [], wins: [] } }] };
  const { useCaseload } = loadModule('src/store/useCaseload.ts', {
    '@/lib/serverClock': serverClock, react: { useMemo: (fn: any) => fn() }, '@/lib/dates': dk, '@/store/ProStore': { usePro: () => ({ pro }) }, '@/lib/recoveryDays': { daysInRecovery: () => null },
    '@/lib/signals': { awaitingReplySince: () => null, caseStatus: () => 'green', computeSignals: () => [], medianReplyHours: () => null },
  });
  assert.equal(useCaseload().rows[0].lovedOne.id, 'new');
});

test('round 18: a private medication of a member you look after stays visible, and a removed one stops its reminders', async () => {
  const dk = loadModule('src/lib/dayKeys.ts', {});
  const scores = loadModule('src/lib/scores.ts', { './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}),  '@/lib/dates': { ...dk, isThisMonth: () => false, isThisWeek: () => false }, './milestone': loadModule('src/lib/milestone.ts', {}) });
  const p1 = { id: 'p1', name: 'Ann', role: 'parent', userId: 'u1' };
  const kid = { id: 'kid', name: 'Kid', role: 'sibling' };
  const gone = { id: 'gone', name: 'Old', role: 'sibling', left: true };
  const p2 = { id: 'p2', name: 'Bo', role: 'parent', userId: 'u2' };
  const med = (id: string, memberId: string, shareWithFamily: boolean) => ({ id, memberId, name: id, dose: '', purpose: '', times: ['08:00'], shareWithFamily });
  const s: any = { members: [p1, kid, gone, p2], medications: [med('kidMed', 'kid', false), med('goneMed', 'gone', false), med('p2Med', 'p2', false), med('p2Shared', 'p2', true), med('mine', 'p1', false)] };
  assert.deepEqual(scores.visibleMeds(s, 'p1', true).map((m: any) => m.id), ['kidMed', 'p2Shared', 'mine']);
  // The offline demo (nobody has an account): only your own private ones.
  assert.deepEqual(scores.visibleMeds(s, 'p1').map((m: any) => m.id), ['p2Shared', 'mine']);
  assert.equal(scores.managesMedsFor(s, 'p1', true, 'kid'), true);
  assert.equal(scores.managesMedsFor(s, 'p1', true, 'p2'), false);
  assert.equal(scores.managesMedsFor(s, 'p1', true, 'gone'), false);

  const scheduled: any[] = [];
  const R = loadModule('src/lib/reminders.ts', {
    '@/lib/todayReminders': todayReminders(),
    'react-native': { Platform: { OS: 'ios' } }, '@/lib/dates': dk, '@/lib/safety': { kitsToRemind: () => [], myDays: () => [] },
    'expo-notifications': {
      getPermissionsAsync: async () => ({ granted: true }), cancelAllScheduledNotificationsAsync: async () => { scheduled.length = 0; },
      scheduleNotificationAsync: async (item: any) => { scheduled.push(item); return 'id'; }, SchedulableTriggerInputTypes: { DAILY: 'daily', DATE: 'date', WEEKLY: 'weekly' },
    },
  });
  const text = { doseTitle: (x: string) => x, doseBody: (x: string) => x, apptTitle: (x: string) => x, apptBody: (x: string) => x, kitTitle: () => '', kitBody: () => '', outreachTitle: () => '', outreachBody: () => '' };
  const fam: any = { familyId: 'f', members: [p1], medications: [med('mine', 'p1', false)], appointments: [] };
  await R.syncReminders(fam, 'p1', text);
  assert.deepEqual(scheduled.map((x) => x.content.title), ['mine']);
  await R.syncReminders({ ...fam, medications: [] }, 'p1', text);
  assert.deepEqual(scheduled, []);
});

test('round 18: account search asks for the truncated flag and still reads an older plain list', async () => {
  const bodies: any[] = [];
  let answer: any = { accounts: [{ id: 'a' }], truncated: true };
  const api = loadModule('src/lib/adminApi.ts', {
    '@/i18n': { __esModule: true, default: { t: (k: string) => k } }, '@/data/proSeed': { seedPractice: () => ({}) }, '@/data/seed': { seedFamily: () => ({}) },
    '@/lib/errors': { functionFailure: async () => ({ status: 500, error: null, code: null }) },
    '@/lib/supabase': { supabase: { functions: { invoke: async (_n: string, { body }: any) => { bodies.push(body); return { data: answer, error: null }; } } } },
  });
  assert.deepEqual(await api.liveAdmin.accounts('ann@'), { accounts: [{ id: 'a' }], truncated: true, capped: false });
  assert.deepEqual(bodies[0], { action: 'accounts', q: 'ann@', withMeta: true });
  answer = [{ id: 'b' }];
  assert.deepEqual(await api.liveAdmin.accounts('b'), { accounts: [{ id: 'b' }], truncated: false, capped: false });
  assert.deepEqual(api.readAccountSearch(null), { accounts: [], truncated: false, capped: false });
  // Round 19: more than 100 matched (the first 100 are shown).
  assert.deepEqual(api.readAccountSearch({ accounts: [], truncated: false, capped: true }), { accounts: [], truncated: false, capped: true });
  assert.equal(api.readAccountSearch({ accounts: [], capped: 'yes' }).capped, false);
});

test('round 19: drug-test history and the 14-day signal span the person in recovery before and after a rejoin', () => {
  const dk = loadModule('src/lib/dayKeys.ts', {});
  const scores = loadModule('src/lib/scores.ts', { './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}),  '@/lib/dates': { ...dk, isThisMonth: () => false, isThisWeek: () => false }, './milestone': loadModule('src/lib/milestone.ts', {}) });
  const signals = loadModule('src/lib/signals.ts', { './serverClock': serverClock, './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}),  './dayKeys': dk });
  const now = new Date();
  const s: any = {
    members: [{ id: 'old', name: 'Sam ', role: 'recovery', left: true }, { id: 'mom', name: 'Ann', role: 'parent', userId: 'u1' }, { id: 'new', name: 'sam', role: 'recovery', userId: 'u2' }],
    drugTests: [{ id: 't1', memberId: 'old', day: dk.dayKey(dk.addDays(now, -3)), result: 'positive', substances: ['opioids'] }, { id: 't2', memberId: 'mom', day: dk.dayKey(now), result: 'positive', substances: ['x'] }],
    appointments: [], medications: [], doseLogs: [], checkIns: [], meetings: [], meetingGoals: {},
  };
  assert.deepEqual(scores.recoveryMemberIds(s), ['new', 'old']);
  // New tests still default to the current row.
  assert.equal(scores.recoveryMember(s).id, 'new');
  const pos = signals.computeSignals({ family: s, scopes: { tests: true }, tasks: [], messages: [], orgId: 'o', now }).find((x: any) => x.key === 'positiveTest');
  assert.ok(pos, 'a positive from before the rejoin still raises the signal');
  assert.equal(pos.params.count, 1); // a helper's own test isn't theirs
});

test('round 20: a rejoin keeps one person\'s test history, never another recovery member\'s', () => {
  const dk = loadModule('src/lib/dayKeys.ts', {});
  const rr = loadModule('src/lib/recoveryRows.ts', {});
  const scores = loadModule('src/lib/scores.ts', { './recoveryRows': rr, '@/lib/dates': { ...dk, isThisMonth: () => false, isThisWeek: () => false }, './milestone': loadModule('src/lib/milestone.ts', {}) });
  const signals = loadModule('src/lib/signals.ts', { './serverClock': serverClock, './recoveryRows': rr, './dayKeys': dk });
  const now = new Date();
  const jake = { id: 'jake', name: 'Jake', role: 'recovery', left: true };
  const emma = { id: 'emma', name: 'Emma', role: 'recovery', userId: 'u2' };
  const emmaBefore = { id: 'emma0', name: ' EMMA', role: 'recovery', left: true };
  const leo = { id: 'leo', name: 'Leo', role: 'recovery', userId: 'u3' };
  // A removed row with another name is someone else; one with the same name (case and spaces aside) is her.
  assert.deepEqual(scores.recoveryMemberIds({ members: [jake, emma] }), ['emma']);
  assert.deepEqual(scores.recoveryMemberIds({ members: [jake, emmaBefore, emma] }), ['emma', 'emma0']);
  // A second active recovery member is never merged in.
  assert.deepEqual(scores.recoveryMemberIds({ members: [emma, leo] }), ['emma']);
  // Nobody active: the removed row itself, and only that person's other rows.
  assert.deepEqual(scores.recoveryMemberIds({ members: [jake, { ...emmaBefore, name: 'Jake' }] }), ['jake', 'emma0']);
  assert.deepEqual(scores.recoveryMemberIds({ members: [] }), []);
  // Jake's positive doesn't raise Emma's practice signal.
  const s: any = { members: [jake, emma], appointments: [], medications: [], doseLogs: [], checkIns: [], meetings: [], meetingGoals: {},
    drugTests: [{ id: 'b', memberId: 'jake', day: dk.dayKey(dk.addDays(now, -2)), result: 'positive', substances: ['fentanyl'] }, { id: 'a', memberId: 'emma', day: dk.dayKey(now), result: 'negative', substances: [] }] };
  const keys = signals.computeSignals({ family: s, scopes: { tests: true }, tasks: [], messages: [], orgId: 'o', now }).map((x: any) => x.key);
  assert.ok(!keys.includes('positiveTest'), keys.join(','));
});

test('round 21: a new item defaults to the person in recovery only while they are in the family', () => {
  const dk = loadModule('src/lib/dayKeys.ts', {});
  const scores = loadModule('src/lib/scores.ts', { './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}), '@/lib/dates': { ...dk, isThisMonth: () => false, isThisWeek: () => false }, './milestone': loadModule('src/lib/milestone.ts', {}) });
  const sam = { id: 'sam', name: 'Sam', role: 'recovery', left: true };
  const mom = { id: 'mom', name: 'Ann', role: 'parent', userId: 'u' };
  // Only a removed row: the item goes to you, not to someone nobody can act for.
  assert.equal(scores.recoveryDefault({ members: [sam, mom] }, 'mom'), 'mom');
  assert.equal(scores.recoveryDefault({ members: [sam, mom, { ...sam, id: 'sam2', left: undefined }] }, 'mom'), 'sam2');
  assert.equal(scores.recoveryDefault({ members: [mom] }, 'mom'), 'mom');
});

test('round 21: the negative streak and test history order do not depend on the read order', () => {
  const dt = loadModule('src/lib/drugTests.ts', { '@/theme': { colors: {} } });
  const neg = { id: 'b', memberId: 'r', day: '2026-10-31', result: 'negative', createdAt: '2026-10-31T09:00:00Z' };
  const pos = { id: 'a', memberId: 'r', day: '2026-10-31', result: 'positive', createdAt: '2026-10-31T17:00:00Z' };
  const prev = { id: 'c', memberId: 'r', day: '2026-10-30', result: 'negative', createdAt: '2026-10-30T09:00:00Z' };
  const orders = [[pos, neg, prev], [neg, pos, prev], [prev, neg, pos], [neg, prev, pos], [prev, pos, neg], [pos, prev, neg]];
  // The positive logged later that day is the newest: no streak, whatever order the tests were read in.
  for (const o of orders) assert.equal(dt.negativeStreak(o), 0);
  for (const o of orders) assert.deepEqual([...o].sort(dt.newestFirst).map((x: any) => x.id), ['a', 'b', 'c']);
  // A negative logged after the positive on the same day starts a new streak of 1.
  const later = { ...neg, createdAt: '2026-10-31T20:00:00Z' };
  for (const o of [[pos, later, prev], [later, pos, prev], [prev, pos, later]]) assert.equal(dt.negativeStreak(o), 1);
});

test('round 22: a practice sees who logged a test without crediting itself or leaving a blank name', () => {
  const dt = loadModule('src/lib/drugTests.ts', { '@/theme': { colors: {} } });
  const staff = (id: string) => (id === 'mine' ? 'Dr. Lee' : '');
  const member = (id: string) => (id === 'mom' ? 'Ann' : undefined);
  const base = { id: 'x', memberId: 'r', day: '2026-10-31', result: 'negative', createdAt: '' };
  assert.deepEqual(dt.testLogger({ ...base, labId: 'l', loggedByStaffId: 'mine' }, staff, member), { by: 'lab' });
  assert.deepEqual(dt.testLogger({ ...base, loggedByStaffId: 'mine' }, staff, member), { by: 'staff', name: 'Dr. Lee' });
  // Another practice's staff (not in this practice's list): not "your practice".
  assert.deepEqual(dt.testLogger({ ...base, loggedByStaffId: 'theirs' }, staff, member), { by: 'otherPro' });
  assert.deepEqual(dt.testLogger({ ...base, loggedByMemberId: 'mom' }, staff, member), { by: 'member', name: 'Ann' });
  // A deleted member row, or nobody recorded: the program, never "Logged by " with no name.
  assert.deepEqual(dt.testLogger({ ...base, loggedByMemberId: 'gone' }, staff, member), { by: 'program' });
  assert.deepEqual(dt.testLogger(base, staff, member), { by: 'program' });
});

test('round 22: approvals needed is saved between 1 and 10 and a stored value reads as the server reads it', () => {
  const fr = loadModule('src/lib/financeRules.ts', {});
  assert.equal(fr.parseApprovals('3000000000'), 10);
  assert.equal(fr.parseApprovals('99999999999999999999999'), 10);
  assert.equal(fr.parseApprovals('2'), 2);
  assert.equal(fr.parseApprovals(''), 1);
  assert.equal(fr.parseApprovals('0'), 1);
  assert.equal(fr.parseApprovals('3 people'), 3);
  // Read as the server's vote check reads it.
  for (const bad of [-1, 1.5, '2', null, undefined, NaN]) assert.equal(fr.approvalsNeeded({ approvalsNeeded: bad }), 2, String(bad));
  assert.equal(fr.approvalsNeeded(null), 2);
  assert.equal(fr.approvalsNeeded({}), 2);
  assert.equal(fr.approvalsNeeded({ approvalsNeeded: 0 }), 1);
  assert.equal(fr.approvalsNeeded({ approvalsNeeded: 1 }), 1);
  assert.equal(fr.approvalsNeeded({ approvalsNeeded: 11 }), 11);
  assert.equal(fr.approvalsNeeded({ approvalsNeeded: 3000000000 }), 999999);
  assert.equal(fr.approvalsNeeded({ approvalsNeeded: Infinity }), 999999);
  // With the approvers who can vote: a huge value means everyone, 0 still needs one.
  assert.equal(fr.neededWith({ approvalsNeeded: 3000000000 }, 3), 3);
  assert.equal(fr.neededWith({ approvalsNeeded: 11 }, 2), 2);
  assert.equal(fr.neededWith({ approvalsNeeded: 0 }, 2), 1);
  assert.equal(fr.neededWith({ approvalsNeeded: 2 }, 0), 1);
  assert.equal(fr.neededWith({ approvalsNeeded: 'x' }, 4), 2);
});

test('round 23: the Pact money line says "1 approval", not "1 approvals", in both languages', async () => {
  const { readFileSync } = await import('node:fs');
  const i18next = (await import('i18next')).default.createInstance();
  const res = (l: string) => ({ together: JSON.parse(readFileSync(`src/locales/${l}/together.json`, 'utf8')) });
  await i18next.init({ lng: 'en', fallbackLng: 'en', resources: { en: res('en'), es: res('es') }, interpolation: { escapeValue: false } });
  const line = (lng: string, count: number) => i18next.getFixedT(lng, 'together')('pact.moneyRulesSub', { cap: '$600', count });
  assert.equal(line('en', 1), 'Up to $600 a month · 1 approval');
  assert.equal(line('en', 2), 'Up to $600 a month · 2 approvals');
  assert.equal(line('es', 1), 'Hasta $600 al mes · 1 aprobación');
  assert.equal(line('es', 3), 'Hasta $600 al mes · 3 aprobaciones');
});

test('round 24: a Coach answer or blocked-count bump that arrives after a move to another family is dropped', async () => {
  const { forFamily } = loadModule('src/lib/familyGuard.ts', {});
  const add = (text: string) => (s: any) => ({ ...s, coach: [...s.coach, { from: 'coach', text }] });
  const fam: any = { familyId: 'fam', coach: [{ from: 'me', text: 'question about my son' }], chatBlockedCount: 0 };
  const fam2: any = { familyId: 'fam2', coach: [], chatBlockedCount: 0 };
  // Asked in fam; the answer comes back after a background read moved the person to fam2.
  const late = forFamily('fam', add('AI answer about fam'));
  assert.equal(late(fam2), fam2);
  assert.deepEqual(late(fam).coach.map((c: any) => c.text), ['question about my son', 'AI answer about fam']);
  const bump = forFamily('fam', (s: any) => ({ ...s, chatBlockedCount: s.chatBlockedCount + 1 }));
  assert.equal(bump(fam2).chatBlockedCount, 0);
  assert.equal(bump(fam).chatBlockedCount, 1);
  // The offline demo has no family id: still written.
  assert.equal(forFamily(undefined, add('x'))({ coach: [] }).coach.length, 1);
  // The screens route every such write through the guard.
  const { readFileSync } = await import('node:fs');
  const coach = readFileSync('app/(tabs)/coach.tsx', 'utf8');
  assert.match(coach, /update\(forFamily\(fid, \(s\) => \(\{ \.\.\.s, coach: \[\.\.\.s\.coach, msg\] \}\)\)\)/);
  // Every answer (a reply or a failure) goes through answer(), which pushes into the family asked in.
  for (const line of ["const msg = push(m, fid);", "answer({ from: 'coach', text: reply })", "answer({ from: 'coach', text: coachFailureText(e) })"]) assert.ok(coach.includes(line), line);
  const chat = readFileSync('app/(tabs)/chat.tsx', 'utf8');
  assert.equal((chat.match(/chatBlockedCount: s\.chatBlockedCount \+ 1/g) ?? []).length, (chat.match(/forFamily\(state\.familyId, \(s\) => \(\{ \.\.\.s, chatBlockedCount/g) ?? []).length);
});

test('round 24: the admin crisis-Plus switch reads the setting as the database does', () => {
  const { flagOn } = loadModule('src/lib/configFlag.ts', {});
  for (const on of [true, 'true', 'TRUE', ' on ', 'yes', 'Y', 'ye', 't', 'tr', 'tru', '1', '\t\n\r\v\f true \f', 'On']) assert.equal(flagOn(on), true, JSON.stringify(on));
  for (const off of [false, 0, 1, 1.0, 2, -1, 1.5, '', ' ', 'false', 'no', 'off', '0', 'yes!', 'truee', 'o', 'n', ' true', null, undefined, {}, [true], NaN]) assert.equal(flagOn(off), false, JSON.stringify(off));
});

test('round 24: the waiting-for-approval screens scroll, so Sign out and Delete stay reachable on a short screen', () => {
  const el = (type: any, props: any) => ({ type, props });
  const tag = (name: string) => Object.assign(() => null, { tag: name });
  const ui = { Body: tag('Body'), Button: tag('Button'), Card: tag('Card'), H1: tag('H1'), Small: tag('Small') };
  const deps = (extra: any = {}) => ({
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: tag('Fragment') },
    '@expo/vector-icons': { Ionicons: tag('Ionicons') }, '@/components/AccountSection': { AccountSection: tag('AccountSection') },
    react: { useEffect: () => {}, useRef: (v: any) => ({ current: v }), useState: (v: any) => [v, () => {}] }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { ScrollView: tag('ScrollView'), View: tag('View') }, 'react-native-safe-area-context': { SafeAreaView: tag('SafeAreaView') },
    '@/components/ConfirmButton': { ConfirmButton: tag('ConfirmButton') }, '@/lib/pendingRequest': { rememberPendingRequest: async () => {}, forgetPendingRequest: async () => {} }, '@/lib/supabase': { supabase: null },
    '@/components/ui': ui, '@/store/FamilyStore': { useFamily: () => ({ pendingFamilyName: 'Lee', refresh: async () => {}, poll: async () => {}, signOut: () => {} }) },
    '@/theme': { colors: {}, space: (n: number) => n * 4 }, ...extra,
  });
  const find = (node: any, name: string): any[] => {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap((n) => find(n, name));
    return [...(node.type?.tag === name ? [node] : []), ...find(node.props?.children, name)];
  };
  for (const path of ['app/pending.tsx', 'app/pro/pending.tsx']) {
    const tree = loadModule(path, deps()).default();
    const scroll = find(tree, 'ScrollView');
    assert.equal(scroll.length, 1, path);
    assert.equal(find(scroll[0], 'AccountSection').length, 1, path);
    assert.equal(scroll[0].props.contentContainerStyle.flexGrow, 1, path);
  }
});

test('round 24: onboarding takes 0 to 36500 days, and an impossible count stops before the family is made', () => {
  const form = loadModule('src/lib/onboardingForm.ts', {});
  assert.equal(form.parseDays(''), undefined);
  assert.equal(form.parseDays('  '), undefined);
  assert.equal(form.parseDays('0'), 0);
  assert.equal(form.parseDays('30'), 30);
  assert.equal(form.parseDays('36500'), 36500);
  for (const bad of ['36501', '1000000', '20230115', '1e12', '-3', '2.5', 'abc', 'Infinity']) assert.equal(form.parseDays(bad), null, bad);
});

test('round 24: the practice header counts the families the caseload shows (not an SOS link that ran out)', async () => {
  const dk = loadModule('src/lib/dayKeys.ts', {});
  const fam = (name: string) => ({ familyName: name, members: [], meetings: [], checkIns: [], wins: [], drugTests: [], appointments: [], medications: [], doseLogs: [] });
  const link = (familyId: string, extra: any = {}) => ({ id: familyId, familyId, status: 'active', kind: 'ongoing', scopes: {}, ...extra });
  const past = new Date(Date.now() - 3600e3).toISOString();
  const future = new Date(Date.now() + 3600e3).toISOString();
  const pro = { org: { id: 'o' }, tasks: [], messages: [], sessions: [],
    cases: [{ link: link('a'), family: fam('A') }, { link: link('b', { kind: 'crisis', expiresAt: past }), family: fam('B') }, { link: link('c', { kind: 'crisis', expiresAt: future }), family: fam('C') }] };
  const { useCaseload } = loadModule('src/store/useCaseload.ts', {
    '@/lib/serverClock': serverClock, react: { useMemo: (fn: any) => fn() }, '@/lib/dates': dk, '@/store/ProStore': { usePro: () => ({ pro }) }, '@/lib/recoveryDays': { daysInRecovery: () => null },
    '@/lib/signals': { awaitingReplySince: () => null, caseStatus: () => 'green', computeSignals: () => [], medianReplyHours: () => null },
  });
  assert.deepEqual(useCaseload().rows.map((r: any) => r.c.family.familyName), ['A', 'C']);
  const { readFileSync } = await import('node:fs');
  const src = readFileSync('app/pro/(tabs)/practice.tsx', 'utf8');
  assert.ok(src.includes("t('familiesCount', { count: rows.length })"));
  assert.ok(!src.includes('pro.cases.length'));
});

test('round 24: counts of 1 read in the singular in both languages', async () => {
  const { readFileSync } = await import('node:fs');
  const i18next = (await import('i18next')).default.createInstance();
  const load = (l: string) => Object.fromEntries(['together', 'pro', 'letters'].map((ns) => [ns, JSON.parse(readFileSync(`src/locales/${l}/${ns}.json`, 'utf8'))]));
  await i18next.init({ lng: 'en', fallbackLng: 'en', resources: { en: load('en'), es: load('es') }, interpolation: { escapeValue: false } });
  const t = (lng: string, ns: string, key: string, o: any) => i18next.getFixedT(lng, ns)(key, o);
  const cases: [string, string, any, string, string, string, string][] = [
    ['together', 'meeting.unsigned', {}, 'The pact is waiting for 1 signature', 'The pact is waiting for 2 signatures', 'Al pacto le falta 1 firma', 'Al pacto le faltan 2 firmas'],
    ['together', 'hub.pactWaiting', { version: 3 }, '1 still to sign version 3', '2 still to sign version 3', 'Falta 1 por firmar la versión 3', 'Faltan 2 por firmar la versión 3'],
    ['pro', 'journey.earlierMessages', {}, "1 earlier message with previous providers is part of this family's history.", "2 earlier messages with previous providers are part of this family's history.",
      '1 mensaje con proveedores anteriores forma parte del historial de esta familia.', '2 mensajes con proveedores anteriores forman parte del historial de esta familia.'],
    ['letters', 'words', { minutes: 1 }, '1 word · about 1 min to read aloud · keep it to one page', '2 words · about 1 min to read aloud · keep it to one page', '1 palabra · unos 1 min para leerla en voz alta · que quepa en una página', '2 palabras · unos 1 min para leerla en voz alta · que quepa en una página'],
    ['together', 'trust.daysOf', { done: 0 }, '0 of 1 day', '0 of 2 days', '0 de 1 día', '0 de 2 días'],
  ];
  for (const [ns, key, o, en1, en2, es1, es2] of cases) {
    assert.equal(t('en', ns, key, { ...o, count: 1 }), en1);
    assert.equal(t('en', ns, key, { ...o, count: 2 }), en2);
    assert.equal(t('es', ns, key, { ...o, count: 1 }), es1);
    assert.equal(t('es', ns, key, { ...o, count: 2 }), es2);
  }
});

test('round 25: message composers stop at 4000 characters and keep longer text with a message', async () => {
  const { LIMITS, overLimit } = loadModule('src/lib/limits.ts', {});
  assert.equal(LIMITS.message, 4000);
  assert.equal(overLimit('a'.repeat(4000), 4000), false);
  assert.equal(overLimit('a'.repeat(4001), 4000), true);
  // Counted as Postgres counts (characters, not UTF-16 units): 4000 emoji fit.
  assert.equal(overLimit('😀'.repeat(4000), 4000), false);
  const { readFileSync } = await import('node:fs');
  for (const f of ['app/(tabs)/chat.tsx', 'src/components/care/Thread.tsx', 'src/components/pro/ProChat.tsx']) {
    const src = readFileSync(f, 'utf8');
    // Cut in code points as typed (round 26), not by a native maxLength that counts UTF-16 units.
    assert.ok(/limitTyped\(text, v, LIMITS\.message\)/.test(src) && !src.includes('maxLength={LIMITS.message}'), f);
    // The guard runs before the text is cleared or sent.
    const send = src.slice(src.indexOf('const send'));
    assert.ok(send.indexOf('overLimit(body, LIMITS.message)') > 0 && send.indexOf('overLimit(body, LIMITS.message)') < send.indexOf("setText('')"), f);
  }
  for (const l of ['en', 'es']) assert.match(JSON.parse(readFileSync(`src/locales/${l}/common.json`, 'utf8')).errors.tooLong, /\{\{max\}\}/);
});

test('round 25: every typed field with a database length check stops at the same length', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const { LIMITS } = loadModule('src/lib/limits.ts', {});
  const sql = readdirSync('supabase/migrations').map((f) => readFileSync(`supabase/migrations/${f}`, 'utf8')).join('\n');
  // The limits are the migrations' own numbers.
  assert.match(sql, new RegExp(`char_length\\(note\\) <= ${LIMITS.testNote}`));
  assert.match(sql, new RegExp(`char_length\\(recipient\\) <= ${LIMITS.letterRecipient}`));
  assert.match(sql, new RegExp(`char_length\\(body\\) <= ${LIMITS.letterBody}`));
  assert.match(sql, new RegExp(`char_length\\(summary\\) between 1 and ${LIMITS.conversationSummary}`));
  assert.match(sql, new RegExp(`char_length\\(note\\) <= ${LIMITS.handoffNote}`));
  assert.match(sql, new RegExp(`char_length\\(care_end_note\\) <= ${LIMITS.careEndNote}`));
  assert.match(sql, new RegExp(`\\{4,${LIMITS.kitCode}\\}`));
  const fields: [string, string, number][] = [
    ['app/tools/drug-tests.tsx', 'LIMITS.testNote', 1],
    ['src/components/pro/ProTests.tsx', 'LIMITS.testNote', 1],
    ['app/tools/letters.tsx', 'LIMITS.letterBody', 1],
    ['app/tools/letters.tsx', 'LIMITS.letterRecipient', 1],
    ['app/tools/insights.tsx', 'LIMITS.conversationSummary', 1],
    ['src/components/pro/ProJourney.tsx', 'LIMITS.handoffNote', 1],
    ['src/components/pro/ProJourney.tsx', 'LIMITS.careEndNote', 1],
    ['src/components/pro/InviteToPractice.tsx', 'LIMITS.handoffNote', 1],
  ];
  for (const [f, lim, n] of fields) {
    const src = readFileSync(f, 'utf8');
    assert.equal((src.match(new RegExp(`limitTyped\\([\\w.]+, v, ${lim.replace('.', '\\.')}\\)`, 'g')) ?? []).length, n, `${f} ${lim}`);
    assert.ok(!src.includes(`maxLength={${lim}}`), `${f} ${lim}`);
  }
  // A kit code is plain ASCII by its pattern, so a native maxLength counts it right.
  assert.ok(readFileSync('app/tools/drug-tests.tsx', 'utf8').includes('maxLength={LIMITS.kitCode}'));
  // A suggestion swapped into a letter can grow it past what was typed: the save keeps the text and says so.
  const letters = readFileSync('app/tools/letters.tsx', 'utf8');
  const save = letters.slice(letters.indexOf('const save = '), letters.indexOf('const feedback'));
  // (Round 69: the save goes through the store's awaited save.)
  assert.ok(save.indexOf('overLimit(l.body, LIMITS.letterBody)') > 0 && save.indexOf('overLimit(l.body') < save.indexOf('saveFamily('));
  assert.match(save, /tooLong\(l\.id\)/);
  assert.match(letters, /const tooLong = \(id: string\) => setErr\(\{ id, text: t\('common:errors\.tooLong'/);
});

test('round 25: late Insights reads, the re-read after a note, letter feedback and receipt photos stay in their own family', async () => {
  const { readFileSync } = await import('node:fs');
  const fnBody = (src: string, start: string, end: string) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)));
  const insights = readFileSync('app/tools/insights.tsx', 'utf8');
  const readNow = fnBody(insights, 'const readNow = async', 'const saveLog');
  // The family is taken before the first await, and every write after it goes through the guard.
  assert.ok(readNow.indexOf('const fid = state.familyId') < readNow.indexOf('await '));
  assert.equal((readNow.match(/update\(/g) ?? []).length, (readNow.match(/update\(forFamily\(fid,/g) ?? []).length);
  const setEnabled = fnBody(insights, 'const setEnabled = async', 'const refresh');
  assert.ok(setEnabled.indexOf('const fid = state.familyId') < setEnabled.indexOf('await '));
  assert.match(setEnabled, /update\(forFamily\(fid, \(s\) => \(\{ \.\.\.s, insightsEnabled: on \}\)\)\)/);
  // The 1.5 s re-read only starts if the same family is still open.
  const saveLog = fnBody(insights, 'const saveLog', 'const myCoaching');
  assert.match(saveLog, /setTimeout\(\(\) => \{\s*if \(familyNow\.current === fid\) void refresh\(\);/);
  assert.match(insights, /familyNow\.current = state\.familyId;/);
  const letters = readFileSync('app/tools/letters.tsx', 'utf8');
  const feedback = fnBody(letters, 'const feedback = async', 'const useSuggestion');
  assert.ok(feedback.indexOf('const fid = state.familyId') < feedback.indexOf('await readDocument'));
  assert.match(feedback, /saveFamily\(\s*forFamily\(fid, \(s\) => \{/);
  // Dropped for another family: the editor isn't reopened with it either.
  assert.match(feedback, /let kept = false;/);
  const receipt = readFileSync('src/components/ReceiptAttach.tsx', 'utf8');
  const attach = fnBody(receipt, 'const attach = async', 'const confirmWithoutPhoto');
  assert.ok(attach.indexOf('const fid = state.familyId') < attach.indexOf('await '));
  assert.match(attach, /update\(forFamily\(fid, /);

  // The guard itself: the letter feedback write lands in the family it was asked in, and nowhere else.
  const { forFamily } = loadModule('src/lib/familyGuard.ts', {});
  let ran = false;
  const write = forFamily('fam', (s: any) => {
    ran = true;
    return { ...s, letters: [{ id: 'l1', feedback: 'x' }] };
  });
  const other = { familyId: 'other', letters: [] };
  assert.equal(write(other), other);
  assert.equal(ran, false);
  assert.equal(write({ familyId: 'fam', letters: [] }).letters.length, 1);
});

test('round 25: money amounts must fit numeric(10,2) above 0, and a wrong one keeps the text with a message', async () => {
  const { readFileSync } = await import('node:fs');
  const { centsAmount, MONEY } = loadModule('src/lib/limits.ts', {});
  const { parseAmount } = loadModule('src/components/amount.ts', {});
  const read = (s: string) => centsAmount(parseAmount(s));
  assert.equal(read('12,50'), 12.5);
  assert.equal(read('0.01'), 0.01);
  assert.equal(read('99,999,999.99'), 99999999.99);
  assert.equal(read('99.999.999,99'), 99999999.99);
  // Rounded to cents first, as the column stores it.
  assert.equal(read('10.4567'), 10.46);
  // Three digits after one dot are thousands, as in much of the Spanish-speaking world.
  assert.equal(read('1.250'), 1250);
  assert.equal(read('0.004'), null);
  assert.equal(read('0'), null);
  assert.equal(read(''), null);
  assert.equal(read('abc'), null);
  assert.equal(read('100000000'), null);
  assert.equal(read('99999999.996'), null);
  assert.equal(centsAmount(Infinity), null);
  assert.deepEqual({ ...MONEY }, { min: 0.01, max: 99999999.99 });
  const sql = readFileSync('supabase/migrations/20260923000000_familybridge_core.sql', 'utf8') + readFileSync('supabase/migrations/20261013000000_together.sql', 'utf8');
  assert.match(sql, /amount numeric\(10,\s*2\)/);
  for (const f of ['app/tools/finances.tsx', 'app/tools/ask.tsx']) {
    const src = readFileSync(f, 'utf8');
    assert.match(src, /centsAmount\(parseAmount\(amount\)\)/, f);
    assert.match(src, /if \(n === null\) return setAmountErr\(true\);/, f);
    assert.match(src, /t\('common:errors\.amountRange'\)/, f);
    // The guard comes before the write and before the field is emptied.
    assert.ok(src.indexOf('setAmountErr(true)') < src.indexOf("setAmount('')"), f);
  }
  for (const l of ['en', 'es']) assert.ok(JSON.parse(readFileSync(`src/locales/${l}/common.json`, 'utf8')).errors.amountRange);
});

test('round 25: a refill is due in 1 to 3650 days or not at all, and a wrong number keeps the text with a message', async () => {
  const { readFileSync } = await import('node:fs');
  const { parseRefillDays, MAX_REFILL_DAYS } = loadModule('src/lib/limits.ts', {});
  assert.equal(MAX_REFILL_DAYS, 3650);
  assert.equal(parseRefillDays(''), undefined);
  assert.equal(parseRefillDays('  '), undefined);
  assert.equal(parseRefillDays('30'), 30);
  assert.equal(parseRefillDays(' 1 '), 1);
  assert.equal(parseRefillDays('3650'), 3650);
  assert.equal(parseRefillDays('3651'), null);
  assert.equal(parseRefillDays('9999'), null);
  assert.equal(parseRefillDays('0'), null);
  assert.equal(parseRefillDays('-5'), null);
  assert.equal(parseRefillDays('1.5'), null);
  assert.equal(parseRefillDays('1e3'), null);
  const src = readFileSync('app/tools/medications.tsx', 'utf8');
  assert.match(src, /maxLength=\{String\(MAX_REFILL_DAYS\)\.length\}/);
  const save = src.slice(src.indexOf('const save = '), src.indexOf('const setShareFor'));
  assert.ok(save.indexOf('if (days === null) return setRefillErr(true);') < save.indexOf('saveEdit('));
  assert.match(src, /t\('sheet\.refillInvalid'\)/);
  for (const l of ['en', 'es']) assert.match(JSON.parse(readFileSync(`src/locales/${l}/medications.json`, 'utf8')).sheet.refillInvalid, /3650/);
});

test('round 25: a JSON number never turns a setting on, only JSON true and the on strings do', () => {
  const { flagOn } = loadModule('src/lib/configFlag.ts', {});
  // JSON.parse gives the same JS number for 1 and 1.0, so neither can count.
  assert.equal(flagOn(JSON.parse('1')), false);
  assert.equal(flagOn(JSON.parse('1.0')), false);
  assert.equal(flagOn(JSON.parse('true')), true);
  assert.equal(flagOn(JSON.parse('"1"')), true);
  assert.equal(flagOn(JSON.parse('"on"')), true);
});

test('round 26: limited fields cut typed text in code points, so emoji count once as the database counts them', async () => {
  const { readFileSync } = await import('node:fs');
  const { clip, overLimit, LIMITS } = loadModule('src/lib/limits.ts', {});
  // 3980 letters and 20 emoji are 4000 characters for char_length (4020 UTF-16 units): all kept.
  const msg = 'a'.repeat(3980) + '😀'.repeat(20);
  assert.equal(msg.length, 4020);
  assert.equal(clip(msg, LIMITS.message), msg);
  assert.equal(overLimit(msg, LIMITS.message), false);
  // One more is cut at a whole emoji, never half of one.
  const over = clip(msg + '😀', LIMITS.message);
  assert.equal(Array.from(over).length, 4000);
  assert.equal(over, msg);
  assert.equal(clip('ab😀c', 3), 'ab😀');
  assert.equal(clip('abc', 3), 'abc');
  // No LIMITS field left on a native maxLength, except the ASCII kit code.
  for (const f of ['app/(tabs)/chat.tsx', 'src/components/care/Thread.tsx', 'src/components/pro/ProChat.tsx', 'app/tools/letters.tsx', 'app/tools/insights.tsx', 'app/tools/drug-tests.tsx', 'src/components/pro/ProTests.tsx', 'src/components/pro/ProJourney.tsx', 'src/components/pro/InviteToPractice.tsx']) {
    const src = readFileSync(f, 'utf8');
    const native = src.match(/maxLength=\{LIMITS\.(\w+)\}/g) ?? [];
    assert.deepEqual(native.filter((m) => m !== 'maxLength={LIMITS.kitCode}'), [], f);
    assert.match(src, /limitTyped\([\w.]+, v, LIMITS\.\w+\)/, f);
  }
  // The letter's recipient is cut the same way, not with a UTF-16 slice.
  assert.match(readFileSync('app/tools/letters.tsx', 'utf8'), /recipient: limitTyped\(editing\.recipient, v, LIMITS\.letterRecipient\)/);
});

test('round 26: a receipt photo is not uploaded once another family is open', async () => {
  const { readFileSync } = await import('node:fs');
  const uploads: string[] = [];
  const receipts = loadModule(
    'src/lib/receipts.ts',
    {
      'expo-image-picker': { UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' } },
      'react-native': { Platform: { OS: 'ios' } },
      '@/lib/webImagePick': { pickWebImages: async () => [] },
      '@/lib/supabase': { supabase: { storage: { from: () => ({ upload: async (path: string) => (uploads.push(path), { error: null }) }) } } },
    },
    { fetch: async () => ({ arrayBuffer: async () => new ArrayBuffer(4) }) },
  );
  // Moved while the photo was read: nothing reaches the bucket.
  assert.equal(await receipts.uploadReceipt('famA', 'req1', 'file:///p.jpg', () => false), null);
  assert.deepEqual(uploads, []);
  // Still the same family: uploaded to its folder as before (and the old three-argument call still works).
  const path = await receipts.uploadReceipt('famA', 'req1', 'file:///p.jpg', () => true);
  assert.match(path, /^famA\/req1-\d+\.jpg$/);
  assert.match(await receipts.uploadReceipt('famA', 'req2', 'file:///p.jpg'), /^famA\/req2-/);
  assert.equal(uploads.length, 2);

  const src = readFileSync('src/components/ReceiptAttach.tsx', 'utf8');
  const attach = src.slice(src.indexOf('const attach = async'), src.indexOf('const decide = async'));
  assert.match(src, /familyNow\.current = state\.familyId;/);
  // Checked once the picker returns, before anything else happens…
  assert.ok(attach.indexOf('if (!picked || !stillOpen(fid)()) return;') > attach.indexOf('await pickMoneyFile'));
  assert.ok(attach.indexOf('if (!picked || !stillOpen(fid)()) return;') < attach.indexOf('setBusy(true)'));
  // …and handed to the upload, which checks again right before it sends; a skipped upload writes nothing.
  assert.match(attach, /uploadReceipt\(fid, request\.id, picked\.uri, stillOpen\(fid\)/);
  assert.ok(attach.indexOf('if (path === null) return;') < attach.indexOf('save(forFamily(fid,'));
});

test('round 26: Get feedback and a suggestion never take a letter past 20,000 characters', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync('app/tools/letters.tsx', 'utf8');
  const feedback = src.slice(src.indexOf('const feedback = async'), src.indexOf('const useSuggestion'));
  // Checked before the AI read (nothing spent on a letter that can't be stored)…
  const first = feedback.indexOf('if (overLimit(editing.body, LIMITS.letterBody)) return tooLong(editing.id);');
  assert.ok(first > 0 && first < feedback.indexOf('ai.request()'));
  // …and on the latest text before withFeedback stores it.
  const late = feedback.indexOf('overLimit(editingNow.current.body, LIMITS.letterBody)) return tooLong(asked.id);');
  assert.ok(late > feedback.indexOf('await readDocument') && late < feedback.indexOf('withFeedback('));
  // A suggestion that would go over is refused with the same message, and the text is left as it was.
  const swap = src.slice(src.indexOf('const useSuggestion'), src.indexOf('const remove'));
  assert.ok(swap.indexOf('if (overLimit(body, LIMITS.letterBody)) return tooLong(editing.id);') < swap.indexOf('setEditing('));

  // The rule itself: a swap that lands exactly on the limit is fine, one past it is over.
  const { overLimit, LIMITS } = loadModule('src/lib/limits.ts', {});
  const body = 'x'.repeat(LIMITS.letterBody - 3) + 'abc';
  assert.equal(overLimit(body.replace('abc', 'xyz'), LIMITS.letterBody), false);
  assert.equal(overLimit(body.replace('abc', 'abcd'), LIMITS.letterBody), true);
});

test('round 26: the free Insights count belongs to one family, and a late read for the family before shows nothing on the new one', async () => {
  const { readFileSync } = await import('node:fs');
  // A tiny hook runner: state and refs keep their slot from one render to the next.
  const slots: any[] = [];
  let at = 0;
  const react = {
    useState: (init: any) => {
      const k = at++;
      if (!(k in slots)) slots[k] = init;
      return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)];
    },
    useRef: (init: any) => {
      const k = at++;
      if (!(k in slots)) slots[k] = { current: init };
      return slots[k];
    },
    useCallback: (fn: any) => fn,
  };
  const fam = { state: { familyId: 'famA' } as any, mode: 'synced' };
  const answers: Record<string, (v: any) => void> = {};
  const supabase = { rpc: (_: string, args: any) => new Promise((res) => (answers[args.p_family] = (data) => res({ data, error: null }))) };
  const { useFreeAi } = loadModule('src/lib/freeAi.ts', {
    react,
    'expo-router': { useFocusEffect: () => {} },
    '@/lib/dayKeys': { dayKey: () => '' },
    '@/lib/supabase': { supabase },
    '@/store/FamilyStore': { useFamily: () => fam },
  });
  const render = () => ((at = 0), useFreeAi('insights', false));
  const allowance = (remaining: number) => ({ plus: false, family_plus: false, insights: { limit: 1, used: 1 - remaining, remaining } });

  // Family A reads 1 left.
  let a = render();
  const readA = a.refresh();
  answers.famA(allowance(1));
  assert.equal(await readA, 1);
  assert.equal(render().left, 1);
  // Moved to B: unknown again, not A's count.
  fam.state = { familyId: 'famB' };
  assert.equal(render().left, null);
  // A read for A that ends now is ignored, and A's used-up mark doesn't land on B.
  fam.state = { familyId: 'famA' };
  a = render();
  const late = a.refresh();
  fam.state = { familyId: 'famB' };
  render();
  answers.famA(allowance(0));
  assert.equal(await late, null);
  a.markUsedUp('free_limit');
  const b = render();
  assert.equal(b.left, null);
  assert.equal(b.usedUp, false);
  // B's own read still counts.
  const readB = b.refresh();
  answers.famB(allowance(1));
  assert.equal(await readB, 1);
  assert.equal(render().left, 1);

  // An old callback cannot erase the new family's known count.
  a.markUsedUp('free_limit');
  assert.equal(render().left, 1);
  const zero = render().refresh();
  answers.famB(allowance(0));
  await zero;
  const upgrading = render().checkUsedUp();
  answers.famB({ ...allowance(0), family_plus: true });
  assert.equal(await upgrading, false, 'Plus became active since the zero count');
  assert.equal(render().usedUp, false);

  const older = render().refresh();
  const finishOlder = answers.famB;
  const newer = render().refresh();
  answers.famB(allowance(0));
  await newer;
  finishOlder(allowance(1));
  await older;
  assert.equal(render().left, 0, 'an older read cannot replace a newer count');

  // The Insights screen keeps the late read's error, upgrade mark and re-count off the new family's screen.
  const src = readFileSync('app/tools/insights.tsx', 'utf8');
  const readNow = src.slice(src.indexOf('const readNow = async'), src.indexOf('const saveLog'));
  const c = readNow.slice(readNow.indexOf('} catch (e) {'));
  assert.ok(c.indexOf('if (familyNow.current !== fid) return;') < c.indexOf('free.markUsedUp') && c.indexOf('if (familyNow.current !== fid) return;') < c.indexOf('setErr('));
  assert.match(readNow, /finally \{\s*if \(!plus && familyNow\.current === fid\) void free\.refresh\(\);\s*setBusy\(false\);/);
});

test('round 27: a paste over the limit cuts only what was pasted, never the text already there', () => {
  const { limitTyped, LIMITS } = loadModule('src/lib/limits.ts', {});
  // The audit repro: a paste after "Dear Sam, " in a message 20 short of the limit keeps "Love always, Mom.".
  const prev = 'Dear Sam, '.padEnd(LIMITS.message - 20, 'x') + ' Love always, Mom.';
  const pasted = prev.slice(0, 10) + 'I want you to know how much I love you. ' + prev.slice(10);
  const out = limitTyped(prev, pasted, LIMITS.message);
  assert.ok(out.endsWith(' Love always, Mom.'));
  assert.equal(Array.from(out).length, LIMITS.message);
  assert.ok(out.startsWith('Dear Sam, I want you to know how much I love you. '.slice(0, 10 + LIMITS.message - Array.from(prev).length)));
  assert.equal(out.slice(0, 10) + out.slice(10 + (LIMITS.message - Array.from(prev).length)), prev);
  // Under the limit: taken as typed.
  assert.equal(limitTyped('abc', 'abXc', 10), 'abXc');
  // At the limit, one more letter in the middle is refused; the text stays as it was.
  assert.equal(limitTyped('abcd', 'abXcd', 4), 'abcd');
  // A paste that replaces a selection: the selection goes, the paste is cut to what fits.
  assert.equal(limitTyped('ab--cd', 'abWXYZcd', 6), 'abWXcd');
  // Counted in code points: an emoji pasted at the limit is refused whole, never split.
  assert.equal(limitTyped('abc', 'a😀😀bc', 4), 'a😀bc');
  // Deleting is always taken, even from text that was already over (say, loaded from elsewhere).
  assert.equal(limitTyped('abcdef', 'abdef', 3), 'abdef');
  // A field that was already over takes no new text.
  assert.equal(limitTyped('abcdef', 'abcXdef', 3), 'abcdef');
});

test('round 27: user text cut for a length-checked column is cut in code points, never through an emoji', async () => {
  const { readFileSync } = await import('node:fs');
  const { clip, LIMITS } = loadModule('src/lib/limits.ts', {});
  assert.equal(LIMITS.brandName, 40);
  const { readdirSync } = await import('node:fs');
  assert.ok(readdirSync('supabase/migrations').some((f) => readFileSync(`supabase/migrations/${f}`, 'utf8').includes('char_length(brand_name) <= 40')));
  // 39 letters and an emoji are 40 characters for char_length; a UTF-16 slice would have cut the emoji in half.
  const name = 'a'.repeat(39) + '😀';
  assert.equal(name.slice(0, 40).endsWith('\ud83d'), true);
  assert.equal(clip(name, 40), name);
  const cuts: [string, string[]][] = [
    ['src/components/pro/BrandingCard.tsx', ['clip(name.trim(), LIMITS.brandName)', 'limitTyped(name, v, LIMITS.brandName)']],
    ['app/tools/meeting-run.tsx', ['clip(d.text, 200)', 'clip(topic.trim(), 300)', 'clip(d.text, 300)']],
    ['app/tools/pact.tsx', ['clip(editing.goal.trim(), 300)', 'clip(situation.trim(), 300)', 'clip(words.trim(), 600)', 'clip(`${w.situation}: “${w.words}”`, 600)']],
    ['app/tools/lesson/[key].tsx', ["clip(f('practice'), 600)"]],
    ['app/tools/naloxone.tsx', ['clip(where.trim(), 200)']],
    ['app/tools/alignment-check.tsx', ['clip(need.trim(), 500)']],
    ['app/tools/right-now.tsx', ['clip(note.trim(), 500)']],
    ['app/tools/trust.tsx', ['clip(title.trim(), 120)', 'clip(requirement.trim(), 300)']],
    ['app/tools/outreach.tsx', ['clip(body, 2000)']],
    ['app/tools/live-coach.tsx', ['clip(debrief.cue, LIMITS.conversationSummary)']],
    ['app/tools/ask.tsx', ['clip(note.trim(), 500)', 'clip(line, 600)']],
    ['app/tools/radar.tsx', ['clip(sign.trim(), 200)', 'clip(note.trim(), 500)', 'clip(dateLabel.trim(), 80)']],
    ['app/tools/rehearse.tsx', ["clip(takeCarried(params.topic) ?? '', 600)"]],
  ];
  for (const [f, want] of cuts) {
    const src = readFileSync(f, 'utf8');
    for (const w of want) assert.ok(src.includes(w), `${f}: ${w}`);
    // No UTF-16 cut left on text in these screens (a list's .slice(0, n) is fine).
    const left = src.match(/(\.trim\(\)|text|topic|note|cue|body|ask|`)\.slice\(0, \d+\)/g) ?? [];
    assert.deepEqual(left, [], f);
  }
});

test('round 28: a cut at the limit never splits an emoji people see as one', () => {
  const { clip, limitTyped, cutAt } = loadModule('src/lib/limits.ts', {});
  const emoji = ['👍🏽', '🇺🇸', '👨‍👩‍👧', '❤️'];
  for (const e of emoji) {
    const n = Array.from(e).length;
    assert.ok(n >= 2, e);
    // Pasted with one code point too few left: the whole emoji is left out, never a part of it.
    assert.equal(limitTyped('ab', `a${e}b`, 2 + n - 1), 'ab', e);
    // With room for all of it: kept whole.
    assert.equal(limitTyped('ab', `a${e}b`, 2 + n), `a${e}b`, e);
    // Typed at the end, the same.
    assert.equal(limitTyped('abc', `abc${e}`, 3 + n - 1), 'abc', e);
    // Programmatic cuts back off the same way.
    assert.equal(clip(`xy${e}z`, 2 + n - 1), 'xy', e);
    assert.equal(clip(`xy${e}z`, 2 + n), `xy${e}`, e);
  }
  // Two flags with room for three letters keep the first flag only.
  assert.equal(clip('🇺🇸🇲🇽', 3), '🇺🇸');
  assert.equal(clip('🇺🇸🇲🇽', 4), '🇺🇸🇲🇽');
  // A combining accent stays with its letter.
  assert.equal(clip('café!', 4), 'caf');
  // Plain text is cut exactly where asked.
  assert.equal(cutAt(Array.from('abcdef'), 4), 4);
  assert.equal(clip('a'.repeat(10), 4), 'aaaa');
});

test('round 28: the admin family page lists removed members apart, with the date and nothing to change', async () => {
  const { readFileSync } = await import('node:fs');
  const { splitMembers } = loadModule('src/lib/adminMembers.ts', {});
  const m = (id: string, leftAt?: string | null) => ({ id, name: id, role: 'parent', relation: '', status: 'active', userId: null, email: null, banned: false, leftAt });
  const { current, former } = splitMembers([m('a'), m('old', '2026-09-01T10:00:00Z'), m('b', null), m('older', '2026-08-01T10:00:00Z'), m('newest', '2026-10-15T10:00:00Z')]);
  assert.deepEqual(current.map((x: any) => x.id), ['a', 'b']);
  assert.deepEqual(former.map((x: any) => x.id), ['newest', 'old', 'older']);
  const src = readFileSync('app/admin/family/[id].tsx', 'utf8');
  const formerCard = src.slice(src.indexOf('const formerCard'), src.indexOf('const memberCard'));
  // No role pill, no Change role or Remove for a former member; a dated "Removed" note instead.
  for (const no of ['Pill', 'changeRole', 'removeMember', 'ConfirmButton', 'api.run']) assert.ok(!formerCard.includes(no), no);
  assert.match(formerCard, /t\('removedOn', \{ day: /);
  assert.match(src, /\{current\.map\(memberCard\)\}/);
  assert.match(src, /former\.length \? <Section title=\{t\('formerMembers'\)\}>\{former\.map\(formerCard\)\}<\/Section> : null/);
  for (const l of ['en', 'es']) {
    const a = JSON.parse(readFileSync(`src/locales/${l}/admin.json`, 'utf8'));
    assert.ok(a.formerMembers);
    assert.match(a.removedOn, /\{\{day\}\}/);
  }
});

test('round 28: without Unicode property escapes the emoji-safe cut still loads and keeps accents and emoji whole', () => {
  // An engine that refuses \p{…}: the module falls back to the combining-mark blocks instead of failing to load.
  class NoPropertyEscapes extends RegExp {
    constructor(src: string | RegExp, flags?: string) {
      if (String(src).includes('\\p{')) throw new SyntaxError('Invalid regular expression');
      super(src, flags);
    }
  }
  const { clip } = loadModule('src/lib/limits.ts', {}, { RegExp: NoPropertyEscapes });
  assert.equal(clip('café!', 4), 'caf');
  assert.equal(clip('1️⃣x', 2), '');
  for (const e of ['👍🏽', '🇺🇸', '👨‍👩‍👧', '❤️']) assert.equal(clip(`xy${e}z`, 2 + Array.from(e).length - 1), 'xy', e);
});

test('round 30: an SOS urgent message is never stopped by the client filter; a server refusal says so and points to Call 911, not "check your connection"', async () => {
  const { readFileSync } = await import('node:fs');
  const errs = loadModule('src/lib/errors.ts', { '@/i18n': { __esModule: true, default: { t: (k: string) => k } } });
  assert.equal(errs.urgentSendFailure('blocked by the family respect filter'), 'crisis:sos.filtered');
  // A lost connection, or anything unknown, keeps the "call 911" reminder of the SOS screen.
  assert.equal(errs.urgentSendFailure('TypeError: Network request failed'), 'crisis:sos.sendFailed');
  assert.equal(errs.urgentSendFailure('something odd'), 'crisis:sos.sendFailed');
  assert.equal(errs.urgentSendFailure(null), 'crisis:sos.sendFailed');
  // Other errors the app knows keep their own words.
  assert.equal(errs.urgentSendFailure('JWT expired'), 'auth:errors.signInFirst');

  // The store hands the server's message on instead of a bare false.
  const care = readFileSync('src/store/useCare.ts', 'utf8');
  const send = care.slice(care.indexOf('const sendUrgent'), care.indexOf('return { care,'));
  assert.match(send, /if \(error\) throw new Error\(error\.message/);
  assert.ok(!/if \(error\) return false/.test(send));

  // Round 30 part 2: the screen does not run the client filter at all, since the server lets an urgent family message
  // through it (feff819); the message always goes, and only a real server refusal shows sos.filtered.
  const src = readFileSync('src/components/care/CrisisReach.tsx', 'utf8');
  const press = src.slice(src.indexOf("title={busy ? t('common:actions.oneMoment') : t('sos.sendUrgent')}"), src.indexOf('setSentTo(l.orgId)'));
  assert.ok(press.indexOf('sendUrgent(l.orgId, body, id)') > 0);
  assert.ok(!/moderate\(/.test(src), 'no client filter on the urgent send');
  assert.ok(!/return;\s*\}\s*setBusy\(true\)/.test(press), 'nothing returns before the send');
  assert.match(press, /\(e: unknown\) => urgentSendFailure\(e instanceof Error \? e\.message : null\)/);
  assert.match(src, /\{sendFailed \? <Small style=\{\{ color: colors\.coralDeep \}\}>\{sendFailed\}<\/Small> : null\}/);
  for (const l of ['en', 'es']) {
    const c = JSON.parse(readFileSync(`src/locales/${l}/crisis.json`, 'utf8'));
    assert.match(c.sos.filtered, /911/);
  }
});

test('round 31: a family writing to a crisis line is not stopped by the client filter; staff and other practices still are', async () => {
  const { readFileSync } = await import('node:fs');
  const thread = readFileSync('src/components/care/Thread.tsx', 'utf8');
  const send = thread.slice(thread.indexOf('const send'), thread.indexOf('return ('));
  // The filter is skipped only when the screen says so; the length guard still runs first.
  assert.match(send, /const r = unfiltered \|\| danger \? null : moderate\(body\);\s*if \(r\?\.level === 'block'\)/);
  assert.ok(send.indexOf('overLimit(body, LIMITS.message)') < send.indexOf('moderate(body)'));
  // The family screen sets it from the organisation's crisis-line flag, as the server's guard reads it.
  const family = readFileSync('app/tools/professional/[orgId].tsx', 'utf8');
  assert.match(family, /<Thread[\s\S]*?unfiltered=\{!!org\.isCrisisLine\}[\s\S]*?\/>/);
  // Staff messages are filtered on the server even to a crisis line: the practice side never sets it.
  assert.ok(!readFileSync('app/pro/family/[id].tsx', 'utf8').includes('unfiltered'));
  // The family's organisations carry the flag.
  assert.match(readFileSync('src/store/sync.ts', 'utf8'), /from\('organizations'\)\.select\('id, name, kind, is_crisis_line/);
  assert.match(readFileSync('src/store/careMap.ts', 'utf8'), /isCrisisLine: !!r\.is_crisis_line/);
});

test('round 31 (L4): the SOS "Message lead" field is held to the message limit, and an over-long one says so', async () => {
  const { readFileSync } = await import('node:fs');
  const { LIMITS } = await import('../src/lib/limits');
  const errs = loadModule('src/lib/errors.ts', { '@/i18n': { __esModule: true, default: { t: (k: string, o?: { max?: number }) => (o?.max ? `${k}:${o.max}` : k) } } });
  assert.equal(errs.MESSAGE_MAX, LIMITS.message);
  // The tables' check constraints (the guards raise care_messages_text_check over 4000 characters) read as "too long".
  assert.equal(errs.urgentSendFailure('new row for relation "care_messages" violates check constraint "care_messages_text_check"'), 'common:errors.tooLong:4000');
  assert.equal(errs.urgentSendFailure('new row for relation "chat_messages" violates check constraint "chat_messages_text_check"'), 'common:errors.tooLong:4000');
  assert.equal(errs.urgentSendFailure('TypeError: Network request failed'), 'crisis:sos.sendFailed');
  const src = readFileSync('src/components/care/CrisisReach.tsx', 'utf8');
  // Cut in code points as typed, not a native maxLength.
  assert.match(src, /<Field value=\{text\} onChangeText=\{\(v\) => setText\(limitTyped\(text, v, LIMITS\.message\)\)\}/);
  assert.ok(!src.includes('maxLength={LIMITS.message}'));
  // The guard runs before anything is sent, and keeps the text.
  const press = src.slice(src.indexOf("title={busy ? t('common:actions.oneMoment') : t('sos.sendUrgent')}"), src.indexOf('setSentTo(l.orgId)'));
  const guard = press.indexOf("if (overLimit(body, LIMITS.message)) return setSendFailed(t('common:errors.tooLong', { max: LIMITS.message }));");
  assert.ok(guard > 0 && guard < press.indexOf('sendUrgent('));
});
