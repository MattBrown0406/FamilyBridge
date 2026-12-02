/**
 * What the family store uses of the 7.0 data layer, in one place (docs/7.0/DATA_LAYER.md): the account's cache on the
 * phone (familyCache.ts), the online manager (online.ts) and the edits that wait while offline (writeQueue.ts).
 */
export { cachedFamilyNow, closeAccount, forgetFamilies, openAccount, remember, restoringAccount } from '@/data/familyCache';
export { featureForTable, featureNamed } from '@/data/features';
export { isOnline, markReachable, onReconnect } from '@/data/online';
export { compactEdit, editId, mayWait, onEditsChange, queueEdit, SendLater, sendWaiting, setEditSender, touchesKeptLists, waitingEdits, type QueuedEdit } from '@/data/writeQueue';

/** A failure that is the connection's (none, dropped, timed out), not the server's answer. Same words as errors.ts. */
export const isNetworkFailure = (message: string | null | undefined): boolean =>
  /failed to fetch|fetch failed|network request failed|networkerror|network connection was lost|could not connect to the server|timed? ?out|offline|load failed/i.test(message ?? '');
