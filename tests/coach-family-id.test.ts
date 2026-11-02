// The coach and live coach ask about one family: each request carries that family's id, so the server adds only its
// practice guidance (not every linked family's). Both screens pass the current family.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const i18n = { t: (k: string) => k, language: 'en' };

test('askCoach sends the family id in the request body', async () => {
  let body: any = null;
  const coach = loadModule('src/lib/coach.ts', {
    '@/i18n': { __esModule: true, default: i18n }, '@/lib/errors': { aiFailureText: () => 'x' },
    '@/lib/supabase': { supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) } } },
  }, {
    process: { env: { EXPO_PUBLIC_SUPABASE_URL: 'https://example.test', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon' } },
    fetch: async (_u: string, init: any) => { body = JSON.parse(init.body); return new Response(JSON.stringify({ reply: 'ok' }), { status: 200 }); },
  });
  assert.equal(await coach.askCoach('fam-A', [{ id: '1', from: 'me', text: 'hi', at: '' }], 'ctx'), 'ok');
  assert.equal(body.familyId, 'fam-A');
});

test('askLive sends the family id in the request body', async () => {
  let body: any = null;
  const live = loadModule('src/lib/liveCoach.ts', {
    '@/i18n': { __esModule: true, default: i18n },
    '@/lib/supabase': { supabase: { functions: { invoke: async (_n: string, o: any) => { body = o.body; return { data: { state: 'calm', cue: 'Breathe' }, error: null }; } } } },
  });
  assert.deepEqual(await live.askLive('fam-B', 'cue', 'words', 'phone', 'Mom'), { state: 'calm', cue: 'Breathe' });
  assert.equal(body.familyId, 'fam-B');
});

test('the coach screen and live coach pass the current family', () => {
  assert.match(readFileSync('app/(tabs)/coach.tsx', 'utf8'), /const fid = state\.familyId;[\s\S]*?mode !== 'synced' \|\| !fid\)[\s\S]*?askCoach\(fid, /);
  assert.match(readFileSync('app/tools/live-coach.tsx', 'utf8'), /const fid = sessionFamily\.current;\s+if \(!fid\) throw new LiveError\('offline'\);\s+const r = await askLive\(fid, /);
});
