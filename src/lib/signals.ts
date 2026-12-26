import { addDays, dayKey, daysBetween, parseDay } from './dayKeys';
import { currentRecovery, recoveryHistoryIds, recoveryPeople, recoveryWatchIds } from './recoveryRows';
import { serverNowMs } from './serverClock';
import type { CareMessage, CareTask, FamilyState, Scopes } from '../types';

/**
 * Case signals for professionals: what needs attention in a family right now.
 * Pure and deterministic so it can be tested and reused on server and client.
 */
export type SignalLevel = 'high' | 'medium' | 'info';
export type SignalKey =
  | 'crisisSession'
  | 'positiveTest'
  | 'testMissed'
  | 'testDilute'
  | 'windowOpen'
  | 'missedAppointment'
  | 'medsLow'
  | 'medsSlipping'
  | 'highCraving'
  | 'noCheckIn'
  | 'neverCheckedIn'
  | 'meetingsBehind'
  | 'cashRequest'
  | 'boundaryNotHeld'
  | 'pauseRequested'
  | 'overdueTask'
  | 'awaitingReply'
  | 'urgentMessage'
  | 'winShared';

export interface Signal {
  key: SignalKey;
  level: SignalLevel;
  params?: Record<string, string | number>;
}

/** 'unknown': nothing flagged because the family shares nothing, which isn't the same as going well. */
export type CaseStatus = 'red' | 'yellow' | 'green' | 'unknown';

const DAY = 864e5;

export interface SignalInput {
  /** The link is an open SOS session. */
  crisis?: boolean;
  family: FamilyState;
  scopes: Scopes;
  tasks: CareTask[];
  messages: CareMessage[];
  orgId: string;
  now?: Date;
}

