import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { persistQueryClientRestore, persistQueryClientSubscribe, removeOldestQuery } from '@tanstack/react-query-persist-client';
import { FEATURES } from '@/data/features';
import { appQueryClient, familyKeys, isFamilyKey } from '@/data/queryClient';
import { EDIT_KEY, ensureEditDefaults } from '@/data/writeQueue';
import type { FamilyState } from '@/types';

/*
 * The family's data kept on the phone (7.0 data layer, docs/7.0/DATA_LAYER.md).
 *
 * The family store puts every family it shows into the query cache, one entry per feature list plus one for the rest
 * ('core'), under ['family', account, family, …]. The cache is persisted to AsyncStorage for ONE account at a time:
 *  - opened when an account is accepted (openAccount); a stored copy from another account, or from another app version,
 *    is thrown away unread (the buster names both);
 *  - closed and removed from the phone when the account leaves (closeAccount: sign-out, an expired or revoked session,
 *    another account signing in) — a shared phone never shows one person's family to the next;
 *  - only the family on screen is kept: moving to another family drops the last one's entries (remember).
 * Paused saves (edits made offline, writeQueue.ts) are persisted with it, so they survive closing the app.
 */

/** The one AsyncStorage key the cache is stored under. Also removed by "Delete my account" (privateKeysToForget). */
export const CACHE_KEY = 'familybridge:queryCache';
/** Bumped when what is stored changes shape: an older copy is then thrown away rather than read. */
const CACHE_SHAPE = 1;
/** A stored copy older than this is not used (the app reads the family anyway as soon as it can). */
export const CACHE_MAX_AGE_MS = 14 * 24 * 60 * 60e3;
const appVersion = () => String(Constants.expoConfig?.version ?? '0');
/** Whose copy a stored cache is (account and app version): anything else is thrown away at restore. */
export const cacheBuster = (uid: string) => `${appVersion()}:${CACHE_SHAPE}:${uid}`;

/** The lists the features own, each kept as an entry of its own. */
const LIST_KEYS: readonly string[] = FEATURES.flatMap((f) => Object.keys(f.specs));
/** Kept on the phone apart from the family (FamilyStore's local part), and never in the cache. */
const LOCAL_KEYS = new Set(['coach', 'chatBlockedCount']);

type Open = { uid: string; alive: { v: boolean }; ready: Promise<void>; restored: boolean; stop?: () => void };
let open: Open | null = null;

/**
 * Start keeping `uid`'s cache on the phone, restoring what was stored for this account (and only this account). Answers
 * when the restore is done. Calling it again for the same account changes nothing.
 */
export function openAccount(uid: string): Promise<void> {
  if (open?.uid === uid) return open.ready;
  if (open) closeMemory();
  const client = appQueryClient();
  // Saves kept from before (edits made offline) are restored below: how they are sent must be known first.
  ensureEditDefaults();
  const alive = { v: true };
  // A write the throttle holds back must never land after the account has left: it would put that account's family
  // back on the phone. Each account gets a storage that goes quiet when it closes.
  const storage = {
    getItem: (k: string) => AsyncStorage.getItem(k),
    setItem: (k: string, v: string) => (alive.v ? AsyncStorage.setItem(k, v) : Promise.resolve()),
    removeItem: (k: string) => AsyncStorage.removeItem(k),
  };
  const persister = createAsyncStoragePersister({ storage, key: CACHE_KEY, throttleTime: 1000, retry: removeOldestQuery });
  const buster = cacheBuster(uid);
  const entry: Open = { uid, alive, ready: Promise.resolve(), restored: false };
  entry.ready = persistQueryClientRestore({ queryClient: client, persister, buster, maxAge: CACHE_MAX_AGE_MS })
    .catch(() => {})
    .then(() => {
      if (!alive.v) return;
      entry.restored = true;
      entry.stop = persistQueryClientSubscribe({
        queryClient: client, persister, buster,
        dehydrateOptions: {
          shouldDehydrateQuery: (q) => isFamilyKey(q.queryKey, uid) && q.state.status === 'success',
          // Only this account's saves not done yet: waiting for the phone to be online, or for their family's read
          // (sent or refused ones are done). One that was on its way when the app closed is sent again: its rows
          // carry their own ids, so a second insert of a row that landed is refused rather than doubled.
          shouldDehydrateMutation: (m) => m.state.status === 'pending' && m.options.mutationKey?.[0] === EDIT_KEY && m.options.mutationKey?.[1] === uid,
        },
      });
    });
  open = entry;
  return entry.ready;
}

