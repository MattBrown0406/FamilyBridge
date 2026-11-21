import { alertKeys, computeShifts, shiftRecoveryIds, type Shift, type ShiftInput, type ShiftReport } from '../../supabase/functions/_shared/shifts';
import { dayKey } from './dayKeys';
import type { FamilyState } from '../types';

export type { Shift, ShiftKey, ShiftReport, ShiftSize, ShiftTone, Trajectory } from '../../supabase/functions/_shared/shifts';
export { alertKeys };

const dayOf = (iso: string) => dayKey(new Date(iso));

/** What the shift rules read, taken from the family as this phone has it (days are this phone's calendar days). */
export function shiftInput(s: FamilyState, now: Date = new Date()): ShiftInput {
  const recoveryIds = shiftRecoveryIds(s.members.map((m) => ({ id: m.id, role: m.role, name: m.name, left: !!m.left, pending: m.status === 'pending' })));
  const theirs = new Set(recoveryIds);
  const helperIds = s.members.filter((m) => !theirs.has(m.id) && m.role !== 'recovery' && m.role !== 'professional' && !m.left && m.status !== 'pending').map((m) => m.id);
  return {
    today: dayKey(now),
    recoveryIds,
    helperIds,
    meetings: s.meetings.map((m) => ({ memberId: m.memberId, day: m.date })),
    checkIns: s.checkIns.map((c) => ({ memberId: c.memberId, day: c.day, mood: c.mood, stress: c.stress, craving: c.craving })),
    appointments: s.appointments.map((a) => ({ memberId: a.memberId, day: dayOf(a.at), status: a.status })),
    // Only what the family shares: a private medication never moves an alert the family sees.
    meds: s.medications.filter((m) => m.shareWithFamily).map((m) => ({ id: m.id, memberId: m.memberId, times: m.times.length, startDay: m.startDay })),
    doses: s.doseLogs.map((d) => ({ medId: d.medId, day: d.day })),
    boundaryLogs: s.boundaries.flatMap((b) => b.log.map((l) => ({ day: l.day, held: l.held }))),
    money: s.financeRequests.map((r) => ({ memberId: r.requesterId, day: dayOf(r.createdAt) })),
    activity: [
      ...s.chat.filter((m) => m.memberId !== 'system' && (m.kind ?? 'message') === 'message').map((m) => ({ memberId: m.memberId, day: dayOf(m.at) })),
      ...s.checkIns.map((c) => ({ memberId: c.memberId, day: c.day })),
      ...s.meetings.map((m) => ({ memberId: m.memberId, day: m.date })),
    ],
  };
}

/** What has shifted for this family lately (helpers only: the screens never show it to the person in recovery). */
export const familyShifts = (s: FamilyState, now: Date = new Date()): ShiftReport => computeShifts(shiftInput(s, now));

/** The shifts that put a card on Today: a concern that is more than minor. */
export const shiftsToRaise = (report: ShiftReport): Shift[] => report.shifts.filter((x) => x.tone === 'concern' && x.size !== 'minor');
