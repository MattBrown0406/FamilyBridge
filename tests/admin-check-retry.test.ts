import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ADMIN_CHECK_WAITS_MS, checkIsAdmin } from '../src/lib/adminCheck';

// December 2 (round 2): one failed is_app_admin (offline, a blip) read as "not an admin" for good. An admin with no
// family or practice was then sent to onboarding, which had no way into the portal, and nothing asked again.
const failed = { data: null, error: { message: 'TypeError: Failed to fetch' } };

test('admin check: a try that couldn\'t be made is tried again, and a real answer ends it', async () => {
  const waits: number[] = [];
  const sleep = async (ms: number) => { waits.push(ms); };
  let n = 0;
  assert.equal(await checkIsAdmin(async () => (++n < 3 ? failed : { data: true, error: null }), { sleep }), 'admin');
  assert.equal(n, 3);
  assert.deepEqual(waits, ADMIN_CHECK_WAITS_MS.slice(0, 2));
  // "No" is an answer: asked once.
  let m = 0;
  assert.equal(await checkIsAdmin(async () => (m++, { data: false, error: null }), { sleep }), 'notAdmin');
  assert.equal(m, 1);
  // A call that rejects is a failed try too.
  let k = 0;
  assert.equal(await checkIsAdmin(() => (k++ ? Promise.resolve({ data: true, error: null }) : Promise.reject(new Error('network'))), { sleep }), 'admin');
});

test('admin check: it stops after its last wait, or when cancelled, and says it couldn\'t check (never "not an admin")', async () => {
  let n = 0;
  assert.equal(await checkIsAdmin(async () => (n++, failed), { sleep: async () => {} }), 'failed');
  assert.equal(n, ADMIN_CHECK_WAITS_MS.length + 1, 'bounded');
  let m = 0;
  let cancelled = false;
  assert.equal(await checkIsAdmin(async () => (m++, failed), { sleep: async () => { cancelled = true; }, cancelled: () => cancelled }), 'failed');
  assert.equal(m, 1, 'an account that signed out isn\'t asked about again');
});

test('admin check: the store keeps what it knew when the check couldn\'t be made, and onboarding shows admins the way into the portal', () => {
  const store = readFileSync('src/store/FamilyStore.tsx', 'utf8');
  assert.match(store, /checkIsAdmin\(\(\) => sb\.rpc\('is_app_admin'\), \{ cancelled: stale \}\)/);
  assert.match(store, /answer !== 'failed'\) setIsAdmin\(answer === 'admin'\)/);
  assert.doesNotMatch(store, /\(\) => \{ if \(!stale\(\)\) setIsAdmin\(false\); \}/, 'a failed check no longer sets "not an admin"');
  assert.match(readFileSync('app/onboarding.tsx', 'utf8'), /\{isAdmin \? <AdminEntry \/> : null\}/);
});