/** Stop persisting and empty the cache in memory (queries and waiting saves). */
function closeMemory() {
  const was = open;
  open = null;
  if (was) {
    was.alive.v = false;
    was.stop?.();
  }
  const client = appQueryClient();
  client.getMutationCache().clear();
  client.getQueryCache().clear();
}

/**
 * The account left this phone: its family and its waiting saves go, from memory and from storage. Edits still waiting
 * to be sent are dropped with them (they were never on the server).
 */
export async function closeAccount(): Promise<void> {
  closeMemory();
  await Promise.resolve(AsyncStorage.removeItem(CACHE_KEY)).catch(() => {});
}

/** While `uid`'s stored copy is being restored: the restore (null once it is done, or for another account). */
export function restoringAccount(uid: string): Promise<void> | null {
  return open?.uid === uid && !open.restored ? open.ready : null;
}

/** The account whose cache is open (null: none). */
export const openAccountId = (): string | null => open?.uid ?? null;

/** Everything of the family state but the feature lists and the phone-only part. */
function corePart(state: FamilyState): Record<string, unknown> {
  const core: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(state)) if (!LIST_KEYS.includes(k) && !LOCAL_KEYS.has(k)) core[k] = v;
  return core;
}
const sameFields = (a: Record<string, unknown> | undefined, b: Record<string, unknown>) =>
  !!a && Object.keys(a).length === Object.keys(b).length && Object.keys(b).every((k) => a[k] === b[k]);

/**
 * Keep the family `uid` has on screen. Only the open account's: a family shown for anyone else is never written. Other
 * families of the account (one it left) are dropped. Lists that didn't change keep their entry as it was.
 */
export function remember(uid: string, state: FamilyState): void {
  const fid = state.familyId;
  if (!fid || open?.uid !== uid) return;
  const client = appQueryClient();
  client.removeQueries({ predicate: (q) => isFamilyKey(q.queryKey, uid) && q.queryKey[2] !== fid });
  for (const k of LIST_KEYS) {
    const key = familyKeys.feature(uid, fid, k);
    const value = (state as unknown as Record<string, unknown>)[k];
    if (value !== undefined && client.getQueryData(key) !== value) client.setQueryData(key, value);
  }
  const key = familyKeys.feature(uid, fid, 'core');
  const core = corePart(state);
  if (!sameFields(client.getQueryData<Record<string, unknown>>(key), core)) client.setQueryData(key, core);
}

/** The account is on no family now (no family, waiting for approval, a practice): nothing of a family is kept. */
export function forgetFamilies(uid: string): void {
  appQueryClient().removeQueries({ predicate: (q) => isFamilyKey(q.queryKey, uid) });
}

/**
 * The family kept for `uid`, with every list, once the stored copy has been restored: what a start with no connection
 * can show. Null when there is none (or not yet restored), or part of it is missing.
 */
export function cachedFamilyNow(uid: string): FamilyState | null {
  if (open?.uid !== uid || !open.restored) return null;
  const client = appQueryClient();
  const core = client.getQueryCache().findAll({ predicate: (q) => isFamilyKey(q.queryKey, uid) && q.queryKey[3] === 'core' && q.state.status === 'success' });
  if (core.length !== 1) return null;
  const fid = core[0].queryKey[2] as string;
  const state: Record<string, unknown> = { ...(core[0].state.data as Record<string, unknown>) };
  if (state.familyId !== fid) return null;
  for (const k of LIST_KEYS) {
    const v = client.getQueryData(familyKeys.feature(uid, fid, k));
    if (!Array.isArray(v)) return null;
    state[k] = v;
  }
  return state as unknown as FamilyState;
}
