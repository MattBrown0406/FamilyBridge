import { addDays, dayKey, daysBetween, parseDay } from './dayKeys';

export interface Commitment {
  label: string;
  first: string;
  last: string;
  interval: number;
  target: number;
}
export interface CheckIn {
  done: number;
  missed: number;
  missedOn?: string | null;
  revision: number;
}
export interface Tracked extends Commitment {
  id: string;
  entries: Record<string, CheckIn>;
  shared: string[] | null;
}
export interface CarePlan {
  episode: string;
  today: string;
  zone: string;
  discharge: string;
  subject: string | null;
  role: 'self' | 'family' | 'provider';
  publish: boolean;
  published: boolean;
  sharingVersion: number | null;
  ai: boolean;
  ttl: number;
  tasks: Tracked[];
  people: { id: string; name: string; provider: boolean; until: string }[] | null;
}
export const move = (date: string, days: number) => dayKey(addDays(parseDay(date), days));
export const intervals = [0, 1, 7, 14, 28];
export function validItem(item: Commitment, start: string) {
  const date = (s: string) => /^\d{4}-\d\d-\d\d$/.test(s) && move(s, 0) === s;
  return (
    item.label.trim().length >= 2 &&
    item.label.length <= 120 &&
    date(item.first) &&
    date(item.last) &&
    item.first >= start &&
    item.last >= item.first &&
    item.last <= move(start, 364) &&
    intervals.includes(item.interval) &&
    (item.interval !== 0 || item.first === item.last) &&
    Number.isInteger(item.target) &&
    item.target >= 1 &&
    item.target <= 7
  );
}
export type Occurrence = CheckIn & { task: Tracked; due: string; unknown: number };
export function occurrences(tasks: Tracked[]): Occurrence[] {
  const rows: Occurrence[] = [];
  for (const task of tasks) {
    for (let i = 0; i <= 364; i += task.interval || 365) {
      const due = move(task.first, i);
      if (due > task.last) break;
      const entry = task.entries[due] ?? { done: 0, missed: 0, revision: 0 };
      rows.push({ task, due, ...entry, unknown: task.target - entry.done - entry.missed });
    }
  }
  return rows.sort((a, b) => b.due.localeCompare(a.due));
}

export function totals(rows: Occurrence[]) {
  let done = 0,
    missed = 0,
    unknown = 0;
  for (const r of rows) {
    done += r.done;
    missed += r.missed;
    unknown += r.unknown;
  }
  const known = done + missed;
  const percent = known ? (100 * done) / known : null;
  // Preserve partial completion at the extremes even for large plans.
  const rate = percent !== null && percent >= 1 && percent <= 99 ? Math.round(percent) : percent;
  return { done, missed, unknown, due: known + unknown, known, rate };
}
export function rateLabel(rate: number) {
  if (rate > 0 && rate < 1) return '<1';
  if (rate > 99 && rate < 100) return '>99';
  return String(rate);
}

export interface Period {
  start: string;
  end: string;
  days?: number;
  week?: number;
}

// The discharge date is day one, in the program's time zone. Today's open
// deadlines never count as unanswered. Late corrections update prior periods.
export function reports(plan: CarePlan) {
  const { discharge, today, role, tasks } = plan;
  const elapsed = Math.max(0, daysBetween(parseDay(discharge), parseDay(today)));
  const closed = Math.min(365, elapsed);
  const weeks: Period[] = Array.from({ length: Math.floor(closed / 7) }, (_, i) => ({
    start: move(discharge, i * 7),
    end: move(discharge, i * 7 + 6),
    week: i + 1,
  })).reverse();
  const milestones: Period[] =
    role === 'family'
      ? []
      : [30, 60, 90]
          .filter((days) => days <= closed)
          .map((days) => ({ start: discharge, end: move(discharge, days - 1), days }));
  const rows = occurrences(tasks);
  const due = rows.filter((r) => r.due <= today);
  const summarize = (period: Period) => {
    const slice = rows.filter((r) => period.start <= r.due && r.due <= period.end);
    const byTask = tasks.map((task) => ({ task, ...totals(slice.filter((r) => r.task.id === task.id)) }));
    return { ...totals(slice), byTask, period };
  };
  const current = summarize({ start: discharge, end: move(discharge, closed - 1) });
  const latest = weeks[0] && summarize(weeks[0]);
  const prior = weeks[1] && summarize(weeks[1]);
  // Compare like commitments over two fully observed weeks. A change in
  // coverage is a reason to check for updates, never evidence of a miss.
  const declines =
    prior && latest && elapsed < 365
      ? latest.byTask.filter((now, i) => {
          const before = prior.byTask[i];
          return now.due > 0 && now.due === before.due && !now.unknown && !before.unknown && now.done < before.done;
        })
      : [];
  const lessReporting = !!(
    latest &&
    prior &&
    elapsed < 365 &&
    latest.due &&
    latest.due === prior.due &&
    latest.known < prior.known &&
    latest.byTask.every((row, i) => row.due === prior.byTask[i].due)
  );
  const open = due.filter((r) => r.due === today && r.unknown);
  const since = move(today, -6);
  const recent = due
    .filter((r) => r.missed && (r.missedOn ?? r.due) >= since)
    .sort((a, b) => (b.missedOn ?? b.due).localeCompare(a.missedOn ?? a.due));
  const gaps = due.filter((r) => r.due < today && r.unknown);
  return {
    weeks,
    milestones,
    summarize,
    current,
    declines,
    lessReporting,
    open,
    recent,
    gaps,
    due,
    next: rows.filter((r) => r.due > today).at(-1),
  };
}
