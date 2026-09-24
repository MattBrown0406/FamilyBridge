import { Platform } from 'react-native';
import Purchases, { type PurchasesPackage } from 'react-native-purchases';

const IOS_KEY = process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY;
const ANDROID_KEY = process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY;
const KEY = Platform.select({ ios: IOS_KEY, android: ANDROID_KEY, default: undefined });

/** Entitlement id configured in RevenueCat. */
export const ENTITLEMENT = 'family_plus';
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

export async function getPackages(): Promise<PurchasesPackage[]> {
  if (!KEY) return [];
  try {
    const offerings = await Purchases.getOfferings();
    return offerings.current?.availablePackages ?? [];
  } catch {
    return [];
  }
}

export async function buy(pkg: PurchasesPackage): Promise<boolean> {
  const { customerInfo } = await Purchases.purchasePackage(pkg);
  return !!customerInfo.entitlements.active[ENTITLEMENT];
}

export async function restore(): Promise<boolean> {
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
