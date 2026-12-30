import { Platform } from 'react-native';
import Purchases, { INTRO_ELIGIBILITY_STATUS, PRODUCT_CATEGORY, type PurchasesPackage, type PurchasesStoreProduct } from 'react-native-purchases';
import type { BillingPeriod, PracticePlan } from '@/types';
import { track } from '@/lib/usage';

const IOS_KEY = process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY;
// Android has no verified account-transition/settlement authority yet. A public
// SDK key or a family tag cannot authorize a charge or a receipt transfer.
// Keep the SDK idle even across sign-out, delayed callbacks and process restart.
export const androidStoreLocked = Platform.OS === 'android';
const KEY = androidStoreLocked ? undefined : Platform.select({ ios: IOS_KEY, default: undefined });
function requireStore() {
  if (Platform.OS === 'android') throw new Error('Android billing is unavailable');
}

/** Entitlement id configured in RevenueCat (the existing App Store app's project). */
export const ENTITLEMENT = 'fiis_support';
/** Offering holding the Family Plus monthly + annual packages. */
export const FAMILY_OFFERING = 'family';
export const purchasesAvailable = !!KEY;

let configuredFor: string | null | undefined;

/** Configure once and tie purchases to the Supabase user id (the webhook maps it to their family). */
export async function configurePurchases(userId: string | null): Promise<boolean> {
  if (!KEY) return false;
  try {
    if (configuredFor === undefined) {
      Purchases.configure({ apiKey: KEY, appUserID: userId ?? undefined });
      configuredFor = userId;
    } else if (userId && configuredFor !== userId) {
      await Purchases.logIn(userId);
      configuredFor = userId;
    }
    return true;
  } catch {
    return false;
  }
}

/** The Family Plus packages: [] when the store really offers none, null when they couldn't be loaded (try again). */
export async function getPackages(): Promise<PurchasesPackage[] | null> {
  if (!KEY) return [];
  try {
    const offerings = await Purchases.getOfferings();
    // Some older projects use the default offering. It can also point at
    // a practice plan or the one-time SOS purchase.
    const offering = offerings.all[FAMILY_OFFERING] ?? offerings.current;
    if (!offering || offering.identifier === CRISIS_OFFERING) return [];
    return offering.availablePackages.filter(({ product }) =>
      product.productCategory !== 'NON_SUBSCRIPTION' &&
      !PRACTICE_PRODUCTS.some((p) => p.id === product.identifier)
    );
  } catch {
    return null;
  }
}

// Intro offers belong to the store subscription group. Never grant a trial
// from an install timestamp, a restore, a sponsor date or a local flag.
export async function eligibleFamilyTrials(packages: PurchasesPackage[], user: string): Promise<string[]> {
  if (Platform.OS !== 'ios' || !user || configuredFor !== user) return [];
  const candidates = packages.filter(pkg => {
    const product = pkg.product;
    const intro = product.introPrice;
    const period = pkg.packageType === 'MONTHLY' ? 'P1M' : pkg.packageType === 'ANNUAL' ? 'P1Y' : null;
    return period && product.subscriptionPeriod === period &&
      pkg.presentedOfferingContext?.offeringIdentifier === FAMILY_OFFERING &&
      product.productCategory === 'SUBSCRIPTION' && product.price > 0 && !!product.priceString &&
      !PRACTICE_PRODUCTS.some(p => p.id === product.identifier) &&
      intro?.price === 0 && intro.cycles === 1 && (intro.period === 'P1W' || intro.period === 'P7D');
  });
  if (!candidates.length) return [];
  try {
    if (await Purchases.getAppUserID() !== user) return [];
    const info = await Purchases.checkTrialOrIntroductoryPriceEligibility(candidates.map(p => p.product.identifier));
    if (configuredFor !== user || await Purchases.getAppUserID() !== user || configuredFor !== user) return [];
    return candidates.filter(p => info[p.product.identifier]?.status ===
      INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_ELIGIBLE).map(p => p.product.identifier);
  } catch {
    return [];
  }
}

