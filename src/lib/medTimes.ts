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
