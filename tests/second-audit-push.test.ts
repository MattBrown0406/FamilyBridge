import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deferred, loadModule, tick } from './helpers/module';

function harness(globals: Record<string, any> = {}) {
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
  }, globals);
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

test('round 26: changing the app language saves the new locale on this device’s push token, only while signed in', async () => {
  const listeners: Record<string, (() => void)[]> = {};
  const i18n = { language: 'en', on: (e: string, fn: () => void) => (listeners[e] ??= []).push(fn) };
  const change = async (lng: string) => {
    i18n.language = lng;
    for (const fn of listeners.languageChanged ?? []) fn();
    await tick();
    await tick();
  };
  const claims: { token: string; locale: string }[] = [];
  let fail = false;
  const mod = loadModule('src/lib/push.ts', {
    '@react-native-async-storage/async-storage': { getItem: async () => 'test-token', setItem: async () => {} },
    'expo-constants': { expoConfig: {} }, 'expo-device': { isDevice: true },
    'react-native': { Platform: { OS: 'ios' } }, '@/i18n': { __esModule: true, default: i18n },
    'expo-notifications': { setNotificationHandler() {}, getPermissionsAsync: async () => ({ granted: true }),
      requestPermissionsAsync: async () => ({ status: 'granted' }), getExpoPushTokenAsync: async () => ({ data: 'test-token' }) },
    '@/lib/supabase': { supabase: {
      rpc: async (name: string, args: any) => {
        if (name !== 'claim_push_token') return { error: null };
        if (fail) throw new Error('offline');
        claims.push({ token: args.p_token, locale: args.p_locale });
        return { error: null };
      },
    } },
  });
  // Not registered yet: a language change sends nothing.
  await change('es');
  assert.equal(claims.length, 0);
  i18n.language = 'en';
  assert.equal(await mod.registerForPush('user-1'), true);
  assert.deepEqual(claims, [{ token: 'test-token', locale: 'en' }]);
  // Switched to Spanish: the same token is claimed again with es.
  await change('es');
  assert.deepEqual(claims.at(-1), { token: 'test-token', locale: 'es' });
  assert.equal(claims.length, 2);
  // The same language again sends nothing.
  await change('es');
  assert.equal(claims.length, 2);
  // Offline: no error shown (nothing throws), and the next change tries again.
  fail = true;
  await change('en');
  fail = false;
  assert.equal(claims.length, 2);
  await change('en');
  assert.deepEqual(claims.at(-1), { token: 'test-token', locale: 'en' });
  // Quick switches end on the language picked last.
  i18n.language = 'es';
  for (const fn of listeners.languageChanged) fn();
  i18n.language = 'en';
  for (const fn of listeners.languageChanged) fn();
  await tick(); await tick(); await tick();
  assert.equal(claims[claims.length - 1].locale, 'en');
  // Signed out: the token is released and a language change claims nothing for anyone.
  const before = claims.length;
  await mod.unregisterPush();
  await change('es');
  assert.equal(claims.length, before);
});

test('round 27: a language change while the registration claim is in flight is sent once that claim is done', async () => {
  const listeners: (() => void)[] = [];
  const i18n = { language: 'en', on: (_e: string, fn: () => void) => listeners.push(fn) };
  const claims: string[] = [];
  const gate = deferred();
  let first = true;
  const mod = loadModule('src/lib/push.ts', {
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
    'expo-constants': { expoConfig: {} }, 'expo-device': { isDevice: true },
    'react-native': { Platform: { OS: 'ios' } }, '@/i18n': { __esModule: true, default: i18n },
    'expo-notifications': { setNotificationHandler() {}, getPermissionsAsync: async () => ({ granted: true }),
      requestPermissionsAsync: async () => ({ status: 'granted' }), getExpoPushTokenAsync: async () => ({ data: 'tok' }) },
    '@/lib/supabase': { supabase: { rpc: async (_n: string, a: any) => { claims.push(a.p_locale); if (first) { first = false; await gate.promise; } return { error: null }; } } },
  });
  const reg = mod.registerForPush('u1');
  for (let i = 0; i < 10; i++) await tick();
  assert.deepEqual(claims, ['en']);
  i18n.language = 'es';
  listeners.forEach((f) => f());
  gate.resolve(undefined);
  assert.equal(await reg, true);
  for (let i = 0; i < 10; i++) await tick();
  assert.deepEqual(claims, ['en', 'es']);
});

// Year-end audit: a token lookup that hung inside the sign-out's release held the token queue for good, and so every
// later claim, and the sign-out itself waiting on it.
test('push: a token lookup that never answers gives up, and the queue goes on', async () => {
  const fast = { setTimeout: (cb: any, ms: number) => setTimeout(cb, ms / 1000), clearTimeout };
  const h = harness(fast);
  h.setExpoToken(() => new Promise(() => {}));
  await h.unregisterPush();
  assert.deepEqual(h.released, [], 'no token known, nothing to release');
  assert.equal(await h.registerForPush('next-user'), false, 'a hung lookup is a registration that didn\'t go through');
  h.setExpoToken(async () => ({ data: 'test-token' }));
  assert.equal(await h.registerForPush('next-user'), true, 'and the next one claims');
  assert.equal(h.storage.get('familybridge:push:token'), 'test-token');
});