export function computeSignals({ family: s, scopes, tasks, messages, orgId, now = new Date(), crisis = false }: SignalInput): Signal[] {
  const out: Signal[] = [];
  // An open SOS session shares nothing, so nothing below would ever flag it: it's never "nothing needs attention".
  if (crisis) out.push({ key: 'crisisSession', level: 'medium' });
  const t = now.getTime();
  // The current person in recovery, not an old removed row (the same rule as recoveryMember in scores.ts).
  const r = currentRecovery(s.members);
  // Someone the family can still act for. A removed row keeps its history (tests below), but its meds, check-ins and
  // meetings raise nothing: nobody can log a dose or a check-in for someone who has left.
  const here = r && !r.left ? r : undefined;
  // Everyone a safety signal covers: a second person in recovery, or a row kept for them before they joined.
  const watched = new Set(recoveryWatchIds(s.members).filter((id) => !s.members.find((m) => m.id === id)?.left));
  // The same, one list per person, for what has to be read on their own numbers.
  const people = recoveryPeople(s.members).map((ids) => ids.filter((id) => watched.has(id))).filter((ids) => ids.length);
  const today = dayKey(now);
  // Calendar records include today. A rolling millisecond cutoff moves by
  // an entire day at midnight and across daylight saving changes.
  const firstDay = (days: number) => dayKey(addDays(now, 1 - days));
  const recentTime = (iso: string, days: number) => {
    const at = Date.parse(iso);
    return at >= t - days * DAY && at <= t;
  };

  if (scopes.appointments) {
    const missed = s.appointments.filter((a) => a.status === 'missed' && recentTime(a.at, 7));
    if (missed.length) out.push({ key: 'missedAppointment', level: 'high', params: { count: missed.length, title: missed[0].title, kind: missed[0].kind } });
  }

  if (scopes.tests && r) {
    // Their tests from before a remove-and-rejoin count too, never another person's (recoveryRows.ts).
    const theirs = new Set([...recoveryHistoryIds(s.members), ...watched]);
    const first = firstDay(14);
    const recent = (s.drugTests ?? []).filter((x) => theirs.has(x.memberId) && x.day >= first && x.day <= today);
    const pos = recent.filter((x) => x.result === 'positive');
    // No substances recorded: left out, so the text says no "()" (signalText picks the wording without them).
    const substances = [...new Set(pos.flatMap((x) => x.substances))].join(', ');
    if (pos.length) out.push({ key: 'positiveTest', level: 'high', params: { count: pos.length, ...(substances ? { substances } : {}) } });
    const missed = recent.filter((x) => x.result === 'missed' || x.result === 'refused');
    if (missed.length) out.push({ key: 'testMissed', level: 'high', params: { count: missed.length } });
    const dilute = recent.filter((x) => x.result === 'dilute');
    if (dilute.length) out.push({ key: 'testDilute', level: 'medium', params: { count: dilute.length } });
  }

  // Family Insights no longer rates a "readiness window" (the coaching playbook, 7.0), so nothing is raised from it, not
  // even from a read stored before the change. ('windowOpen' stays in SignalKey for older code that names it.)

  // As scores.ts beforeMedStart (kept here so this module needs only its relative imports).
  const beforeStart = (startedAt: string | undefined, day: string, time: string) => {
    if (!startedAt) return false;
    const [y, mo, d] = day.split('-').map(Number);
    const [h, mi] = time.split(':').map(Number);
    const at = new Date(y, mo - 1, d, h || 0, mi || 0).getTime();
    const started = Date.parse(startedAt);
    return Number.isFinite(at) && Number.isFinite(started) && at < started;
  };
  if (scopes.meds && here) {
    // Each person's own rate, and the lowest is the one to raise: pooled, someone at 0% hides behind someone at 100%.
    let lowest: number | null = null;
    for (const ids of people) {
      const shared = s.medications.filter((m) => ids.includes(m.memberId) && m.shareWithFamily);
      // Their account's list if it has one: what's left on an entry from before they joined may be logged by nobody.
      const account = s.members.find((m) => ids.includes(m.id) && m.userId)?.id;
      const onAccount = shared.filter((m) => m.memberId === account);
      const meds = onAccount.length ? onAccount : shared;
      let expected = 0;
      let taken = 0;
      for (let i = 1; i <= 7; i++) {
        const day = dayKey(addDays(now, -i));
        for (const m of meds) for (const time of m.times) {
          if (m.startDay && day < m.startDay) continue; // not taking it yet
          const logged = s.doseLogs.some((l) => l.medId === m.id && l.day === day && l.time === time);
          if (!logged && beforeStart(m.startedAt, day, time)) continue; // added after this time that day
          expected++;
          if (logged) taken++;
        }
      }
      if (expected && (lowest === null || taken / expected < lowest)) lowest = taken / expected;
    }
    if (lowest !== null) {
      if (lowest < 0.7) out.push({ key: 'medsLow', level: 'high', params: { pct: Math.round(lowest * 100) } });
      else if (lowest < 0.85) out.push({ key: 'medsSlipping', level: 'medium', params: { pct: Math.round(lowest * 100) } });
    }
  }

  if (scopes.checkins && here) {
    const checkIns = s.checkIns.filter((c) => watched.has(c.memberId) && c.day <= today);
    const first = firstDay(3);
    const recent = checkIns.filter((c) => c.day >= first);
    const peak = Math.max(0, ...recent.map((c) => c.craving ?? 0));
    if (peak >= 7) out.push({ key: 'highCraving', level: 'high', params: { level: peak } });
    // Each person's own gap: someone gone quiet isn't covered by someone else checking in.
    let quiet = 0;
    let never = false;
    for (const ids of people) {
      const last = checkIns.filter((c) => ids.includes(c.memberId)).map((c) => c.day).sort().reverse()[0];
      // Check-ins are logged by the signed-in member: someone with no account can never log one, so "never" says nothing
      // (and would keep the family yellow for good).
      if (last === undefined) never ||= s.members.some((m) => ids.includes(m.id) && m.userId);
      else quiet = Math.max(quiet, daysBetween(parseDay(last), now));
    }
    if (never) out.push({ key: 'neverCheckedIn', level: 'medium', params: {} });
    if (quiet >= 3) out.push({ key: 'noCheckIn', level: 'medium', params: { days: quiet } });
  }

  if (scopes.meetings && here) {
    const goal = s.meetingGoals[here.id] ?? 0;
    const start = parseDay(dayKey(now));
    start.setDate(start.getDate() - start.getDay());
    const first = dayKey(start);
    const today = dayKey(now);
    const done = s.meetings.filter((m) => m.memberId === here.id && m.date >= first && m.date <= today).length;
    // Only flag once there's been time to catch up (Thursday onward).
    if (goal > 0 && now.getDay() >= 4 && done / goal < 0.5) out.push({ key: 'meetingsBehind', level: 'medium', params: { done, goal } });
  }

  if (scopes.money) {
    const cash = s.financeRequests.filter((f) => f.payTo === 'cash' && recentTime(f.createdAt, 14));
    if (cash.length) out.push({ key: 'cashRequest', level: 'medium', params: { count: cash.length } });
  }

  if (scopes.plan) {
    const first = firstDay(7);
    const slips = s.boundaries.flatMap((b) => b.log).filter((l) => !l.held && l.day >= first && l.day <= today);
    if (slips.length) out.push({ key: 'boundaryNotHeld', level: 'medium', params: { count: slips.length } });
    const wins = s.wins.filter((w) => recentTime(w.at, 7));
    if (wins.length) out.push({ key: 'winShared', level: 'info', params: { count: wins.length } });
  }

  if (scopes.chat) {
    const pauses = s.chat.filter((c) => c.kind === 'pause' && recentTime(c.at, 2));
    if (pauses.length) out.push({ key: 'pauseRequested', level: 'info', params: { count: pauses.length } });
  }

  const overdue = tasks.filter((k) => k.orgId === orgId && !k.doneAt && k.dueDay && k.dueDay < today);
  if (overdue.length) out.push({ key: 'overdueTask', level: 'medium', params: { count: overdue.length } });

  const thread = messages.filter((m) => m.orgId === orgId);
  const wait = awaitingReplySince(thread);
  const urgentWaiting = wait !== null && thread.some((m) => m.urgent && !m.senderStaffId && new Date(m.at).getTime() >= wait);
  // Message times are the server's, so the wait is measured on its clock (serverClock.ts); day keys stay on this device's.
  const waited = wait === null ? 0 : serverNowMs(t) - wait;
  if (urgentWaiting) out.push({ key: 'urgentMessage', level: 'high', params: { hours: Math.floor(waited / 3600e3) } });
  else if (wait !== null && waited > 12 * 3600e3) out.push({ key: 'awaitingReply', level: 'medium', params: { hours: Math.floor(waited / 3600e3) } });

  const order: Record<SignalLevel, number> = { high: 0, medium: 1, info: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}

export function caseStatus(signals: Signal[], scopes?: Scopes): CaseStatus {
  if (signals.some((s) => s.level === 'high')) return 'red';
  if (signals.some((s) => s.level === 'medium')) return 'yellow';
  return scopes && !Object.values(scopes).some(Boolean) ? 'unknown' : 'green';
}

/** Timestamp of the oldest family message the practice hasn't answered yet, or null. */
export function awaitingReplySince(thread: CareMessage[]): number | null {
  const sorted = [...thread].sort((a, b) => a.at.localeCompare(b.at));
  let firstUnanswered: number | null = null;
  for (const m of sorted) {
    if (m.senderStaffId) firstUnanswered = null;
    else if (firstUnanswered === null) firstUnanswered = new Date(m.at).getTime();
  }
  return firstUnanswered;
}

/** The median of `xs` (sorted here; the mean of the two middle values for an even count), or null when empty. */
export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Median hours between a family message and the practice's next reply (accountability for professionals). */
/**
 * Each wait for the practice's reply in a thread: when the family wrote (the first message of a run) and how many hours
 * until the practice answered. With `until` (ms), a message still unanswered counts as waiting until then.
 */
export function replyWaits(thread: CareMessage[], until?: number): { askedAt: string; hours: number }[] {
  const sorted = [...thread].sort((a, b) => a.at.localeCompare(b.at));
  const waits: { askedAt: string; hours: number }[] = [];
  let pending: string | null = null;
  for (const m of sorted) {
    if (!m.senderStaffId && pending === null) pending = m.at;
    if (m.senderStaffId && pending !== null) {
      waits.push({ askedAt: pending, hours: (new Date(m.at).getTime() - new Date(pending).getTime()) / 3600e3 });
      pending = null;
    }
  }
  if (pending !== null && until !== undefined && until > new Date(pending).getTime()) {
    waits.push({ askedAt: pending, hours: (until - new Date(pending).getTime()) / 3600e3 });
  }
  return waits;
}

export function medianReplyHours(thread: CareMessage[]): number | null {
  const sorted = [...thread].sort((a, b) => a.at.localeCompare(b.at));
  const gaps: number[] = [];
  let pending: number | null = null;
  for (const m of sorted) {
    if (!m.senderStaffId && pending === null) pending = new Date(m.at).getTime();
    if (m.senderStaffId && pending !== null) {
      gaps.push((new Date(m.at).getTime() - pending) / 3600e3);
      pending = null;
    }
  }
  if (!gaps.length) return null;
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  return gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
}
