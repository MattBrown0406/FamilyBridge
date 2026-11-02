import { serverNowMs } from '@/lib/serverClock';

type LinkState = { status: string; expiresAt?: string | null };

/** Connected now: not disconnected, and an SOS session's 24 hours haven't run out. */
export const adminLinkLive = (l: LinkState, now = serverNowMs()) => l.status === 'active' && (!l.expiresAt || new Date(l.expiresAt).getTime() > now);

/** An SOS session that ran out on its own: the row stays active until it's cleaned up. */
export const adminLinkExpired = (l: LinkState, now = serverNowMs()) => l.status === 'active' && !adminLinkLive(l, now);

/** The admin lists stop at this many rows (the admin function's limit). */
export const ADMIN_LIST_MAX = 200;

/**
 * Whether an admin list stops short of everything: the server says so, or it's full and the Overview's count is higher.
 * A full list of search results (nothing to compare with) counts too.
 */
export function adminListCapped(list: { length: number; capped?: boolean }, total: number | null | undefined, searching: boolean): boolean {
  if (list.capped) return true;
  if (list.length < ADMIN_LIST_MAX) return false;
  return searching || (typeof total === 'number' && total > list.length);
}
