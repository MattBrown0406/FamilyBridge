import type { AftercareReading } from '@/lib/docAi';
import { uid } from '@/lib/id';
import { dayKey } from '@/lib/dayKeys';
import type { Appointment, FamilyState, Goal, Medication } from '@/types';

export type Pick = Record<string, boolean>;
/** Keep extraction keys stable when non-importable contacts precede a real one. */
export function importableContacts(contacts: AftercareReading['contacts']) {
  return contacts.flatMap((contact, i) => {
    const name = contact.name.trim();
    return name && name.toLowerCase() !== 'tbd' ? [{ key: `c${i}`, contact: { ...contact, name } }] : [];
  });
}

/** Only offer a weekly target the Meetings editor can set. Zero means no target. */
export function hasWeeklyTarget(n: number | null): n is number {
  return n !== null && Number.isInteger(n) && n > 0 && n <= 14;
}
export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * A medication's dose times read from a plan: "8:00" and "08:00" both kept as 08:00, anything else left out, each
 * time once, in order. A med whose times can't be read keeps no times and is still added (shown as having no set
 * times): dropping a medication from a discharge plan is worse than asking the person to set its times.
 */
export function medTimes(times: readonly string[] | null | undefined): string[] {
  const out = new Set<string>();
  for (const raw of times ?? []) {
    const time = clockTime(raw);
    if (time) out.add(time);
  }
  return [...out].sort();
}

/** A time of day read from a document: "8:30" or "08:30" as 08:30 (hour up to 23, minute up to 59), else null. */
export function clockTime(raw: unknown): string | null {
  const m = /^(\d{1,2}):([0-5]\d)$/.exec(String(raw ?? '').trim());
  return m && Number(m[1]) <= 23 ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
}

/** AI-extracted dates are untrusted: a real calendar day (YYYY-MM-DD, no rollover like Feb 30) or null. */
export function checkedDay(day: string | null | undefined, time = '12:00'): Date | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const d = new Date(`${day}T${HHMM.test(time) ? time : '12:00'}:00`);
  return Number.isFinite(d.getTime()) && dayKey(d) === day ? d : null;
}

/** An extracted appointment's date and time ("8:30" read as 08:30; 09:00 when no time can be read). Reject rollover
 *  dates as well as Invalid Date. */
export function aftercareDate(a: AftercareReading['appointments'][number]): Date | null {
  return checkedDay(a.date, clockTime(a.time) ?? '09:00');
}

/** A test date read from a lab report: a real day, and not in the future. */
export function labDay(day: string | null | undefined, now = new Date()): string | null {
  return day && checkedDay(day) && day <= dayKey(now) ? day : null;
}

/**
 * Turn the reviewed plan into the family's appointments, meds, goals, relapse plan and contacts.
 * withMeds: false when the medications can't be added for this person (only they can add their own).
 */
export function applyAftercare(s: FamilyState, plan: AftercareReading, pick: Pick, forId: string, labels: { setup: string; setupWhy: string; kind?: (k: Appointment['kind']) => string }, withMeds = true, importIds = new Map<string, string>()): FamilyState {
  // A partial save can lose its response AND the read-back. Reuse each selected item's id across tries,
  // even if selections change. A name/title alone cannot distinguish different schedules or different people.
  // A second scan may list the same items in a different order. Use their saved values,
  // with an occurrence number only to distinguish identical rows within the same plan.
  const counts = new Map<string, number>();
  const rowId = (kind: string, fields: unknown[]) => {
    const key = JSON.stringify([s.familyId, forId, kind, fields]);
    const occurrence = counts.get(key) ?? 0;
    counts.set(key, occurrence + 1);
    const identity = key + ':' + occurrence;
    const id = importIds.get(identity) ?? uid();
    importIds.set(identity, id);
    return id;
  };
  const append = <T extends { id: string }>(rows: T[], additions: T[]) => {
    const existing = new Set(rows.map((r) => r.id));
    const fresh = additions.filter((r) => !existing.has(r.id));
    return fresh.length ? [...rows, ...fresh] : rows;
  };
  const appts: Appointment[] = [];
  const setupSteps: { text: string; done: boolean }[] = [];
  plan.appointments.forEach((a, i) => {
    if (!pick[`a${i}`]) return;
    // No title read from the plan: the type in the adder's language (newer builds show a saved label in the reader's).
    const title = a.title || labels.kind?.(a.kind) || a.kind;
    const d = aftercareDate(a);
    if (d) {
      appts.push({ id: rowId('appointment', [a.kind, title, a.provider, d.toISOString(), a.repeats]), memberId: forId, kind: a.kind, title, provider: a.provider, at: d.toISOString(), status: 'upcoming', note: a.repeats ?? undefined });
    } else setupSteps.push({ text: [title, a.provider, a.repeats].filter(Boolean).join(' · '), done: false });
  });
  const meds: Medication[] = plan.medications.flatMap((m, i) => {
    if (!withMeds || !pick[`m${i}`]) return [];
    const times = medTimes(m.times);
    const id = rowId('medication', [m.name, m.dose, times]);
    return [{ id, memberId: forId, name: m.name, dose: m.dose, purpose: m.purpose, times, shareWithFamily: true, startDay: dayKey(), startedAt: new Date().toISOString() }];
  });
  const goals: Goal[] = plan.goals.flatMap((g, i) => {
    if (!pick[`g${i}`]) return [];
    const id = rowId('goal', [g.title, g.steps]);
    return [{ id, title: g.title, ownerId: forId, why: g.why, steps: g.steps.map((text) => ({ text, done: false })) }];
  });
  if (setupSteps.length) goals.unshift({ id: rowId('setup', setupSteps), title: labels.setup, ownerId: 'family', why: labels.setupWhy, steps: setupSteps });
  const signs = plan.warningSigns.filter((_, i) => pick[`w${i}`]);
  const contacts = importableContacts(plan.contacts).filter(({ key }) => pick[key]).map(({ contact: c }) => ({ id: rowId('contact', [c.name, c.role, c.phone]), name: c.name, role: c.role, phone: c.phone ?? undefined, forMemberId: forId }));
  return {
    ...s,
    appointments: append(s.appointments, appts),
    medications: append(s.medications, meds),
    goals: append(s.goals, goals),
    careTeam: append(s.careTeam, contacts),
    meetingGoals: pick.meet && hasWeeklyTarget(plan.meetingsPerWeek) && s.meetingGoals[forId] !== plan.meetingsPerWeek ? { ...s.meetingGoals, [forId]: plan.meetingsPerWeek } : s.meetingGoals,
    relapsePlan: signs.some((sign) => !s.relapsePlan.warningSigns.includes(sign)) ? { ...s.relapsePlan, warningSigns: [...new Set([...s.relapsePlan.warningSigns, ...signs])], updatedAt: new Date().toISOString() } : s.relapsePlan,
  };
}

/** How many things applyAftercare actually added (undated appointments become one setup goal; blank contacts are skipped). */
export function addedCount(before: FamilyState, after: FamilyState): number {
  const grew = (a: unknown[], b: unknown[]) => Math.max(0, b.length - a.length);
  return grew(before.appointments, after.appointments) + grew(before.medications, after.medications) + grew(before.goals, after.goals)
    + grew(before.careTeam, after.careTeam) + grew(before.relapsePlan.warningSigns, after.relapsePlan.warningSigns)
    + (before.meetingGoals === after.meetingGoals ? 0 : 1);
}
