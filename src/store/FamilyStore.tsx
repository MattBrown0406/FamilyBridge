import i18n from '@/i18n';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { seedFamily } from '@/data/seed';
import { dayKey } from '@/lib/dates';
import { notifyFamily } from '@/lib/notify';
import { clearFreshFamily, clearPendingCodes, clearPendingInvite, markFreshFamily, tagPendingConnect } from '@/lib/pendingConnect';
import { friendlyAuthError, CONFIRM_EMAIL } from '@/lib/authErrors';
import { alreadySetUp, friendlyError } from '@/lib/errors';
import { configurePurchases, logOutPurchases } from '@/lib/purchases';
import { AppState } from 'react-native';
import { clearReminders, retryReminderCleanup } from '@/lib/reminders';
import { setClockOffset } from '@/lib/serverClock';
import { registerForPush, retryPushLocale, unregisterPush } from '@/lib/push';
import { withEditedStart } from '@/lib/recoveryDays';
import { supabase } from '@/lib/supabase';
import { findMyStaff } from '@/store/proSync';
import { findMyFamily, loadFamily, owedEventShown, pushDiff, subscribeFamily, type FamilyChannels, type LocalPart, type OwedEvent } from '@/store/sync';
import type { FamilyFocus, FamilyStage, FamilyState, Member, Role } from '@/types';

const DEMO_KEY = 'familybridge:v1';
const MODE_KEY = 'familybridge:mode';
// Read at the moment it's shown, so it's in the current language.
const reminderCleanupError = () => i18n.t('common:reminderCleanup');
const localKey = (uid: string) => `familybridge:local:${uid}`;
/**
 * What "Delete my account" removes from this device besides the cached family: the account's own cached data, its
 * private lesson reflections (familybridge:reflect:<member id>:<lesson>, written by the lesson screen) and the family's
 * rehearsal settings (familybridge:practice:<family id>, written by the rehearse screen). Settings of the device itself
 * (language, the tools list, live-coach consent) stay.
 */
export function privateKeysToForget(allKeys: readonly string[], uid: string, memberId?: string, familyId?: string): string[] {
  const own = [localKey(uid), `familybridge:proLocal:${uid}`, ...(familyId ? [`familybridge:practice:${familyId}`] : [])];
  const reflections = memberId ? allKeys.filter((k) => k.startsWith(`familybridge:reflect:${memberId}:`)) : [];
  return [...new Set([...own, ...reflections])];
}
/** The account's own member row and family on screen (never a demo family or another account's still showing). */
function ownRows(shown: FamilyState, uid: string | null | undefined): { memberId?: string; familyId?: string } {
  const memberId = shown.members.find((m) => m.id === shown.currentMemberId && !!uid && m.userId === uid)?.id;
  return { memberId, familyId: memberId ? shown.familyId : undefined };
}
/**
 * Set before "Delete my account" asks the server, cleared when the server says it didn't: the account may be gone even
 * if its answer never came (then an expired token's refresh fails and auth-js signs out by itself). With it, any
 * sign-out of that account removes its private data from the device, as signOut({ forget: true }) does.
 */
const DELETING = 'familybridge:deleting:';
const deletingKey = (uid: string) => `${DELETING}${uid}`;
/** If a deletion was asked for `uid`, remove its private data from the device and the marker. Answers whether it did. */
async function forgetIfDeleting(uid: string | null | undefined): Promise<boolean> {
  if (!uid) return false;
  const raw = await AsyncStorage.getItem(deletingKey(uid)).catch(() => null);
  if (!raw) return false;
  let rows: { memberId?: unknown; familyId?: unknown } = {};
  try {
    rows = JSON.parse(raw) ?? {};
  } catch {
    // Unreadable: the account's own keys still go.
  }
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  const keys = await Promise.resolve(AsyncStorage.getAllKeys?.()).catch(() => undefined);
  // The marker goes last, with the rest: if the removal fails it stays, for the next sign-out or start.
  await AsyncStorage.multiRemove([...privateKeysToForget(keys ?? [], uid, str(rows.memberId), str(rows.familyId)), deletingKey(uid)]);
  return true;
}
/**
 * forgetIfDeleting for every account with a deletion marker on this device: for a sign-out while no account is loaded
 * (a start behind the offline screen, then auth-js's refresh fails, or Sign out there), and a start with no session.
 */
async function forgetAllDeleting(): Promise<void> {
  const keys = await Promise.resolve(AsyncStorage.getAllKeys?.()).catch(() => undefined);
  await Promise.all((keys ?? []).filter((k) => k.startsWith(DELETING)).map((k) => forgetIfDeleting(k.slice(DELETING.length)).catch(() => false)));
}
type StartPatch = { recovery_start_day?: string; stage?: FamilyStage; focus?: FamilyFocus | null };
type UnsavedStart = {
  uid: string; familyName: string; familyId?: string; attempts: StartPatch[]; error: string;
  /**
   * A create retried after a lost answer whose read failed (offline): whether the family it opens is the one this person
   * just made can only be told after a read. The next read that shows it as just made uses up the invite and, for a
   * family helper, marks it fresh (as onboarding does when createFamily answers created).
   */
  fresh?: { mark: boolean; focus: FamilyFocus | null };
};

/** A request whose answer never came (the same messages friendlyError calls a network error): it may have gone through. */
const LOST_ANSWER = /failed to fetch|network request failed|networkerror|timed? ?out|offline|load failed/i;

/** A new family's start that couldn't be saved yet, kept on the device for this account (see unsavedStart). */
export const startKey = (uid: string) => `familybridge:unsavedStart:${uid}`;
/** A stored start as this version reads it, for this account; anything else is dropped. */
function parseStart(raw: string, uid: string): UnsavedStart | null {
  try {
    const u = JSON.parse(raw) as Partial<UnsavedStart> | null;
    if (!u || u.uid !== uid || typeof u.familyName !== 'string' || !Array.isArray(u.attempts) || !u.attempts.every((a) => !!a && typeof a === 'object')) return null;
    if (u.familyId !== undefined && typeof u.familyId !== 'string') return null;
    const fresh = u.fresh && typeof u.fresh === 'object' ? { mark: !!u.fresh.mark, focus: u.fresh.focus ?? null } : undefined;
    return { uid, familyName: u.familyName, familyId: u.familyId, attempts: u.attempts, error: typeof u.error === 'string' ? u.error : '', ...(fresh ? { fresh } : {}) };
  } catch {
    return null;
  }
}

/** retryPushLocale, never throwing (a failure is retried at the next foreground or reconnect). */
const retryPushLocaleQuietly = (): void => void Promise.resolve().then(() => retryPushLocale()).catch(() => {});

/** The family as create_family just made it: the name asked for, this person its only member, nothing set yet. */
const startFresh = (f: FamilyState, uid: string, familyName: string, familyId?: string) =>
  !!f.familyId && (!familyId || f.familyId === familyId) && f.familyName === familyName && f.members.length === 1 && f.members[0].userId === uid
  && !f.pendingMembers?.length && f.stage === 'active' && !f.focus && !f.recoveryStartSaved;

/** Save a new family's start, falling back to less only for a column the server doesn't have yet. */
async function saveStartPatch(sb: SupabaseClient, familyId: string, attempts: StartPatch[], stop: () => boolean) {
  let saveError: { message: string } | null = null;
  for (const patch of attempts) {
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
};

/** saveStartPatch for a later retry: each column only where it is still unset. Nothing applying is not an error. */
async function saveStartIfFresh(sb: SupabaseClient, familyId: string, attempts: StartPatch[], stop: () => boolean) {
  let saveError: { message: string } | null = null;
  for (const patch of attempts) {
    let q: any = sb.from('families').update(patch).eq('id', familyId);
    for (const k of Object.keys(patch) as (keyof StartPatch)[]) q = STILL_DEFAULT[k](q);
    ({ error: saveError } = await q);
    if (!saveError || stop() || !isMissingColumn(saveError)) break;
  }
  return saveError;
}

/** Between tries of the lookup after joining a family (1 s, then 2 s). */
const JOIN_LOOKUP_RETRY_MS = 1000;

/**
 * A trust step reworded here (title, requirement or days) is on the next wording, as merge_trust_step counts it, so
 * this phone's next edit of it matches the server's count instead of reading as another phone's change.
 */
function withReworded(prev: FamilyState, next: FamilyState): FamilyState {
  if (prev.trustSteps === next.trustSteps || !next.trustSteps) return next;
  const before = new Map((prev.trustSteps ?? []).map((x) => [x.id, x]));
  let changed = false;
  const trustSteps = next.trustSteps.map((x) => {
    const old = before.get(x.id);
    if (!old || x === old || (x.wordingVersion ?? 0) !== (old.wordingVersion ?? 0)) return x;
    if (x.title === old.title && x.requirement === old.requirement && (x.days ?? null) === (old.days ?? null)) return x;
    changed = true;
    return { ...x, wordingVersion: (old.wordingVersion ?? 0) + 1 };
  });
  return changed ? { ...next, trustSteps } : next;
}

/** A column the server doesn't have yet (migration not applied): PostgREST's schema cache, or Postgres itself. */
const isMissingColumn = (e: { code?: string; message?: string }) =>
  e.code === 'PGRST204' || e.code === '42703' || /could not find the '.*' column|column .* does not exist/i.test(e.message ?? '');

/** How long an explicit read (Retry, pull to refresh, after connecting) waits for saves in flight before it stops. */
export const EXPLICIT_WAIT_MS = 12_000;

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
  name: string;
  role: Role;
  relation: string;
}

/** Pushes owed for this account on this device (see owedEvents in FamilyProvider). */
export const owedKey = (uid: string) => `familybridge:owed:${uid}`;
/** An owed push older than this isn't sent any more: the moment it was about has passed. */
export const OWED_MAX_AGE_MS = 24 * 60 * 60 * 1000;
type StoredOwed = OwedEvent & { familyId: string; at: number };
const sameOwed = (a: { event: string; id: string }, b: { event: string; id: string }) => a.event === b.event && a.id === b.id;
const owedFresh = (e: StoredOwed) => Date.now() - e.at <= OWED_MAX_AGE_MS;
const isStoredOwed = (e: unknown): e is StoredOwed => {
  const x = e as Partial<StoredOwed> | null;
  return !!x && typeof x.event === 'string' && typeof x.id === 'string' && typeof x.coll === 'string' && typeof x.familyId === 'string' && typeof x.at === 'number';
};

