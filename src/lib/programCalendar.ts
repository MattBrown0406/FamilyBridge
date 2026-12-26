import { meetingProvider } from './partnerPrograms';

export type Invite = { id: string; at: string; url?: string };
export function calendarDetails({ at, url }: Invite, title: string) {
  const startDate = new Date(at);
  if (!Number.isFinite(startDate.getTime())) throw new Error('Invalid date');
  return {
    title,
    startDate,
    endDate: new Date(startDate.getTime() + 3600000),
    notes: url && meetingProvider(url) ? url : undefined,
  };
}

const utc = (d: Date) =>
  d
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
const escapeText = (s: string) =>
  s
    .replace(/\\/g, '\\\\')
    .replace(/[\r\n]+/g, '\\n')
    .replace(/[,;]/g, '\\$&');
function fold(line: string) {
  let length = 0,
    out = '';
  for (const c of line) {
    const cp = c.codePointAt(0)!;
    const bytes = cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4;
    if (length + bytes > 75) {
      out += '\r\n ';
      length = 1;
    }
    out += c;
    length += bytes;
  }
  return out;
}

// A generic title and no guest list, names or case notes on a shared calendar.
export function invitation(event: Invite, title: string, now = new Date()) {
  const { startDate, endDate, notes } = calendarDetails(event, title);
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//FamilyBridge//Appointments//EN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    'UID:' + escapeText(event.id) + '@familybridgeapp.com',
    'DTSTAMP:' + utc(now),
    'DTSTART:' + utc(startDate),
    'DTEND:' + utc(endDate),
    'CLASS:PRIVATE',
    'SUMMARY:' + escapeText(title),
    ...(notes ? ['DESCRIPTION:' + escapeText(notes), 'URL:' + notes] : []),
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
    .map(fold)
    .join('\r\n');
}
