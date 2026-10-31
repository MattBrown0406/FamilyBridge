import type { AftercareReading } from '@/lib/docAi';
import { uid } from '@/lib/id';
import { dayKey } from '@/lib/dayKeys';
import type { Appointment, FamilyState, Goal, Medication } from '@/types';

export type Pick = Record<string, boolean>;
export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** AI-extracted dates are untrusted: a real calendar day (YYYY-MM-DD, no rollover like Feb 30) or null. */
export function checkedDay(day: string | null | undefined, time = '12:00'): Date | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const d = new Date(`${day}T${HHMM.test(time) ? time : '12:00'}:00`);
  return Number.isFinite(d.getTime()) && dayKey(d) === day ? d : null;
}

/** An extracted appointment's date and time. Reject rollover dates as well as Invalid Date. */
export function aftercareDate(a: AftercareReading['appointments'][number]): Date | null {
  return checkedDay(a.date, a.time && HHMM.test(a.time) ? a.time : '09:00');
}

/** A test date read from a lab report: a real day, and not in the future. */
export function labDay(day: string | null | undefined, now = new Date()): string | null {
  return day && checkedDay(day) && day <= dayKey(now) ? day : null;
}

/**
 * Turn the reviewed plan into the family's appointments, meds, goals, relapse plan and contacts.
 * withMeds: false when the medications can't be added for this person (only they can add their own).
 */
export function applyAftercare(s: FamilyState, plan: AftercareReading, pick: Pick, forId: string, labels: { setup: string; setupWhy: string; kind?: (k: Appointment['kind']) => string }, withMeds = true): FamilyState {
  const appts: Appointment[] = [];
  const setupSteps: { text: string; done: boolean }[] = [];
  plan.appointments.forEach((a, i) => {
    if (!pick[`a${i}`]) return;
    // No title read from the plan: the type in the adder's language (newer builds show a saved label in the reader's).
    const title = a.title || labels.kind?.(a.kind) || a.kind;
    const d = aftercareDate(a);
    if (d) {
      appts.push({ id: uid(), memberId: forId, kind: a.kind, title, provider: a.provider, at: d.toISOString(), status: 'upcoming', note: a.repeats ?? undefined });
    } else setupSteps.push({ text: [title, a.provider, a.repeats].filter(Boolean).join(' · '), done: false });
  });
  const meds: Medication[] = plan.medications
    .filter((_, i) => withMeds && pick[`m${i}`])
    .map((m) => ({ id: uid(), memberId: forId, name: m.name, dose: m.dose, purpose: m.purpose, times: m.times.filter((x) => HHMM.test(x)), shareWithFamily: true, startDay: dayKey() }));
  const goals: Goal[] = plan.goals.filter((_, i) => pick[`g${i}`]).map((g) => ({ id: uid(), title: g.title, ownerId: forId, why: g.why, steps: g.steps.map((text) => ({ text, done: false })) }));
  if (setupSteps.length) goals.unshift({ id: uid(), title: labels.setup, ownerId: 'family', why: labels.setupWhy, steps: setupSteps });
  const signs = plan.warningSigns.filter((_, i) => pick[`w${i}`]);
  const contacts = plan.contacts.filter((c, i) => pick[`c${i}`] && c.name && !/^tbd$/i.test(c.name)).map((c) => ({ id: uid(), name: c.name, role: c.role, phone: c.phone ?? undefined, forMemberId: forId }));
  return {
    ...s,
    appointments: [...s.appointments, ...appts],
    medications: [...s.medications, ...meds],
    goals: [...s.goals, ...goals],
    careTeam: [...s.careTeam, ...contacts],
    meetingGoals: pick.meet && plan.meetingsPerWeek ? { ...s.meetingGoals, [forId]: plan.meetingsPerWeek } : s.meetingGoals,
    relapsePlan: signs.length ? { ...s.relapsePlan, warningSigns: [...new Set([...s.relapsePlan.warningSigns, ...signs])], updatedAt: new Date().toISOString() } : s.relapsePlan,
  };
}

/** How many things applyAftercare actually added (undated appointments become one setup goal; blank contacts are skipped). */
export function addedCount(before: FamilyState, after: FamilyState): number {
  const grew = (a: unknown[], b: unknown[]) => Math.max(0, b.length - a.length);
  return grew(before.appointments, after.appointments) + grew(before.medications, after.medications) + grew(before.goals, after.goals)
    + grew(before.careTeam, after.careTeam) + grew(before.relapsePlan.warningSigns, after.relapsePlan.warningSigns)
    + (before.meetingGoals === after.meetingGoals ? 0 : 1);
}
