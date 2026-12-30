import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deferred, loadModule } from './helpers/module';

const app = JSON.parse(readFileSync('app.json', 'utf8'));
const android = { OS: 'android', Version: 34 };

test('Android Firebase config is optional, path-only and separate from iOS', () => {
  function configure(env: Record<string, string>) {
    const mod: any = {};
    new Function('module', 'process', readFileSync('app.config.js', 'utf8'))(mod, { env });
    return mod.exports({ config: app.expo });
  }
  const file = { GOOGLE_SERVICES_JSON: '/fixture/android-client.json' };
  assert.equal(configure({}).extra.androidPushConfigured, false);
  assert.equal(configure(file).android.googleServicesFile, file.GOOGLE_SERVICES_JSON);
  assert.equal(configure(file).extra.androidPushConfigured, true);
  assert.equal(configure({ ...file, EAS_BUILD_PLATFORM: 'ios' }).android.googleServicesFile, undefined);
  assert.throws(() => configure({ GOOGLE_SERVICES_JSON: '{"project_info":{}}' }), /path/);
  const plugin = app.expo.plugins.find((p: any) => p[0] === 'expo-notifications');
  assert.equal(plugin[1].defaultChannel, 'familybridge');
  for (const permission of ['POST_NOTIFICATIONS', 'RECORD_AUDIO']) {
    assert.ok(app.expo.android.permissions.includes('android.permission.' + permission));
  }
});

test('Android App Links require the existing Play package, invite paths and a public SHA-256 fingerprint', () => {
  const mod: any = {};
  new Function('module', 'require', readFileSync('scripts/android-links.cjs', 'utf8'))(mod, { main: null });
  const { androidLinks } = mod.exports;
  const id = 'ab:'.repeat(31) + 'ab';
  const [entry] = androidLinks(app, [id, id.toUpperCase()]);
  assert.deepEqual(entry.target.sha256_cert_fingerprints, [id.toUpperCase()]);
  assert.equal(entry.target.package_name, 'com.familybridgeapp.app');
  for (const invalid of [[], [''], ['00:00'], [id, 'bad']]) assert.throws(() => androidLinks(app, invalid));
  const other = structuredClone(app);
  other.expo.android.package += '.other';
  assert.throws(() => androidLinks(other, [id]), /package/);
  const broad = structuredClone(app);
  broad.expo.android.intentFilters[0].data[0].pathPrefix = '/';
  assert.throws(() => androidLinks(broad, [id]), /scope/);
});

function device(configured = true, blocked = false) {
  const events: string[] = [];
  const alarms: any[] = [];
  const channels: any[] = [];
  const api = {
    AndroidNotificationVisibility: { PRIVATE: 0 }, AndroidImportance: { HIGH: 4, DEFAULT: 3, NONE: 0 },
    SchedulableTriggerInputTypes: { DAILY: 'daily', DATE: 'date', WEEKLY: 'weekly' },
    setNotificationHandler() {},
    async setNotificationChannelAsync(id: string, data: any) {
      events.push(id);
      channels.push(data);
      return { importance: blocked ? 0 : data.importance };
    },
    async getNotificationChannelAsync() { return { importance: blocked ? 0 : 4 }; },
    async getPermissionsAsync() { events.push('permission'); return { granted: false }; },
    async requestPermissionsAsync() { events.push('prompt'); return { status: 'granted' }; },
    async getExpoPushTokenAsync() { events.push('token'); return { data: 'fixture' }; },
    async cancelAllScheduledNotificationsAsync() { events.push('clear'); },
    async scheduleNotificationAsync(alarm: any) { alarms.push(alarm); },
  };
  const deps = {
    'react-native': { Platform: android },
    'expo-constants': { expoConfig: { extra: { androidPushConfigured: configured } } },
    'expo-device': { isDevice: true }, 'expo-notifications': api,
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
    '@/i18n': { language: 'en' },
    '@/lib/supabase': { supabase: { rpc: async (name: string) => { events.push(name); return { error: null }; } } },
  };
  return { events, channels, alarms, api, deps };
}

