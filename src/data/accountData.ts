import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '@/lib/supabase';
import type { LocalPart } from '@/store/sync';
import type { FamilyState } from '@/types';

/*
 * What an account keeps on this phone apart from its family's data (moved out of src/store/FamilyStore.tsx unchanged,
 * 7.0 data layer): the phone-only part of the family state (the coach conversation), the private keys "Delete my
 * account" removes, the marker of a deletion still being asked about, and auth-js's stored session.
 */

export const localKey = (uid: string) => `familybridge:local:${uid}`;
/**
 * What "Delete my account" removes from this device besides the cached family: the account's own cached data, its
 * private lesson reflections (familybridge:reflect:<member id>:<lesson>, written by the lesson screen) and the family's
 * rehearsal settings (familybridge:practice:<family id>, written by the rehearse screen). Settings of the device itself
 * (language, the tools list, live-coach consent) stay.
 */
export function privateKeysToForget(allKeys: readonly string[], uid: string, memberId?: string, familyId?: string): string[] {
  // The 7.0 data layer's copy of the family and its edits waiting to be sent (src/data/familyCache.ts: one account's at a
  // time; sign-out removes them too).
  // The words typed on the first-run screen ('fb.firstRun', src/lib/firstRun.ts) go too.
  const own = [localKey(uid), `familybridge:proLocal:${uid}`, `familybridge:talkPlan:${uid}`, `familybridge:easyView:${uid}`, 'familybridge:queryCache', 'familybridge:queryEdits', 'fb.firstRun', ...(familyId ? [`familybridge:practice:${familyId}`] : [])];
  const reflections = memberId ? allKeys.filter((k) => k.startsWith(`familybridge:reflect:${memberId}:`)) : [];
  // Easy view's "new messages" marks (src/lib/chatSeen.ts): this person's, or every one when whose isn't known.
  const chatSeen = allKeys.filter((k) => k.startsWith('familybridge:chatSeen:') && (!memberId || k.endsWith(`:${memberId}`)));
  return [...new Set([...own, ...reflections, ...chatSeen])];
}
/** The account's own member row and family on screen (never a demo family or another account's still showing). */
export function ownRows(shown: FamilyState, uid: string | null | undefined): { memberId?: string; familyId?: string } {
  const memberId = shown.members.find((m) => m.id === shown.currentMemberId && !!uid && m.userId === uid)?.id;
  return { memberId, familyId: memberId ? shown.familyId : undefined };
}
/**
 * Set before "Delete my account" asks the server, cleared when the server says it didn't: the account may be gone even
 * if its answer never came (then an expired token's refresh fails and auth-js signs out by itself). With it, any
 * sign-out of that account removes its private data from the device, as signOut({ forget: true }) does.
 */
export const DELETING = 'familybridge:deleting:';
export const deletingKey = (uid: string) => `${DELETING}${uid}`;
/** If a deletion was asked for `uid`, remove its private data from the device and the marker. Answers whether it did. */
export async function forgetIfDeleting(uid: string | null | undefined): Promise<boolean> {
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
// A deletion still being asked about is never older than this (its request and the checks after a lost answer).
const DELETION_SETTLED_MS = 15 * 60e3;
/**
 * The account was read back alive from the server (its own family or practice row): a deletion marker left by an
 * attempt that failed long enough ago no longer applies, and must not wipe this device's private data at a later
 * ordinary sign-out. A marker set in the last few minutes stays: that deletion may still be on its way.
 */
export async function clearSettledDeletion(uid: string): Promise<void> {
  const raw = await AsyncStorage.getItem(deletingKey(uid)).catch(() => null);
  if (!raw) return;
  let at = 0;
  try {
    const v = JSON.parse(raw)?.markedAt;
    at = typeof v === 'number' ? v : 0;
  } catch {
    // Unreadable: treated as old.
  }
  if (Date.now() - at < DELETION_SETTLED_MS) return;
  await Promise.resolve(AsyncStorage.removeItem(deletingKey(uid))).catch(() => {});
}
/**
 * forgetIfDeleting for every account with a deletion marker on this device: for a sign-out while no account is loaded
 * (a start behind the offline screen, then auth-js's refresh fails, or Sign out there), and a start with no session.
 */
export async function forgetAllDeleting(): Promise<void> {
  const keys = await Promise.resolve(AsyncStorage.getAllKeys?.()).catch(() => undefined);
  await Promise.all((keys ?? []).filter((k) => k.startsWith(DELETING)).map((k) => forgetIfDeleting(k.slice(DELETING.length)).catch(() => false)));
}

export const localPart = (s: FamilyState): LocalPart => ({ coach: s.coach, chatBlockedCount: s.chatBlockedCount });
export const emptyLocal = (): LocalPart => ({ coach: [], chatBlockedCount: 0 });
/** Whether an edit changed only the local part (kept on the phone only). */
export const localOnly = (prev: FamilyState, next: FamilyState): boolean => {
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)] as (keyof FamilyState)[]);
  return [...keys].every((k) => k === 'coach' || k === 'chatBlockedCount' || prev[k] === next[k]);
};
/**
 * The stored local part, for the family being loaded. It is stored with the family it belongs to: the coach's
 * conversation doesn't follow the person into another family (it would show there, and go with its questions). A copy
 * stored before the family was kept with it counts as the first family's, the one it was saved for.
 */
export function storedLocal(raw: string | null, familyId: string): LocalPart {
  if (!raw) return emptyLocal();
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object' || (v.familyId != null && v.familyId !== familyId)) return emptyLocal();
    return { coach: Array.isArray(v.coach) ? v.coach : [], chatBlockedCount: typeof v.chatBlockedCount === 'number' ? v.chatBlockedCount : 0 };
  } catch {
    return emptyLocal();
  }
}


/**
 * Remove the auth session supabase-js stored on this device (its key, and the -user and -code-verifier keys beside it),
 * for a sign-out auth-js gave up on before removing it. Answers whose session it was, when the stored copy says.
 */
export async function forgetStoredSession(): Promise<{ id?: string; token?: string }> {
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

