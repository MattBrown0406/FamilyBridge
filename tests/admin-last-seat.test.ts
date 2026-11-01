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

test("staff.update answered last_owner says it is the practice's only active owner", async () => {
  await assert.rejects(api({ status: 409, error: 'last_owner' }).liveAdmin.run({ action: 'staff.update', id: 's1', role: 'staff' }), { message: 'admin:errors.lastOwner' });
  await assert.rejects(api({ status: 409, error: 'last_owner_x' }).liveAdmin.run({ action: 'staff.update', id: 's1', role: 'staff' }), { message: 'auth:errors.generic' });
});

test("member.remove answered last_account says it is the family's last account", async () => {
  await assert.rejects(api({ status: 409, error: 'last_account' }).liveAdmin.run({ action: 'member.remove', id: 'm1' }), { message: 'admin:errors.lastAccount' });
  await assert.rejects(api({ status: 409, error: 'last_accounts' }).liveAdmin.run({ action: 'member.remove', id: 'm1' }), { message: 'auth:errors.generic' });
});

test('admin:errors.lastSeat, lastOwner and lastAccount are in en and es', () => {
  for (const l of ['en', 'es']) {
    const e = JSON.parse(readFileSync(`src/locales/${l}/admin.json`, 'utf8')).errors;
    for (const k of ['lastSeat', 'lastOwner', 'lastAccount']) assert.ok(typeof e[k] === 'string' && e[k].length > 20, `${l} ${k}`);
  }
});
