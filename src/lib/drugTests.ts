import { colors } from '@/theme';
import type { DrugTest, TestResult } from '@/types';

export const SUBSTANCES = ['alcohol', 'amphetamines', 'methamphetamine', 'benzodiazepines', 'buprenorphine', 'cocaine', 'fentanyl', 'marijuana', 'methadone', 'opiates', 'oxycodone', 'kratom', 'other'] as const;
export const RESULT_COLOR: Record<TestResult, string> = { negative: colors.sage, positive: colors.coral, dilute: colors.sunrise, missed: colors.coral, refused: colors.coral, pending: colors.muted };

/** Newest first: by day, then by when it was logged (tests are read in id order, so a same-day tie must not depend on it). */
export const newestFirst = (a: DrugTest, b: DrugTest) =>
  b.day.localeCompare(a.day) || (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || b.id.localeCompare(a.id);

/**
 * Who logged a test, as a practice sees it: a lab, one of its own staff (by name), another practice's professional
 * (whose staff it can't see), a family member, or the program when nobody is recorded (or the member row is gone).
 */
export type TestLogger = { by: 'lab' } | { by: 'staff'; name: string } | { by: 'formerStaff' } | { by: 'otherPro' } | { by: 'member'; name: string } | { by: 'program' };
export function testLogger(x: DrugTest, staffName: (id: string) => string | undefined, memberName: (id: string) => string | undefined, myOrgId?: string): TestLogger {
  if (x.labId) return { by: 'lab' };
  if (x.loggedByStaffId) {
    const name = staffName(x.loggedByStaffId);
    return name ? { by: 'staff', name } : { by: 'otherPro' };
  }
  // Logged by a professional who has been removed since: this practice's former team member, or another practice's.
  if (x.loggedByOrgId) return x.loggedByOrgId === myOrgId ? { by: 'formerStaff' } : { by: 'otherPro' };
  const name = x.loggedByMemberId ? memberName(x.loggedByMemberId) : undefined;
  return name ? { by: 'member', name } : { by: 'program' };
}

/**
 * Whether this practice's professional can correct or remove a test (as tests_update / tests_delete allow while the
 * family shares tests): never a lab's result; one they logged themselves, or any one logged at their practice, also
 * by a team member removed since.
 */
export function practiceCanCorrect(x: DrugTest, orgId: string | undefined, meId: string | undefined): boolean {
  if (x.labId) return false;
  return (!!orgId && x.loggedByOrgId === orgId) || (!!meId && x.loggedByStaffId === meId);
}

/** Consecutive negative results, newest first. */
export function negativeStreak(tests: DrugTest[]): number {
  let n = 0;
  for (const x of [...tests].sort(newestFirst)) {
    if (x.result === 'pending') continue;
    if (x.result !== 'negative') break;
    n++;
  }
  return n;
}

