import { isLinkLive, serverNowMs } from '@/store/careMap';
import type { FamilyCare } from '@/types';

/** Never offer Matt's services to a family an ongoing practice is working with: their care team comes first. */
/** Unknown care (the read failed) counts as no: an offer must never reach a family a practice may be working with. */
export function offersAllowed(care: FamilyCare | undefined, now = Date.now()): boolean {
  if (!care) return false;
  return !care.links.some((l) => l.kind !== 'crisis' && isLinkLive(l, now));
}

/** A 24-hour SOS session ended in the last two weeks (and none is open now). */
export function recentSosEnded(care: FamilyCare | undefined, now = Date.now()): boolean {
  const links = (care?.links ?? []).filter((l) => l.kind === 'crisis');
  if (links.some((l) => isLinkLive(l, now))) return false;
  // revokedAt / expiresAt are the server's times: compared with the server's clock, not a phone's that may be off.
  const at = serverNowMs(now);
  return links.some((l) => {
    const end = new Date(l.revokedAt ?? l.expiresAt ?? 0).getTime();
    return end > 0 && end <= at && at - end < 14 * 864e5;
  });
}
