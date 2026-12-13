import { dayKey } from '@/lib/dates';
import type { Appointment, CheckIn, DoseLog, Goal, MeetingLog, Medication, Win } from '@/types';
import { opt, ts, type Feature, type Spec } from '@/data/features/spec';

/*
 * Daily life (7.0 data layer, first slices): wins, meetings, medications and their doses, appointments, check-ins and
 * goals. Each is one table (two for medications) that no other feature writes, so an edit of only these may wait on the
 * phone while it is offline (writeQueue.ts). Specs moved here unchanged from src/store/sync.ts.
 */

export const meetings: Spec<MeetingLog> = {
  table: 'meeting_logs',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, member_id: x.memberId, type: x.type, name: x.name, date: x.date, verification: x.verification, takeaway: x.takeaway ?? null }),
  fromRow: (r) => ({ id: r.id, memberId: r.member_id, type: r.type, name: r.name, date: r.date, verification: r.verification, takeaway: opt(r.takeaway) }),
};
export const appointments: Spec<Appointment> = {
  table: 'appointments',
  // A delayed check-in or removal must not undo a check-in made elsewhere while this phone was offline.
  updateMatch: (old) => ({ status: old.status }),
  deleteMatch: (old) => ({ id: old.id, status: old.status }),
  // A delete the server's policy refuses changes no rows and answers no error: read back, so it isn't taken for done.
  deleteReadBack: () => true,
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, member_id: x.memberId, kind: x.kind, title: x.title, provider: x.provider, at: x.at, status: x.status, ...(x.replacesId ? { replaces_id: x.replacesId } : {}), note: x.note ?? null }),
  fromRow: (r) => ({ id: r.id, memberId: r.member_id, kind: r.kind, title: r.title, provider: r.provider, at: ts(r.at)!, status: r.status, ...(r.replaces_id ? { replacesId: r.replaces_id } : {}), note: opt(r.note) }),
};
export const medications: Spec<Medication> = {
  table: 'medications',
  key: (x) => x.id,
  // Not read back (whoever looks after a member may update a private medication only its owner reads, see READ_BACK in
  // sync.ts), so a stale update can't be told apart: offline, only new and deleted medications wait.
  queueUpdates: false,
  toRow: (x, f) => ({ id: x.id, family_id: f, member_id: x.memberId, name: x.name, dose: x.dose, purpose: x.purpose, times: x.times, refill_date: x.refillDate ?? null, share_with_family: x.shareWithFamily }),
  fromRow: (r) => ({ id: r.id, memberId: r.member_id, name: r.name, dose: r.dose, purpose: r.purpose, times: r.times ?? [], refillDate: opt(r.refill_date), shareWithFamily: r.share_with_family, startDay: r.created_at ? dayKey(new Date(r.created_at)) : undefined, startedAt: ts(r.created_at) }),
};
export const doseLogs: Spec<DoseLog> = {
  table: 'dose_logs',
  key: (x) => `${x.medId}|${x.day}|${x.time}`,
  toRow: (x, f) => ({ family_id: f, med_id: x.medId, day: x.day, time: x.time, taken_at: x.takenAt }),
  fromRow: (r) => ({ medId: r.med_id, day: r.day, time: r.time, takenAt: ts(r.taken_at)! }),
  insertOnly: true,
  sameRowSaved: true,
  deleteMatch: (x) => ({ med_id: x.medId, day: x.day, time: x.time }),
};
// Older databases allowed arbitrary JSON here. Keep readable steps and leave the source row untouched.
export function readableSteps(steps: unknown): Goal['steps'] {
  return Array.isArray(steps) ? steps.filter((s) => typeof s?.text === 'string' && typeof s.done === 'boolean') : [];
}

export const goals: Spec<Goal> = {
  table: 'goals',
  key: (x) => x.id,
  // steps is the whole list (anyone in the family ticks them): an update also matches the list it was edited from, so
  // one from an older copy (someone ticked a step meanwhile, or an edit kept offline) changes no row and, goals being
  // read back, is undone and read again instead of writing their tick away. jsonb compares by value.
  updateMatch: (old) => ({ steps: JSON.stringify(old.steps) }),
  toRow: (x, f) => ({ id: x.id, family_id: f, owner_id: x.ownerId === 'family' ? null : x.ownerId, title: x.title, why: x.why, steps: x.steps, due_day: x.dueDay ?? null }),
  fromRow: (r) => ({ id: r.id, ownerId: r.owner_id ?? 'family', title: r.title, why: r.why, steps: readableSteps(r.steps), dueDay: opt(r.due_day) }),
};
export const wins: Spec<Win> = {
  table: 'wins',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, member_id: x.memberId, text: x.text, cheers: x.cheers, at: x.at }),
  fromRow: (r) => ({ id: r.id, memberId: r.member_id, text: r.text, cheers: r.cheers ?? [], at: ts(r.at)! }),
};
export const checkIns: Spec<CheckIn> = {
  table: 'check_ins',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, member_id: x.memberId, day: x.day, mood: x.mood, stress: x.stress, craving: x.craving ?? null, self_care: x.selfCare, note: x.note ?? null }),
  fromRow: (r) => ({ id: r.id, memberId: r.member_id, day: r.day, mood: r.mood, stress: r.stress, craving: opt(r.craving), selfCare: r.self_care ?? [], note: opt(r.note) }),
};

export const DAILY_FEATURES: Feature[] = [
  { name: 'wins', specs: { wins }, queueOffline: true },
  { name: 'meetings', specs: { meetings }, queueOffline: true },
  { name: 'medications', specs: { medications, doseLogs }, queueOffline: true },
  { name: 'appointments', specs: { appointments }, queueOffline: true },
  { name: 'checkIns', specs: { checkIns }, queueOffline: true },
  { name: 'goals', specs: { goals }, queueOffline: true },
];
