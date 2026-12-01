import { featureForKey } from '@/data/features';
import { appQueryClient } from '@/data/queryClient';
import type { FamilyState } from '@/types';

/*
 * Edits that wait on the phone while it is offline (7.0 data layer, docs/7.0/DATA_LAYER.md).
 *
 * An edit of only lists whose feature allows it (features/*.ts: queueOffline) made while the phone is offline is kept
 * as a paused TanStack mutation: in one scope per account, so they are sent one after another in the order they were
 * made, and persisted with the account's cache (familyCache.ts), so closing the app keeps them. When the phone is back
 * online the query client resumes them; each goes through the family store's own save (the sender), which reads the
 * family again after a refusal and undoes what the server refused, exactly like a save made online.
 *
 * What waits is the difference between two copies of the family, cut down to the lists that changed (compactEdit):
 * src/store/sync.ts pushDiff sends exactly that difference, and nothing else of the family.
 */

export const EDIT_KEY = 'familyEdit';

/** One edit waiting to be sent. `prev`/`next` hold only the lists it changed (see compactEdit). */
export interface QueuedEdit {
  id: string;
  uid: string;
  familyId: string;
  prev: FamilyState;
  next: FamilyState;
  queuedAt: string;
}

/** Sends one waiting edit: answers the server's refusal (its first error), or null once saved. */
export type EditSender = (edit: QueuedEdit) => Promise<string | null>;

let sender: EditSender | null = null;
/** The family store's save, which sends what waited (set when the store mounts). */
export function setEditSender(fn: EditSender | null): void {
  sender = fn;
}

let defaultsSet = false;
/** Register how a waiting save is sent; before the account's cache is restored, so restored saves have it too. */
export function ensureEditDefaults(): void {
  if (defaultsSet) return;
  defaultsSet = true;
  // A default, not an option of each save: a save restored from the phone after the app was closed has only its key.
  appQueryClient().setMutationDefaults([EDIT_KEY], {
    mutationFn: (edit: QueuedEdit) => {
      if (!sender) return Promise.reject(new Error('not saved: the app is not ready to send'));
      return sender(edit);
    },
    networkMode: 'online',
    retry: false,
  });
}

/** The phone-only part of the family state: never part of a save. */
const LOCAL = new Set(['coach', 'chatBlockedCount']);

/** The lists an edit changed (by reference; the phone-only part left out). */
export function changedKeys(prev: FamilyState, next: FamilyState): string[] {
  const p = prev as unknown as Record<string, unknown>;
  const n = next as unknown as Record<string, unknown>;
  return [...new Set([...Object.keys(p), ...Object.keys(n)])].filter((k) => !LOCAL.has(k) && p[k] !== n[k]);
}

/** Whether every part of the family an edit changed belongs to a feature whose edits may wait offline. */
export function mayWait(prev: FamilyState, next: FamilyState): boolean {
  const keys = changedKeys(prev, next);
  return keys.length > 0 && keys.every((k) => !!featureForKey(k)?.queueOffline);
}

/**
 * The two copies cut down to what the edit changed: the family id and, of each changed list, only the rows that were
 * added, removed or changed (a row the same on both sides is left out of both). pushDiff sends exactly the same
 * inserts, updates and deletes for these as for the whole copies, and sends nothing for a part missing from both, so
 * what is kept on the phone is small (one dose taken, not years of dose logs).
 */
export function compactEdit(prev: FamilyState, next: FamilyState): { prev: FamilyState; next: FamilyState } {
  const fid = next.familyId ?? '';
  const base = { version: 1, familyId: next.familyId, members: [], meetingGoals: {} };
  const p: Record<string, unknown> = { ...base };
  const n: Record<string, unknown> = { ...base };
  for (const k of changedKeys(prev, next)) {
    const a = (prev as unknown as Record<string, unknown>)[k];
    const b = (next as unknown as Record<string, unknown>)[k];
    const spec = featureForKey(k)?.specs[k];
    if (!spec || !Array.isArray(a) || !Array.isArray(b)) {
      p[k] = a;
      n[k] = b;
      continue;
    }
    const row = (x: unknown) => JSON.stringify(spec.toRow(x, fid));
    const before = new Map(a.map((x) => [spec.key(x), x]));
    const after = new Map(b.map((x) => [spec.key(x), x]));
    const same = (key: string) => before.has(key) && after.has(key) && row(before.get(key)) === row(after.get(key));
    p[k] = a.filter((x) => !same(spec.key(x)));
    n[k] = b.filter((x) => !same(spec.key(x)));
  }
  return { prev: p as unknown as FamilyState, next: n as unknown as FamilyState };
}

let count = 0;
/** An id for a waiting edit (unique on this phone). */
export const editId = () => `${Date.now().toString(36)}-${(count++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Keep an edit to send when the phone is online (now, if it is and nothing waits before it). Answers what the sender
 * answers once it is sent; rejects only if it could not be sent at all (e.g. the account left: its saves are dropped).
 */
export function queueEdit(edit: QueuedEdit): Promise<string | null> {
  ensureEditDefaults();
  const client = appQueryClient();
  const mutation = client.getMutationCache().build<string | null, Error, QueuedEdit, unknown>(client, {
    mutationKey: [EDIT_KEY, edit.uid],
    scope: { id: `${EDIT_KEY}:${edit.uid}` },
  });
  startedHere.add(mutation);
  return mutation.execute(edit);
}

/** Saves of `uid` not done yet (waiting for the phone to be online, or being sent). */
export function waitingEdits(uid: string | null | undefined): number {
  if (!uid) return 0;
  return appQueryClient().getMutationCache().findAll({ mutationKey: [EDIT_KEY, uid], status: 'pending' }).length;
}

/** `cb` whenever the waiting saves change. Answers the unsubscribe. */
export function onEditsChange(cb: () => void): () => void {
  return appQueryClient().getMutationCache().subscribe(() => cb());
}

/** Saves started (or made) in this run of the app; any other pending one was restored from the phone. */
const startedHere = new WeakSet<object>();

/**
 * Start the saves of `uid` restored from the phone (after the account's cache is restored). Each is sent when the phone
 * is online (paused until then) and once its family has been read from the server (the sender waits for that). Saves
 * made in this run are left to the query client, which resumes them on reconnect.
 */
export function sendWaiting(uid: string): Promise<unknown> {
  ensureEditDefaults();
  const restored = appQueryClient().getMutationCache().findAll({ mutationKey: [EDIT_KEY, uid], status: 'pending' }).filter((m) => !startedHere.has(m));
  restored.forEach((m) => startedHere.add(m));
  return Promise.all(restored.map((m) => m.continue().catch(() => {})));
}
