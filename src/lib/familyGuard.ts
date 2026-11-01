import type { FamilyState } from '../types';

/**
 * A state change for the family that was open when it was started. A late write (an AI answer, an error) after a
 * background read moved the person to another family is dropped, so it never lands in, or is saved as, the other one.
 */
export const forFamily =
  (familyId: string | undefined, fn: (s: FamilyState) => FamilyState) =>
  (s: FamilyState): FamilyState =>
    s.familyId === familyId ? fn(s) : s;
