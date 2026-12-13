import { addDays, dayKey, isThisMonth, isThisWeek } from '@/lib/dates';
import type { DoseLog, FamilyState, Medication, Member } from '@/types';
import { activeRecoveryId, currentRecovery, recoveryHistoryIds } from './recoveryRows';

/** The family, without professionals or people who were removed (their history stays, but they're no longer a choice). */
export const familyMembers = (s: FamilyState): Member[] => s.members.filter((m) => m.role !== 'professional' && !m.left);
/** The person in recovery: after a remove-and-rejoin, the current member, not the old removed row (kept for its history). */
export const recoveryMember = (s: FamilyState): Member | undefined => currentRecovery(s.members);
/** The rows whose history is theirs: their own, plus removed recovery rows of the same person (see recoveryRows.ts). */
export const recoveryMemberIds = (s: FamilyState): string[] => recoveryHistoryIds(s.members);
/** The default "for" of a new item: the person in recovery while they're in the family, else `fallback` (usually you). */
export const recoveryDefault = (s: FamilyState, fallback: string): string => activeRecoveryId(s.members) ?? fallback;

/**
 * Someone who can answer for themselves: not removed, and with their own account. In the offline demo nobody has an
 * account, so everyone counts there.
 */
export const canAnswer = (m: Member, members: Member[]) => !m.left && (!!m.userId || !members.some((x) => x.userId));
/** Family members whose agreement and progress count in the family's scores. */
export const answeringMembers = (s: FamilyState): Member[] => familyMembers(s).filter((m) => canAnswer(m, s.members));

export function meetingsThisWeek(s: FamilyState, memberId: string, now = new Date()): number {
  return s.meetings.filter((m) => m.memberId === memberId && m.date <= dayKey(now) && isThisWeek(m.date, now)).length;
}

export function moneyThisMonth(s: FamilyState, now = new Date()): number {
  return s.financeRequests
    .filter((r) => r.status === 'approved' && isThisMonth(r.decidedAt ?? r.createdAt, now))
    .reduce((cents, r) => cents + Math.round(r.amount * 100), 0) / 100;
}

/**
 * Doses taken / doses expected over the last `days` full days (today excluded so it isn't penalized before bedtime).
 * Only shared medications count, so every phone shows the same family score; the owner can include their private ones.
 */
/** Until this hour a dose from last night (18:00 on) can still be ticked off for last night. */
export const LAST_NIGHT_UNTIL_HOUR = 4;
const EVENING = '18:00';
export interface DoseSlot {
  day: string;
  time: string;
  lastNight: boolean;
}
/**
 * The doses to show under Today: today's times, and until 04:00 last night's evening times (18:00 on) that are still
 * open, so a 22:00 dose taken at 00:20 is filed under last night rather than tonight. One taken after midnight stays
 * listed until 04:00, so a mistaken tap can be undone. Adherence and signals read the logs as they always did.
 */
export function doseSlots(med: Medication, logs: DoseLog[], now = new Date()): DoseSlot[] {
  const today = dayKey(now);
  const slots = med.times.map((time) => ({ day: today, time, lastNight: false }));
  if (now.getHours() >= LAST_NIGHT_UNTIL_HOUR) return slots;
  const yesterday = dayKey(addDays(now, -1));
  if (med.startDay && yesterday < med.startDay) return slots;
  const late = med.times.filter((time) => {
    if (time < EVENING) return false;
    const log = logs.find((l) => l.medId === med.id && l.day === yesterday && l.time === time);
    return log ? !!log.takenAt && dayKey(new Date(log.takenAt)) === today : !beforeMedStart(med, yesterday, time);
  });
  return [...late.map((time) => ({ day: yesterday, time, lastNight: true })), ...slots];
}

/**
 * A dose time on a day before the medication was added: not due. A medication added Monday at 21:00 with a morning
 * dose doesn't miss Monday's 08:00. Older data has no startedAt and counts its whole start day, as before.
 */
export function beforeMedStart(med: Pick<Medication, 'startedAt'>, day: string, time: string): boolean {
  if (!med.startedAt) return false;
  const [y, mo, d] = day.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const at = new Date(y, mo - 1, d, h || 0, mi || 0).getTime();
  const started = Date.parse(med.startedAt);
  return Number.isFinite(at) && Number.isFinite(started) && at < started;
}

export function medAdherence(s: FamilyState, memberId: string, days = 7, now = new Date(), includePrivate = false): number | null {
  const meds = s.medications.filter((m) => m.memberId === memberId && (includePrivate || m.shareWithFamily));
  if (!meds.length) return null;
  let expected = 0;
  let taken = 0;
  for (let i = 1; i <= days; i++) {
    const day = dayKey(addDays(now, -i));
    for (const med of meds) {
      if (med.startDay && day < med.startDay) continue; // not taking it yet
      for (const time of med.times) {
        const logged = s.doseLogs.some((l) => l.medId === med.id && l.day === day && l.time === time);
        if (!logged && beforeMedStart(med, day, time)) continue; // added after this time that day
        expected++;
        if (logged) taken++;
      }
    }
  }
  return expected ? taken / expected : null;
}

