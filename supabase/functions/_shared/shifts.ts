// Pattern shifts: what has changed in a family's last two weeks compared with the four weeks before. Plain arithmetic
// on what the family already logs (no AI): the app shows it to the helpers, and the daily pattern-shifts function uses
// the same rules to decide whether to tell them. No imports, so it loads in the app, in tests and in an edge function.

/** Everything is counted by calendar day (YYYY-MM-DD), so the caller's time zone is the only one involved. */
export interface ShiftInput {
  today: string;
  /** The person (or people) in recovery, and the family's helpers. */
  recoveryIds: string[];
  helperIds: string[];
  meetings: { memberId: string; day: string }[];
  checkIns: { memberId: string; day: string; mood: number; stress: number; craving?: number | null }[];
  appointments: { memberId: string; day: string; status: string }[];
  /** Medications the family can see (shared ones only), with how many doses a day each has. */
  meds: { id: string; memberId: string; times: number; startDay?: string | null }[];
  doses: { medId: string; day: string }[];
  boundaryLogs: { day: string; held: boolean }[];
  money: { memberId: string; day: string }[];
  /** One entry per thing a helper did in the app (a message, a check-in, a meeting logged). */
  activity: { memberId: string; day: string }[];
  /**
   * For a caller that passes only the last six weeks of rows (the daily check): which kinds of record also have rows
   * from before that. The rules then know that kind is not new, exactly as they would from the older rows themselves
   * (the app passes everything, and needs none of these).
   */
  older?: Partial<Record<'meetings' | 'checkIns' | 'appointments' | 'money' | 'activity', boolean>>;
}

export type ShiftKey =
  | 'meetingsDown' | 'meetingsUp' | 'checkInsStopped'
  | 'moodDown' | 'moodUp' | 'stressUp' | 'stressDown' | 'cravingUp' | 'cravingDown'
  | 'dosesDown' | 'dosesUp' | 'missedAppointments'
  | 'boundariesSlipping' | 'boundariesHolding' | 'moneyUp' | 'familyQuiet';
export type ShiftTone = 'concern' | 'better';
export type ShiftSize = 'minor' | 'moderate' | 'notable';

export interface Shift {
  key: ShiftKey;
  tone: ShiftTone;
  size: ShiftSize;
  /** The usual two weeks before, and the last two weeks (a count, an average or a percentage, by key). */
  from: number;
  to: number;
}

/** 'unknown': not enough history yet to compare with. */
export type Trajectory = 'improving' | 'steady' | 'softening' | 'slipping' | 'unknown';
export interface ShiftReport {
  shifts: Shift[];
  trajectory: Trajectory;
  /** Something was logged four weeks ago or more: there are at least two earlier weeks to compare with. */
  enough: boolean;
}

/** The last two weeks, and the four weeks before them. */
export const RECENT_DAYS = 14;
export const BASE_DAYS = 28;
/** A kind of record is compared only once it reaches back at least this many days before the last two weeks. */
export const MIN_BASE_DAYS = 14;

/** A family member, as far as the shift rules need to know them. */
export interface ShiftMember {
  id: string;
  role: string;
  name?: string | null;
  /** Removed from the family, or left it. */
  left: boolean;
  /** Asked to join and not approved yet. */
  pending?: boolean;
}

const nameKey = (m: ShiftMember) => String(m.name ?? '').trim().toLowerCase();

/**
 * Whose records count as the person in recovery's: everyone in recovery who is in the family now, plus an earlier row
 * of the same person (removed and since rejoined), told by the same name. Someone in recovery who was removed and is
 * no longer in the family counts for nothing: the family is not told about a person who has gone. The app and the
 * daily check both ask this, so they count the same people.
 */
export function shiftRecoveryIds(members: ShiftMember[]): string[] {
  const recovery = members.filter((m) => m.role === 'recovery' && !m.pending);
  const names = new Set(recovery.filter((m) => !m.left).map(nameKey).filter(Boolean));
  return recovery.filter((m) => !m.left || names.has(nameKey(m))).map((m) => m.id);
}

