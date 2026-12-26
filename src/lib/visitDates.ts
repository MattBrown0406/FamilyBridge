import type { Appointment } from '@/types';

export const repeats = ['once', 'weekly', 'biweekly', 'monthly'] as const;
export type Repeat = typeof repeats[number];

// Compute every visit from the original local time, including across DST and short months.
export function visitDate(start: Date, repeat: Repeat, index: number) {
  const at = new Date(start);
  if (repeat === 'monthly') {
    at.setMonth(start.getMonth() + index, 1);
    at.setDate(Math.min(start.getDate(), new Date(at.getFullYear(), at.getMonth() + 1, 0).getDate()));
  } else if (repeat !== 'once') at.setDate(start.getDate() + index * (repeat === 'weekly' ? 7 : 14));
  return at;
}

export function sameVisitMinute(iso: string, at: Date) {
  return Math.floor(Date.parse(iso) / 60000) === Math.floor(at.getTime() / 60000);
}

export function slotTaken(rows: Appointment[], visit: Appointment, at: Date) {
  return rows.some((row) => row.id !== visit.id && row.memberId === visit.memberId && row.status === 'upcoming'
    && sameVisitMinute(row.at, at));
}
