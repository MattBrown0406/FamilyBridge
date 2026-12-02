import NetInfo from '@react-native-community/netinfo';
import { onlineManager } from '@tanstack/react-query';

/**
 * Whether the phone is online, for the data layer (7.0): TanStack Query's online manager, told by NetInfo (iPhone,
 * Android and the web alike). While it says offline, an edit that may wait is kept on the phone as a paused save and is
 * sent, in order, as soon as it says online again (QueryClient resumes paused mutations then).
 *
 * Only "no connection at all" counts as offline (isConnected false). "Connected, internet not reachable yet" (null or
 * false while NetInfo checks) is treated as online: a save then simply tries, as it always did, and a failure is
 * undone and warned about.
 */
export const connectedState = (s: { isConnected: boolean | null } | null | undefined): boolean => s?.isConnected !== false;

type NetInfoLike = {
  addEventListener: (cb: (s: { isConnected: boolean | null }) => void) => () => void;
  configure?: (c: { reachabilityShouldRun: () => boolean }) => void;
};

let wired = false;
/** Point the online manager at NetInfo (once; QueryProvider does it). A test passes its own NetInfo. */
export function wireOnlineManager(netInfo: NetInfoLike = NetInfo): void {
  if (wired) return;
  wired = true;
  // Only isConnected is used: no "internet reachable" checks, which would ping a third-party URL (Google's, by default)
  // from the phone, or the website on the web demo, every so often.
  netInfo.configure?.({ reachabilityShouldRun: () => false });
  onlineManager.setEventListener((setOnline) => netInfo.addEventListener((s) => setOnline(connectedState(s))));
}

/**
 * A request just reached the server: the phone is online, whatever NetInfo last said (it can be wrong, or late). Sets
 * the online manager online, which resumes edits waiting to be sent; NetInfo's next change applies as usual.
 */
export function markReachable(): void {
  if (!onlineManager.isOnline()) onlineManager.setOnline(true);
}

/** The online manager's answer now. */
export const isOnline = (): boolean => onlineManager.isOnline();

/** `cb` each time the phone goes from offline to online. Answers the unsubscribe. */
export function onReconnect(cb: () => void): () => void {
  let was = onlineManager.isOnline();
  return onlineManager.subscribe((online) => {
    if (online && !was) cb();
    was = online;
  });
}
