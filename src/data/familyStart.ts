import type { SupabaseClient } from '@supabase/supabase-js';
import type { FamilyFocus, FamilyStage, FamilyState } from '@/types';

/*
 * A new family's start (date, stage, focus) and how it is saved, also later when it couldn't be at first (moved out of
 * src/store/FamilyStore.tsx unchanged, 7.0 data layer).
 */

export type StartPatch = { recovery_start_day?: string; stage?: FamilyStage; focus?: FamilyFocus | null; stage_is_start?: boolean };

/**
 * Each patch that sets the stage, first with the start marker (7.0, 20261201000200_stage_changes.sql): the stage history
 * then reads it as where the family started, also when this save comes hours later (offline at sign-up), not as a move
 * into treatment. A server without the column refuses the marked patch as a missing column, and the same patch goes
 * without it.
 */
export const withStartMarker = (attempts: StartPatch[]): StartPatch[] =>
  attempts.flatMap((a) => (a.stage !== undefined && a.stage_is_start === undefined ? [{ ...a, stage_is_start: true }, a] : [a]));
export type UnsavedStart = {
  uid: string; familyName: string; familyId?: string; attempts: StartPatch[]; error: string;
  /**
   * A create retried after a lost answer whose read failed (offline): whether the family it opens is the one this person
   * just made can only be told after a read. The next read that shows it as just made uses up the invite and, for a
   * family helper, marks it fresh (as onboarding does when createFamily answers created).
   */
  fresh?: { mark: boolean; focus: FamilyFocus | null };
};

/** The family as create_family just made it: the name asked for, this person its only member, nothing set yet. */
export const startFresh = (f: FamilyState, uid: string, familyName: string, familyId?: string) =>
  !!f.familyId && (!familyId || f.familyId === familyId) && f.familyName === familyName && f.members.length === 1 && f.members[0].userId === uid
  // create_family sets 'recovery' for someone in recovery who starts a family, 'active' otherwise.
  && !f.pendingMembers?.length && (f.stage === 'active' || (f.stage === 'recovery' && f.members[0].role === 'recovery')) && !f.focus && !f.recoveryStartSaved;

/** Save a new family's start, falling back to less only for a column the server doesn't have yet. */
export async function saveStartPatch(sb: SupabaseClient, familyId: string, attempts: StartPatch[], stop: () => boolean) {
  let saveError: { message: string } | null = null;
  for (const patch of withStartMarker(attempts)) {
    ({ error: saveError } = await sb.from('families').update(patch).eq('id', familyId));
    if (!saveError || stop() || !isMissingColumn(saveError)) break;
  }
  return saveError;
}

/** The "still just made" condition for each column a start patch sets (a person's own choice is never overwritten). */
const STILL_DEFAULT: Record<keyof StartPatch, (q: any) => any> = {
  stage: (q) => q.eq('stage', 'active'),
  focus: (q) => q.is('focus', null),
  recovery_start_day: (q) => q.is('recovery_start_day', null),
  stage_is_start: (q) => q,
};

/** saveStartPatch for a later retry: each column only where it is still unset. Nothing applying is not an error. */
export async function saveStartIfFresh(sb: SupabaseClient, familyId: string, attempts: StartPatch[], stop: () => boolean) {
  let saveError: { message: string } | null = null;
  for (const patch of withStartMarker(attempts)) {
    let q: any = sb.from('families').update(patch).eq('id', familyId);
    for (const k of Object.keys(patch) as (keyof StartPatch)[]) q = STILL_DEFAULT[k](q);
    ({ error: saveError } = await q);
    if (!saveError || stop() || !isMissingColumn(saveError)) break;
  }
  return saveError;
}


/** A column the server doesn't have yet (migration not applied): PostgREST's schema cache, or Postgres itself. */
export const isMissingColumn = (e: { code?: string; message?: string }) =>
  e.code === 'PGRST204' || e.code === '42703' || /could not find the '.*' column|column .* does not exist/i.test(e.message ?? '');

