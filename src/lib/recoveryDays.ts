import { daysBetween, dayKey, parseDay } from '@/lib/dates';
import type { FamilyStage, FamilyState } from '@/types';

declare module '@/types' {
  interface FamilyState {
    /**
     * The recovery start day as saved for the family; null when none is saved (no days count is shown). Left out only
     * by local data built before this was tracked (the demo), where the day counts unless the family is still using.
     */
    recoveryStartSaved?: string | null;
  }
}

type StartFacts = Pick<FamilyState, 'recoveryStartDay' | 'recoveryStartSaved' | 'stage'>;

/** The day the days-in-recovery count runs from, or null when none is saved (whatever the stage). */
export function savedStartDay(s: StartFacts): string | null {
  if (s.recoveryStartSaved !== undefined) return s.recoveryStartSaved || null;
  return s.stage === 'active' ? null : s.recoveryStartDay || null;
}

/** Days since the saved start day; null when there's no saved day, so no count is shown. */
export function daysInRecovery(s: StartFacts, now = new Date()): number | null {
  const day = savedStartDay(s);
  return day ? daysBetween(parseDay(day), now) : null;
}

/**
 * A helper picks where the family is now. The count is "days since they stopped": going back to still using clears
 * the saved day (a return to using restarts it), and leaving still using with no day saved starts it today.
 */
export function pickStage(s: FamilyState, stage: FamilyStage, today = dayKey()): FamilyState {
  if (stage === s.stage) return s;
  if (stage === 'active') return { ...s, stage, recoveryStartSaved: null };
  if (savedStartDay(s) === null) return { ...s, stage, recoveryStartDay: today, recoveryStartSaved: today };
  return { ...s, stage };
}

/** A local edit that changed the start day (the family's date setting) saves that day. */
export function withEditedStart(prev: FamilyState, next: FamilyState): FamilyState {
  if (next.recoveryStartDay === prev.recoveryStartDay || next.recoveryStartSaved !== prev.recoveryStartSaved) return next;
  return { ...next, recoveryStartSaved: next.recoveryStartDay };
}
