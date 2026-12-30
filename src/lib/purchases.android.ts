// Android resolves this module before purchases.ts. There is deliberately no
// SDK import, price lookup, account tagging, storage, purchase or receipt restore.
// Keep the independent guard in purchases.ts for callers outside Metro.
import type { PurchasesPackage, PurchasesStoreProduct } from 'react-native-purchases';
import type { BillingPeriod, PracticePlan } from '@/types';

export const androidStoreLocked = true;
export const purchasesAvailable = false;
export const ENTITLEMENT = 'fiis_support';
export const FAMILY_OFFERING = 'family';
export const CRISIS_OFFERING = 'crisis_moderation';
export const PRACTICE_PRODUCTS: { id: string; plan: Exclude<PracticePlan, 'none'>; period: BillingPeriod }[] = [];

export async function configurePurchases(_userId: string | null) { return false; }
export async function logOutPurchases(): Promise<void> {}
export async function eligibleFamilyTrials(_packages: PurchasesPackage[], _user: string): Promise<string[]> { return []; }
export async function getPackages(): Promise<PurchasesPackage[]> { return []; }
export async function getPracticeProducts(): Promise<PurchasesStoreProduct[]> { return []; }
export async function getCrisisPackage(): Promise<PurchasesPackage | null> { return null; }
export function isPaymentPending(e: unknown) { return String((e as { code?: unknown })?.code) === '20'; }

async function unavailable(): Promise<never> {
  throw new Error('Android billing is unavailable');
}
export const restore = unavailable;
export const restorePracticePlan = unavailable;
export const buy = (_pkg: PurchasesPackage) => unavailable();
export const buyStoreProduct = (_product: PurchasesStoreProduct) => unavailable();
export const buyCrisisSession = (_pkg: PurchasesPackage, _familyId?: string) => unavailable();
