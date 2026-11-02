import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// Round 77 B6: a language change while offline kept pushes (and staff emails) in the old language until a cold start:
// refreshPushLocale swallowed the failure and nothing tried again.
function harness() {
  const i18n: any = { language: 'en', on: () => {} };
  let save = async (): Promise<any> => ({ error: null });
  const saved: string[] = [];
  const mod = loadModule('src/lib/push.ts', {
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
    'expo-constants': { expoConfig: {} }, 'expo-device': { isDevice: true },
    'react-native': { Platform: { OS: 'ios' } }, '@/i18n': { __esModule: true, default: i18n },
    'expo-notifications': { setNotificationHandler() {}, getPermissionsAsync: async () => ({ granted: true }),
      requestPermissionsAsync: async () => ({ status: 'granted' }), getExpoPushTokenAsync: async () => ({ data: 'tok' }) },
    '@/lib/supabase': { supabase: { rpc: async (name: string, args: any) => { const r = await save(); if (name === 'claim_push_token' && !r.error) saved.push(args.p_locale); return r; } } },
  });
  return { ...mod, i18n, saved, setSave: (fn: typeof save) => { save = fn; } };
}

test('round 77 B6: a language change that could not be saved is saved on the next retry, then not again', async () => {
  const h = harness();
  assert.equal(await h.registerForPush('u1'), true);
  assert.deepEqual(h.saved, ['en']);
  // Offline: the switch to Spanish can't be saved.
  h.i18n.language = 'es';
  h.setSave(async () => { throw new Error('Network request failed'); });
  await h.refreshPushLocale();
  // Still offline at the next foreground: still owed.
  await h.retryPushLocale();
  assert.deepEqual(h.saved, ['en']);
  // Back online: the next foreground saves it, once.
  h.setSave(async () => ({ error: null }));
  await h.retryPushLocale();
  assert.deepEqual(h.saved, ['en', 'es']);
  await h.retryPushLocale();
  assert.deepEqual(h.saved, ['en', 'es']);
});

test('round 77 B6: a server error is owed too; a sign-out drops what was owed', async () => {
  const h = harness();
  await h.registerForPush('u1');
  h.i18n.language = 'es';
  h.setSave(async () => ({ error: { message: 'boom' } }));
  await h.refreshPushLocale();
  h.setSave(async () => ({ error: null }));
  await h.retryPushLocale();
  assert.deepEqual(h.saved, ['en', 'es']);
  h.i18n.language = 'en';
  h.setSave(async () => { throw new Error('offline'); });
  await h.refreshPushLocale();
  await h.unregisterPush();
  h.setSave(async () => ({ error: null }));
  await h.retryPushLocale();
  assert.deepEqual(h.saved, ['en', 'es'], 'nothing claimed for the signed-out account');
});
