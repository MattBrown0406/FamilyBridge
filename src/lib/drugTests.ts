import { colors } from '@/theme';
import type { DrugTest, LabKit, Member, TestResult } from '@/types';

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
  if (x.labId || x.externalRef) return { by: 'lab' };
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

/**
 * A test the family logged whose logger is gone: they left with no account, or their member row was deleted (the
 * server then clears logged_by_member). Never a lab's, a professional's or a practice's. A family approver may delete
 * it (as tests_delete allows). In the demo a test with no logger is a program screen, not a gone logger.
 */
export function familyLoggerGone(x: DrugTest, members: Member[], demo = false): boolean {
  // A lab result stays one after its lab partner row is deleted (labId empty, externalRef kept).
  if (x.labId || x.externalRef || x.loggedByStaffId || x.loggedByOrgId) return false;
  if (!x.loggedByMemberId) return !demo;
  const m = members.find((y) => y.id === x.loggedByMemberId);
  return !!m && !!m.left && !m.userId;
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


/**
 * Whether this person may remove a lab kit (the database's kits_delete): only one the lab hasn't started on
 * ('registered'), by whoever registered it, or by a family approver when that person is gone (they left with no account,
 * or their member row was deleted). A code typed wrong, or a kit never mailed, would otherwise wait forever and count
 * toward the family's five open kits.
 */
export function kitRemovable(k: Pick<LabKit, 'status' | 'registeredBy'>, meId: string, members: Member[], approver: boolean): boolean {
  if (k.status !== 'registered') return false;
  if (k.registeredBy === meId) return true;
  if (!approver) return false;
  if (!k.registeredBy) return true;
  const m = members.find((y) => y.id === k.registeredBy);
  return !m || (!!m.left && !m.userId);
}