export async function buy(pkg: PurchasesPackage): Promise<boolean> {
  requireStore();
  const { customerInfo } = await Purchases.purchasePackage(pkg);
  const active = !!customerInfo.entitlements.active[ENTITLEMENT];
  if (active) track('subscription_started');
  return active;
}

export async function restore(): Promise<boolean> {
  requireStore();
  const info = await Purchases.restorePurchases();
  return !!info.entitlements.active[ENTITLEMENT];
}

export async function logOutPurchases(): Promise<void> {
  if (!KEY || configuredFor === undefined) return;
  try {
    await Purchases.logOut();
  } catch {
    /* anonymous already */
  }
  configuredFor = null;
}

/** RevenueCat offering that holds the extra 24-hour SOS session (a consumable). */
export const CRISIS_OFFERING = 'crisis_moderation';

export async function getCrisisPackage(): Promise<PurchasesPackage | null> {
  if (!KEY) return null;
  try {
    const offerings = await Purchases.getOfferings();
    return offerings.all[CRISIS_OFFERING]?.availablePackages[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Buy one extra session. Resolves true once the store transaction completes (the server grants the credit via webhook).
 * `familyId`: the family on screen. Credits are per family, so it goes to RevenueCat as the `crisis_family` subscriber
 * attribute (sent with the purchase's receipt, so it's on the webhook's event); the webhook credits that family when
 * the buyer is an active member of it. If the attribute can't be set, the purchase still goes ahead.
 */
export async function buyCrisisSession(pkg: PurchasesPackage, familyId?: string): Promise<boolean> {
  requireStore();
  if (familyId) {
    try {
      await Purchases.setAttributes({ crisis_family: familyId });
    } catch {
      /* not configured or offline: the webhook falls back to the buyer's own family choice */
    }
  }
  try {
    await Purchases.purchasePackage(pkg);
    return true;
  } catch (e) {
    if ((e as { userCancelled?: boolean })?.userCancelled) return false;
    throw e;
  }
}

/**
 * App Store subscriptions that pay for a practice plan (the plans under Apple's $1,000 limit). The RevenueCat
 * webhook sets the buyer's practice plan. Every other plan is paid on the web through Square.
 */
export const PRACTICE_PRODUCTS: { id: string; plan: Exclude<PracticePlan, 'none'>; period: BillingPeriod }[] = [
  { id: 'com.familybridgeapp.app.provider_monthly_v2', plan: 'solo', period: 'monthly' },
  { id: 'com.familybridgeapp.app.provider_quarterly_v2', plan: 'solo', period: 'quarterly' },
  { id: 'com.familybridgeapp.app.practice_monthly', plan: 'practice', period: 'monthly' },
];

export async function getPracticeProducts(): Promise<PurchasesStoreProduct[]> {
  if (!KEY) return [];
  try {
    const found = await Purchases.getProducts(PRACTICE_PRODUCTS.map((p) => p.id), PRODUCT_CATEGORY.SUBSCRIPTION);
    return PRACTICE_PRODUCTS.map((p) => found.find((f) => f.identifier === p.id)).filter((f): f is PurchasesStoreProduct => !!f);
  } catch {
    return [];
  }
}

/**
 * Restore Purchases for a practice plan: true when this Apple ID has a practice subscription running. Goes by the
 * product, not the Family Plus entitlement. The server sets the plan (see the RevenueCat webhook), so read it after.
 */
/** The store is holding the payment for approval (RevenueCat's PAYMENT_PENDING_ERROR, e.g. Ask to Buy): not a failure. */
export const isPaymentPending = (e: unknown) => String((e as { code?: unknown })?.code) === '20';

export async function restorePracticePlan(): Promise<boolean> {
  requireStore();
  const info = await Purchases.restorePurchases();
  return PRACTICE_PRODUCTS.some((p) => info.activeSubscriptions.includes(p.id));
}

/** Resolves true once the App Store transaction completes (the server sets the plan via webhook), false if cancelled. */
export async function buyStoreProduct(product: PurchasesStoreProduct): Promise<boolean> {
  requireStore();
  try {
    await Purchases.purchaseStoreProduct(product);
    return true;
  } catch (e) {
    if ((e as { userCancelled?: boolean })?.userCancelled) return false;
    throw e;
  }
}
