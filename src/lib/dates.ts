import i18n from '@/i18n';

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

export function daysBetween(a: Date, b: Date): number {
  const ms = parseDay(dayKey(b)).getTime() - parseDay(dayKey(a)).getTime();
  return Math.round(ms / 86400000);
}

export function startOfWeek(d: Date = new Date()): Date {
  const x = parseDay(dayKey(d));
  x.setDate(x.getDate() - x.getDay());
  return x;
}

export function isThisWeek(day: string, now: Date = new Date()): boolean {
  const start = startOfWeek(now);
  const t = parseDay(day).getTime();
  return t >= start.getTime() && t < addDays(start, 7).getTime();
}

export function isThisMonth(iso: string, now: Date = new Date()): boolean {
  const d = new Date(iso);
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
}

const locale = () => (i18n.language === 'es' ? 'es-US' : 'en-US');

export function fmtDay(day: string): string {
  return parseDay(day).toLocaleDateString(locale(), { weekday: 'short', month: 'short', day: 'numeric' });
}

export function fmtTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
}

export function fmtClock(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
}

export function fmtWhen(iso: string, now: Date = new Date()): string {
  const diff = daysBetween(now, new Date(iso));
  const label =
    diff === 0 ? i18n.t('common:time.today') : diff === 1 ? i18n.t('common:time.tomorrow') : diff === -1 ? i18n.t('common:time.yesterday') : fmtDay(dayKey(new Date(iso)));
  return i18n.t('common:time.at', { day: label, time: fmtTime(iso) });
}

export function relTime(iso: string, now: Date = new Date()): string {
  const mins = Math.round((now.getTime() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return i18n.t('common:time.justNow');
  if (mins < 60) return i18n.t('common:time.minutesAgo', { count: mins });
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return i18n.t('common:time.hoursAgo', { count: hrs });
  return fmtDay(dayKey(new Date(iso)));
}

export function money(n: number): string {
  return `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}
