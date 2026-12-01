import { parseDay } from '@/lib/dates';
import { daysInRecovery } from '@/lib/recoveryDays';
import { serverNowMs } from '@/lib/serverClock';
import { median, replyWaits } from '@/lib/signals';
import { practiceProof, type PracticeProof, type StageChange } from '@/lib/outcomes7';
import type { CareMessage, CareSession, CareTask, ProCase } from '@/types';

/**
 * A practice's monthly outcomes report, built only from what families chose to share with the practice
 * (a family that doesn't share check-ins adds nothing to the check-in numbers).
 */
export interface OutcomesReport {
  month: string; // YYYY-MM
  families: number;
  newFamilies: number;
  sosSessions: number;
  /** Families with any check-in, meeting or message from them this month. */
  engaged: number;
  checkIns: number;
  meetings: number;
  sessions: { attended: number; missed: number; rate: number | null };
  tasks: { done: number; due: number };
  tests: { total: number; negative: number };
  /** Median hours from a family's message to the practice's reply. */
  medianReplyHours: number | null;
  /** Median days since the recovery start date at the end of the month (families in treatment or recovery). */
  medianDaysSober: number | null;
  /** 7.0 outcomes proof: alignment trend, lines held, treatment started (src/lib/outcomes7.ts), ongoing families only. */
  proof: PracticeProof;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** A timestamp's day on this device (the practice's own calendar), as YYYY-MM-DD. */
const localDay = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/** A plain day (YYYY-MM-DD) in `month`. */
const dayIn = (day: string | undefined, month: string) => !!day && day.slice(0, 7) === month;
/** A timestamp in `month`, by the local calendar. */
const inMonth = (iso: string | undefined, month: string) => !!iso && localDay(iso).slice(0, 7) === month;

/** The last day of `month` (YYYY-MM) as YYYY-MM-DD. */
export function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m, 0));
  return d.toISOString().slice(0, 10);
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}

/** When this connection began: a family that reconnected after months counts from then, not their first connection. */
export const linkStartedAt = (link: { connectedAt?: string; createdAt: string }) => link.connectedAt ?? link.createdAt;

/** `today` (YYYY-MM-DD, local) caps the current month, so days sober aren't counted past today. */
export function outcomesReport(
  input: { cases: ProCase[]; sessions: CareSession[]; tasks: CareTask[]; messages: CareMessage[]; stageChanges?: StageChange[] | null },
  month: string,
  today: string = localDay(new Date().toISOString()),
): OutcomesReport {
  const end = monthEnd(month);
  const asOf = today < end ? today : end;
  const connected = input.cases.filter((c) => localDay(linkStartedAt(c.link)) <= end);
  const ongoing = connected.filter((c) => c.link.kind !== 'crisis');
  const ids = new Set(connected.map((c) => c.link.familyId));
  const msgs = input.messages.filter((m) => ids.has(m.familyId) && inMonth(m.at, month));
  const sessions = input.sessions.filter((s) => ids.has(s.familyId) && inMonth(s.at, month));
  const attended = sessions.filter((s) => s.status === 'attended').length;
  const missed = sessions.filter((s) => s.status === 'missed').length;
  const tasks = input.tasks.filter((t) => ids.has(t.familyId));
  // Reply time pairs each family message with the practice's answer across the whole thread, and counts it in the
  // month the family wrote: a question on the 28th answered on the 3rd is that month's wait. One still unanswered
  // counts as waiting until now (or the month's end, for a month that is over).
  const until = Math.min(Date.now(), new Date(`${end}T23:59:59`).getTime());
  const replies = [...ids]
    .map((id) => median(replyWaits(input.messages.filter((m) => m.familyId === id), until).filter((w) => inMonth(w.askedAt, month)).map((w) => w.hours)))
    .filter((x): x is number => x !== null);

  let engaged = 0;
  let checkIns = 0;
  let meetings = 0;
  let testsTotal = 0;
  let negative = 0;
  const sober: number[] = [];
  for (const c of connected) {
    const f = c.family;
    const ci = f.checkIns.filter((x) => dayIn(x.day, month)).length;
    const mt = f.meetings.filter((x) => dayIn(x.date, month)).length;
    const fromFamily = msgs.some((m) => m.familyId === c.link.familyId && !m.senderStaffId);
    // Engaged counts ongoing families, out of the `families` total (an SOS session isn't one).
    if (c.link.kind !== 'crisis' && (ci || mt || fromFamily)) engaged++;
    checkIns += ci;
    meetings += mt;
    const tests = f.drugTests.filter((x) => dayIn(x.day, month) && x.result !== 'pending');
    testsTotal += tests.length;
    negative += tests.filter((x) => x.result === 'negative').length;
    // Days sober count the same way the family's case card does: from the start day the family saved, whatever its
    // stage (families from before stage-first onboarding read "still using" but keep their saved day). A family with no
    // saved day (still using, or a start day that is only the load-day default) adds nothing.
    const days = c.link.kind !== 'crisis' ? daysInRecovery(f, parseDay(asOf)) : null;
    if (days !== null && days >= 0) sober.push(days);
  }

  return {
    month,
    families: ongoing.length,
    newFamilies: ongoing.filter((c) => inMonth(linkStartedAt(c.link), month)).length,
    sosSessions: connected.filter((c) => c.link.kind === 'crisis' && inMonth(linkStartedAt(c.link), month)).length,
    engaged,
    checkIns,
    meetings,
    sessions: { attended, missed, rate: attended + missed ? attended / (attended + missed) : null },
    tasks: { done: tasks.filter((t) => inMonth(t.doneAt, month)).length, due: tasks.filter((t) => dayIn(t.dueDay, month)).length },
    tests: { total: testsTotal, negative },
    medianReplyHours: median(replies),
    medianDaysSober: median(sober),
    proof: practiceProof(ongoing.map((c) => ({ ...c.family, familyId: c.link.familyId })), month, input.stageChanges ?? null, asOf),
  };
}

/**
 * Which week (1–13) of the Blueprint 13-week Integrity Check a family is in, or null once past week 13. `connectedAt`
 * is the server's time, so `now` is too: the server's clock by default, not a phone's that may be off.
 */
export function integrityWeek(connectedAt: string, now = serverNowMs()): number | null {
  const w = Math.floor((now - Date.parse(connectedAt)) / (7 * 864e5)) + 1;
  return w >= 1 && w <= 13 ? w : null;
}
