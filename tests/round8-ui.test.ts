import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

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
