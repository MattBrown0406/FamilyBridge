import type { FamilyStage, Role } from '@/types';

/**
 * The family's stage is a helper's answer: the person in recovery can't set it (guard_family_update lets only helpers
 * change it, and creating the family saves only their recovery start day), so they aren't asked.
 */
export const asksStage = (role: Role) => role !== 'recovery';

/** The stage to save for this role: none for the person in recovery. */
export const stageFor = (role: Role, stage: FamilyStage | null) => (asksStage(role) ? stage : null);

/** Whether "create a family" can go ahead: a name, a family name, and (for helpers) a stage. */
export const createReady = (name: string, familyName: string, role: Role, stage: FamilyStage | null) =>
  !!name.trim() && !!familyName.trim() && (!asksStage(role) || !!stage);

/** The most days the "days so far" field takes (about a hundred years). */
export const MAX_DAYS = 36500;
/**
 * The "days so far" field: undefined when left blank, the whole number of days (0 to MAX_DAYS) when valid, or null when
 * it can't be a day count (it would make an impossible start date and the family's start would never save).
 */
export function parseDays(text: string): number | null | undefined {
  if (!text.trim()) return undefined;
  const n = Number(text);
  return Number.isInteger(n) && n >= 0 && n <= MAX_DAYS ? n : null;
}
