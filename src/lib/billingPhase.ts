import type { PracticeBillingStatus } from '@/lib/practiceBilling';

// What the practice billing screen says and offers, from the plan as the practice-billing function reports it. Plain
// functions with no imports but the type, so screens' tests run the real ones.

/**
 * A Square subscription that still charges: renewing, or retrying a failed renewal. It is what "Stop renewal" stops,
 * whether or not the plan's paid time has run out: after a failed payment the plan ends, but the subscription lives on
 * and a payment that goes through later turns the plan back on. The server says so (squareRenews), which also covers
 * the previous plan's subscription left running under a plan whose own renewal couldn't be set up ('manual'); from an
 * older function, a Square plan that is active or past due.
 */
export const renewsOnSquare = (s: Pick<PracticeBillingStatus, 'source' | 'status' | 'squareRenews'> | null | undefined): boolean =>
  !!s && (typeof s.squareRenews === 'boolean' ? s.squareRenews : s.source === 'square' && (s.status === 'active' || s.status === 'past_due'));

/** A paid plan that doesn't renew itself ('manual') while the plan before it still does: the screen says which one Stop renewal stops. */
export const oldPlanRenews = (s: Pick<PracticeBillingStatus, 'source' | 'status' | 'squareRenews'> | null | undefined): boolean =>
  !!s && s.status === 'manual' && renewsOnSquare(s);

/**
 * Where the practice's plan stands, for what the billing screen says:
 * - paid: a plan that is paid for now;
 * - grace: its paid time ended, and the 3 days to renew are running (the plan still counts until graceUntil);
 * - ended: a plan was paid for once and is over;
 * - trial: never a paid plan.
 */
export type BillingPhase = 'paid' | 'grace' | 'ended' | 'trial';
export function billingPhase(s: Pick<PracticeBillingStatus, 'plan' | 'planUntil' | 'lastPlan' | 'gracePlan' | 'graceUntil'>, now = Date.now()): BillingPhase {
  if (s.plan !== 'none' && s.planUntil) return 'paid';
  if (s.gracePlan && s.graceUntil && new Date(s.graceUntil).getTime() > now) return 'grace';
  return s.lastPlan || s.gracePlan ? 'ended' : 'trial';
}

/** The line under the plan's name while its 3 days to renew run: what happened, and the day to renew by. */
export function graceLine(s: Pick<PracticeBillingStatus, 'source' | 'status'>): 'pastDue' | 'renewing' | 'ended' {
  if (s.source === 'square' && s.status === 'past_due') return 'pastDue';
  return s.source === 'square' && s.status === 'active' ? 'renewing' : 'ended';
}
