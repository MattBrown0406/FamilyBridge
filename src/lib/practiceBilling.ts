import { supabase } from '@/lib/supabase';
import type { BillingPeriod, PracticePlan } from '@/types';
import { isResponseLike } from '@/lib/responseLike';

export interface PracticeBillingStatus {
  plan: PracticePlan;
  planUntil: string | null;
  billingPeriod: BillingPeriod | null;
  /** The plan last paid for, once it has ended (absent from an older function). */
  lastPlan?: Exclude<PracticePlan, 'none'> | null;
  lastPeriod?: BillingPeriod | null;
  /** How the plan is paid: an App Store subscription or Square on the web. */
  source: 'apple' | 'square' | null;
  status: 'active' | 'canceling' | 'past_due' | 'canceled' | 'manual' | null;
  /** Whether an App Store subscription is still in force (the server's answer; absent from an older function). */
  appleActive?: boolean;
  /**
   * The plan ended but its 3 days to renew haven't (the server still counts it as paid until graceUntil): which plan,
   * and when the 3 days run out. Null otherwise; absent from an older function.
   */
  /**
   * Whether a Square subscription on file still charges (the server's answer; absent from an older function): one that
   * renews or is retrying a failed renewal, or the previous plan's subscription left running by a plan change whose
   * card couldn't be saved (status 'manual').
   */
  squareRenews?: boolean;
  gracePlan?: Exclude<PracticePlan, 'none'> | null;
  graceUntil?: string | null;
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
    const msg = isResponseLike(ctx) ? ((await ctx.json().catch(() => null)) as { error?: string } | null)?.error : null;
    throw new Error(msg ?? 'offline');
  }
  return data as T;
}

export const billingStatus = (orgId: string) => call<PracticeBillingStatus>({ action: 'status', orgId });
export const startCheckout = (orgId: string, plan: Exclude<PracticePlan, 'none'>, period: BillingPeriod, returnUrl?: string) =>
  call<{ id: string; url: string }>({ action: 'checkout', orgId, plan, period, returnUrl });
export const finalizeCheckout = (checkoutId: string) => call<FinalizeResult>({ action: 'finalize', checkoutId });

/**
 * The return page's check after paying. Retried while the payment is still settling and after any error (the card may
 * be charged already, and the Square webhook finishes the checkout); the last answer is then "still processing". Only
 * a definite ok: false (e.g. not found, a different payment) is final. Null if cancelled.
 */
export async function finishCheckout(
  checkoutId: string,
  o: { attempts?: number; waitMs?: number; cancelled?: () => boolean; finalize?: (id: string) => Promise<FinalizeResult> } = {},
): Promise<FinalizeResult | null> {
  const attempts = o.attempts ?? 6;
  const finalize = o.finalize ?? finalizeCheckout;
  let last: FinalizeResult = { ok: false, pending: true, error: '' };
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (o.cancelled?.()) return null;
    try {
      const r = await finalize(checkoutId);
      if (r.ok || !r.pending) return r;
      last = r;
    } catch (e) {
      last = { ok: false, pending: true, error: e instanceof Error ? e.message : '' };
    }
    if (attempt < attempts - 1) await new Promise((res) => setTimeout(res, o.waitMs ?? 2500));
  }
  return o.cancelled?.() ? null : last;
}

/**
 * After an App Store purchase or restore: App Store → RevenueCat → webhook takes a moment, so read the plan until it
 * shows (a read that fails counts as not yet). True once it shows; false after the last try, or if cancelled.
 */
export async function settleAppStorePlan(
  read: () => Promise<PracticeBillingStatus | null>,
  shows: (status: PracticeBillingStatus) => boolean,
  o: { attempts?: number; waitMs?: number; cancelled?: () => boolean } = {},
): Promise<boolean> {
  const attempts = o.attempts ?? 6;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (o.cancelled?.()) return false;
    const status = await read().catch(() => null);
    if (status && shows(status)) return true;
    if (attempt < attempts - 1) await new Promise((res) => setTimeout(res, o.waitMs ?? 3000));
  }
  return false;
}
export const cancelRenewal = (orgId: string) => call<{ ok: boolean }>({ action: 'cancel', orgId });