const dayNumber = (day: string): number => {
  const [y, m, d] = String(day).slice(0, 10).split('-').map(Number);
  return Math.round(Date.UTC(y, (m || 1) - 1, d || 1) / 864e5);
};
const round1 = (n: number) => Math.round(n * 10) / 10;
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

export function computeShifts(input: ShiftInput): ShiftReport {
  const T = dayNumber(input.today);
  if (!Number.isFinite(T)) return { shifts: [], trajectory: 'unknown', enough: false };
  const age = (day: string) => T - dayNumber(day);
  const recent = (day: string) => { const a = age(day); return a >= 0 && a < RECENT_DAYS; };
  const base = (day: string) => { const a = age(day); return a >= RECENT_DAYS && a < RECENT_DAYS + BASE_DAYS; };
  const theirs = new Set(input.recoveryIds);
  const helpers = new Set(input.helperIds);

  /**
   * How many of the days before the last two weeks this kind of record reaches back over (0 to 28). A family that
   * began three weeks ago has one earlier week, not four: its counts are set against that week, not spread over four.
   */
  const reach = (rows: { day: string }[], older = false): number => {
    if (older) return BASE_DAYS;
    let oldest = -1;
    for (const x of rows) {
      const a = age(x.day);
      if (a > oldest) oldest = a;
    }
    return Math.max(0, Math.min(BASE_DAYS, oldest - RECENT_DAYS + 1));
  };
  // At least two earlier weeks of something, or there is nothing fair to compare the last two weeks with.
  const everything = [...input.meetings, ...input.checkIns, ...input.appointments, ...input.doses, ...input.boundaryLogs, ...input.money, ...input.activity];
  const enough = reach(everything, Object.values(input.older ?? {}).some(Boolean)) >= MIN_BASE_DAYS;
  if (!enough) return { shifts: [], trajectory: 'unknown', enough: false };

  const shifts: Shift[] = [];
  const add = (key: ShiftKey, tone: ShiftTone, size: ShiftSize, from: number, to: number) => shifts.push({ key, tone, size, from: round1(from), to: round1(to) });
  /**
   * How many in the last two weeks (r), and in a usual two weeks before (b): the earlier count, scaled to two weeks
   * over the days `history` really covers. `known` is false while that kind of record is too new to compare.
   */
  const counts = <X extends { day: string }>(rows: X[], history: { day: string }[] = rows, older = false) => {
    const days = reach(history, older);
    const known = days >= MIN_BASE_DAYS;
    // `settled`: all four earlier weeks are there. A drop is only called against those: a family's first fortnight
    // of anything is busier than what follows, and that is settling in, not slipping.
    return { r: rows.filter((x) => recent(x.day)).length, b: known ? (rows.filter((x) => base(x.day)).length * RECENT_DAYS) / days : 0, known, settled: days >= BASE_DAYS };
  };

  // Meetings the person in recovery went to.
  const meet = counts(input.meetings.filter((m) => theirs.has(m.memberId)), undefined, input.older?.meetings);
  if (!meet.known) { /* their meetings haven't been logged for long enough */ }
  // Down by two or more, not one: on the morning of a weekly meeting the last two weeks hold one meeting and a usual
  // two weeks hold two, and that is someone on their way to this week's meeting, not someone going less.
  else if (meet.settled && meet.b >= 2 && meet.r <= meet.b * 0.5 && meet.b - meet.r >= 2) add('meetingsDown', 'concern', meet.r === 0 && meet.b >= 3 ? 'notable' : 'moderate', meet.b, meet.r);
  else if (meet.r >= 2 && meet.r >= meet.b * 1.5 && meet.r - meet.b >= 2) add('meetingsUp', 'better', 'moderate', meet.b, meet.r);

  // Their daily check-ins: whether they still do them, and what they say.
  const own = input.checkIns.filter((c) => theirs.has(c.memberId));
  const days = counts([...new Map(own.map((c) => [`${c.memberId}|${c.day}`, c])).values()], undefined, input.older?.checkIns);
  if (days.settled && days.b >= 4 && days.r <= 1) add('checkInsStopped', 'concern', days.r === 0 && days.b >= 6 ? 'notable' : 'moderate', days.b, days.r);
  const compare = (pick: (c: ShiftInput['checkIns'][number]) => number | null | undefined) => {
    const r = own.filter((c) => recent(c.day)).map(pick).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const b = own.filter((c) => base(c.day)).map(pick).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    // Check-ins that only began in the last few weeks are too new to call a change in what they say.
    return days.known && r.length >= 3 && b.length >= 4 ? { from: avg(b), to: avg(r), diff: avg(r) - avg(b) } : null;
  };
  const mood = compare((c) => c.mood); // 1 to 5
  if (mood && mood.diff <= -0.7) add('moodDown', 'concern', mood.diff <= -1.3 ? 'notable' : mood.diff <= -0.9 ? 'moderate' : 'minor', mood.from, mood.to);
  else if (mood && mood.diff >= 0.7) add('moodUp', 'better', mood.diff >= 1.3 ? 'notable' : mood.diff >= 0.9 ? 'moderate' : 'minor', mood.from, mood.to);
  const stress = compare((c) => c.stress); // 0 to 10
  if (stress && stress.diff >= 1.5) add('stressUp', 'concern', stress.diff >= 3 ? 'notable' : stress.diff >= 2 ? 'moderate' : 'minor', stress.from, stress.to);
  else if (stress && stress.diff <= -1.5) add('stressDown', 'better', stress.diff <= -3 ? 'notable' : stress.diff <= -2 ? 'moderate' : 'minor', stress.from, stress.to);
  const craving = compare((c) => c.craving); // 0 to 10
  if (craving && craving.diff >= 1.5) add('cravingUp', 'concern', craving.diff >= 3 ? 'notable' : 'moderate', craving.from, craving.to);
  else if (craving && craving.diff <= -1.5) add('cravingDown', 'better', craving.diff <= -3 ? 'notable' : 'moderate', craving.from, craving.to);

  // Medication the family can see: doses taken out of doses due, each window on its own days.
  const meds = input.meds.filter((m) => theirs.has(m.memberId) && m.times > 0);
  if (meds.length) {
    const rate = (inWindow: (day: string) => boolean, from: number, to: number) => {
      let due = 0;
      let taken = 0;
      for (const m of meds) {
        // Due from the day it started, and not before the first dose anyone logged for it: a medication the family
        // has only just begun logging hasn't gone from "none taken" to "all taken".
        const firstLogged = input.doses.reduce((oldest, d) => (d.medId === m.id ? Math.max(oldest, age(d.day)) : oldest), -1);
        const start = Math.min(m.startDay ? age(m.startDay) : Infinity, firstLogged);
        let dueDays = 0;
        for (let a = from; a < to; a++) if (a <= start) dueDays++;
        const expected = dueDays * m.times;
        due += expected;
        taken += Math.min(expected, input.doses.filter((d) => d.medId === m.id && inWindow(d.day) && age(d.day) <= start).length);
      }
      return { due, taken, pct: due ? (taken / due) * 100 : 0 };
    };
    // Yesterday back, not today: today's doses may simply not be due yet.
    const r = rate((d) => { const a = age(d); return a >= 1 && a <= RECENT_DAYS; }, 1, RECENT_DAYS + 1);
    const b = rate((d) => { const a = age(d); return a > RECENT_DAYS && a <= RECENT_DAYS + BASE_DAYS; }, RECENT_DAYS + 1, RECENT_DAYS + BASE_DAYS + 1);
    // With no dose logged in the four weeks before, the family had not started logging doses yet: nothing to compare.
    if (r.due >= 7 && b.due >= 14 && b.taken > 0) {
      const drop = b.pct - r.pct;
      if (drop >= 20) add('dosesDown', 'concern', drop >= 40 ? 'notable' : 'moderate', b.pct, r.pct);
      else if (drop <= -20) add('dosesUp', 'better', 'moderate', b.pct, r.pct);
    }
  }

  // A rise is a rise only against a stretch when the family was already keeping these records.
  const appts = input.appointments.filter((a) => theirs.has(a.memberId));
  const missed = counts(appts.filter((a) => a.status === 'missed'), appts, input.older?.appointments);
  if (missed.known && missed.r >= 2 && missed.r > missed.b) add('missedAppointments', 'concern', missed.r >= 3 ? 'notable' : 'moderate', missed.b, missed.r);

  // Boundaries the family logged as held, or not.
  const broke = counts(input.boundaryLogs.filter((l) => !l.held), input.boundaryLogs);
  const held = counts(input.boundaryLogs.filter((l) => l.held), input.boundaryLogs);
  if (!broke.known) { /* boundaries haven't been logged for long enough */ }
  else if (broke.r >= 2 && broke.r > broke.b) add('boundariesSlipping', 'concern', broke.r >= 4 ? 'notable' : 'moderate', broke.b, broke.r);
  else if (held.r >= 3 && broke.r === 0 && broke.b >= 0.5) add('boundariesHolding', 'better', 'moderate', broke.b, broke.r);

  const asks = counts(input.money.filter((m) => theirs.has(m.memberId)), input.money, input.older?.money);
  if (asks.known && asks.r >= 3 && asks.r >= asks.b * 2) add('moneyUp', 'concern', asks.r >= 5 ? 'moderate' : 'minor', asks.b, asks.r);

  // The helpers themselves going quiet in the app.
  // Counted in days someone was active, not in messages: one long evening of chat three weeks ago is one day, and
  // must not make steady use since look like silence.
  const helperDays = [...new Set(input.activity.filter((a) => helpers.has(a.memberId)).map((a) => a.day))].map((day) => ({ day }));
  const active = counts(helperDays, undefined, input.older?.activity);
  if (active.settled && active.b >= 5 && active.r <= active.b * 0.3) add('familyQuiet', 'concern', active.r === 0 && active.b >= 8 ? 'notable' : 'moderate', active.b, active.r);

  const weight: Record<ShiftSize, number> = { minor: 1, moderate: 2, notable: 3 };
  const score = shifts.reduce((n, s) => n + (s.tone === 'better' ? weight[s.size] : -weight[s.size]), 0);
  const trajectory: Trajectory = score >= 2 ? 'improving' : score <= -4 ? 'slipping' : score <= -1 ? 'softening' : 'steady';
  // Concerns first, the biggest first; then what is going better.
  shifts.sort((a, b) => (a.tone === b.tone ? weight[b.size] - weight[a.size] : a.tone === 'concern' ? -1 : 1));
  return { shifts, trajectory, enough: true };
}

