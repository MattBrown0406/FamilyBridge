import { test } from 'node:test';
import assert from 'node:assert/strict';
import { miniReact, nodes, texts } from './helpers/miniReact';
import { loadModule, deferred, tick } from './helpers/module';

const family = { user: 'test', family: 'fixture' };
const env = {
  EXPO_PUBLIC_FB_PHONE_TEST: '1',
  EXPO_PUBLIC_FB_TEST_USER: family.user, EXPO_PUBLIC_FB_TEST_FAMILY: family.family,
  EXPO_PUBLIC_FB_TEST_BACKEND: 'https://staging.invalid', EXPO_PUBLIC_SUPABASE_URL: 'https://staging.invalid',
  EXPO_PUBLIC_FB_TEST_GOOGLE_KEY: 'goog_fixture',
  EXPO_PUBLIC_FB_TEST_MONTHLY: 'mo', EXPO_PUBLIC_FB_TEST_ANNUAL: 'yr',
  EXPO_PUBLIC_FB_TEST_MONTHLY_OFFER: 'mo:trial', EXPO_PUBLIC_FB_TEST_ANNUAL_OFFER: 'yr:trial',
};
function pkg(annual = false) {
  const sku = annual ? 'yr' : 'mo';
  const period = annual ? 'P1Y' : 'P1M';
  return {
    packageType: annual ? 'ANNUAL' : 'MONTHLY',
    presentedOfferingContext: { offeringIdentifier: 'family' },
    product: {
      productCategory: 'SUBSCRIPTION', identifier: sku, subscriptionPeriod: period, price: 1, priceString: '$1',
      introPrice: { period: 'P1W', price: 0, cycles: 1 },
      subscriptionOptions: [{ id: sku + ':trial', isBasePlan: false, pricingPhases: [
        { price: { amountMicros: 0 }, billingPeriod: { iso8601: 'P7D' }, billingCycleCount: 1 },
        { price: { amountMicros: 1000000, formatted: '$1' }, billingPeriod: { iso8601: period }, recurrenceMode: 1 },
      ] }],
    },
  };
}

test('iOS trial requires a free seven-day introduction, correct plan and confirmed eligibility', async () => {
  let id = 'test', eligible = 2;
  const purchases = loadModule('src/lib/purchases.ts', {
    'react-native': { Platform: { OS: 'ios', select: (values: any) => values.ios } },
    'react-native-purchases': { __esModule: true, INTRO_ELIGIBILITY_STATUS: { INTRO_ELIGIBILITY_STATUS_ELIGIBLE: 2 },
      default: { configure() {}, getAppUserID: async () => id,
        checkTrialOrIntroductoryPriceEligibility: async () => ({
          mo: { status: eligible }, yr: { status: eligible },
        }),
      },
    }, '@/lib/usage': {},
  }, { process: { env: { EXPO_PUBLIC_REVENUECAT_IOS_KEY: 'fixture' } } });
  const read = (...plans: any[]) => purchases.eligibleFamilyTrials(plans, 'test');
  assert.deepEqual(await read(pkg()), []);
  await purchases.configurePurchases('test');
  const yearly = pkg(true);
  yearly.product.introPrice.period = 'P7D';
  assert.deepEqual(await read(pkg(), yearly), ['mo', 'yr']);
  for (const change of [
    (p: any) => p.product.introPrice.price = 1,
    (p: any) => p.product.introPrice.period = 'P3D',
    (p: any) => p.product.introPrice.cycles = 2,
    (p: any) => p.product.subscriptionPeriod = 'P1Y',
    (p: any) => p.presentedOfferingContext.offeringIdentifier = 'crisis_moderation',
    (p: any) => p.product.productCategory = 'NON_SUBSCRIPTION',
    (p: any) => p.packageType = 'WEEKLY',
  ]) {
    const p = pkg(); change(p); assert.deepEqual(await read(p), []);
  }
  eligible = 0;
  assert.deepEqual(await read(pkg()), []);
  eligible = 1;
  assert.deepEqual(await read(pkg()), []);
  eligible = 2;
  id = 'other';
  assert.deepEqual(await read(pkg()), []);
});

