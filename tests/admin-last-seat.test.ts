// Removing a practice's last active member: the admin function answers 409 last_seat, which the console names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const api = (failure: { status: number; error: string | null }) =>
  loadModule('src/lib/adminApi.ts', {
    '@/i18n': { __esModule: true, default: { t: (k: string) => k } }, '@/data/proSeed': { seedPractice: () => ({}) }, '@/data/seed': { seedFamily: () => ({}) },
    '@/lib/errors': { functionFailure: async () => ({ ...failure, code: null }) },
    '@/lib/supabase': { supabase: { functions: { invoke: async () => ({ data: null, error: new Error('409') }) } } },
  });

test('staff.remove answered last_seat says it is the last active member, not the generic error', async () => {
  await assert.rejects(api({ status: 409, error: 'last_seat' }).liveAdmin.run({ action: 'staff.remove', id: 's1' }), { message: 'admin:errors.lastSeat' });
  // Only the exact code: other wording still falls back.
  await assert.rejects(api({ status: 409, error: 'not the last_seat' }).liveAdmin.run({ action: 'staff.remove', id: 's1' }), { message: 'auth:errors.generic' });
});

test('admin:errors.lastSeat is in en and es', () => {
  for (const l of ['en', 'es']) {
    const v = JSON.parse(readFileSync(`src/locales/${l}/admin.json`, 'utf8')).errors.lastSeat;
    assert.ok(typeof v === 'string' && v.length > 20, l);
  }
});
