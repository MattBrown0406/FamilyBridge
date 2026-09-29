import { supabase } from '@/lib/supabase';
import type { BillingPeriod, PracticePlan } from '@/types';

export interface PracticeBillingStatus {
  plan: PracticePlan;
  planUntil: string | null;
  billingPeriod: BillingPeriod | null;
  /** How the plan is paid: an App Store subscription or Square on the web. */
  source: 'apple' | 'square' | null;
  status: 'active' | 'canceling' | 'past_due' | 'canceled' | 'manual' | null;
  squareReady: boolean;
}
export type FinalizeResult = { ok: true; plan: Exclude<PracticePlan, 'none'>; period: BillingPeriod; until: string; renews: boolean } | { ok: false; pending?: boolean; error: string };

/** Calls the practice-billing function; throws with the server's message (e.g. 'apple_active'). */
async function call<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('offline');
  const { data, error } = await supabase.functions.invoke('practice-billing', { body });
  if (error) {
    // An HTTP error carries the Response; a network failure carries the fetch error instead.
    const ctx = (error as { context?: unknown }).context;
    const msg = ctx instanceof Response ? ((await ctx.json().catch(() => null)) as { error?: string } | null)?.error : null;
    throw new Error(msg ?? 'offline');
  }
  return data as T;
}

export const billingStatus = (orgId: string) => call<PracticeBillingStatus>({ action: 'status', orgId });
export const startCheckout = (orgId: string, plan: Exclude<PracticePlan, 'none'>, period: BillingPeriod, returnUrl?: string) =>
  call<{ id: string; url: string }>({ action: 'checkout', orgId, plan, period, returnUrl });
export const finalizeCheckout = (checkoutId: string) => call<FinalizeResult>({ action: 'finalize', checkoutId });
export const cancelRenewal = (orgId: string) => call<{ ok: boolean }>({ action: 'cancel', orgId });
