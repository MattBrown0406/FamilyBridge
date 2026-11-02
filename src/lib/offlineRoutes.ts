/**
 * Where a signed-in account that couldn't be loaded (mode 'offline') may stay: the offline screen, and Crisis & Safety,
 * which works without a connection (tel: links, the overdose steps). Everything else is sent to /offline.
 */
export function openWhileOffline(segments: string[]): boolean {
  return segments[0] === 'offline' || (segments[0] === 'tools' && segments[1] === 'crisis');
}
