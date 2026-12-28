import i18n from '@/i18n';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { isNetworkFailure } from '@/data/familyData';
import { saveStartPatch, startFresh, type UnsavedStart } from '@/data/familyStart';
import { cleanCode } from '@/lib/codes';
import { dayKey } from '@/lib/dates';
import { alreadySetUp, friendlyError } from '@/lib/errors';
import { notifyFamily } from '@/lib/notify';
import { clearFreshFamily } from '@/lib/pendingConnect';
import { track } from '@/lib/usage';
import { findMyStaff } from '@/store/proSync';
import { findMyFamily } from '@/store/sync';
import type { FamilyFocus, FamilyStage, FamilyState, Role } from '@/types';

/*
 * Making or joining a family or a practice (moved out of src/store/FamilyStore.tsx unchanged, 7.0 data layer). Each
 * asks the server, then has the store read the account again. The store hands over what they use (OnboardingCtx).
 */

/**
 * loading   – restoring session
 * signedOut – show welcome (sign in / sign up / demo)
 * demo      – local-only demo family on this device
 * noFamily  – signed in, needs to create or join a family
 * pending   – joined with a code, waiting for a parent/partner to approve
 * synced    – signed in, live family data from Supabase
 * pro       – signed in as practice staff (Professional Hub)
 * proPending – joined a practice, waiting for the owner to approve
 * proDemo   – local-only Professional Hub demo
 * adminDemo – local-only admin portal demo
 */
export type Mode = 'loading' | 'signedOut' | 'demo' | 'noFamily' | 'pending' | 'synced' | 'pro' | 'proPending' | 'proDemo' | 'adminDemo' | 'offline';

export interface CreateFamilyResult {
  error: string | null;
  created: boolean;
  /** The family made, when created (its fresh mark is kept with it). */
  familyId?: string;
}

export interface JoinInfo {
  practiceInvite?: boolean;
  name: string;
  role: Role;
  relation: string;
}

/** What these need of the store, for the signed-in account (`stale`: it left, or the store moved on). */
export interface OnboardingCtx {
  sb: SupabaseClient;
  session: Session;
  stale: () => boolean;
  go: (m: Mode) => void;
  loadSynced: (s: Session) => Promise<void>;
  mode: () => Mode;
  shown: () => FamilyState;
  setSyncError: (message: string | null) => void;
  /** A new family's start that couldn't be saved yet (the store saves it after a read that shows it just made). */
  unsavedStart: { current: UnsavedStart | null };
}

/** Between tries of the lookup after joining a family (1 s, then 2 s). */
const JOIN_LOOKUP_RETRY_MS = 1000;

export async function createFamilyIn(ctx: OnboardingCtx, familyName: string, you: JoinInfo, recoveryStartDay?: string, start?: { stage: FamilyStage; focus?: FamilyFocus }): Promise<CreateFamilyResult> {
  const { sb, session, stale, go, loadSynced, mode, shown, setSyncError, unsavedStart } = ctx;
  const made = (error: string | null, familyId: string) => ({ error, created: true, familyId });
  const notMade = (error: string) => ({ error, created: false });

  const uid = session.user.id;
  // A family whose loved one is still using has no recovery start yet: no date, so no "days in recovery" count.
  const date: { recovery_start_day?: string } = recoveryStartDay ? { recovery_start_day: recoveryStartDay } : start?.stage === 'active' ? {} : { recovery_start_day: dayKey() };
  // Only family helpers may set the stage and focus (guard_family_update), so the person in recovery saves the date.
  // A server without the focus column yet (migration not applied) still keeps the date and stage; any other failure
  // (a dropped connection, a timeout) stops and is reported, rather than quietly saving less.
  const helper = you.role !== 'recovery';
  const attempts = [
    ...(start && helper ? [{ ...date, stage: start.stage, focus: start.focus ?? null }, { ...date, stage: start.stage }] : []),
    ...(Object.keys(date).length ? [date] : []),
  ];
  const saveStart = (familyId: string) => saveStartPatch(sb, familyId, attempts, stale);
  // Not saved now: keep it to save after the next read that still shows this family as just made.
  const keepStart = (message: string, familyId?: string) => {
    if (attempts.length) unsavedStart.current = { uid, familyName: familyName.trim(), familyId, attempts, error: friendlyError(message) };
  };
  const { data: fid, error } = await sb.rpc(you.practiceInvite ? 'create_invited_family' : 'create_family', { p_name: familyName.trim(), p_member_name: you.name.trim(), p_role: you.role, p_relation: you.relation.trim() });
  if (error && alreadySetUp(error.message)) {
    // A retry after the first attempt went through (e.g. a dropped response): open the family that exists.
    // Its start (date, stage, focus) was never saved. Keep it, so the read below (or, if that one can't reach the
    // server, the next one that does) saves it when the family is plainly the one that attempt just made.
    // Its warning says the start isn't saved (a lost connection), not create_family's "already in a family".
    // Signed out while this was on its way: nothing to open (the read below would leave the app loading).
    if (stale()) return notMade(i18n.t('auth:errors.signInFirst'));
    keepStart('Network request failed');
    go('loading');
    await loadSynced(session);
    if (stale()) return notMade(i18n.t('auth:errors.signInFirst'));
    if (mode() === 'noFamily') {
      unsavedStart.current = null;
      return notMade(friendlyError(error.message));
    }
    // Made by this attempt only when what opened is plainly the family it just made (startFresh). A pending join,
    // or a family with other members or another name, isn't theirs to mark fresh.
    // Offline, the copy on screen isn't this family's, so that can't be told yet: the next read that reaches the
    // server tells it (retryStart), and the store marks it then, as the screen has moved on to /offline.
    if (mode() === 'offline') {
      const u = unsavedStart.current?.uid === uid ? unsavedStart.current : (unsavedStart.current = { uid, familyName: familyName.trim(), attempts: [], error: '' });
      u.fresh = { mark: helper, focus: start?.focus ?? null };
      return { error: null, created: false };
    }
    const opened = mode() === 'synced' && startFresh(shown(), uid, familyName.trim());
    return opened ? made(null, shown().familyId!) : { error: null, created: false };
  }
  if (error) return notMade(friendlyError(error.message));
  track('onboarding_finished');
  if (stale()) return notMade(i18n.t('auth:errors.signInFirst'));
  const dateError = await saveStart(fid);
  if (stale()) return notMade(i18n.t('auth:errors.signInFirst'));
  if (dateError) keepStart(dateError.message, fid);
  go('loading');
  await loadSynced(session);
  if (stale()) return notMade(i18n.t('auth:errors.signInFirst'));
  // Creation already committed: load that family rather than offering to create
  // another, but retain the failed date-save feedback after reconciliation.
  if (dateError) setSyncError(friendlyError(dateError.message));
  // Made either way, also when the read failed and the Gate has moved on (offline): the screen finishes its part.
  return made(dateError ? friendlyError(dateError.message) : null, fid);
}

