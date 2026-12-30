import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';
import { miniReact, nodes, texts } from './helpers/miniReact';

const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

test('Android production requires an explicit valid code, preview stays separate', () => {
  const source = readFileSync('app.config.js', 'utf8');
  const original = json('app.json').expo;
  const configure = (code?: string, platform = 'android') => {
    const mod = { exports: null as any };
    const env = { EAS_BUILD_PROFILE: 'production', EAS_BUILD_PLATFORM: platform, ANDROID_VERSION_CODE: code };
    new Function('module', 'process', source)(mod, { env });
    return mod.exports({ config: original });
  };
  for (const code of [undefined, '', '0', '-1', '1.2', '01', '123abc', '2100000001']) {
    assert.throws(() => configure(code), /ANDROID_VERSION_CODE/);
  }
  const app = configure('123456');
  assert.equal(app.android.versionCode, 123456);
  assert.equal(app.android.package, 'com.familybridgeapp.app');
  assert.deepEqual(configure(undefined, 'ios').ios, original.ios);
  assert.deepEqual(configure('irrelevant', 'ios').ios, original.ios);
  assert.equal(original.android.versionCode, undefined);
  assert.deepEqual(app.android.intentFilters[0].data.map((x: any) => x.pathPrefix).sort(), ['/connect/', '/join/']);
  const { build } = json('eas.json');
  assert.equal(build.preview.environment, 'preview');
  assert.equal(build.preview.android.buildType, 'apk');
  assert.equal(build.production.android.buildType, 'app-bundle');
});

test('Prebuild adds the native Android code check once and refuses unknown script formats', () => {
  const mod = { exports: null as any };
  const plugin = readFileSync('plugins/withAndroidReleaseGuard.js', 'utf8');
  const plugins = { withAppBuildGradle: (config: any, apply: (c: any) => any) => apply(config) };
  new Function('module', 'require', plugin)(mod, (name: string) => {
    assert.equal(name, 'expo/config-plugins');
    return plugins;
  });
  const config = { modResults: { language: 'groovy', contents: 'android {}' } };
  mod.exports(config);
  mod.exports(config);
  assert.equal(config.modResults.contents.split('preReleaseBuild').length, 2);
  assert.match(config.modResults.contents, /familyBridgeGeneratedCode/);
  assert.match(config.modResults.contents, /ANDROID_VERSION_CODE/);
  assert.throws(() => mod.exports({ modResults: { language: 'kotlin' } }), /Unsupported/);
});

test('Android refuses SDK identity changes and all purchase/restore calls, including after restart', async () => {
  const calls: string[] = [];
  const sdk = new Proxy({}, { get: (_, k) => {
    calls.push(String(k));
    throw new Error('unexpected SDK access');
  } });
  for (const key of [undefined, 'goog_synthetic_only']) {
    for (let boot = 0; boot < 2; boot++) {
      const store = loadModule('src/lib/purchases.ts', {
        'react-native': { Platform: { OS: 'android', select: (o: any) => o.android ?? o.default } },
        'react-native-purchases': { __esModule: true, default: sdk }, '@/lib/usage': {},
      }, { process: { env: { EXPO_PUBLIC_REVENUECAT_ANDROID_KEY: key } } });
      assert.equal(store.purchasesAvailable, false);
      for (const user of ['A', 'B', 'A']) {
        assert.equal(await store.configurePurchases(user), false);
        assert.deepEqual(await store.getPackages(), []);
        assert.equal(await store.getCrisisPackage(), null);
        assert.deepEqual(await store.getPracticeProducts(), []);
        await Promise.all([store.buy({}), store.restore(), store.buyCrisisSession({}, 'family'),
          store.buyStoreProduct({}), store.restorePracticePlan()].map(p => assert.rejects(p, /Android billing is unavailable/)));
        await store.logOutPurchases();
      }
    }
  }
  assert.deepEqual(calls, []);
});

test('Android Plus uses current family access, offers Play management and never restores receipts', async () => {
  const m = miniReact();
  const calls: string[] = [];
  let account = 'A';
  const { default: Screen } = loadModule('app/tools/subscription.tsx', {
    react: m.react, 'react/jsx-runtime': { jsx: m.jsx, jsxs: m.jsx, Fragment: 'F' },
    '@expo/vector-icons': { Ionicons: 'Icon' },
    'expo-router': { Stack: { Screen: 'Stack' }, useLocalSearchParams: () => ({}) },
    'react-i18next': { useTranslation: () => ({ t: (key: string) => key }) },
    'react-native': { Platform: { OS: 'android' }, View: 'View', Text: 'Text', Linking: {
      openURL: async (url: string) => { calls.push(url); throw Error('no handler'); },
    } },
    '@/lib/purchases': { purchasesAvailable: true, getPackages: async () => { calls.push('packages'); return []; } },
    '@/store/FamilyStore': { useFamily: () => ({
      mode: 'synced', state: { familyId: 'F' + account }, session: { user: { id: account } },
      refresh: async () => { calls.push('access:' + account); },
    }) },
    '@/lib/serverClock': { serverNowMs: () => 0 }, '@/lib/chatRelease': { licensedPractice: () => false },
    '@/components/ui': new Proxy({}, { get: (_, k) => String(k) }),
    '@/lib/dates': {}, '@/lib/legal': {}, '@/lib/links': {}, '@/theme': { colors: {}, space: () => 0 },
  });
  const view = () => m.render(() => Screen());
  const press = (label: string) => nodes(view()).find(x => x.props?.title === label).props.onPress();
  assert.ok(texts(view()).includes('androidUnavailable'));
  assert.ok(!texts(view()).some(x => ['eula', 'restore', 'subscribe', 'legal'].includes(x)));
  press('androidRefresh');
  account = 'B';
  press('androidRefresh');
  press('androidManage');
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(texts(view()).includes('androidPlayHelp'));
  assert.deepEqual(calls, ['access:A', 'access:B', 'https://play.google.com/store/account/subscriptions']);
  for (const locale of ['en', 'es']) {
    const copy = json(`src/locales/${locale}/subscription.json`);
    assert.match(copy.androidManage, /Google Play/);
    assert.doesNotMatch(copy.androidLegal, /Apple|App Store/);
    assert.ok(json(`src/locales/${locale}/crisis.json`).sos.androidUnavailable);
  }
});