/** save: a change wasn't saved. read: what's on screen couldn't be refreshed. other: neither (sign-out, reminders). */
export type SyncErrorKind = 'save' | 'read' | 'other';

interface Store {
  state: FamilyState;
  mode: Mode;
  ready: boolean;
  me: Member;
  session: Session | null;
  syncError: string | null;
  /** What gave syncError: a save that failed, a read that failed, or something else (sign-out, clearing reminders). */
  syncErrorKind: SyncErrorKind | null;
  /** Save a push language change that couldn't be saved before (the practice side calls it when it reconnects). */
  retryPushLocale: () => void;
  /** FamilyBridge app administrator (checked on the server). */
  isAdmin: boolean;
  /** Family name shown on the "waiting for approval" screen. */
  pendingFamilyName: string | null;
  /** A one-off read the person asked for (Retry, after connecting): replaces a read already running, can fail, and an
   *  explicit read that can't reach the server shows the offline screen. */
  refresh: () => Promise<void>;
  /** For a screen that checks on a timer (waiting for approval): a quiet background read that joins one already
   *  running instead of replacing it, and never fails. Stable across renders. Resolves when that read ends.
   *  afterWrite (after the app's own write went through): a read already running may have read before the write, so
   *  this waits for it and resolves with a quiet read that starts after it. Never fails or opens the offline screen. */
  poll: (opts?: { afterWrite?: boolean }) => Promise<void>;
  /**
   * How many reads of the family have been put on screen (a read-back after a refused save included). A screen whose
   * save was refused compares it: once it has moved on, what the store shows is the server's copy, not an edit the
   * server never had that the store kept on screen.
   */
  readGen: () => number;
  approveMember: (memberId: string, approve: boolean) => Promise<string | null>;
  update: (fn: (s: FamilyState) => FamilyState) => void;
  /** update() for a screen that waits on the save: resolves with the server's refusal of this edit's save (its first
   *  error message; the edit is then undone as for any refused save), or null once it saved, sent nothing, or wasn't
   *  sent (demo, another family, signed out). */
  save: (fn: (s: FamilyState) => FamilyState) => Promise<string | null>;
  member: (id: string) => Member | undefined;
  reset: (next?: FamilyState) => void;
  startDemo: (kind?: 'family' | 'pro' | 'admin') => void;
  createOrg: (name: string, kind: string, you: { name: string; title: string }) => Promise<string | null>;
  joinOrg: (code: string, you: { name: string; title: string }) => Promise<string | null>;
  leaveDemo: () => void;
  signIn: (email: string, password: string) => Promise<string | null>;
  signUp: (email: string, password: string) => Promise<string | null>;
  /** forget: also remove this person's private data from the device (after deleting the account). */
  signOut: (opts?: { forget?: boolean }) => Promise<void>;
  /**
   * Before "Delete my account" asks the server: from now on any sign-out of this account (also one auth-js makes by
   * itself when the deleted account's token can't be refreshed) removes its private data. Answers the account's id.
   */
  markDeletion: () => Promise<string | null>;
  /** The server answered that the account wasn't deleted: sign-outs keep the data again. */
  unmarkDeletion: (uid: string) => Promise<void>;
  /** The session of an account being deleted is gone: remove its private data now, if a deletion was asked for it. */
  forgetDeleted: (uid: string) => Promise<boolean>;
  /** `start`: where the family is and what's hardest (stage-first onboarding). */
  /**
   * `error` is what to show (null when all of it saved). `created` says whether the family exists now, also when its
   * start didn't save or its first read failed: the screen then still uses up the invite and marks the family fresh.
   */
  createFamily: (familyName: string, you: JoinInfo, recoveryStartDay?: string, start?: { stage: FamilyStage; focus?: FamilyFocus }) => Promise<CreateFamilyResult>;
  joinFamily: (code: string, you: JoinInfo) => Promise<string | null>;
}

const Ctx = createContext<Store | null>(null);

const localPart = (s: FamilyState): LocalPart => ({ coach: s.coach, chatBlockedCount: s.chatBlockedCount });
const emptyLocal = (): LocalPart => ({ coach: [], chatBlockedCount: 0 });
/** Whether an edit changed only the local part (kept on the phone only). */
const localOnly = (prev: FamilyState, next: FamilyState): boolean => {
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)] as (keyof FamilyState)[]);
  return [...keys].every((k) => k === 'coach' || k === 'chatBlockedCount' || prev[k] === next[k]);
};
/**
 * The stored local part, for the family being loaded. It is stored with the family it belongs to: the coach's
 * conversation doesn't follow the person into another family (it would show there, and go with its questions). A copy
 * stored before the family was kept with it counts as the first family's, the one it was saved for.
 */
function storedLocal(raw: string | null, familyId: string): LocalPart {
  if (!raw) return emptyLocal();
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object' || (v.familyId != null && v.familyId !== familyId)) return emptyLocal();
    return { coach: Array.isArray(v.coach) ? v.coach : [], chatBlockedCount: typeof v.chatBlockedCount === 'number' ? v.chatBlockedCount : 0 };
  } catch {
    return emptyLocal();
  }
}

type SessionRead = { data: { session: Session | null }; error: unknown } | null;
/** supabase.auth.getSession(), never throwing (null: it failed). */
const readSession = (): Promise<SessionRead> => (supabase ? supabase.auth.getSession().catch(() => null) : Promise.resolve(null));
/** The access token of a session read, when it is `uid`'s and had no error ('' if the token is absent); else null. */
const sessionToken = (r: SessionRead, uid: string): string | null =>
  r && !r.error && r.data.session?.user.id === uid ? (r.data.session.access_token ?? '') : null;

/**
 * Remove the auth session supabase-js stored on this device (its key, and the -user and -code-verifier keys beside it),
 * for a sign-out auth-js gave up on before removing it. Answers whose session it was, when the stored copy says.
 */
/**
 * Whose this device's push token, reminders and purchases account are (written when a family or practice landing claims
 * them), and whether a leave-the-account clean-up was started and hasn't finished (its token release failed, or the app
 * was closed meanwhile). A restored session for anyone else, or with a clean-up still owed, cleans up first.
 */
const DEVICE_OWNER_KEY = 'familybridge:device:owner';
const CLEANUP_OWED_KEY = 'familybridge:device:cleanupOwed';
async function cleanupOwedBefore(uid: string): Promise<boolean> {
  const [owner, owed] = await Promise.all([DEVICE_OWNER_KEY, CLEANUP_OWED_KEY].map((k) => Promise.resolve(AsyncStorage.getItem(k)).catch(() => null)));
  return owed === '1' || (!!owner && owner !== uid);
}

/** The user id of the session auth-js keeps on this device (null: none, or unreadable). Read only, nothing removed. */
async function storedSessionUid(): Promise<string | null> {
  const key = (supabase?.auth as unknown as { storageKey?: unknown } | undefined)?.storageKey;
  if (typeof key !== 'string' || !key) return null;
  try {
    const raw = await AsyncStorage.getItem(key);
    const stored = raw ? (JSON.parse(raw) as { user?: { id?: unknown } } | null) : null;
    return typeof stored?.user?.id === 'string' ? stored.user.id : null;
  } catch {
    return null;
  }
}

async function forgetStoredSession(): Promise<{ id?: string; token?: string }> {
  const key = (supabase?.auth as unknown as { storageKey?: unknown } | undefined)?.storageKey;
  if (typeof key !== 'string' || !key) return {};
  let id: string | undefined;
  let token: string | undefined;
  try {
    const raw = await AsyncStorage.getItem(key);
    const stored = raw ? (JSON.parse(raw) as { user?: { id?: unknown }; access_token?: unknown } | null) : null;
    id = typeof stored?.user?.id === 'string' ? stored.user.id : undefined;
    token = typeof stored?.access_token === 'string' ? stored.access_token : undefined;
  } catch {
    // Unreadable: removed below all the same.
  }
  await Promise.all([key, `${key}-user`, `${key}-code-verifier`].map((k) => Promise.resolve(AsyncStorage.removeItem(k)).catch(() => {})));
  return { id, token };
}

