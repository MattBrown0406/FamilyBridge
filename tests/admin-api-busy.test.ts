// The admin function answers 503 when its app_admins read fails: the tools say they're busy (try again), not the
// generic error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const api = (failure: { status: number; error: string | null }) =>
  loadModule('src/lib/adminApi.ts', {
    '@/i18n': { __esModule: true, default: { t: (k: string) => k } }, '@/data/proSeed': { seedPractice: () => ({}) }, '@/data/seed': { seedFamily: () => ({}) },
    '@/lib/errors': { functionFailure: async () => ({ ...failure, code: null }) },
    '@/lib/supabase': { supabase: { functions: { invoke: async () => ({ data: null, error: new Error('x') }) } } },
  });

test('a 503 from the admin function says the admin tools are busy', async () => {
  await assert.rejects(api({ status: 503, error: 'The admin tools are busy. Try again in a minute.' }).liveAdmin.overview(), { message: 'admin:errors.busy' });
  await assert.rejects(api({ status: 500, error: null }).liveAdmin.overview(), { message: 'auth:errors.generic' }, 'other failures unchanged');
  for (const l of ['en', 'es']) assert.ok(JSON.parse(readFileSync(`src/locales/${l}/admin.json`, 'utf8')).errors.busy, l);
});