function android(dev = true, os = 'android') {
  const calls: string[] = [];
  let marker: string | null = null;
  const items = [pkg(), pkg(true)];
  const sdk = {
    isConfigured: async () => false,
    configure: () => calls.push('configure'),
    getAppUserID: async () => family.user,
    getOfferings: async () => ({ all: { family: { identifier: 'family', availablePackages: items } } }),
    getCustomerInfo: async () => ({ activeSubscriptions: [], entitlements: { active: {} } }),
    purchaseSubscriptionOption: async (option: any) => { calls.push(option.id); },
  };
  const boot = () => loadModule('phone-test/billing.ts', {
    'react-native-purchases': sdk, 'react-native': { Platform: { OS: os } },
    '@react-native-async-storage/async-storage': {
      getItem: async () => marker, setItem: async (_: string, value: string) => { marker = value; calls.push('mark'); },
    },
  }, { __DEV__: dev, process: { env: { ...env } } });
  return { calls, sdk, items, boot };
}

const current = () => true;
test('Play test excludes release, iOS and other identities before SDK configuration', async () => {
  for (const h of [android(false), android(true, 'ios')]) {
    await assert.rejects(h.boot().loadOffers(family, current));
    assert.deepEqual(h.calls, []);
  }
  const h = android(), probe = h.boot();
  for (const who of [{ ...family, user: 'other' }, { ...family, family: 'other' }]) {
    await assert.rejects(probe.loadOffers(who, current));
  }
  assert.deepEqual(h.calls, []);
});

test('Android reviews both periods, revalidates the offer and permits only one Play attempt across restart', async () => {
  for (const pick of [0, 1]) {
    const h = android(), probe = h.boot();
    const choices = await probe.loadOffers(family, current);
    assert.deepEqual(choices.map((o: any) => o.period), ['P1M', 'P1Y']);
    const submit = () => probe.checkout(family, current, choices[pick]);
    const attempt = submit();
    await assert.rejects(submit());
    assert.equal(await attempt, 'returned');
    await assert.rejects(submit());
    await assert.rejects(h.boot().loadOffers(family, current));
    assert.deepEqual(h.calls, ['configure', 'mark', pick ? 'yr:trial' : 'mo:trial']);
  }
});

test('Play test refuses a stale account, missing offer, extra phase or changed checkout terms', async () => {
  for (const change of [
    (h: any) => h.sdk.getAppUserID = async () => 'other',
    (h: any) => h.items[0].product.subscriptionOptions = [],
    (h: any) => h.items[0].product.subscriptionOptions[0].pricingPhases[0].billingPeriod.iso8601 = 'P3D',
    (h: any) => h.items[0].product.subscriptionOptions[0].pricingPhases[0].price.amountMicros = 100,
    (h: any) => h.items[0].product.subscriptionOptions[0].pricingPhases[1].price.formatted = '$2',
    (h: any) => h.items[0].product.subscriptionOptions[0].pricingPhases.push({}),
    (h: any) => h.items[0].presentedOfferingContext.offeringIdentifier = 'other',
    (h: any) => h.sdk.getCustomerInfo = async () => ({ activeSubscriptions: ['existing'] }),
  ]) {
    const h = android(), probe = h.boot();
    const [choice] = await probe.loadOffers(family, current);
    change(h);
    await assert.rejects(probe.checkout(family, current, choice));
    assert.deepEqual(h.calls, ['configure']);
  }
});

test('Play test ignores a lost screen before handoff and never retries a late or ambiguous payment', async () => {
  for (const code of ['20', 'cancelled', 'unknown']) {
    const h = android(), probe = h.boot();
    const [choice] = await probe.loadOffers(family, current);
    let active = true;
    const stale = probe.checkout(family, () => active, choice);
    active = false;
    await assert.rejects(stale);
    assert.deepEqual(h.calls, ['configure']);
    const wait = deferred(), entered = deferred();
    h.sdk.purchaseSubscriptionOption = async () => { entered.resolve(true); await wait.promise; throw { code }; };
    const payment = probe.checkout(family, current, choice);
    await entered.promise;
    await assert.rejects(probe.checkout(family, current, choice));
    await assert.rejects(h.boot().loadOffers(family, current));
    wait.resolve(true);
    assert.equal(await payment, code === '20' ? 'pending' : 'uncertain');
    await assert.rejects(probe.loadOffers(family, current));
  }
});

