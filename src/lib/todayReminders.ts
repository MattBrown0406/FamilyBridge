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
 * A naloxone kit to replace: its holder's; with no holder, its creator's. When the holder has no account or has left
 * (or is gone), the creator's if they're a current member with an account, otherwise a parent or partner's.
 */
export function remindsKit(s: FamilyState, me: Member, synced: boolean, demo: boolean, k: NaloxoneKit) {
  if (!k.holderId) return k.createdBy === me.id;
  if (k.holderId === me.id) return true;
  const holder = s.members.find((x) => x.id === k.holderId);
  const holderReachable = !!holder && !holder.left && (!!holder.userId || !synced);
  if (holderReachable) return false;
  const creator = s.members.find((x) => x.id === k.createdBy);
  if (creator && !creator.left && (!!creator.userId || !synced)) return creator.id === me.id;
  return canManageFamily(me, s.members, demo);
}
