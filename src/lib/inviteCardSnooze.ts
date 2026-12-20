/**
 * When the "invite your family" card on Today comes back after "Not now". FamilyBridge works when two or more of a
 * family use it, and one "Not now" on a hard first day shouldn't put the invitation away for good: it returns after
 * 3 days, then after 14, and after a third "Not now" it stays away (the "Invite your family" to-do remains). It only
 * ever shows while this person is still the only one with an account.
 */
export type InviteCardMark = { id: string; at: number; n: number };

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long the card stays away after the first and the second "Not now". */
export const INVITE_CARD_SNOOZE_DAYS = [3, 14] as const;

/** Reads what was stored: the newer JSON mark, or the older bare family id (one "Not now", time unknown). */
export function readInviteCardMark(raw: string | null | undefined): InviteCardMark | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<InviteCardMark> | null;
    if (v && typeof v === 'object' && typeof v.id === 'string' && typeof v.at === 'number' && typeof v.n === 'number') {
      return { id: v.id, at: v.at, n: Math.max(1, Math.floor(v.n)) };
    }
  } catch {
    /* not JSON: the older format below */
  }
  // Before this change the family's id alone was stored, and the card never came back. Read as one "Not now" long
  // ago, so a family still on their own is offered the invitation once more.
  return { id: raw, at: 0, n: 1 };
}

/** Whether the card is put away right now for this family. */
export function inviteCardHidden(mark: InviteCardMark | null, familyId: string | null | undefined, now: number): boolean {
  if (!familyId || !mark || mark.id !== familyId) return false;
  const days = INVITE_CARD_SNOOZE_DAYS[mark.n - 1];
  if (days === undefined) return true; // a third "Not now": it stays away
  // A clock set back never hides it for longer than the snooze.
  return now >= mark.at && now - mark.at < days * DAY_MS;
}

/** The mark to store after another "Not now". */
export function nextInviteCardMark(mark: InviteCardMark | null, familyId: string, now: number): InviteCardMark {
  return { id: familyId, at: now, n: mark && mark.id === familyId ? mark.n + 1 : 1 };
}