test('iOS rejects an advertised trial that disappeared before confirmation, without buying at the full price', async () => {
  const m = miniReact();
  const calls: string[] = [];
  let eligible = true;
  const Screen = loadModule('app/tools/subscription.tsx', {
    react: m.react, 'react/jsx-runtime': { jsx: m.jsx, jsxs: m.jsx, Fragment: 'F' },
    '@expo/vector-icons': { Ionicons: 'Icon' },
    'expo-router': { Stack: { Screen: 'Stack' }, useLocalSearchParams: () => ({}) },
    'react-i18next': { useTranslation: () => ({ t: (key: string) => key }) },
    'react-native': { Platform: { OS: 'ios' }, View: 'View', Text: 'Text' },
    '@/lib/purchases': {
      purchasesAvailable: true, getPackages: async () => [pkg(), pkg(true)],
      eligibleFamilyTrials: async () => eligible ? ['mo', 'yr'] : [],
      buy: async () => { calls.push('charge'); throw Error(); },
    },
    '@/store/FamilyStore': { useFamily: () => ({
      mode: 'synced', state: { familyId: 'fixture' }, session: { user: { id: 'test' } },
    }) },
    '@/lib/serverClock': { serverNowMs: () => 0 }, '@/lib/chatRelease': { licensedPractice: () => false },
    '@/components/ui': new Proxy({}, { get: (_, k) => String(k) }),
    '@/lib/dates': {}, '@/lib/legal': {}, '@/lib/links': {}, '@/theme': { colors: {}, space: () => 0 },
  }).default;
  const view = () => m.render(() => Screen());
  view();
  await tick();
  const buttons = nodes(view()).filter(n => n.props?.title === 'trialReview');
  assert.equal(buttons.length, 2);
  eligible = false;
  await buttons[0].props.onPress();
  assert.deepEqual(calls, []);
  assert.ok(texts(view()).includes('trialChanged'));
  assert.ok(!texts(view()).includes('trialReview'));
});

test('The Android test sample allows only the fixed coach response and never sends a transcript', async () => {
  const m = miniReact(), plays: string[] = [], bodies: any[] = [];
  const line = 'This is your coach. If you can hear me, your earbuds are ready.';
  let data = { spoken: 'unexpected', voiceSource: 'coach-v1', audio: 'fixture' };
  const Panel = loadModule('phone-test/Panel.tsx', {
    react: m.react, 'react/jsx-runtime': { jsx: m.jsx, jsxs: m.jsx },
    'react-native': { AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
    'expo-router': { useFocusEffect: (fn: any) => m.react.useEffect(fn, []) },
    '@/components/AiConsent': { useAiConsent: () => ({ request: async () => true }) },
    '@/components/ui': { Card: 'Card', Body: 'Body', Button: 'Button', Small: 'Small', H2: 'Title' },
    '@/lib/practiceVoice': { playMp3: async (v: string) => plays.push(v), stopVoice() {} },
    '@/lib/supabase': { supabase: { functions: { invoke: async (_: string, options: any) => {
      bodies.push(options.body);
      return { data };
    } } } },
    './billing': { testAccount: () => true },
  }).PhoneChecks;
  const press = async () => {
    const view = m.render(() => Panel(family));
    nodes(view).find(n => n.props?.title === 'Play fixed coach sample').props.onPress();
    await tick();
  };
  await press();
  data = { ...data, spoken: line, voiceSource: 'other' };
  await press();
  assert.deepEqual(plays, []);
  data = { ...data, voiceSource: 'coach-v1' };
  await press();
  assert.deepEqual(plays, ['fixture']);
  assert.deepEqual(bodies, Array.from({ length: 3 }, () => ({ kind: 'voice_test', language: 'en' })));
});
