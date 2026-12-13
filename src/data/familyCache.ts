import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { hydrate, type QueryClient } from '@tanstack/react-query';
import { persistQueryClientSubscribe, removeOldestQuery, type PersistedClient, type Persister } from '@tanstack/react-query-persist-client';
import { FEATURES, readableSteps } from '@/data/features';
import { appQueryClient, familyKeys, isFamilyKey } from '@/data/queryClient';
import { EDIT_KEY, ensureEditDefaults, mayKeep } from '@/data/writeQueue';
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
 * Edits made offline that wait to be sent (writeQueue.ts) are persisted apart (EDITS_KEY), still for one account only but
 * not tied to the app version or the cache's age: an app update or a long time offline never loses them.
 */

/** The AsyncStorage key the family's copy is stored under. Also removed by "Delete my account" (privateKeysToForget). */
export const CACHE_KEY = 'familybridge:queryCache';
/** The key edits waiting to be sent are stored under (also removed by privateKeysToForget). */
export const EDITS_KEY = 'familybridge:queryEdits';
/** Bumped when what is stored changes shape: an older copy is then thrown away rather than read. */
const CACHE_SHAPE = 1;
const EDITS_SHAPE = 1;
/** A stored copy older than this is not used (the app reads the family anyway as soon as it can). */
export const CACHE_MAX_AGE_MS = 14 * 24 * 60 * 60e3;
/** Waiting edits are kept as long as they wait (a year: effectively until sent or the account leaves). */
const EDITS_MAX_AGE_MS = 365 * 24 * 60 * 60e3;
const appVersion = () => String(Constants.expoConfig?.version ?? '0');
/** Whose copy a stored cache is (account and app version): anything else is thrown away at restore. */
export const cacheBuster = (uid: string) => `${appVersion()}:${CACHE_SHAPE}:${uid}`;
/** Whose waiting edits a stored copy holds (the account only: they outlive app updates). */
export const editsBuster = (uid: string) => `edits:${EDITS_SHAPE}:${uid}`;

/** The lists the features own, each kept as an entry of its own. */
const LIST_KEYS: readonly string[] = FEATURES.flatMap((f) => Object.keys(f.specs));
/** Kept on the phone apart from the family (FamilyStore's local part), and never in the cache. */
const LOCAL_KEYS = new Set(['coach', 'chatBlockedCount']);

type Open = { uid: string; alive: { v: boolean }; ready: Promise<number>; restored: boolean; stops: (() => void)[] };
let open: Open | null = null;

/**
 * A persister for one key that goes quiet when its account closes: a write the throttle holds back must never land after
 * the account has left (it would put that account's family back on the phone).
 */
function persisterFor(key: string, alive: { v: boolean }, serialize?: (client: PersistedClient) => Promise<string>): Persister {
  const storage = {
    getItem: (k: string) => AsyncStorage.getItem(k),
    setItem: (k: string, v: string) => (alive.v ? AsyncStorage.setItem(k, v) : Promise.resolve()),
    removeItem: (k: string) => AsyncStorage.removeItem(k),
  };
  return createAsyncStoragePersister({ storage, key, throttleTime: 1000, retry: removeOldestQuery, ...(serialize ? { serialize } : {}) });
}

type StoredMutation = PersistedClient['clientState']['mutations'][number];
/** A stored waiting edit's own id (writeQueue's QueuedEdit.id). */
const editIdOf = (m: StoredMutation): string | undefined => {
  const id = (m.state?.variables as { id?: unknown } | undefined)?.id;
  return typeof id === 'string' ? id : undefined;
};
const queuedAtOf = (m: StoredMutation) => String((m.state?.variables as { queuedAt?: unknown } | undefined)?.queuedAt ?? '');

/**
 * Writing the waiting edits when another copy of the app shares this storage (two tabs of the web app): what is stored is
 * this copy's waiting edits plus the stored ones it has never had (another tab's), by edit id, oldest first. An edit this
 * copy has had and no longer holds is done here (sent, refused or dropped) and is not written back.
 */
function mergingEdits(known: Set<string>): (client: PersistedClient) => Promise<string> {
  return async (client) => {
    const mine = client.clientState.mutations;
    for (const m of mine) {
      const id = editIdOf(m);
      if (id) known.add(id);
    }
    let others: StoredMutation[] = [];
    try {
      const raw = await AsyncStorage.getItem(EDITS_KEY);
      const stored = raw ? (JSON.parse(raw) as PersistedClient) : null;
      if (stored?.buster === client.buster) others = (stored.clientState?.mutations ?? []).filter((m) => { const id = editIdOf(m); return !!id && !known.has(id); });
    } catch {
      // Unreadable: this copy's own edits are written.
    }
    const mutations = [...others, ...mine].sort((a, b) => queuedAtOf(a).localeCompare(queuedAtOf(b)));
    return JSON.stringify({ ...client, clientState: { ...client.clientState, mutations } });
  };
}

/**
 * Read one stored copy back into the client, only if it is `uid`'s (buster) and not too old — and only if the account
 * is still open once it has been read (a sign-out during the read must not put it back in memory). Another copy is
 * removed unread. Answers how many of THIS account's waiting edits were thrown away (an old shape, too old).
 */
