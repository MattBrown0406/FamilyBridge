/**
 * What the family store uses of the 7.0 data layer, in one place (docs/7.0/DATA_LAYER.md): the account's cache on the
 * phone (familyCache.ts), the online manager (online.ts) and the edits that wait while offline (writeQueue.ts).
 */
export { cachedFamilyNow, closeAccount, forgetFamilies, openAccount, remember, restoringAccount } from '@/data/familyCache';
export { featureForTable, featureNamed } from '@/data/features';
export { isOnline, markReachable, onReconnect } from '@/data/online';
import { featureOn } from '@/lib/featureSwitches';
/**
 * Whether new edits may be kept on the phone while offline (the offline_queue switch, on by default). Off: writes behave
 * as before 7.0 (a failed save is undone with its error); edits already waiting are still sent.
 */
export const queueAllowed = (): boolean => featureOn('offline_queue');
export { compactEdit, editId, mayWait, onEditsChange, queueEdit, SendLater, sendWaiting, setEditSender, touchesKeptLists, waitingEdits, type QueuedEdit } from '@/data/writeQueue';

/**
 * A failure that is the connection's (none, dropped, timed out on the way), not the server's answer. Transport words
 * only: a server that answered "canceling statement due to statement timeout" did answer (that is a refusal, not a
 * reason to send again). Our own request timeouts and read deadlines say "Network request failed" (src/lib/supabase.ts).
 */
export const isNetworkFailure = (message: string | null | undefined): boolean =>
  /failed to fetch|fetch failed|network request failed|networkerror|network connection was lost|could not connect to the server|internet connection appears to be offline|the request timed out|load failed/i.test(message ?? '');
