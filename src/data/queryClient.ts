import { QueryClient, type QueryKey } from '@tanstack/react-query';

/**
 * The app's one TanStack Query client (7.0 data layer, docs/7.0/DATA_LAYER.md).
 *
 * The family's data is read by the family store (src/store/FamilyStore.tsx) and kept here per feature, per account and
 * per family, so it can be persisted on the phone (src/data/familyCache.ts) and read by feature hooks
 * (src/data/familyQuery.ts). Edits made while the phone is offline wait here as paused mutations, in order, and are
 * sent when it is back online (src/data/writeQueue.ts).
 *
 * Defaults: nothing is refetched on its own (the family's live channel says when something changed, and the store reads
 * it then), nothing is retried behind the store's back (a failed read or save has its own rules there), and a save
 * waits while the phone is offline (networkMode 'online': paused, not failed).
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: Infinity,
        // Kept for a day in memory once unused (a screen closed); the store's reads replace it.
        gcTime: 24 * 60 * 60e3,
        retry: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        networkMode: 'offlineFirst',
      },
      mutations: { retry: false, networkMode: 'online' },
    },
  });
}

let client: QueryClient | null = null;
/** The app's client (made on first use). */
export function appQueryClient(): QueryClient {
  return (client ??= createQueryClient());
}

/**
 * Query keys. Everything about a family starts with ['family', account, family]: clearing an account or a family is one
 * prefix, and a key can never be read for another account than the one it was written for.
 */
export const familyKeys = {
  all: ['family'] as const,
  account: (uid: string) => ['family', uid] as const,
  family: (uid: string, familyId: string) => ['family', uid, familyId] as const,
  feature: (uid: string, familyId: string, feature: string) => ['family', uid, familyId, feature] as const,
};

/** Whether a key is one of the family keys of `uid` (and of `familyId`, when given). */
export function isFamilyKey(key: QueryKey, uid: string, familyId?: string): boolean {
  return key[0] === 'family' && key[1] === uid && (familyId === undefined || key[2] === familyId);
}
