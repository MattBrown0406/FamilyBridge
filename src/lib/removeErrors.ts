// Turn a refused remove_member / remove_staff into the message the person should see (the server's checks are in the
// whole-app-audit migration, sections 44 and 45). Each answer is a translation key; anything unexpected keeps the
// screen's generic "try again".

/** Removing someone from a family (app/tools/family.tsx). */
export function removeMemberErrorKey(message?: string | null): string {
  const m = message ?? '';
  if (/^last_account$/.test(m)) return 'remove.lastAccount';
  // A race: the caller stopped being a parent or partner, or the person was already removed, before this went through.
  if (/only a parent or partner can remove someone/i.test(m) || /^no such member$/i.test(m)) return 'remove.changed';
  return 'remove.failed';
}

/** Removing someone from a practice's team (app/pro/(tabs)/practice.tsx). */
export function removeStaffErrorKey(message?: string | null): string {
  const m = message ?? '';
  if (/^last_seat$/.test(m)) return 'removeStaff.lastSeat';
  // The caller is no longer an owner (another owner changed their role or removed them first).
  if (/only the practice owner can remove staff/i.test(m)) return 'removeStaff.notOwner';
  if (/^no such staff member$/i.test(m)) return 'removeStaff.changed';
  return 'removeStaff.failed';
}

/** Leaving a family yourself (src/components/LeaveFamily.tsx): remove_member's refusals, for the person leaving. */
export function leaveFamilyErrorKey(message?: string | null): string {
  // The last account can't leave (the family would be left with nobody able to open it): say what to do instead.
  if (/^last_account$/.test(message ?? '')) return 'leave.lastAccount';
  return 'leave.failed';
}

/**
 * remove_member's answer for someone who has left already: their row no longer holds an account ("no such member").
 * For the person leaving it is what a second try gets after a first one went through with its answer lost, so it is
 * checked (LeaveFamily asks whether they are still in the family) rather than shown as a failure.
 */
export const alreadyLeft = (message?: string | null): boolean => /^no such member$/i.test(message ?? '');
