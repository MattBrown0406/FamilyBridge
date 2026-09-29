import { addDays, dayKey, isThisMonth, isThisWeek } from '@/lib/dates';
import type { FamilyState, Member } from '@/types';

export const familyMembers = (s: FamilyState): Member[] => s.members.filter((m) => m.role !== 'professional');
export const recoveryMember = (s: FamilyState): Member | undefined => s.members.find((m) => m.role === 'recovery');

export function meetingsThisWeek(s: FamilyState, memberId: string, now = new Date()): number {
  return s.meetings.filter((m) => m.memberId === memberId && isThisWeek(m.date, now)).length;
}

export function moneyThisMonth(s: FamilyState, now = new Date()): number {
  return s.financeRequests
    .filter((r) => r.status === 'approved' && isThisMonth(r.decidedAt ?? r.createdAt, now))
    .reduce((sum, r) => sum + r.amount, 0);
}

/** Doses taken / doses expected over the last `days` full days (today excluded so it isn't penalized before bedtime). */
export function medAdherence(s: FamilyState, memberId: string, days = 7, now = new Date()): number | null {
  const meds = s.medications.filter((m) => m.memberId === memberId);
  if (!meds.length) return null;
  let expected = 0;
  let taken = 0;
  for (let i = 1; i <= days; i++) {
    const day = dayKey(addDays(now, -i));
    for (const med of meds) {
      if (med.startDay && day < med.startDay) continue; // not taking it yet
      for (const time of med.times) {
        expected++;
        if (s.doseLogs.some((l) => l.medId === med.id && l.day === day && l.time === time)) taken++;
      }
    }
  }
  return expected ? taken / expected : null;
}

export function apptAttendance(s: FamilyState, memberId?: string, days = 30, now = new Date()): number | null {
  const since = addDays(now, -days).getTime();
  const past = s.appointments.filter(
    (a) => (!memberId || a.memberId === memberId) && new Date(a.at).getTime() >= since && (a.status === 'attended' || a.status === 'missed'),
  );
  if (!past.length) return null;
  return past.filter((a) => a.status === 'attended').length / past.length;
}

export function boundaryAlignment(s: FamilyState): number | null {
  const people = familyMembers(s);
  if (!s.boundaries.length || !people.length) return null;
  let agree = 0;
  for (const b of s.boundaries) for (const p of people) if (b.agreements[p.id] === 'agree') agree++;
  return agree / (s.boundaries.length * people.length);
}

export function meetingGoalProgress(s: FamilyState, now = new Date()): number | null {
  const goals = Object.entries(s.meetingGoals).filter(([, g]) => g > 0);
  if (!goals.length) return null;
  const total = goals.reduce((sum, [id, g]) => sum + Math.min(1, meetingsThisWeek(s, id, now) / g), 0);
  return total / goals.length;
}

export interface UnityBreakdown {
  score: number;
  parts: { key: string; label: string; value: number | null }[];
}

/** One 0–100 number the family can rally around. Missing data is left out rather than counted as zero. */
export function unityScore(s: FamilyState, now = new Date()): UnityBreakdown {
  const r = recoveryMember(s);
  const parts = [
    { key: 'meetings', label: 'Meeting goals', value: meetingGoalProgress(s, now) },
    { key: 'appts', label: 'Appointments kept', value: apptAttendance(s, undefined, 30, now) },
    { key: 'meds', label: 'Medication on track', value: r ? medAdherence(s, r.id, 7, now) : null },
    { key: 'align', label: 'On the same page', value: boundaryAlignment(s) },
  ];
  const known = parts.filter((p) => p.value !== null) as { value: number }[];
  const score = known.length ? Math.round((known.reduce((a, p) => a + p.value, 0) / known.length) * 100) : 0;
  return { score, parts };
}

export function pct(n: number | null): string {
  return n === null ? '—' : `${Math.round(n * 100)}%`;
}

export const APPROVER_ROLES = ['parent', 'spouse', 'grandparent'] as const;
export const isApprover = (m: Member) => (APPROVER_ROLES as readonly string[]).includes(m.role);
/** Parents/partners manage the family; with no parent/partner account, others stand in — never the person in recovery (matches is_family_approver). */
export const canManageFamily = (me: Member, members: Member[], demo = false) =>
  isApprover(me) || (me.role !== 'recovery' && !members.some((m) => isApprover(m) && (!!m.userId || demo)));

export { milestone } from './milestone';

/** Meds whose owner has opted in to sharing are visible to family; your own are always visible. */
export function visibleMeds(s: FamilyState, viewerId: string) {
  return s.medications.filter((m) => m.memberId === viewerId || m.shareWithFamily);
}
