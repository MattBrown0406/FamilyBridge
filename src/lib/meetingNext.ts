/**
 * The next family meeting once one is finished at `now`. One scheduled for a later day stays. One scheduled for today
 * or already past moves on by whole weeks (same weekday and time of day) until it falls on a later day than today, so
 * the meeting just held is never shown as the next one. With none (or an unreadable date), a week from today at
 * 7:00 PM, as scheduling one does.
 */
export function nextMeetingAfter(scheduled: string | null | undefined, now: Date): string {
  const at = scheduled ? new Date(scheduled) : null;
  if (!at || Number.isNaN(at.getTime())) {
    const d = new Date(now);
    d.setDate(d.getDate() + 7);
    d.setHours(19, 0, 0, 0);
    return d.toISOString();
  }
  const ahead = (d: Date) => d.getTime() > now.getTime() && !(d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate());
  if (ahead(at)) return scheduled!;
  const d = new Date(at);
  // setDate keeps the local time of day across a clock change.
  do d.setDate(d.getDate() + 7);
  while (!ahead(d));
  return d.toISOString();
}