export async function joinFamilyIn(ctx: OnboardingCtx, code: string, you: JoinInfo): Promise<string | null> {
  const { sb, session, stale, go, loadSynced, mode } = ctx;
  const { data, error } = await sb.rpc('join_family', { p_code: cleanCode(code), p_member_name: you.name.trim(), p_role: you.role, p_relation: you.relation.trim() });
  let fid = data as string | null;
  if (error && alreadySetUp(error.message)) {
    // This account has a family or a practice already (set up on another device while this screen stayed open):
    // open that instead of leaving them on a form that can't go anywhere.
    if (stale()) return i18n.t('auth:errors.signInFirst');
    go('loading');
    await loadSynced(session);
    return mode() === 'noFamily' ? friendlyError(error.message) : null;
  }
  if (error && isNetworkFailure(error.message)) {
    // The request may have reached the server and only its answer was lost (December 2: the person was already
    // waiting for approval while the screen said "Couldn't connect"). Ask whether this account is now in, or waiting
    // for, a family: then it's joined, and goes on as if the answer had come.
    const joined = await findMyFamily(sb, session.user.id, { noRetry: true }).catch(() => null);
    if (stale()) return i18n.t('auth:errors.signInFirst');
    if (!joined) return friendlyError(error.message);
    fid = joined.familyId;
  } else if (error) return friendlyError(error.message);
  track('invite_accepted');
  track('onboarding_finished');
  if (stale()) return i18n.t('auth:errors.signInFirst');
  // Joined another family: not one made here, so no first step from an earlier one.
  void clearFreshFamily();
  // The approvers' push needs the new member's id, which join_family doesn't return: look it up, a few times if the
  // connection drops (nothing on the server sends this push).
  let mine: Awaited<ReturnType<typeof findMyFamily>> = null;
  for (let attempt = 0; attempt < 3 && !stale(); attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, JOIN_LOOKUP_RETRY_MS * attempt));
    try {
      mine = await findMyFamily(sb, session.user.id);
      break;
    } catch {
      /* try again */
    }
  }
  if (stale()) return i18n.t('auth:errors.signInFirst');
  if (mine?.status === 'pending' && (!fid || mine.familyId === fid)) notifyFamily('member_pending', mine.memberId);
  go('loading');
  await loadSynced(session);
  return null;
}

export async function createOrgIn(ctx: OnboardingCtx, name: string, kind: string, you: { name: string; title: string }): Promise<string | null> {
  const { sb, session, stale, go, loadSynced, mode } = ctx;
  const { error } = await sb.rpc('create_org', { p_name: name.trim(), p_kind: kind, p_staff_name: you.name.trim(), p_title: you.title.trim() });
  if (error && alreadySetUp(error.message)) {
    // Already on a team (e.g. a retry after the first attempt went through): open it, unless they signed out
    // while this was on its way (the read would leave the app loading).
    if (stale()) return i18n.t('auth:errors.signInFirst');
    go('loading');
    await loadSynced(session);
    return mode() === 'noFamily' ? friendlyError(error.message) : null;
  }
  if (error) return friendlyError(error.message);
  if (stale()) return i18n.t('auth:errors.signInFirst');
  go('loading');
  await loadSynced(session);
  return null;
}

export async function joinOrgIn(ctx: OnboardingCtx, code: string, you: { name: string; title: string }): Promise<string | null> {
  const { sb, session, stale, go, loadSynced, mode } = ctx;
  const { error } = await sb.rpc('join_org', { p_code: cleanCode(code), p_staff_name: you.name.trim(), p_title: you.title.trim() });
  if (error && alreadySetUp(error.message)) {
    // A family or a team already (set up elsewhere while this screen stayed open): open it.
    if (stale()) return i18n.t('auth:errors.signInFirst');
    go('loading');
    await loadSynced(session);
    return mode() === 'noFamily' ? friendlyError(error.message) : null;
  }
  if (error && isNetworkFailure(error.message)) {
    // As joinFamilyIn: the request may have gone through with only its answer lost. On the team (or waiting): go on.
    const joined = await findMyStaff(sb, session.user.id, { noRetry: true }).catch(() => null);
    if (stale()) return i18n.t('auth:errors.signInFirst');
    if (!joined) return friendlyError(error.message);
  } else if (error) return friendlyError(error.message);
  if (stale()) return i18n.t('auth:errors.signInFirst');
  go('loading');
  await loadSynced(session);
  return null;
}
