// A 403 not_in_family from the coach or live coach (asked about a family this account is no longer in) reads
// common:errors.notInFamily, not "try again"; live coach says so and asks nothing more in that session.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const i18n = { t: (k: string) => k, language: 'en' };
const errors = loadModule('src/lib/errors.ts', { '@/i18n': { __esModule: true, default: i18n } });

test('aiFailureText: 403 not_in_family is notInFamily', () => {
  assert.equal(errors.aiFailureText({ status: 403, error: 'not_in_family', code: null }), 'common:errors.notInFamily');
  assert.equal(errors.aiFailureText({ status: 403, error: 'something else', code: null }), 'common:errors.aiUnavailable');
});

test('coach: a 403 not_in_family answer shows notInFamily', async () => {
  const coach = loadModule('src/lib/coach.ts', {
    '@/i18n': { __esModule: true, default: i18n }, '@/lib/errors': errors,
    '@/lib/supabase': { supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) } } },
  }, {
    process: { env: { EXPO_PUBLIC_SUPABASE_URL: 'https://example.test', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon' } },
    fetch: async () => new Response(JSON.stringify({ error: 'not_in_family' }), { status: 403 }),
  });
  const e = await coach.askCoach('fam', [{ id: '1', from: 'me', text: 'hi', at: '' }], '').then(() => null, (x: unknown) => x);
  assert.equal(coach.coachFailureText(e), 'common:errors.notInFamily');
});

test('live coach: a 403 not_in_family is its own LiveError code', async () => {
  const live = loadModule('src/lib/liveCoach.ts', {
    '@/i18n': { __esModule: true, default: i18n },
    '@/lib/supabase': { supabase: { functions: { invoke: async () => ({ data: null, error: { context: new Response(JSON.stringify({ error: 'not_in_family' }), { status: 403 }) } }) } } },
  });
  const e: any = await live.askLive('fam', 'cue', 'words', 'phone').then(() => null, (x: unknown) => x);
  assert.ok(e instanceof live.LiveError);
  assert.equal(e.code, 'not_in_family');
});

test('live coach screen: shows notInFamily and stops asking for the rest of the session', () => {
  const src = readFileSync('app/tools/live-coach.tsx', 'utf8');
  assert.match(src, /if \(code === 'not_in_family'\) notInFamily\.current = true;/);
  assert.match(src, /code === 'not_in_family' \? t\('common:errors\.notInFamily'\)/);
  assert.match(src, /if \(!text \|\| \(kind === 'cue' && inFlight\.current\) \|\| notInFamily\.current\) return;/);
  // A new session starts fresh.
  assert.match(src, /lastCueAt\.current = 0;\s+notInFamily\.current = false;/);
});