export function apptAttendance(s: FamilyState, memberId?: string, days = 30, now = new Date()): number | null {
  const since = addDays(now, -days).getTime();
  const past = s.appointments.filter(
    (a) => (!memberId || a.memberId === memberId) && Date.parse(a.at) >= since && Date.parse(a.at) <= now.getTime() && (a.status === 'attended' || a.status === 'missed'),
  );
  if (!past.length) return null;
  return past.filter((a) => a.status === 'attended').length / past.length;
}

export function boundaryAlignment(s: FamilyState): number | null {
  const people = answeringMembers(s);
  if (!s.boundaries.length || !people.length) return null;
  let agree = 0;
  for (const b of s.boundaries) for (const p of people) if (b.agreements[p.id] === 'agree') agree++;
  return agree / (s.boundaries.length * people.length);
}

/** Boundaries every answering member agreed to (members without an account can't answer, so they don't hold it at 0). */
export function agreedBoundaryCount(s: FamilyState): number {
  const people = answeringMembers(s);
  if (!people.length) return 0;
  return s.boundaries.filter((b) => people.every((p) => b.agreements[p.id] === 'agree')).length;
}

export function meetingGoalProgress(s: FamilyState, now = new Date()): number | null {
  const counted = new Set(answeringMembers(s).map((m) => m.id));
  const goals = Object.entries(s.meetingGoals).filter(([id, g]) => g > 0 && counted.has(id));
  if (!goals.length) return null;
  const total = goals.reduce((sum, [id, g]) => sum + Math.min(1, meetingsThisWeek(s, id, now) / g), 0);
  return total / goals.length;
}

export interface UnityBreakdown {
  /** 0–100, or null while no part is known yet (a new family): nothing to score, not a score of 0. */
  score: number | null;
  parts: { key: string; label: string; value: number | null }[];
}

/** One 0–100 number the family can rally around. Missing data is left out rather than counted as zero. */
export function unityScore(s: FamilyState, now = new Date()): UnityBreakdown {
  // Only someone still in the family: a removed row's meds can't be logged any more, so that part is left out, not 0.
  // Their account's row, unless all the medication is still on an entry from before they joined (two rows until merged).
  const active = s.members.filter((m) => m.role === 'recovery' && !m.left).map((m) => m.id);
  const main = activeRecoveryId(s.members);
  // Private medication exists only on the owner's phone. It cannot decide whose shared history counts.
  const sharedOwners = new Set(s.medications.filter((m) => m.shareWithFamily).map((m) => m.memberId));
  const rId = main && sharedOwners.has(main) ? main : active.find((id) => sharedOwners.has(id));
  const parts = [
    { key: 'meetings', label: 'Meeting goals', value: meetingGoalProgress(s, now) },
    { key: 'appts', label: 'Appointments kept', value: apptAttendance(s, undefined, 30, now) },
    { key: 'meds', label: 'Medication on track', value: rId ? medAdherence(s, rId, 7, now) : null },
    { key: 'align', label: 'On the same page', value: boundaryAlignment(s) },
  ];
  const known = parts.filter((p) => p.value !== null) as { value: number }[];
  const score = known.length ? Math.round((known.reduce((a, p) => a + p.value, 0) / known.length) * 100) : null;
  return { score, parts };
}

export function pct(n: number | null): string {
  return n === null ? '—' : `${Math.round(n * 100)}%`;
}

export const APPROVER_ROLES = ['parent', 'spouse', 'grandparent'] as const;
export const isApprover = (m: Member) => (APPROVER_ROLES as readonly string[]).includes(m.role);
/**
 * Parents/partners manage the family. With no parent/partner account, others stand in — the person in recovery only
 * while every account in the family is in recovery, and then the earliest to join (members load in the order they
 * joined). Matches is_family_approver; the demo counts everyone.
 */
export const canManageFamily = (me: Member, members: Member[], demo = false) => {
  const hasAccount = (m: Member) => !m.left && m.status !== 'pending' && (!!m.userId || demo);
  if (isApprover(me)) return true;
  if (members.some((m) => isApprover(m) && hasAccount(m))) return false;
  if (me.role !== 'recovery') return true;
  const accounts = members.filter(hasAccount);
  return accounts.every((m) => m.role === 'recovery') && (accounts[0]?.id ?? me.id) === me.id;
};

/** Who can vote on the family's money requests: its approvers with an account, stand-ins included (the demo counts everyone). */
export const moneyApprovers = (members: Member[], demo = false) => members.filter((m) => !m.left && m.status !== 'pending' && (demo || !!m.userId) && canManageFamily(m, members, demo));

export { milestone } from './milestone';

/**
 * Whose medications the viewer looks after: their own and, in a synced family, those of members without an account of
 * their own (who aren't removed). Matches can_act_for; in the offline demo only your own.
 */
export function managesMedsFor(s: FamilyState, viewerId: string, synced: boolean, memberId: string) {
  if (memberId === viewerId) return true;
  const m = s.members.find((x) => x.id === memberId);
  return synced && !!m && !m.userId && !m.left;
}

/** Meds whose owner has opted in to sharing are visible to family; the ones you look after are always visible. */
export function visibleMeds(s: FamilyState, viewerId: string, synced = false) {
  return s.medications.filter((m) => m.shareWithFamily || managesMedsFor(s, viewerId, synced, m.memberId));
}
