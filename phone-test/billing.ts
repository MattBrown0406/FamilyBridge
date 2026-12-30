// Local, synthetic, one-device checkout probe only. Not an entitlement source.
// No charge is ever requested without an explicit Play sheet and user action.
// Google alone knows which account and payment method are selected on that sheet.
import Purchases, { type PurchasesPackage } from 'react-native-purchases';
import storage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

const journal = 'familybridge.play-test.attempt.v1';
let configured: string | undefined;
let busy = false;
let locked = false;
const unavailable = () => new Error('Test billing unavailable');
export type Identity = { user: string; family: string };

export function testAccount({ user, family }: Identity) {
  return typeof __DEV__ !== 'undefined' && __DEV__ && Platform.OS === 'android' &&
    process.env.EXPO_PUBLIC_FB_PHONE_TEST === '1' &&
    !!user && user === process.env.EXPO_PUBLIC_FB_TEST_USER &&
    !!family && family === process.env.EXPO_PUBLIC_FB_TEST_FAMILY &&
    !!process.env.EXPO_PUBLIC_SUPABASE_URL &&
    process.env.EXPO_PUBLIC_SUPABASE_URL === process.env.EXPO_PUBLIC_FB_TEST_BACKEND;
}

function plan(pkg: PurchasesPackage) {
  const month = pkg.packageType === 'MONTHLY';
  if (!month && pkg.packageType !== 'ANNUAL') return;
  const period = month ? 'P1M' : 'P1Y';
  const sku = month ? process.env.EXPO_PUBLIC_FB_TEST_MONTHLY : process.env.EXPO_PUBLIC_FB_TEST_ANNUAL;
  const offer = month ? process.env.EXPO_PUBLIC_FB_TEST_MONTHLY_OFFER : process.env.EXPO_PUBLIC_FB_TEST_ANNUAL_OFFER;
  if (!sku || !offer || !pkg.product || pkg.product.identifier !== sku ||
      pkg.product.productCategory !== 'SUBSCRIPTION' ||
      pkg.presentedOfferingContext?.offeringIdentifier !== 'family') return;
  const candidates = pkg.product.subscriptionOptions?.filter(o => o.id === offer);
  if (candidates?.length !== 1) return;
  const option = candidates[0];
  if (option.isBasePlan || option.pricingPhases.length !== 2) return;
  const [intro, renewal] = option.pricingPhases;
  if (intro.price.amountMicros !== 0 || intro.billingCycleCount !== 1 ||
      !['P7D', 'P1W'].includes(intro.billingPeriod.iso8601) ||
      renewal.billingPeriod.iso8601 !== period || !(renewal.price.amountMicros > 0) ||
      !renewal.price.formatted || renewal.recurrenceMode !== 1) return;
  return { option, sku, period, price: renewal.price.formatted };
}
export type TestOffer = NonNullable<ReturnType<typeof plan>>;
type Current = () => boolean;
function check(test: Identity, current: Current) {
  if (!testAccount(test) || !current() || locked) throw unavailable();
}
async function confirm(test: Identity, current: Current) {
  check(test, current);
  if (configured !== test.user || await Purchases.getAppUserID() !== test.user) throw unavailable();
  check(test, current);
}

async function offers(test: Identity, current: Current): Promise<TestOffer[]> {
  check(test, current);
  if (await storage.getItem(journal) !== null) throw unavailable();
  check(test, current);
  const apiKey = process.env.EXPO_PUBLIC_FB_TEST_GOOGLE_KEY;
  if (!apiKey?.startsWith('goog_') || apiKey.length <= 5) throw unavailable();
  if (!configured) {
    if (await Purchases.isConfigured()) throw unavailable();
    check(test, current);
    // One synthetic identity per process. Never log in as a second account.
    Purchases.configure({ apiKey, appUserID: test.user });
    configured = test.user;
  }
  await confirm(test, current);
  const family = (await Purchases.getOfferings()).all.family;
  await confirm(test, current);
  if (!family || family.identifier !== 'family') throw unavailable();
  const info = await Purchases.getCustomerInfo();
  await confirm(test, current);
  if (info.activeSubscriptions.length || info.entitlements.active.fiis_support) throw unavailable();
  const found = family.availablePackages.map(plan).filter((x): x is TestOffer => !!x);
  if (!found.length || new Set(found.map(x => x.period)).size !== found.length ||
      new Set(found.map(x => x.sku)).size !== found.length) throw unavailable();
  return found;
}

export async function loadOffers(test: Identity, current: Current) {
  if (busy) throw unavailable();
  busy = true;
  try { return await offers(test, current); }
  finally { busy = false; }
}

export async function checkout(test: Identity, current: Current, choice: TestOffer) {
  if (busy) throw unavailable();
  busy = true;
  try {
    const fresh = (await offers(test, current)).find(p => p.period === choice.period &&
      p.sku === choice.sku && p.price === choice.price && p.option.id === choice.option.id);
    if (!fresh) throw unavailable();
    await confirm(test, current);
    // Write before crossing the native boundary. This marks only an attempt.
    // A crash, timeout, cancel or failed callback never grants access or unlocks a retry.
    await storage.setItem(journal, 'attempted');
    await confirm(test, current);
    locked = true;
    try {
      await Purchases.purchaseSubscriptionOption(fresh.option);
      return 'returned';
    } catch (e) {
      return String((e as { code?: unknown })?.code) === '20' ? 'pending' : 'uncertain';
    }
  } finally {
    busy = false;
  }
}