test('Android registers after channel and permission, and skips blocked or unconfigured push', async () => {
  for (const [configured, blocked] of [[true, false], [true, true], [false, false]]) {
    const { deps, events, channels, api } = device(configured, blocked);
    const push = loadModule('src/lib/push.ts', deps);
    assert.equal(await push.registerForPush('a'), configured && !blocked);
    assert.deepEqual(events, blocked ? ['familybridge'] :
      ['familybridge', 'permission', 'prompt', ...(configured ? ['token', 'claim_push_token'] : [])]);
    assert.equal(channels[0].lockscreenVisibility, 0);
    const status = loadModule('src/lib/androidChannel.ts', deps).androidNotificationStatus;
    assert.equal(await status(), 'off');
    api.getPermissionsAsync = async () => ({ granted: true });
    assert.equal(await status(), blocked ? 'off' : configured ? 'allowed' : 'local');
  }
});

test('Android sign-out during channel setup invalidates registration before the prompt', async () => {
  const { deps, api, events } = device(false);
  const channel = deferred();
  api.setNotificationChannelAsync = () => channel.promise;
  const push = loadModule('src/lib/push.ts', deps);
  const registering = push.registerForPush('a');
  await push.unregisterPush();
  channel.resolve({ importance: 4 });
  assert.equal(await registering, false);
  assert.deepEqual(events, []);
});

test('Android reminders work without Firebase, honor channel blocking and keep private previews generic', async () => {
  for (const blocked of [false, true]) {
    const { deps, api, events, alarms } = device(false, blocked);
    api.getPermissionsAsync = async () => ({ granted: true });
    const reminders = loadModule('src/lib/reminders.ts', {
      ...deps, '@/lib/dates': {}, '@/lib/safety': {}, '@/lib/medTimes': { medTimes: () => ['08:00'] },
      '@/lib/todayReminders': { remindsDoses: () => true },
    });
    await reminders.syncReminders({
      familyId: 'fixture', members: [{ id: 'a' }], appointments: [],
      medications: [{ id: 'm', memberId: 'a', name: 'fixture' }],
    }, 'a', { privateBody: 'Open app', doseTitle: () => 'private', doseBody: () => 'detail' });
    assert.deepEqual(events, ['clear', 'familybridge-reminders']);
    assert.equal(alarms.length, blocked ? 0 : 1);
    if (!blocked) {
      assert.equal(alarms[0].trigger.channelId, 'familybridge-reminders');
      assert.equal(alarms[0].content.title, 'FamilyBridge');
      assert.equal(alarms[0].content.body, 'Open app');
    }
  }
});

test('Android keeps Live Coaching visual even if a route claims to be private, including test playback', async () => {
  const native = loadModule('modules/audio-route/index.android.ts', {});
  assert.equal(native.canPlayClips(), false);
  assert.equal(native.playClip('fixture', true), false);
  assert.deepEqual(native.currentOutputs(), []);
  const effects: string[] = [];
  const ear = loadModule('src/lib/earCue.ts', {
    'react-native': { Platform: android },
    '@react-native-async-storage/async-storage': {},
    'expo-speech': { speak: () => effects.push('tts'), getAvailableVoicesAsync: async () => [] },
    'expo-haptics': {
      NotificationFeedbackType: { Error: 'crisis', Warning: 'escalating' },
      notificationAsync: async (type: string) => { effects.push(type); },
    },
    '../../modules/audio-route': {
      ...native, currentOutputs: () => [{ uid: 'a', kind: 'wired' }], canPlayClips: () => true,
      preparePlayback: () => effects.push('prepare'), playClip: () => effects.push('clone'),
    },
  });
  assert.equal(ear.canSpeakCues, false);
  for (const kind of ['wired', 'bluetooth', 'other']) {
    assert.equal(ear.routeNow({ a: true }, [{ uid: 'a', kind }]).state, 'not_private');
  }
  for (const clip of ['fixture', null]) assert.equal(await ear.playTest('test', 'en', clip), 'unavailable');
  for (const state of ['calm', 'escalating', 'crisis', 'crisis']) {
    const result = await ear.deliverCue({ state, cue: 'test', clip: 'fixture' },
      { speak: true, answers: { a: true }, language: 'en', stillWanted: () => effects.length < 2 });
    assert.deepEqual(result, { how: 'shown' });
  }
  ear.stopCue();
  assert.deepEqual(effects, ['escalating', 'crisis']);
});