async function restoreInto(client: QueryClient, persister: Persister, buster: string, maxAge: number, uid: string, alive: { v: boolean }, known?: Set<string>): Promise<number> {
  let stored: PersistedClient | undefined;
  try {
    stored = await persister.restoreClient();
  } catch {
    await Promise.resolve(persister.removeClient()).catch(() => {});
    return 0;
  }
  if (!stored || !alive.v) return 0;
  const expired = !stored.timestamp || Date.now() - stored.timestamp > maxAge;
  if (stored.buster !== buster || expired) {
    const own = typeof stored.buster === 'string' && stored.buster.endsWith(`:${uid}`);
    const lost = own ? (stored.clientState?.mutations?.length ?? 0) : 0;
    await Promise.resolve(persister.removeClient()).catch(() => {});
    return lost;
  }
  // Every edit read back is this copy's to send (and, once done, not to write back: mergingEdits).
  for (const m of stored.clientState?.mutations ?? []) {
    const id = editIdOf(m);
    if (id) known?.add(id);
  }
  hydrate(client, stored.clientState);
  return 0;
}

/**
 * Start keeping `uid`'s cache on the phone, restoring what was stored for this account (and only this account). Answers,
 * when the restore is done, how many of this account's stored waiting edits had to be thrown away (the store says so).
 * Calling it again for the same account changes nothing.
 */
export function openAccount(uid: string): Promise<number> {
  if (open?.uid === uid) return open.ready;
  if (open) closeMemory();
  const client = appQueryClient();
  // Saves kept from before (edits made offline) are restored below: how they are sent must be known first.
  ensureEditDefaults();
  const alive = { v: true };
  const family = persisterFor(CACHE_KEY, alive);
  const known = new Set<string>();
  const edits = persisterFor(EDITS_KEY, alive, mergingEdits(known));
  const entry: Open = { uid, alive, ready: Promise.resolve(0), restored: false, stops: [] };
  entry.ready = Promise.all([
    restoreInto(client, family, cacheBuster(uid), CACHE_MAX_AGE_MS, uid, alive),
    restoreInto(client, edits, editsBuster(uid), EDITS_MAX_AGE_MS, uid, alive, known),
  ]).then(([a, b]) => {
    if (!alive.v) return 0;
    entry.restored = true;
    entry.stops.push(persistQueryClientSubscribe({
      queryClient: client, persister: family, buster: cacheBuster(uid),
      dehydrateOptions: { shouldDehydrateQuery: (q) => isFamilyKey(q.queryKey, uid) && q.state.status === 'success', shouldDehydrateMutation: () => false },
    }));
    entry.stops.push(persistQueryClientSubscribe({
      queryClient: client, persister: edits, buster: editsBuster(uid),
      dehydrateOptions: {
        shouldDehydrateQuery: () => false,
        // Only this account's edits not done yet (waiting for the phone to be online, or for their family's read), and
        // only edits that may wait (never money or chat). One that was on its way when the app closed is sent again:
        // its rows carry their own ids, so an insert that had landed counts as saved (pushDiff retry).
        // A resolved refusal is a review item, never an automatic retry (sendWaiting only takes pending).
        shouldDehydrateMutation: (m) => (m.state.status === 'pending' || (m.state.status === 'success' && !!m.state.data)) && m.options.mutationKey?.[0] === EDIT_KEY && m.options.mutationKey?.[1] === uid && mayKeep(m.state.variables),
      },
    }));
    return a + b;
  }, () => 0);
  open = entry;
  return entry.ready;
}

/** Stop persisting and empty the cache in memory (queries and waiting saves). */
function closeMemory() {
  const was = open;
  open = null;
  if (was) {
    was.alive.v = false;
    was.stops.forEach((stop) => stop());
  }
  const client = appQueryClient();
  client.getMutationCache().clear();
  client.getQueryCache().clear();
}

/** The account a stored copy belongs to (the end of its buster), read from the start of what is stored. */
async function storedFor(key: string): Promise<string | null> {
  const raw = await Promise.resolve(AsyncStorage.getItem(key)).catch(() => null);
  const buster = raw ? /^\{"buster":"([^"]*)"/.exec(raw)?.[1] : undefined;
  return buster ? buster.slice(buster.lastIndexOf(':') + 1) : null;
}

/**
 * The account left this phone: its family and its waiting saves go, from memory and from storage. Edits still waiting
 * to be sent are dropped with them (they were never on the server). `keepFor`: the account signing in next — what is
 * stored for that same account stays on the phone (it is theirs; it is restored when their cache opens).
 */
export async function closeAccount(keepFor?: string): Promise<void> {
  closeMemory();
  await Promise.all([CACHE_KEY, EDITS_KEY].map(async (key) => {
    if (keepFor && (await storedFor(key)) === keepFor) return;
    await Promise.resolve(AsyncStorage.removeItem(key)).catch(() => {});
  }));
}

/** While `uid`'s stored copy is being restored: the restore (null once it is done, or for another account). */
export function restoringAccount(uid: string): Promise<unknown> | null {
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
  forgetRefusals(uid, fid);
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

// Refused edits carry a copy of the author's change. Drop them with the family's cache.
function forgetRefusals(uid: string, keep?: string) {
  const cache = appQueryClient().getMutationCache();
  for (const m of cache.findAll({ mutationKey: [EDIT_KEY, uid], status: 'success' })) {
    if (m.state.data && (m.state.variables as { familyId?: string })?.familyId !== keep) cache.remove(m);
  }
}

/** The account is on no family now (no family, waiting for approval, a practice): nothing of a family is kept. */
export function forgetFamilies(uid: string): void {
  forgetRefusals(uid);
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
    // Cached goals from an older build have not gone through the current row reader.
    state[k] = k === 'goals' ? v.map((g) => ({ ...g, steps: readableSteps(g.steps) })) : v;
  }
  return state as unknown as FamilyState;
}
