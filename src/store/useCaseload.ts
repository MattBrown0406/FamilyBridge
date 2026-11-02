import { useMemo } from 'react';
import { dayKey } from '@/lib/dates';
import { daysInRecovery } from '@/lib/recoveryDays';
import { serverNowMs } from '@/lib/serverClock';
import { awaitingReplySince, caseStatus, computeSignals, median, medianReplyHours, type CaseStatus, type Signal } from '@/lib/signals';
import { usePro } from '@/store/ProStore';
import type { CareSession, CareTask, CareMessage, Member, ProCase } from '@/types';

export interface CaseRow {
  c: ProCase;
  signals: Signal[];
  status: CaseStatus;
  lovedOne?: Member;
  /** null when the family has no saved recovery start day (still using): there's nothing to count from. */
  daysSober: number | null;
  awaitingSince: number | null;
  tasks: CareTask[];
  overdue: number;
  messages: CareMessage[];
  sessions: CareSession[];
  nextSession?: CareSession;
  lastActivity?: string;
}

const RANK: Record<CaseStatus, number> = { red: 0, yellow: 1, green: 2, unknown: 3 };

export function useCaseload() {
  const { pro } = usePro();
  return useMemo(() => {
    if (!pro) return { rows: [] as CaseRow[], counts: { red: 0, yellow: 0, green: 0 }, awaiting: 0, overdue: 0 };
    const now = new Date();
    const today = dayKey(now);
    // A time-limited link (an SOS session) that has run out is no longer on the caseload: by the server's clock, so a
    // staff phone whose clock runs ahead doesn't drop SOS families early (serverClock.ts).
    const live = pro.cases.filter((c) => !c.link.expiresAt || new Date(c.link.expiresAt).getTime() > serverNowMs(now.getTime()));
    const rows: CaseRow[] = live.map((c) => {
      const fid = c.link.familyId;
      const tasks = pro.tasks.filter((x) => x.familyId === fid);
      const messages = pro.messages.filter((m) => m.familyId === fid);
      const sessions = pro.sessions.filter((s) => s.familyId === fid).sort((a, b) => a.at.localeCompare(b.at));
      const signals = computeSignals({ family: c.family, scopes: c.link.scopes, tasks, messages, orgId: pro.org.id, now, crisis: c.link.kind === 'crisis' });
      const lovedOne = c.family.members.find((m) => m.role === 'recovery' && !m.left) ?? c.family.members.find((m) => m.role === 'recovery');
      const stamps = [
        ...messages.map((m) => m.at),
        ...c.family.meetings.map((m) => `${m.date}T12:00:00.000Z`),
        ...c.family.checkIns.map((x) => `${x.day}T12:00:00.000Z`),
        ...c.family.wins.map((w) => w.at),
      ].sort();
      return {
        c,
        signals,
        status: caseStatus(signals, c.link.scopes),
        lovedOne,
        daysSober: daysInRecovery(c.family, now),
        awaitingSince: awaitingReplySince(messages),
        tasks,
        overdue: tasks.filter((x) => !x.doneAt && x.dueDay && x.dueDay < today).length,
        messages,
        sessions,
        nextSession: sessions.find((s) => s.status === 'upcoming' && new Date(s.at).getTime() > now.getTime()),
        lastActivity: stamps[stamps.length - 1],
      };
    });
    rows.sort((a, b) => RANK[a.status] - RANK[b.status] || (a.awaitingSince ?? Infinity) - (b.awaitingSince ?? Infinity) || a.c.family.familyName.localeCompare(b.c.family.familyName));
    return {
      rows,
      counts: { red: rows.filter((r) => r.status === 'red').length, yellow: rows.filter((r) => r.status === 'yellow').length, green: rows.filter((r) => r.status === 'green').length },
      awaiting: rows.filter((r) => r.awaitingSince !== null).length,
      overdue: rows.reduce((n, r) => n + r.overdue, 0),
    };
  }, [pro]);
}

/** Per-staff accountability for the practice owner. */
export function staffStats(rows: CaseRow[], staffId: string) {
  const mine = rows.filter((r) => r.c.link.leadStaffId === staffId);
  const replies = mine.map((r) => medianReplyHours(r.messages)).filter((x): x is number => x !== null);
  return {
    families: mine.length,
    awaiting: mine.filter((r) => r.awaitingSince !== null).length,
    overdue: mine.reduce((n, r) => n + r.overdue, 0),
    // The same median as the practice's outcomes (outcomes.ts): for an even count, the mean of the two middle values.
    medianReply: median(replies),
  };
}
