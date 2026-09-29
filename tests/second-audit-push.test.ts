import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deferred, loadModule, tick } from './helpers/module';

function harness() {
  let permission = async (): Promise<any> => ({ granted: true });
  let save = async (): Promise<any> => ({ error: null });
  let expoToken = async (): Promise<any> => ({ data: 'test-token' });
  const operations: string[] = [];
  const released: string[] = [];
  const storage = new Map<string, string>();
  const mod = loadModule('src/lib/push.ts', {
    '@react-native-async-storage/async-storage': {
      getItem: async (k: string) => storage.get(k) ?? null, setItem: async (k: string, v: string) => { storage.set(k, v); },
    },
    'expo-constants': { expoConfig: {} }, 'expo-device': { isDevice: true },
    'react-native': { Platform: { OS: 'ios' } }, '@/i18n': { language: 'en' },
    'expo-notifications': { setNotificationHandler() {}, getPermissionsAsync: () => permission(),
      requestPermissionsAsync: () => permission(), getExpoPushTokenAsync: () => expoToken() },
    '@/lib/supabase': { supabase: {
      rpc: async (name: string, args: any) => {
        if (name === 'release_push_token') { operations.push('delete'); released.push(args.p_token); return { error: null }; }
        operations.push('save-start'); const result = await save(); operations.push('save-end'); return result;
      },
    } },
  });
  return { ...mod, operations, released, storage, setPermission: (fn: typeof permission) => { permission = fn; }, setSave: (fn: typeof save) => { save = fn; }, setExpoToken: (fn: typeof expoToken) => { expoToken = fn; } };
}
test('second audit push: a returned RLS/network error is not successful registration', async () => {
  const h = harness();
  h.setSave(async () => ({ error: { message: 'rejected' } }));
  assert.equal(await h.registerForPush('old-user'), false);
});
test('second audit push: logout invalidates a delayed permission registration', async () => {
  const h = harness(), permission = deferred();
  h.setPermission(() => permission.promise);
  const registering = h.registerForPush('old-user');
  await tick();
  await h.unregisterPush();
  permission.resolve({ granted: true });
  assert.equal(await registering, false);
  assert.deepEqual(h.operations, ['delete']);
});
test('second audit push: accepted upsert finishes before logout deletion', async () => {
  const h = harness(), save = deferred();
  h.setSave(() => save.promise);
  const registering = h.registerForPush('old-user');
  await tick();
  const logout = h.unregisterPush();
  await tick();
  save.resolve({ error: null });
  await Promise.all([registering, logout]);
  assert.deepEqual(h.operations, ['save-start', 'save-end', 'delete']);
});
test('second audit push: a rejected save does not poison subsequent registration', async () => {
  const h = harness();
  h.setSave(async () => { throw new Error('offline'); });
  assert.equal(await h.registerForPush('old-user'), false);
  h.setSave(async () => ({ error: null }));
  assert.equal(await h.registerForPush('new-user'), true);
});
test('third audit push: signing out offline releases the saved token without asking Expo', async () => {
  const h = harness();
  assert.equal(await h.registerForPush('old-user'), true);
  h.setExpoToken(async () => { throw new Error('offline'); });
  await h.unregisterPush();
  assert.deepEqual(h.released, ['test-token']);
});
