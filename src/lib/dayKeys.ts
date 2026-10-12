const pad = (n: number) => String(n).padStart(2, '0');

export function dayKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

/** Whole calendar days from a to b (local), so a daylight-saving change never makes it a day short. */
export function daysBetween(a: Date, b: Date): number {
  const ms = parseDay(dayKey(b)).getTime() - parseDay(dayKey(a)).getTime();
  return Math.round(ms / 86400000);
}
