import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deferred, loadModule, tick } from './helpers/module';

function harness() {
  let permission = async (): Promise<any> => ({ granted: true });
  let save = async (): Promise<any> => ({ error: null });
  const operations: string[] = [];
  const mod = loadModule('src/lib/push.ts', {
    'expo-constants': { expoConfig: {} }, 'expo-device': { isDevice: true },
    'react-native': { Platform: { OS: 'ios' } }, '@/i18n': { language: 'en' },
    'expo-notifications': { setNotificationHandler() {}, getPermissionsAsync: () => permission(),
      requestPermissionsAsync: () => permission(), getExpoPushTokenAsync: async () => ({ data: 'test-token' }) },
    '@/lib/supabase': { supabase: { from: () => ({
      upsert: async () => { operations.push('save-start'); const result = await save(); operations.push('save-end'); return result; },
      delete: () => ({ eq: async () => { operations.push('delete'); return { error: null }; } }),
    }) } },
  });
  return { ...mod, operations, setPermission: (fn: typeof permission) => { permission = fn; }, setSave: (fn: typeof save) => { save = fn; } };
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
