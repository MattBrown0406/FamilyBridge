import { daysInRecovery } from '@/lib/recoveryDays';
import { lowerTolerance, radar } from '@/lib/safety';
import { familyShifts } from '@/lib/shifts';
import { helpRequest } from '@/lib/together';
import type { FamilyState } from '@/types';

/**
 * Easy view's "How {{name}} is doing" card, for a family helper (never the person in recovery). Built only from what
 * Today and What changed lately already work out on the phone: no AI and nothing new is read. At most two lines: the
 * most important thing first, then how the last two weeks look or the day count. Nothing to say: a gentle neutral line.
 */
export type EasyStatusLine =
  | { key: 'tolerance' | 'huddle' | 'askedForHelp' | 'neutral' }
  | { key: 'trend'; trend: 'improving' | 'steady' | 'softening' | 'slipping' }
  | { key: 'days'; count: number };

export function easyStatus(s: FamilyState, now: Date = new Date()): EasyStatusLine[] {
  const lines: EasyStatusLine[] = [];
  // The same rules as Today's cards: a higher-risk window, warning signs adding up, and the loved one asking for help.
  if (lowerTolerance(s, now)) lines.push({ key: 'tolerance' });
  else if (radar(s, now).level === 'huddle') lines.push({ key: 'huddle' });
  else if (helpRequest(s, now)) lines.push({ key: 'askedForHelp' });
  // What changed lately: only once there are enough weeks to compare.
  const { trajectory } = familyShifts(s, now);
  if (trajectory !== 'unknown') lines.push({ key: 'trend', trend: trajectory });
  const days = daysInRecovery(s, now);
  if (days !== null && days >= 0) lines.push({ key: 'days', count: days });
  return lines.length ? lines.slice(0, 2) : [{ key: 'neutral' }];
}