export function FamilyProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<FamilyState>(() => seedFamily());
  const [mode, setMode] = useState<Mode>('loading');
  const [session, setSession] = useState<Session | null>(null);
  const [cleanupError, setCleanupError] = useState<string | null>(null);
  // The warning on screen, and whether a read or a save gave it (the banner words them differently).
  const [syncFault, setSyncFault] = useState<{ message: string; kind: SyncErrorKind } | null>(null);
  const syncError = syncFault?.message ?? null;
  // A failed read never relabels a save that failed and hasn't been read back since: the edit was undone, and that is
  // what the person needs to know (the read failing too only means the warning can't come down yet).
  const setSyncError = (message: string | null, kind: SyncErrorKind = 'save') =>
    setSyncFault((cur) => (message && kind === 'read' && cur?.kind === 'save' && unresolvedFailure.current ? cur : message ? { message, kind } : null));
  const [pendingFamilyName, setPendingFamilyName] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const stateRef = useRef(state);
  const modeRef = useRef<Mode>('loading');
  const channel = useRef<FamilyChannels | null>(null);
  // The family those channels are for: a load that finds another family (removed from one, joined another) subscribes anew.
  const channelFamily = useRef<string | null>(null);
  // The family a server read last put on screen. Its local part may be stored behind the offline screen too, but the
  // seed a cold start shows offline never is (it would overwrite the real stored copy).
  const loadedFamily = useRef<string | null>(null);
  // The local part this tab last stored (key and value): a write with nothing new is skipped, so a mode change alone
  // (a failed refresh opening the offline screen) can't put this tab's copy over a newer one another tab stored.
  const lastStored = useRef<string | null>(null);
  // The screen before saves that failed while a later edit waited (not the newest edit, so not undone then): the
  // newest failed save's offline undo goes back here, not only to its own copy (which still holds those failed edits).
  // Cleared by a read shown or a save that reached the server (it would undo that save too).
  const failedBase = useRef<FamilyState | null>(null);
  // Reads of the family put on screen (see readGen).
  const readsShown = useRef(0);
  const pending = useRef<Promise<unknown>>(Promise.resolve());
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The live channel's debounced background reload (also used when the app comes back to the foreground).
  const reloadSoon = useRef<(() => void) | null>(null);
  // Bumped on sign-out: a load that started before it must not bring the old session back.
  const epoch = useRef(0);
  const loadSequence = useRef(0);
  // Reads running now (explicit and background), by the account they read for: a live-change reload doesn't start
  // one on top (that would replace it, and refresh() after connecting or starting an SOS would show nothing). It asks
  // for one more read instead, which the last running read starts as it ends. An earlier account's read holds nothing.
  const readsRunning = useRef(new Map<string, number>());
  const reloadAgain = useRef(false);
  // poll({ afterWrite }) calls made while a read for that account was running (it may have read before the write): the
  // last running read starts one quiet read as it ends and hands it to them (see freshRead).
  const afterWriteWaits = useRef(new Map<string, ((read: Promise<void>) => void)[]>());
  const freshRead = useRef<(uid: string) => Promise<void>>(() => Promise.resolve());
  // A new family's start (date, stage, focus) that couldn't be saved when it was made: saved after the next read that
  // shows the family still plainly as just made (see startFresh), with a warning until then. Never on an older family.
  // Kept on the device too (startKey), so it isn't lost if the app is closed first: written on every change, read back
  // on the account's first read here, removed once saved or no longer for a family just made, and at a real teardown.
  const unsavedStart = useRef<UnsavedStart | null>(null);
  const startRead = useRef<string | null>(null);
  const savingStart = useRef(false);
  const retryStart = useRef<(uid: string, loaded: FamilyState) => void>(() => {});
  const identity = useRef<string | null>(null);
  const identityWork = useRef<Promise<void>>(Promise.resolve());
  const cleanupTail = useRef<Promise<void>>(Promise.resolve());
  const signingOut = useRef(false);
  // A read found no family or practice while the client couldn't confirm this account's session (see confirmSession):
  // read again as soon as the token is refreshed, whichever screen is up.
  const sessionUnconfirmed = useRef(false);
  // A sign-out auth-js gave up on (offline, its stored session removed by hand): whose it was, and the access tokens
  // of that session and of any refresh of it since. That session can come back by itself: a refresh in flight lands
  // (TOKEN_REFRESHED, then dropped again), or auth-js recovers what such a refresh stored (SIGNED_IN with one of those
  // tokens). A SIGNED_IN with any other token is a real sign-in (here, or broadcast from another tab) and ends this;
  // so does signIn / signUp. A sign-out that worked sets nothing: another tab's session for the same account, which
  // auth-js broadcasts here, is that tab's own and is never removed.
  const signedOut = useRef<{ uid: string; tokens: Set<string> } | null>(null);
  /**
   * The account whose session this device had stored at launch (undefined until read). While no account is loaded,
   * auth-js's own start-up events for it (SIGNED_IN, TOKEN_REFRESHED, INITIAL_SESSION) restore it rather than switch
   * to it. Cleared by any real teardown (a sign-out, another account) and by an explicit sign-in or sign-up.
   */
  const restoreUid = useRef<string | null | undefined>(undefined);
  const restoreRead = useRef<Promise<void>>(Promise.resolve());
  /**
   * Pushes for asks and Radar signs whose save failed: sent once a read of that family shows the row landed (see
   * OwedEvent). Kept on the device too (owedKey), so a push owed when the app was closed still goes after a restart:
   * this account's, read in once before the first one is sent, and dropped after OWED_MAX_AGE_MS. The stored list is
   * changed only by read-modify-write (editStoredOwed), never replaced by this tab's copy, and an entry is claimed from
   * it (still there, then removed) before its push goes: two web tabs of one account never both send it. One that
   * couldn't be stored (storage failing) is sent from memory.
   */
  const owedEvents = useRef<StoredOwed[]>([]);
  const owedUnstored = useRef(new WeakSet<StoredOwed>());
  const owedRead = useRef<{ uid: string; done: Promise<void> } | null>(null);
  const owedQueue = useRef<Promise<unknown>>(Promise.resolve());
  // Bumped by every teardown: an edit queued for the account before it left writes nothing (its removal goes after it).
  const owedGen = useRef(0);
  /** Storage work on the owed lists, one at a time and in order (edits, and the removals at sign-out). */
  const queueOwed = <T,>(work: () => Promise<T>): Promise<T> => {
    const run = owedQueue.current.catch(() => {}).then(work);
    owedQueue.current = run;
    return run;
  };
  /** One change to the stored list at a time: answers the list as it was stored (old entries dropped), null if storage failed. */
  const editStoredOwed = (uid: string, edit: (list: StoredOwed[]) => StoredOwed[]): Promise<StoredOwed[] | null> => {
    const gen = owedGen.current;
    return queueOwed(async () => {
      try {
        const raw = await AsyncStorage.getItem(owedKey(uid));
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        const list = (Array.isArray(parsed) ? parsed : []).filter(isStoredOwed).filter(owedFresh);
        const next = edit(list);
        const before = Array.isArray(parsed) ? parsed.length : -1;
        // Signed out (or another account) meanwhile: nothing may be put back. Taking entries out still goes through, so a
        // claim queued before the sign-out still takes its entry, and another tab can't send it too.
        if (gen !== owedGen.current && !next.every((e) => list.some((x) => sameOwed(x, e)))) return list;
        if (before !== next.length || next.some((e, i) => e !== list[i])) {
          await (next.length ? AsyncStorage.setItem(owedKey(uid), JSON.stringify(next)) : AsyncStorage.removeItem(owedKey(uid)));
        }
        return list;
      } catch {
        return null;
      }
    });
  };
  const owedReady = (uid: string) => {
    if (owedRead.current?.uid !== uid) {
      const done = editStoredOwed(uid, (list) => list).then((list) => {
        if (identity.current !== uid || !list) return;
        for (const e of list) if (!owedEvents.current.some((x) => sameOwed(x, e))) owedEvents.current.push(e);
      });
      owedRead.current = { uid, done };
    }
    return owedRead.current.done;
  };
  const addOwed = (uid: string, familyId: string, sent: readonly { event: string; id: string }[], owed: readonly OwedEvent[]) => {
    void owedReady(uid).then(async () => {
      if (identity.current !== uid) return;
      owedEvents.current = owedEvents.current.filter((o) => !sent.some((e) => sameOwed(e, o)));
      const added: StoredOwed[] = [];
      for (const o of owed) {
        if (owedEvents.current.some((x) => sameOwed(x, o))) continue;
        const e = { ...o, familyId, at: Date.now() };
        owedEvents.current.push(e);
        added.push(e);
      }
      if (!added.length && !sent.length) return;
      const stored = await editStoredOwed(uid, (list) => [...list.filter((x) => !sent.some((e) => sameOwed(e, x)) && !added.some((e) => sameOwed(e, x))), ...added]);
      if (!stored) for (const e of added) owedUnstored.current.add(e);
    });
  };
  const announceOwed = (shown: FamilyState) => {
    const uid = identity.current;
    const familyId = shown.familyId;
    if (!uid || !familyId) return;
    void owedReady(uid).then(async () => {
      if (identity.current !== uid) return;
      owedEvents.current = owedEvents.current.filter(owedFresh);
      let due: StoredOwed[];
      try {
        due = owedEvents.current.filter((e) => e.familyId === familyId && owedEventShown(e, shown));
      } catch {
        return; // a stored entry this version can't read
      }
      if (!due.length) return;
      owedEvents.current = owedEvents.current.filter((e) => !due.includes(e));
      const stored = await editStoredOwed(uid, (list) => list.filter((x) => !due.some((e) => sameOwed(e, x))));
      for (const e of due) {
        // Claimed: still stored until now (another tab didn't send it), or never stored, or storage failing.
        if (!stored || owedUnstored.current.has(e) || stored.some((x) => sameOwed(x, e))) notifyFamily(e.event, e.id);
      }
    });
  };
  /** From launch until a real teardown or an explicit sign-in: a session read back now is this device's stored one. */
  const restoreOpen = useRef(false);
  /**
   * Whether `uid`'s session arriving now restores the stored one. The stored account's id must match where it could be
   * read; where it couldn't (no storage key, unreadable), TOKEN_REFRESHED, INITIAL_SESSION and getSession can only be
   * the stored session (a sign-in sends SIGNED_IN), so they still count.
   */
  const isRestore = (uid: string, via: 'stored' | 'signedIn') =>
    identity.current === null && restoreOpen.current
    && (restoreUid.current ? restoreUid.current === uid : via === 'stored');
  // Bumped by every local edit; a server read that overlaps one is older than the screen and is dropped.
  const writeCount = useRef(0);
  const writesInFlight = useRef(0);
  // A save failed and the screen couldn't be checked against the server: keep the warning until a read succeeds.
  const unresolvedFailure = useRef(false);
  // The last read shown couldn't read the care part and had no copy to keep: warn until a read where it loads.
  const careMissing = useRef(false);
  // Push registration runs once per signed-in account, not on every family reload. Cleared when it doesn't go
  // through (permission not given yet, no network), so a later reload or coming back to the app tries again.
  const pushFor = useRef<string | null>(null);
  // The account whose permission prompt was already shown: a retry only checks, it never asks again.
  const pushAsked = useRef<string | null>(null);

  const setBoth = useCallback((next: FamilyState) => {
    stateRef.current = next;
    setState(next);
  }, []);
  const go = useCallback((m: Mode) => {
    modeRef.current = m;
    setMode(m);
  }, []);

  const stopRealtime = useCallback(() => {
    if (reloadTimer.current) clearTimeout(reloadTimer.current);
    reloadTimer.current = null;
    reloadSoon.current = null;
    reloadAgain.current = false;
    // Both of the family's channels (its tables, and the delete cues).
    const chans = channel.current;
    channel.current = null;
    channelFamily.current = null;
    if (chans && supabase) for (const ch of [chans.main, chans.events]) if (ch) supabase.removeChannel(ch);
  }, []);

  // Synchronous local boundary shared by explicit logout and auth-driven identity changes.
  // No auth.signOut here: Supabase invokes its subscription while holding the auth lock.
  /**
   * restoring: this device's own stored session, read back at a cold start (no account was loaded yet, but none is
   * being left either). Its reminders, push token and purchases account stay: releasing them would leave a start whose
   * first read fails with no reminders and no token, and lose pushes until the next landing claims one again.
   */
  /**
   * The device side of leaving an account: reminders, the push token, purchases. Owed until all of it went through, so
   * a later restore finishes it (a release that failed offline, or the app closed meanwhile).
   */
  const leaveDevice = useCallback(() => {
    const started = epoch.current;
    void Promise.resolve(AsyncStorage.setItem(CLEANUP_OWED_KEY, '1')).catch(() => {});
    let remindersCleared = false;
    // Invalidate reminder work immediately, before yielding to any native/SDK operation.
    const reminders = clearReminders().then(
      () => { remindersCleared = true; if (epoch.current === started) setCleanupError(null); },
      () => { if (epoch.current === started) setCleanupError(reminderCleanupError()); },
    );
    cleanupTail.current = cleanupTail.current.then(async () => {
      // logOutPurchases never rejects (an anonymous user already is the logged-out state), so only reminders and the
      // token release decide whether anything is still owed.
      const [push] = await Promise.allSettled([unregisterPush(), logOutPurchases(), reminders]);
      if (remindersCleared && push.status === 'fulfilled' && push.value !== false) {
        await Promise.all([CLEANUP_OWED_KEY, DEVICE_OWNER_KEY].map((k) => Promise.resolve(AsyncStorage.removeItem(k)).catch(() => {})));
      }
    });
    return cleanupTail.current;
  }, []);

  const teardownIdentity = useCallback((opts: { restoring?: boolean } = {}) => {
    epoch.current++;
    if (!opts.restoring) {
      restoreUid.current = null;
      restoreOpen.current = false;
    }
    // Leaving an account (sign-out, an expired or revoked session, another account signing in): codes saved on this
    // device aren't carried to the next person. Started before the welcome screen opens and reads them. A cold start
    // with no session keeps the code a join or connect link just saved.
    if (identity.current) void clearPendingCodes();
    // Pushes owed for this account go with it (they're for its own asks and signs), unless the app is only restoring it.
    const leaving = identity.current;
    owedGen.current++;
    if (leaving && !opts.restoring) void queueOwed(() => Promise.resolve(AsyncStorage.multiRemove([owedKey(leaving), startKey(leaving)]))).catch(() => {});
    identity.current = null;
    // The server clock offset was this account's reads: the next account's first read (or the demo, all device times)
    // starts from the device's clock, and a read still in flight can't set it afterwards.
    setClockOffset(0);
    sessionUnconfirmed.current = false;
    pushFor.current = null;
    pushAsked.current = null;
    owedEvents.current = [];
    owedRead.current = null;
    startRead.current = null;
    if (!opts.restoring) unsavedStart.current = null;
    unresolvedFailure.current = false;
    writesInFlight.current = 0;
    loadedFamily.current = null;
    lastStored.current = null;
    failedBase.current = null;
    stopRealtime();
    pending.current = Promise.resolve();
    setSession(null);
    setIsAdmin(false);
    setSyncError(null);
    setPendingFamilyName(null);
    setBoth(seedFamily());
    go('signedOut');
    if (opts.restoring) return cleanupTail.current;
    return leaveDevice();
  }, [go, leaveDevice, setBoth, stopRealtime]);

  /** retry: coming back to the app after a registration that didn't go through (loads only make the first attempt). */
  const registerPush = useCallback((uid: string, retry = false) => {
    if (pushFor.current === uid || (!retry && pushAsked.current === uid)) return;
    pushFor.current = uid;
    const ask = pushAsked.current !== uid;
    pushAsked.current = uid;
    // This account's landing: the device's reminders and purchases are its now, and its token once claimed.
    void Promise.resolve(AsyncStorage.setItem(DEVICE_OWNER_KEY, uid)).catch(() => {});
    const retryLater = () => { if (pushFor.current === uid) pushFor.current = null; };
    registerForPush(uid, { ask }).then((ok) => {
      if (!ok) return retryLater();
      // Claimed (taken over from anyone before): nothing is owed to an earlier account any more.
      if (identity.current === uid) void Promise.resolve(AsyncStorage.removeItem(CLEANUP_OWED_KEY)).catch(() => {});
    }, retryLater);
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      // Changes made while the app was in the background (or the socket was asleep) never arrived: catch up.
      if (modeRef.current === 'synced') reloadSoon.current?.();
      // Notifications may have been turned on in Settings meanwhile, or the network is back: try a failed registration again.
      const uid = identity.current;
      if (uid && (modeRef.current === 'synced' || modeRef.current === 'pro') && pushFor.current !== uid) registerPush(uid, true);
      // A language change that couldn't be saved with this device's push token (offline): save it now.
      retryPushLocaleQuietly();
      const started = epoch.current;
      void retryReminderCleanup().then(
        () => { if (epoch.current === started) setCleanupError(null); },
        () => { if (epoch.current === started) setCleanupError(reminderCleanupError()); },
      );
    });
    return () => sub.remove();
  }, [registerPush]);

  /** Whether the saves queued now land within `ms` (false: still waiting, e.g. a request that never answers). */
  const writesLanded = useCallback((ms: number) => new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    void pending.current.catch(() => {}).then(() => {
      clearTimeout(timer);
      resolve(true);
    });
  }), []);

  /**
   * After a failed token refresh supabase-js drops the session (getSession: null, or an error) and database reads go
   * out with the anon key, which row security answers with empty lists. So an empty membership read counts only while
   * the client still holds this account's session; otherwise it is a network failure (the screen stays, or the offline
   * screen opens), never "no family" and never clearing reminders. The session is read before the membership reads
   * and again after: an empty answer counts only if both are this account's with the same access token (one read as
   * anon during a refresh's cooldown, with a refresh succeeding afterwards, is not trusted). Both this account's with
   * different tokens is a normal refresh in between: 'refreshed', and the caller reads once more (only once).
   */
  const confirmSession = useCallback(async (uid: string, before: SessionRead, retried: boolean): Promise<'same' | 'refreshed'> => {
    const after = await readSession();
    const a = sessionToken(before, uid);
    const b = sessionToken(after, uid);
    if (a !== null && a === b) return 'same';
    if (a !== null && b !== null && !retried) return 'refreshed';
    sessionUnconfirmed.current = true;
    throw new Error('Network request failed: session not confirmed');
  }, []);

  const loadSynced = useCallback(
    async (s: Session, background = false, attempt = 0): Promise<void> => {
      if (!supabase || identity.current !== s.user.id) return;
      const uid = s.user.id;
      const started = epoch.current;
      const request = ++loadSequence.current;
      const stale = () => epoch.current !== started || identity.current !== uid || request !== loadSequence.current;
      const key = `${started}:${uid}`;
      readsRunning.current.set(key, (readsRunning.current.get(key) ?? 0) + 1);
      try {
        // Off the family (practice, no family, waiting for approval): an earlier unchecked save no longer applies.
        const dropFailure = () => {
          if (!unresolvedFailure.current) return;
          unresolvedFailure.current = false;
          setSyncError(null);
        };
        supabase.rpc('is_app_admin').then(
          ({ data }) => { if (!stale()) setIsAdmin(data === true); },
          () => { if (!stale()) setIsAdmin(false); },
        );
        try {
          let before = await readSession();
          if (stale()) return;
          let staff = await findMyStaff(supabase, uid);
          if (stale()) return;
          let membership = staff ? null : await findMyFamily(supabase, uid);
          if (stale()) return;
          if (!staff && !membership && (await confirmSession(uid, before, false)) === 'refreshed') {
            // The token was refreshed between the two session reads: read the membership once more with the new one.
            if (stale()) return;
            before = await readSession();
            if (stale()) return;
            staff = await findMyStaff(supabase, uid);
            if (stale()) return;
            membership = staff ? null : await findMyFamily(supabase, uid);
            if (stale()) return;
            if (!staff && !membership) await confirmSession(uid, before, true);
          }
          if (stale()) return;
          // Reached the server: an earlier load/offline error no longer applies, whichever screen this account lands on.
          // A save that failed unchecked keeps its warning until the family itself is read back.
          if (!unresolvedFailure.current) setSyncError(null);
          if (staff) {
            dropFailure();
            stopRealtime(); // a family's channels from before (this account is a professional now)
            loadedFamily.current = null;
            failedBase.current = null;
            setPendingFamilyName(staff.orgName ?? null);
            go(staff.status === 'active' ? 'pro' : 'proPending');
            if (staff.status === 'active') {
              registerPush(uid);
              configurePurchases(uid).catch(() => {}); // practice owners can subscribe to a plan in the App Store
            }
            return;
          }
          if (!membership) {
            dropFailure();
            stopRealtime();
            loadedFamily.current = null;
            failedBase.current = null;
            setBoth(seedFamily());
            void clearReminders().catch(() => { if (!stale()) setCleanupError(reminderCleanupError()); });
            // No family now: a first-step mark from one made here before is over, and so is a start kept for one.
            void clearFreshFamily();
            setUnsavedStart(uid, null);
            // remove_member deleted this person's push tokens: the next family or practice they land in claims one again.
            pushFor.current = null;
            pushAsked.current = null;
            go('noFamily');
            return;
          }
          if (membership.status === 'pending') {
            dropFailure();
            stopRealtime();
            loadedFamily.current = null;
            failedBase.current = null;
            setBoth(seedFamily());
            void clearReminders().catch(() => { if (!stale()) setCleanupError(reminderCleanupError()); });
            setPendingFamilyName(membership.familyName ?? null);
            void clearFreshFamily();
            // Waiting to join a family: not one made here, so no start kept for one either.
            setUnsavedStart(uid, null);
            pushFor.current = null;
            pushAsked.current = null;
            go('pending');
            return;
          }
          const familyId = membership.familyId;
          const rawLocal = await AsyncStorage.getItem(localKey(uid)).catch(() => null);
          // This family is on screen (synced, or behind the offline screen): its in-flight edits and care copy count.
          const showing = stateRef.current.familyId === familyId;
          // The coach's conversation on screen, if it is this family's (synced, or behind the offline screen, where it
          // isn't stored: an answer that came in there is only on screen); otherwise the stored one, if that is.
          const onScreen = showing && (modeRef.current === 'synced' || modeRef.current === 'offline');
          const local: LocalPart = onScreen ? localPart(stateRef.current) : storedLocal(rawLocal, familyId);
          // Read from storage exactly as the persist effect would store it: storing it back after the read is skipped,
          // so a newly opened tab doesn't put it over a newer one another tab stores meanwhile.
          if (!onScreen && rawLocal && rawLocal === JSON.stringify({ familyId, ...local })) lastStored.current = `${localKey(uid)}\n${rawLocal}`;
          // A read that overlaps a local edit (queued, saving, or made while reading) may predate it: showing it would
          // undo the edit on screen, and the next edit would write the old column back (whole jsonb/array columns).
          const writesBefore = writeCount.current;
          const busyBefore = writesInFlight.current > 0;
          let careUnreadable = false;
          const loaded = await loadFamily(supabase, familyId, uid, local, { prevCare: showing ? stateRef.current.care : undefined, onCareUnreadable: () => { careUnreadable = true; } });
          if (stale()) return;
          if (showing && (busyBefore || writesInFlight.current > 0 || writeCount.current !== writesBefore)) {
            // A background reload reads again once the writes have landed. An explicit one (after connecting, approving,
            // starting a crisis session) waits for them and reads again, so its caller sees the change when it returns.
            if (background) {
              reloadSoon.current?.();
              return;
            }
            // A save whose answer never comes must not hold Retry (or a refresh) forever: wait a while, then stop.
            const landed = attempt < 2 && (await writesLanded(EXPLICIT_WAIT_MS));
            if (stale()) return;
            if (landed) return loadSynced(s, false, attempt + 1);
            // Still saving (or edits kept coming): don't show a read that may predate them. This read reached the server,
            // so leave the offline screen with what's on screen, and read again once the saves land. A save that hasn't
            // answered is not known to be saved: warn until a later read.
            if (attempt < 2) {
              unresolvedFailure.current = true;
              setSyncError(friendlyError(null, 'auth:errors.loadFailed'), 'read');
            }
            go('synced');
            void pending.current.catch(() => {}).then(() => { if (!stale()) reloadSoon.current?.(); });
            return;
          }
          setBoth(loaded);
          readsShown.current++;
          announceOwed(loaded);
          loadedFamily.current = loaded.familyId ?? null;
          failedBase.current = null;
          // The care part (professional messages, tasks) couldn't be read. With a save failed, it may still show what the
          // server rejected; with no earlier copy to keep, it shows nothing at all (no professionals, no messages). Either
          // way keep a warning up until a read where it loads.
          const careLost = careUnreadable && !loaded.care;
          careMissing.current = careLost;
          if (careUnreadable && (unresolvedFailure.current || careLost)) {
            if (!unresolvedFailure.current) setSyncError(friendlyError(null, 'auth:errors.loadFailed'), 'read');
          } else {
            unresolvedFailure.current = false;
            setSyncError(null);
          }
          go('synced');
          retryStart.current(uid, loaded);
          registerPush(uid);
          configurePurchases(uid).catch(() => {});
          // Still subscribed to another family (removed from it, then joined this one elsewhere): move to this one.
          if (channel.current && channelFamily.current !== familyId) stopRealtime();
          if (!channel.current) {
            const reload = () => {
              if (reloadTimer.current) clearTimeout(reloadTimer.current);
              reloadTimer.current = setTimeout(async () => {
                // The subscription outlives individual reads; fence identity, not request order.
                if (epoch.current !== started || identity.current !== uid || modeRef.current !== 'synced' || !supabase) return;
                // Saves in flight: a read now would be dropped. Read once they land, without holding this timer (a save
                // that never answers must not hold later reloads).
                if (writesInFlight.current > 0) {
                  void pending.current.catch(() => {}).then(() => { if (epoch.current === started && identity.current === uid) reloadSoon.current?.(); });
                  return;
                }
                // A read is running (this timer's, or an explicit one such as refresh() after connecting): one started
                // now would replace it. Read once more when it ends instead (see readsRunning).
                if ((readsRunning.current.get(`${started}:${uid}`) ?? 0) > 0) {
                  reloadAgain.current = true;
                  return;
                }
                try {
                  await loadSynced(s, true);
                } catch {
                  /* keep showing what we have; next change retries */
                }
              }, 350);
            };
            reloadSoon.current = reload;
            channelFamily.current = familyId;
            channel.current = subscribeFamily(supabase, familyId, reload, (status) => {
              if (status !== 'SUBSCRIBED') return;
              // Connected again: a language change that couldn't be saved with the push token goes now.
              retryPushLocaleQuietly();
              // Read once more on every SUBSCRIBED. The first: the read this channel was set up after ran before it joined,
              // so a change made in between (a spouse's message) sent no event, and the family side has no poll. A later
              // one is a reconnect that may have missed changes. One read each; one already running folds into it.
              reload();
            });
          }
          // Try the care part again soon; a background read that still can't keep its warning and waits for the next change.
          if (careLost && !background) reloadSoon.current?.();
        } catch (e) {
          if (stale()) return;
          // Background failures retain the last synced snapshot so the next event can retry.
          // Initial/explicit loads still offer offline retry, never "no family" onboarding.
          setSyncError(friendlyError(e instanceof Error ? e.message : null, 'auth:errors.loadFailed'), 'read');
          if (!background) go('offline');
        }
      } finally {
        const left = (readsRunning.current.get(key) ?? 1) - 1;
        if (left > 0) readsRunning.current.set(key, left);
        else readsRunning.current.delete(key);
        const waiting = left === 0 ? afterWriteWaits.current.get(key) : undefined;
        if (waiting) {
          // A write went through while this read ran: read once more, now, quietly. That read starts after the write and
          // after any live change so far, so it also stands for a reload a live change asked for.
          afterWriteWaits.current.delete(key);
          const current = epoch.current === started && identity.current === uid;
          if (current) reloadAgain.current = false;
          const read = current ? freshRead.current(uid) : Promise.resolve();
          for (const w of waiting) w(read);
        } else if (left === 0 && reloadAgain.current && epoch.current === started && identity.current === uid) {
          // The last read for this account ended and a live change came meanwhile: read once more.
          reloadAgain.current = false;
          reloadSoon.current?.();
        }
      }
    },
    [confirmSession, go, registerPush, setBoth, stopRealtime, writesLanded],
  );

  /** restoring: the stored session read back at a cold start (getSession, INITIAL_SESSION): no change of account. */
  const acceptSession = useCallback((s: Session, opts: { restoring?: boolean } = {}) => {
    if (identity.current === s.user.id) {
      setSession(s); // Same-user refresh must not erase local state or restart cleanup.
      return identityWork.current;
    }
    // Only while no account is loaded yet: a restore never stands in for leaving one. And only for the device's own
    // account with nothing owed: a token or reminders of another account, or a clean-up that didn't finish, go first.
    const restoring = !!opts.restoring && identity.current === null;
    const cleanup = restoring
      ? teardownIdentity({ restoring: true }).then(async () => { if (await cleanupOwedBefore(s.user.id)) await leaveDevice(); })
      : teardownIdentity();
    identity.current = s.user.id;
    setSession(s);
    go('loading');
    const started = epoch.current;
    identityWork.current = cleanup.then(async () => {
      if (epoch.current === started && identity.current === s.user.id) await loadSynced(s);
    });
    return identityWork.current;
  }, [go, leaveDevice, loadSynced, teardownIdentity]);

  // Boot: restore auth session, else demo, else welcome.
  useEffect(() => {
    let cancelled = false;
    const started = epoch.current;
    // The epoch a failed restore may still settle: the clean-up before a saved demo moves it on.
    let restoring = started;
    // Before auth-js's own start-up events can be handled (they wait for it): whose session is stored here.
    restoreUid.current = undefined;
    restoreOpen.current = true;
    restoreRead.current = storedSessionUid().then((uid) => {
      if (restoreUid.current === undefined) restoreUid.current = uid;
    });
    (async () => {
      try {
      const savedMode = await AsyncStorage.getItem(MODE_KEY).catch(() => null);
      const got = supabase ? await supabase.auth.getSession().catch((error: unknown) => ({ data: { session: null }, error })) : null;
      const s = got?.data.session ?? null;
      if (cancelled || epoch.current !== started) return;
      // A stored session that couldn't be restored (its token expired and the refresh failed, e.g. no connection) is
      // not a sign-out: show the offline screen. Retry reads the session again, and a later TOKEN_REFRESHED loads it.
      if (!s && got?.error) {
        go('offline');
        return;
      }
      if (!s) {
        void teardownIdentity();
        // No session at all (auth-js dropped one it couldn't refresh while the app was closed): an account whose
        // deletion was asked for here may be gone, so its private data goes.
        void forgetAllDeleting().catch(() => {});
        // A saved demo is read back before it opens: stay on the splash meanwhile, so a link the app was opened
        // with isn't sent to the welcome screen and then on to Today.
        if (savedMode === 'demo') {
          restoring = epoch.current;
          go('loading');
        }
      }
      if (s) {
        await acceptSession(s, { restoring: true });
      } else if (savedMode === 'proDemo') {
        go('proDemo');
      } else if (savedMode === 'adminDemo') {
        go('adminDemo');
      } else if (savedMode === 'demo') {
        const demoEpoch = epoch.current;
        const raw = await AsyncStorage.getItem(DEMO_KEY).catch(() => null);
        if (cancelled || epoch.current !== demoEpoch) return;
        if (raw) {
          const parsed = JSON.parse(raw) as FamilyState;
          // Demos saved before drug tests / insights / white label / Together / family safety existed start fresh so the new features have sample data.
          if (parsed?.version === 1 && Array.isArray(parsed.drugTests) && Array.isArray(parsed.pacts) && Array.isArray(parsed.naloxoneKits) && parsed.care?.handoffs?.length && parsed.chat.some((m) => m.senderStaffId)) setBoth(parsed);
        }
        if (cancelled || identity.current) return;
        go('demo');
      } else {
        go('signedOut');
      }
      } catch {
        // A corrupt saved demo or storage error shouldn't leave the app on the splash screen.
        if (!cancelled && epoch.current === restoring) go('signedOut');
      }
    })();
    const sub = supabase?.auth.onAuthStateChange((event, s) => {
      if (cancelled) return;
      if (event === 'SIGNED_OUT') {
        // Explicit logout already crossed the local boundary and owns its cleanup. A sign-out auth-js made by itself
        // (a refresh that failed: the account may have just been deleted) also removes the private data of an account
        // whose deletion was asked for.
        if (!signingOut.current) {
          const uid = identity.current;
          void teardownIdentity();
          // No account loaded (a start behind the offline screen): whichever account's deletion was asked for here.
          void (uid ? forgetIfDeleting(uid) : forgetAllDeleting()).catch(() => {});
        }
      } else if (s && !signingOut.current) {
        const gone = signedOut.current;
        if (gone && gone.uid === s.user.id && (event === 'TOKEN_REFRESHED' || (event === 'SIGNED_IN' && gone.tokens.has(s.access_token)))) {
          // The account signed out here came back by itself: don't open it, and drop the session it stored again.
          gone.tokens.add(s.access_token);
          void forgetStoredSession();
          return;
        }
        if (event === 'SIGNED_IN') signedOut.current = null;
        const sameIdentity = identity.current === s.user.id;
        // With no account loaded yet, auth-js's start-up events for the stored session restore it (before getSession
        // returns, a TOKEN_REFRESHED for an expired token or a SIGNED_IN for a valid one comes first).
        const accept = () => acceptSession(s, {
          restoring: (event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED') ? isRestore(s.user.id, 'stored') : event === 'SIGNED_IN' && isRestore(s.user.id, 'signedIn'),
        });
        if (identity.current === null && restoreUid.current === undefined) {
          void restoreRead.current.then(() => (cancelled ? undefined : accept())).catch(() => {});
        } else void accept().catch(() => {});
        if (sameIdentity && event === 'TOKEN_REFRESHED' && (modeRef.current === 'offline' || sessionUnconfirmed.current)) {
          // Offline: an explicit read (it can leave the offline screen). Otherwise a quiet one that keeps the screen.
          const quiet = modeRef.current !== 'offline';
          sessionUnconfirmed.current = false;
          void loadSynced(s, quiet).catch(() => {});
        }
      }
    });
    return () => {
      cancelled = true;
      epoch.current++;
      sub?.data.subscription.unsubscribe();
      stopRealtime();
    };
  }, [acceptSession, go, loadSynced, setBoth, stopRealtime, teardownIdentity]);

  // Persist: whole state in demo; only private local bits when synced, or behind the offline screen while it holds the
  // family a read put there (a coach answer that came in there must survive closing the app), never the seed.
  useEffect(() => {
    if (mode === 'demo') AsyncStorage.setItem(DEMO_KEY, JSON.stringify(state)).catch(() => {});
    const ours = mode === 'synced' || (mode === 'offline' && !!state.familyId && state.familyId === loadedFamily.current);
    if (ours && session && identity.current === session.user.id && stateRef.current === state) {
      const key = localKey(session.user.id);
      const value = JSON.stringify({ familyId: state.familyId, ...localPart(state) });
      if (lastStored.current === `${key}\n${value}`) return;
      lastStored.current = `${key}\n${value}`;
      AsyncStorage.setItem(key, value).catch(() => {});
    }
  }, [state, mode, session]);

  const renderEpoch = epoch.current;
  const save = useCallback(
    (fn: (s: FamilyState) => FamilyState): Promise<string | null> => {
      if (epoch.current !== renderEpoch) return Promise.resolve(null);
      const prev = stateRef.current;
      const edited = fn(prev);
      if (edited === prev) return Promise.resolve(null);
      const next = withReworded(prev, withEditedStart(prev, edited));
      setBoth(next);
      const write = ++writeCount.current;
      // The family's edits save while it is synced or behind the offline screen (they save, or fail and are undone,
      // so Retry doesn't show one that was never sent). Only a new identity or leaving the family stops the queue.
      const onFamily = () => modeRef.current === 'synced' || modeRef.current === 'offline';
      if (!onFamily() || !supabase) return Promise.resolve(null);
      const sb = supabase;
      const started = epoch.current;
      const stale = () => epoch.current !== started || !onFamily();
      writesInFlight.current++;
      let refused: string | null = null;
      // Writes run one after another; a failure (even offline) must never stop the ones after it.
      const mine = (pending.current = pending.current.catch(() => {}).then(async () => {
        if (stale()) return;
        try {
          const { errors, events, sent, owed } = await pushDiff(sb, prev, next).catch((e: Error) => ({ errors: [e.message], events: [], sent: 1, owed: undefined }));
          if (stale()) return;
          events.forEach((e) => notifyFamily(e.event, e.id));
          // Sent now (a retry that really inserted): no longer owed. Failed now: owed until a read shows the row.
          const owner = identity.current;
          if (owner && next.familyId && (events.length || owed?.length)) addOwed(owner, next.familyId, events, owed ?? []);
          if (errors.length) {
            refused = errors[0];
            setSyncError(friendlyError(errors[0]));
            unresolvedFailure.current = true;
            // Server is the source of truth: reload to undo anything it rejected. Only while this is the newest edit:
            // a read would also wipe later edits that are still waiting to save.
            let reconciled = false;
            let shown = false;
            try {
              const s = (await sb.auth.getSession()).data.session;
              if (s && next.familyId && !stale() && writeCount.current === write) {
                // If the care part can't be read, keep the copy from before this edit, not the rejected one on screen.
                let careUnreadable = false;
                const loaded = await loadFamily(sb, next.familyId, s.user.id, localPart(stateRef.current), { prevCare: prev.care, onCareUnreadable: () => { careUnreadable = true; } });
                if (!stale() && writeCount.current === write) {
                  setBoth(loaded);
                  readsShown.current++;
                  announceOwed(loaded);
                  loadedFamily.current = loaded.familyId ?? null;
                  failedBase.current = null;
                  shown = true;
                  // Shown: whether the care part is missing from screen now follows this read.
                  careMissing.current = careUnreadable && !loaded.care;
                  // Without the care part this read is not the server's copy: keep the warning and read again later.
                  reconciled = !careUnreadable;
                }
              }
            } catch {
              /* offline: handled below */
            }
            if (stale()) return;
            if (reconciled) {
              unresolvedFailure.current = false;
            } else {
              // The read back failed too (offline): don't leave the unsaved edit looking saved. Undo it if nothing
              // was changed on top of it, and keep the warning up until a later read of the family succeeds. Earlier
              // saves that failed while this one waited are undone with it (back to the screen before them); the
              // coach chat, kept on the phone only, stays as on screen. Not the newest edit: leave it for that one.
              if (!shown) {
                if (stateRef.current === next) {
                  const base = failedBase.current;
                  failedBase.current = null;
                  // Only a base of this same family (one shown before a switch is another family's whole state).
                  setBoth(base && base.familyId === next.familyId ? { ...base, ...localPart(next) } : prev);
                } else if (!failedBase.current && prev.familyId === stateRef.current.familyId) failedBase.current = prev;
              }
              reloadSoon.current?.();
            }
          } else {
            // A save that reached the server, or an edit that put something on screen without sending it (an insight
            // read from the server): an undo back past it would take that off too. Only a change kept on the phone
            // (a coach line) leaves the base.
            if (sent !== 0 || !localOnly(prev, next)) failedBase.current = null;
            // (One that sent nothing, like a coach line, says nothing about a failed read's warning.) The care part is
            // still missing from screen: that warning stays until a read where it loads.
            if (sent !== 0 && !unresolvedFailure.current) setSyncError(careMissing.current ? friendlyError(null, 'auth:errors.loadFailed') : null, 'read');
          }
        } catch (e) {
          if (!stale()) setSyncError(friendlyError(e instanceof Error ? e.message : null));
        }
      }).finally(() => {
        if (epoch.current === started) writesInFlight.current--;
      }));
      return mine.then(() => refused, () => refused);
    },
    [setBoth, renderEpoch],
  );
  const update = useCallback((fn: (s: FamilyState) => FamilyState) => void save(fn), [save]);

  const reset = useCallback((next?: FamilyState) => {
    if (epoch.current !== renderEpoch) return;
    failedBase.current = null;
    setBoth(next ?? seedFamily());
  }, [setBoth, renderEpoch]);

  const startDemo = useCallback((kind: 'family' | 'pro' | 'admin' = 'family') => {
    if (identity.current) return;
    const started = ++epoch.current;
    // Demo times are all this device's: no server clock correction.
    setClockOffset(0);
    if (kind === 'admin') {
      AsyncStorage.setItem(MODE_KEY, 'adminDemo').catch(() => {});
      go('adminDemo');
      return;
    }
    if (kind === 'pro') {
      AsyncStorage.setItem(MODE_KEY, 'proDemo').catch(() => {});
      go('proDemo');
      return;
    }
    AsyncStorage.setItem(MODE_KEY, 'demo').catch(() => {});
    AsyncStorage.getItem(DEMO_KEY)
      .then((raw) => {
        if (epoch.current !== started) return;
        const parsed = raw ? (JSON.parse(raw) as FamilyState) : null;
        // A demo saved before the Together or family-safety features starts fresh (it has none of their data).
        setBoth(parsed?.version === 1 && Array.isArray(parsed.pacts) && Array.isArray(parsed.naloxoneKits) ? parsed : seedFamily());
      })
      .catch(() => { if (epoch.current === started) setBoth(seedFamily()); })
      .finally(() => { if (epoch.current === started) go('demo'); });
  }, [go, setBoth]);

  const leaveDemo = useCallback(() => {
    epoch.current++;
    AsyncStorage.removeItem(MODE_KEY).catch(() => {});
    go('signedOut');
  }, [go]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      if (!supabase) return i18n.t('auth:errors.noAccounts');
      if (signingOut.current) return i18n.t('auth:errors.generic');
      signedOut.current = null;
      // An explicit sign-in: its SIGNED_IN is a change of account, never a restore of the stored session.
      restoreUid.current = null;
      restoreOpen.current = false;
      const started = epoch.current;
      const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) return friendlyAuthError(error.message);
      AsyncStorage.removeItem(MODE_KEY).catch(() => {});
      if (data.session) {
        if (epoch.current !== started && identity.current !== data.session.user.id) return i18n.t('auth:errors.generic');
        await acceptSession(data.session);
      }
      return null;
    },
    [acceptSession],
  );

  const signUp = useCallback(
    async (email: string, password: string) => {
      if (!supabase) return i18n.t('auth:errors.noAccounts');
      if (signingOut.current) return i18n.t('auth:errors.generic');
      signedOut.current = null;
      // An explicit sign-in: its SIGNED_IN is a change of account, never a restore of the stored session.
      restoreUid.current = null;
      restoreOpen.current = false;
      const started = epoch.current;
      const { data, error } = await supabase.auth.signUp({ email: email.trim(), password });
      if (error) return friendlyAuthError(error.message);
      if (!data.session) return CONFIRM_EMAIL;
      if (epoch.current !== started && identity.current !== data.session.user.id) return i18n.t('auth:errors.generic');
      AsyncStorage.removeItem(MODE_KEY).catch(() => {});
      await acceptSession(data.session);
      return null;
    },
    [acceptSession],
  );

  const signOut = useCallback(
    async (opts?: { forget?: boolean }) => {
      if (signingOut.current) return;
      signingOut.current = true;
      const uid = identity.current;
      // No account loaded (Sign out behind the offline screen at a cold start): the pushes owed are those of the account
      // this device has stored, or, if none can be read, any here (nobody is signed in to send them).
      const owedOwner = uid ? null : restoreUid.current ?? (await storedSessionUid());
      const token = sessionRef.current?.access_token;
      // Taken before the teardown resets the state: whose private notes on this device go with the account.
      const { memberId, familyId } = ownRows(stateRef.current, uid);
      // Before the welcome screen shows: it reads any saved invite code when it opens.
      await clearPendingCodes().catch(() => {});
      const cleanup = teardownIdentity();
      if (!uid) {
        void queueOwed(async () => {
          const keys = owedOwner
            ? [owedKey(owedOwner), startKey(owedOwner)]
            : ((await AsyncStorage.getAllKeys?.()) ?? []).filter((k) => k.startsWith(owedKey('')) || k.startsWith(startKey('')));
          if (keys.length) await AsyncStorage.multiRemove(keys);
        }).catch(() => {});
      }
      try {
        await cleanup;
        // Native cleanup failure is visible but must not trap the user in the old account.
        const result = await supabase?.auth.signOut({ scope: 'global' });
        signedOut.current = null;
        if (result?.error) {
          // auth-js returns a session error (an expired token whose refresh failed offline) before it removes the
          // stored session, so the account would reopen when the network returns, or at the next cold start.
          const stored = await forgetStoredSession();
          const who = uid ?? stored.id;
          if (who) signedOut.current = { uid: who, tokens: new Set([token, stored.token].filter((x): x is string => !!x)) };
          setSyncError(i18n.t('common:signOutFailed'), 'other');
        }
        if (uid && opts?.forget) {
          const keys = await Promise.resolve(AsyncStorage.getAllKeys?.()).catch(() => undefined);
          await AsyncStorage.multiRemove(privateKeysToForget(keys ?? [], uid, memberId, familyId));
          await forgetIfDeleting(uid);
        } else if (uid) {
          // A deletion asked for this account whose answer never came: it may be gone, so its data goes too.
          await forgetIfDeleting(uid);
        } else {
          // No account loaded (Sign out behind the offline screen): whichever account's deletion was asked for here.
          await forgetAllDeleting();
        }
      } catch {
        setSyncError(i18n.t('common:signOutFailed'), 'other');
      } finally {
        signingOut.current = false;
      }
    },
    [teardownIdentity],
  );

  // After a read that reached the server: save a new family's start that couldn't be saved when it was made, while the
  // family is still plainly as create_family left it. Until it saves, keep the warning (a read clears it otherwise).
  /** Store the start kept for `uid` (null: none any more), in turn with the other storage work; never after a teardown. */
  const persistStart = (uid: string, u: UnsavedStart | null) => {
    const gen = owedGen.current;
    const value = u ? JSON.stringify(u) : null;
    void queueOwed(async () => {
      if (gen !== owedGen.current) return;
      await (value ? AsyncStorage.setItem(startKey(uid), value) : AsyncStorage.removeItem(startKey(uid)));
    }).catch(() => {});
  };
  const setUnsavedStart = (uid: string, u: UnsavedStart | null) => {
    unsavedStart.current = u;
    persistStart(uid, u);
  };
  retryStart.current = (uid, loaded) => {
    // The account's first read here: a start kept on the device (the app was closed before it saved) is read back first.
    if (startRead.current !== uid) {
      startRead.current = uid;
      if (!unsavedStart.current) {
        const gen = owedGen.current;
        void queueOwed(() => Promise.resolve(AsyncStorage.getItem(startKey(uid)))).then((raw) => {
          if (gen !== owedGen.current || identity.current !== uid || unsavedStart.current || !raw) return;
          const u = parseStart(raw, uid);
          if (!u) return persistStart(uid, null);
          unsavedStart.current = u;
          applyStart(uid, loaded);
        }, () => {});
        return;
      }
    }
    applyStart(uid, loaded);
  };
  const applyStart = (uid: string, loaded: FamilyState) => {
    const u = unsavedStart.current;
    if (!u || u.uid !== uid || !supabase) return;
    if (!startFresh(loaded, uid, u.familyName, u.familyId)) {
      // Saved after all (an answer lost on the way back), changed since, or not the family it was for: leave it be.
      setUnsavedStart(uid, null);
      return;
    }
    if (u.fresh) {
      const f = u.fresh;
      u.fresh = undefined;
      void clearPendingInvite();
      if (f.mark) void markFreshFamily(loaded.familyId!, f.focus);
      // A provider code saved while making it is this family's (the screen tags it only with a fresh mark, which the
      // person in recovery doesn't get). Best effort.
      const madeId = loaded.familyId!;
      void Promise.resolve().then(() => tagPendingConnect(madeId)).catch(() => {});
      if (u.attempts.length) persistStart(uid, u);
    }
    if (!u.attempts.length) {
      setUnsavedStart(uid, null);
      return;
    }
    setSyncError(u.error);
    if (savingStart.current) return;
    savingStart.current = true;
    const sb = supabase;
    const familyId = loaded.familyId!;
    const started = epoch.current;
    const stop = () => epoch.current !== started || identity.current !== uid;
    // A save like any edit: in the write queue (after edits already waiting, before later ones) and counted, so a read
    // that overlaps it is dropped and read again. And only while the family is still as just made on the server: a
    // stage or focus the person picked meanwhile is never overwritten.
    ++writeCount.current;
    writesInFlight.current++;
    pending.current = pending.current.catch(() => {}).then(async () => {
      if (stop() || unsavedStart.current !== u) return;
      const err = await saveStartIfFresh(sb, familyId, u.attempts, stop);
      if (stop() || unsavedStart.current !== u) return;
      if (err) {
        u.error = friendlyError(err.message);
        setSyncError(u.error);
        persistStart(uid, u);
        return;
      }
      // Saved, or set on the server meanwhile (nothing applied): nothing left to save either way.
      setUnsavedStart(uid, null);
      // Show it (and clear the warning) with a fresh read.
      reloadSoon.current?.();
    }).catch(() => {}).finally(() => {
      savingStart.current = false;
      if (epoch.current === started) writesInFlight.current--;
    });
  };

  const createFamily = useCallback(
    async (familyName: string, you: JoinInfo, recoveryStartDay?: string, start?: { stage: FamilyStage; focus?: FamilyFocus }): Promise<CreateFamilyResult> => {
      const made = (error: string | null, familyId: string) => ({ error, created: true, familyId });
      const notMade = (error: string) => ({ error, created: false });
      if (!supabase || !session || epoch.current !== renderEpoch || identity.current !== session.user.id) return notMade(i18n.t('auth:errors.signInFirst'));
      const stale = () => epoch.current !== renderEpoch || identity.current !== session.user.id;
      const sb = supabase;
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
        if (attempts.length) setUnsavedStart(uid, { uid, familyName: familyName.trim(), familyId, attempts, error: friendlyError(message) });
      };
      const { data: fid, error } = await sb.rpc('create_family', { p_name: familyName.trim(), p_member_name: you.name.trim(), p_role: you.role, p_relation: you.relation.trim() });
      if (error && alreadySetUp(error.message)) {
        // A retry after the first attempt went through (e.g. a dropped response): open the family that exists.
        // Its start (date, stage, focus) was never saved. Keep it, so the read below (or, if that one can't reach the
        // server, the next one that does) saves it when the family is plainly the one that attempt just made.
        // Its warning says the start isn't saved (a lost connection), not create_family's "already in a family".
        keepStart('Network request failed');
        go('loading');
        await loadSynced(session);
        if (stale()) return notMade(i18n.t('auth:errors.signInFirst'));
        if (modeRef.current === 'noFamily' || modeRef.current === 'pending') {
          // No family made here (none, or a join waiting elsewhere): the start kept above is for nothing.
          setUnsavedStart(uid, null);
          if (modeRef.current === 'noFamily') return notMade(friendlyError(error.message));
          return { error: null, created: false };
        }
        // Made by this attempt only when what opened is plainly the family it just made (startFresh). A pending join,
        // or a family with other members or another name, isn't theirs to mark fresh.
        // Offline, the copy on screen isn't this family's, so that can't be told yet: the next read that reaches the
        // server tells it (retryStart), and the store marks it then, as the screen has moved on to /offline.
        if (modeRef.current === 'offline') {
          const u = unsavedStart.current?.uid === uid ? unsavedStart.current : (unsavedStart.current = { uid, familyName: familyName.trim(), attempts: [], error: '' });
          u.fresh = { mark: helper, focus: start?.focus ?? null };
          persistStart(uid, u);
          return { error: null, created: false };
        }
        const opened = modeRef.current === 'synced' && startFresh(stateRef.current, uid, familyName.trim());
        return opened ? made(null, stateRef.current.familyId!) : { error: null, created: false };
      }
      if (error) {
        // The answer was lost (a timeout, a dropped connection): the family may have been made on the server. Keep the
        // start, and whether to mark it fresh, with no family id: the next read that shows a family plainly as just made
        // by this person (startFresh) saves it and marks it, as for a retry whose read was offline. A refusal keeps nothing.
        if (LOST_ANSWER.test(error.message ?? '')) {
          setUnsavedStart(uid, { uid, familyName: familyName.trim(), attempts, error: friendlyError(error.message), fresh: { mark: helper, focus: start?.focus ?? null } });
        }
        return notMade(friendlyError(error.message));
      }
      if (stale()) return notMade(i18n.t('auth:errors.signInFirst'));
      // A new family: a start kept from an earlier attempt (one with no family id) is not for it.
      setUnsavedStart(uid, null);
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
    },
    [go, loadSynced, session, renderEpoch],
  );

  const joinFamily = useCallback(
    async (code: string, you: JoinInfo) => {
      if (!supabase || !session || epoch.current !== renderEpoch || identity.current !== session.user.id) return i18n.t('auth:errors.signInFirst');
      const stale = () => epoch.current !== renderEpoch || identity.current !== session.user.id;
      const { data: fid, error } = await supabase.rpc('join_family', { p_code: code.trim(), p_member_name: you.name.trim(), p_role: you.role, p_relation: you.relation.trim() });
      if (error) return friendlyError(error.message);
      if (stale()) return i18n.t('auth:errors.signInFirst');
      // Joined another family: not one made here, so no first step from an earlier one.
      void clearFreshFamily();
      // The approvers' push needs the new member's id, which join_family doesn't return: look it up, a few times if the
      // connection drops (nothing on the server sends this push).
      let mine: Awaited<ReturnType<typeof findMyFamily>> = null;
      for (let attempt = 0; attempt < 3 && !stale(); attempt++) {
        if (attempt) await new Promise((r) => setTimeout(r, JOIN_LOOKUP_RETRY_MS * attempt));
        try {
          mine = await findMyFamily(supabase, session.user.id);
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
    },
    [go, loadSynced, session, renderEpoch],
  );

  const createOrg = useCallback(
    async (name: string, kind: string, you: { name: string; title: string }) => {
      if (!supabase || !session || epoch.current !== renderEpoch || identity.current !== session.user.id) return i18n.t('auth:errors.signInFirst');
      const stale = () => epoch.current !== renderEpoch || identity.current !== session.user.id;
      const { error } = await supabase.rpc('create_org', { p_name: name.trim(), p_kind: kind, p_staff_name: you.name.trim(), p_title: you.title.trim() });
      if (error && alreadySetUp(error.message)) {
        // Already on a team (e.g. a retry after the first attempt went through): open it.
        go('loading');
        await loadSynced(session);
        return modeRef.current === 'noFamily' ? friendlyError(error.message) : null;
      }
      if (error) return friendlyError(error.message);
      if (stale()) return i18n.t('auth:errors.signInFirst');
      go('loading');
      await loadSynced(session);
      return null;
    },
    [go, loadSynced, session, renderEpoch],
  );

  const joinOrg = useCallback(
    async (code: string, you: { name: string; title: string }) => {
      if (!supabase || !session || epoch.current !== renderEpoch || identity.current !== session.user.id) return i18n.t('auth:errors.signInFirst');
      const stale = () => epoch.current !== renderEpoch || identity.current !== session.user.id;
      const { error } = await supabase.rpc('join_org', { p_code: code.trim(), p_staff_name: you.name.trim(), p_title: you.title.trim() });
      if (error) return friendlyError(error.message);
      if (stale()) return i18n.t('auth:errors.signInFirst');
      go('loading');
      await loadSynced(session);
      return null;
    },
    [go, loadSynced, session, renderEpoch],
  );

  const refresh = useCallback(async () => {
    if (session) return loadSynced(session);
    // Offline at boot, before any session could be restored: read it again (a sign-in loads it; none means signed out).
    if (!supabase || identity.current || modeRef.current !== 'offline') return;
    const started = epoch.current;
    const got = await supabase.auth.getSession().catch((error: unknown) => ({ data: { session: null }, error }));
    if (epoch.current !== started || identity.current || modeRef.current !== 'offline') return;
    // The stored session read back once it can be (the launch's restore, not another account).
    if (got.data.session) await acceptSession(got.data.session, { restoring: isRestore(got.data.session.user.id, 'stored') });
    else if (!got.error) teardownIdentity();
  }, [acceptSession, loadSynced, session, teardownIdentity]);

  // A timer's check must not replace a read still running: on a slow connection each would be dropped by the next tick
  // and none would ever finish (an approved member would wait forever). Refs keep poll stable across renders.
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const loadSyncedRef = useRef(loadSynced);
  loadSyncedRef.current = loadSynced;
  const pollRead = useRef<{ key: string; read: Promise<void> } | null>(null);
  const quietRead = (s: Session, key: string): Promise<void> => {
    const read = loadSyncedRef.current(s, true).catch(() => {}).finally(() => {
      if (pollRead.current?.read === read) pollRead.current = null;
    });
    pollRead.current = { key, read };
    return read;
  };
  freshRead.current = (uid: string) => {
    const s = sessionRef.current;
    if (!s || s.user.id !== uid || identity.current !== uid) return Promise.resolve();
    return quietRead(s, `${epoch.current}:${uid}`);
  };
  const readGen = useCallback(() => readsShown.current, []);
  const poll = useCallback((opts?: { afterWrite?: boolean }): Promise<void> => {
    const s = sessionRef.current;
    if (!s || identity.current !== s.user.id) return Promise.resolve();
    const key = `${epoch.current}:${s.user.id}`;
    const running = (readsRunning.current.get(key) ?? 0) > 0;
    // After a write: a read already running (a poll's too) may have read before it, so its answer isn't enough. Wait
    // for the reads to end and take the quiet read the last one starts.
    if (opts?.afterWrite && running) {
      return new Promise<void>((resolve) => {
        const list = afterWriteWaits.current.get(key) ?? [];
        list.push((read) => void read.then(resolve, resolve));
        afterWriteWaits.current.set(key, list);
      });
    }
    if (pollRead.current?.key === key) return pollRead.current.read;
    // Another read for this account is running (an explicit one): its answer is what this check would get.
    if (running) return Promise.resolve();
    return quietRead(s, key);
  }, []);

  const approveMember = useCallback(
    async (memberId: string, approve: boolean) => {
      if (!supabase || !session || epoch.current !== renderEpoch || identity.current !== session.user.id) return i18n.t('auth:errors.signInFirst');
      const stale = () => epoch.current !== renderEpoch || identity.current !== session.user.id;
      const { error } = await supabase.rpc('approve_member', { p_member: memberId, p_approve: approve });
      if (error) return friendlyError(error.message);
      if (stale()) return i18n.t('auth:errors.signInFirst');
      await loadSynced(session);
      return null;
    },
    [loadSynced, session, renderEpoch],
  );

  const markDeletion = useCallback(async () => {
    const uid = identity.current;
    if (!uid) return null;
    await AsyncStorage.setItem(deletingKey(uid), JSON.stringify(ownRows(stateRef.current, uid))).catch(() => {});
    return uid;
  }, []);
  const unmarkDeletion = useCallback(async (uid: string) => {
    await Promise.resolve(AsyncStorage.removeItem(deletingKey(uid))).catch(() => {});
  }, []);
  const forgetDeleted = useCallback((uid: string) => forgetIfDeleting(uid).catch(() => false), []);

  const value = useMemo<Store>(() => {
    const byId = new Map(state.members.map((m) => [m.id, m]));
    const me = byId.get(state.currentMemberId) ?? state.members[0];
    return {
      state, mode, ready: mode !== 'loading', me, session, syncError: cleanupError ?? syncError, syncErrorKind: cleanupError ? 'other' : syncFault?.kind ?? null, retryPushLocale: retryPushLocaleQuietly, isAdmin, pendingFamilyName,
      update, save, reset, member: (id) => byId.get(id), refresh, poll, approveMember,
      startDemo, leaveDemo, signIn, signUp, signOut, readGen, markDeletion, unmarkDeletion, forgetDeleted, createFamily, joinFamily, createOrg, joinOrg,
    };
  }, [state, mode, session, syncFault, cleanupError, isAdmin, pendingFamilyName, update, save, reset, refresh, poll, approveMember, startDemo, leaveDemo, signIn, signUp, signOut, readGen, markDeletion, unmarkDeletion, forgetDeleted, createFamily, joinFamily, createOrg, joinOrg]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useFamily(): Store {
  const v = useContext(Ctx);
  if (!v) throw new Error('useFamily must be used inside FamilyProvider');
  return v;
}