/** The shifts worth telling the family about on their own: a concern that is more than minor. */
export const alertKeys = (shifts: Shift[]): string[] => shifts.filter((s) => s.tone === 'concern' && s.size !== 'minor').map((s) => s.key).sort();

const DAY = 864e5;
/** The same concerns are mentioned again only after this long. */
const REPEAT_MS = 6.5 * DAY;
/**
 * What to remember having told a family, when telling them now. Everything told in the last week stays remembered:
 * a concern that comes and goes from one day to the next is then not "new" each time it returns.
 */
export function keysToRemember(keys: string[], last: { alertedAt?: number | null; keys?: string[] | null }, nowMs: number): string[] {
  const recent = last.alertedAt && nowMs - last.alertedAt < REPEAT_MS ? last.keys ?? [] : [];
  return [...new Set([...recent, ...keys])].sort();
}
/**
 * Whether to tell the helpers now. The same shifts are mentioned again only after a week; a new one can be mentioned
 * after two days, so a family is never told every morning.
 */
export function shouldAlert(keys: string[], last: { alertedAt?: number | null; keys?: string[] | null }, nowMs: number): boolean {
  if (!keys.length) return false;
  if (!last.alertedAt) return true;
  // Half a day of slack: the daily check runs at the same hour, and "a week ago to the minute" must count as a week.
  const since = nowMs - last.alertedAt;
  if (since >= REPEAT_MS) return true;
  const told = new Set(last.keys ?? []);
  return since >= 1.5 * DAY && keys.some((k) => !told.has(k));
}
