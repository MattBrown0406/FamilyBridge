import type { Appointment, FamilyState, Medication, Member, NaloxoneKit } from '@/types';
import { canManageFamily, managesMedsFor } from './scores';

/**
 * Who Today reminds about things of a member who can't be reminded themselves: one with no account (looked after by
 * the family) or one who left. In the offline demo nobody has an account, so only your own things are yours there.
 */
const noAccount = (s: FamilyState, id: string | undefined, synced: boolean) => {
  const m = s.members.find((x) => x.id === id);
  return synced && !!m && !m.userId && !m.left;
};

/** Doses left today: your own medications and those you look after (as the medications screen and the refill to-do). */
export const remindsDoses = (s: FamilyState, meId: string, synced: boolean, med: Medication) => managesMedsFor(s, meId, synced, med.memberId);

/** An appointment to check in on: your own, or a no-account member's (still in the family) for a parent or partner. */
export const remindsApptCheckIn = (s: FamilyState, me: Member, synced: boolean, demo: boolean, a: Appointment) =>
  a.memberId === me.id || (noAccount(s, a.memberId, synced) && canManageFamily(me, s.members, demo));

/**
 * A naloxone kit to replace: its holder's. When there is no holder (a shared spot, or the holder's row was deleted),
 * or the holder has no account or has left, the creator's if they're a current member with an account (any member
 * in the demo); otherwise (creator left, has no account or was deleted) a parent or partner's, so it always reaches
 * someone.
 */
export function remindsKit(s: FamilyState, me: Member, synced: boolean, demo: boolean, k: NaloxoneKit) {
  if (k.holderId === me.id) return true;
  const find = (id: string | undefined) => (id ? s.members.find((x) => x.id === id) : undefined);
  const reachable = (m: Member | undefined): m is Member => !!m && !m.left && (!!m.userId || !synced);
  if (reachable(find(k.holderId))) return false;
  const creator = find(k.createdBy);
  if (reachable(creator)) return creator.id === me.id;
  return canManageFamily(me, s.members, demo);
}
