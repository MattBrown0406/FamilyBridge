import { addDays, dayKey, parseDay } from '@/lib/dayKeys';
import { DEFAULT_FINANCE_RULES } from '@/lib/financeRules';
import { owingRequest, receiptState, requesterMustAct } from '@/lib/moneyTypes';
import type { CheckIn, FinanceRequest, FinanceRules, MeetingLog, TrustStep, Win } from '@/types';

/**
 * What FamilyBridge holds for the person in recovery themselves (7.0, "reasons to join"): their own days, wins and
 * check-ins, the trust they are earning back (the family's Trust Ladder) and fair money (the rules the family agreed,
 * where their receipts stand, and what lets them ask again). Pure: the screens pass the family's records in.
 * Nothing here is a score or a verdict on a person.
 */

/** Days in a row with a check-in from this person, up to today (or up to yesterday while today's isn't in yet). */
export function checkInStreak(checkIns: readonly Pick<CheckIn, 'memberId' | 'day'>[], memberId: string, today: string): number {
  const days = new Set(checkIns.filter((c) => c.memberId === memberId).map((c) => c.day));
  let d = parseDay(today);
  if (!days.has(today)) d = addDays(d, -1);
  let n = 0;
  while (days.has(dayKey(d))) {
    n += 1;
    d = addDays(d, -1);
  }
  return n;
}

/** This person's wins: how many, the cheers they got from the family, and the latest. */
export function myWins(wins: readonly Win[], memberId: string) {
  const mine = wins.filter((w) => w.memberId === memberId).sort((a, b) => b.at.localeCompare(a.at));
  return { count: mine.length, cheers: mine.reduce((n, w) => n + w.cheers.length, 0), latest: mine[0] };
}

/** Meetings this person logged in the last 7 days (today included). */
export function meetingsThisWeek(meetings: readonly Pick<MeetingLog, 'memberId' | 'date'>[], memberId: string, today: string): number {
  const from = dayKey(addDays(parseDay(today), -6));
  return meetings.filter((m) => m.memberId === memberId && m.date.slice(0, 10) >= from && m.date.slice(0, 10) <= today).length;
}

export interface TrustSummary {
  total: number;
  earned: TrustStep[];
  /** The next step being worked on: its days progress (null when it isn't counted in days) and days left. */
  next?: { step: TrustStep; progress: number | null; daysLeft: number | null; paused: boolean };
}

/**
 * The Trust Ladder from the person in recovery's side: the steps earned back, and the next one with how far along it
 * is. Days count from the family's saved start day only (`days` null: none saved, so nothing is counted).
 */
export function trustSummary(steps: readonly TrustStep[], days: number | null): TrustSummary {
  const earned = steps.filter((s) => s.status === 'earned').sort((a, b) => (a.earnedAt ?? a.createdAt).localeCompare(b.earnedAt ?? b.createdAt));
  // The next one: the first still being worked on (by the day count it needs, then when it was added); a paused step
  // only when nothing else is being worked on.
  const open = steps.filter((s) => s.status !== 'earned').sort((a, b) =>
    Number(a.status === 'paused') - Number(b.status === 'paused') || (a.days ?? Infinity) - (b.days ?? Infinity) || a.createdAt.localeCompare(b.createdAt));
  const step = open[0];
  if (!step) return { total: steps.length, earned };
  const sober = Math.max(0, days ?? 0);
  const progress = step.days ? Math.min(1, sober / step.days) : null;
  const daysLeft = step.days ? Math.max(0, step.days - sober) : null;
  return { total: steps.length, earned, next: { step, progress, daysLeft, paused: step.status === 'paused' } };
}

/** Where this person's own money requests stand, and what lets them ask again. */
export type MoneyUnlock =
  /** Nothing holds them up: they can ask. */
  | { kind: 'canAsk' }
  /** A request is waiting for the family's decision. */
  | { kind: 'waitDecision'; request: FinanceRequest }
  /** Their receipt for an approved request is owed (or a new photo was asked for): sending it lets them ask again. */
  | { kind: 'sendReceipt'; request: FinanceRequest }
  /** Their receipt is in; a parent or partner looks at it, and then they can ask again. */
  | { kind: 'waitReceiptLook'; request: FinanceRequest };

export interface MoneySummary {
  rules: FinanceRules;
  /** The rules are still the starting suggestion (nothing records an explicit save, as on Today). */
  suggested: boolean;
  unlock: MoneyUnlock;
  pending: number;
  approved: number;
  /** Receipts a parent accepted, or that passed the check by themselves. */
  receiptsAccepted: number;
}

export function moneySummary(requests: readonly FinanceRequest[], rules: FinanceRules, memberId: string): MoneySummary {
  const mine = requests.filter((r) => r.requesterId === memberId);
  const owing = owingRequest([...requests], memberId, rules);
  const pending = mine.filter((r) => r.status === 'pending').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const unlock: MoneyUnlock = owing
    ? requesterMustAct(owing) ? { kind: 'sendReceipt', request: owing } : { kind: 'waitReceiptLook', request: owing }
    : pending[0] ? { kind: 'waitDecision', request: pending[0] }
    : { kind: 'canAsk' };
  const d = DEFAULT_FINANCE_RULES;
  return {
    rules,
    suggested: rules.monthlyCap === d.monthlyCap && rules.noCash === d.noCash && rules.requireReceipt === d.requireReceipt && rules.approvalsNeeded === d.approvalsNeeded,
    unlock,
    pending: pending.length,
    approved: mine.filter((r) => r.status === 'approved').length,
    receiptsAccepted: mine.filter((r) => ['accepted', 'looks_ok'].includes(receiptState(r))).length,
  };
}
