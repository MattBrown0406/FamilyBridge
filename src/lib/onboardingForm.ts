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
