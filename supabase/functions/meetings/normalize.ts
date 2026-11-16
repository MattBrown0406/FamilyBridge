// Meeting lists come in three shapes: the "12 Step Meeting List" feed many AA offices (and Recovery Dharma, Crystal
// Meth Anonymous and Refuge Recovery) publish, NA's shared directory (BMLT), and the Online Intergroup of AA's list.
// Everything here turns them into one small shape and picks what to show. No imports, so tests can load it.

export interface Meeting {
  id: string;
  name: string;
  /** 0 = Sunday … 6 = Saturday, in the meeting's own time zone. */
  day: number | null;
  /** HH:MM (24h), in the meeting's own time zone. */
  time: string | null;
  place: string;
  address: string;
  lat?: number;
  lng?: number;
  /** Straight-line miles from where the search was made (itself rounded to about half a mile). */
  miles?: number;
  inPerson: boolean;
  online: boolean;
  /** A link to join online (https only). */
  url?: string;
  phone?: string;
  tags: string[];
  notes?: string;
  /** Whose list it came from, e.g. "Denver" or "NA". */
  source: string;
  timezone?: string;
  /** When it next starts (ISO), for online lists shown by start time. */
  startsAt?: string;
}

export interface Feed {
  id: string;
  name: string;
  state?: string;
  url: string;
  lat: number;
  lng: number;
  /** Miles from its center that its meetings reach. */
  reach: number;
}

/** The tags the app knows how to name; anything else in a feed is left out. */
export const TAGS = ['O', 'C', 'W', 'M', 'BE', 'S', 'X', 'ONL', 'LGBTQ', 'Y'] as const;
const KNOWN = new Set<string>(TAGS);
/** NA's format codes that mean the same as one of ours. */
const NA_TAGS: Record<string, string> = { O: 'O', C: 'C', W: 'W', M: 'M', B: 'BE', BEG: 'BE', WC: 'X', ES: 'S', VM: 'ONL', HY: 'ONL', YP: 'Y', LGBT: 'LGBTQ', LGBTQ: 'LGBTQ', GL: 'LGBTQ' };

const RAD = Math.PI / 180;
export function miles(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = (b.lat - a.lat) * RAD;
  const dLng = (b.lng - a.lng) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLng / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The few HTML entities lists carry in names and addresses ("Shartel &amp; 30th"). The app shows plain text, never HTML. */
const ENTITIES: Record<string, string> = { '&amp;': '&', '&quot;': '"', '&#39;': "'", '&#039;': "'", '&apos;': "'", '&lt;': '<', '&gt;': '>', '&nbsp;': ' ' };
const text = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/<[^>]*>/g, ' ').replace(/&(?:amp|quot|#0?39|apos|lt|gt|nbsp);/g, (e) => ENTITIES[e] ?? e).replace(/\s+/g, ' ').trim().slice(0, max) : '';
const coord = (v: unknown, limit: number): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && Math.abs(n) <= limit && n !== 0 ? n : undefined;
};
/** A link someone can be sent to: https only, so nothing in a feed can open another kind of address on a phone. */
export const safeUrl = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined;
  // Many lists still give their meeting link as http://: the same link is opened over https, never as it was written.
  const s = v.trim().replace(/^http:\/\//i, 'https://');
  return /^https:\/\/[^\s<>"']{4,500}$/i.test(s) ? s : undefined;
};
/** "19:00:00", "7:00" or "19:00" as HH:MM; anything else is no time. */
export const clock = (v: unknown): string | null => {
  const m = typeof v === 'string' ? /^(\d{1,2}):(\d{2})/.exec(v.trim()) : null;
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 23 && min <= 59 ? `${String(h).padStart(2, '0')}:${m[2]}` : null;
};
const weekday = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= 6 ? n : null;
};

// deno-lint-ignore no-explicit-any
type Raw = Record<string, any>;

/** One meeting from a "12 Step Meeting List" feed; null for an entry with no name, or one marked inactive. */
export function fromTsml(m: Raw, source: string): Meeting | null {
  if (!m || typeof m !== 'object') return null;
  const name = text(m.name, 120);
  if (!name || m.attendance_option === 'inactive') return null;
  const types: string[] = Array.isArray(m.types) ? m.types.filter((t: unknown): t is string => typeof t === 'string') : [];
  const url = safeUrl(m.conference_url);
  const phone = text(m.conference_phone, 60) || undefined;
  const option = typeof m.attendance_option === 'string' ? m.attendance_option : '';
  const online = option === 'online' || option === 'hybrid' || types.includes('ONL') || !!url || !!phone;
  // TC: the place is closed for now. Such a meeting is online-only when it has a way to join, and otherwise not listed.
  const closed = types.includes('TC');
  const inPerson = option ? option === 'in_person' || option === 'hybrid' : !closed;
  if (!inPerson && !online) return null;
  const lat = coord(m.latitude, 90);
  const lng = coord(m.longitude, 180);
  return {
    id: `${source}:${text(String(m.slug ?? m.id ?? name), 80)}:${weekday(m.day) ?? ''}:${clock(m.time) ?? ''}`,
    name,
    day: weekday(m.day),
    time: clock(m.time),
    place: text(m.location, 120),
    address: text(m.formatted_address ?? m.address, 200),
    ...(lat !== undefined && lng !== undefined ? { lat, lng } : {}),
    inPerson,
    online,
    ...(url ? { url } : {}),
    ...(phone ? { phone } : {}),
    tags: [...new Set(types.filter((t) => KNOWN.has(t)))],
    ...(text(m.notes, 300) ? { notes: text(m.notes, 300) } : {}),
    source,
    ...(typeof m.timezone === 'string' && m.timezone.length <= 64 ? { timezone: m.timezone } : {}),
  };
}

/** One meeting from NA's directory. Its weekdays run 1 (Sunday) to 7; venue 2 is online only, 3 is both. */
export function fromBmlt(m: Raw): Meeting | null {
  if (!m || typeof m !== 'object') return null;
  const name = text(m.meeting_name, 120);
  if (!name) return null;
  const formats = text(m.formats, 200).split(',').map((f) => f.trim().toUpperCase()).filter(Boolean);
  const venue = Number(m.venue_type);
  const url = safeUrl(m.virtual_meeting_link);
  const phone = text(m.phone_meeting_number, 60) || undefined;
  const online = venue === 2 || venue === 3 || !!url;
  const inPerson = venue !== 2 && !formats.includes('TC');
  if (!inPerson && !online) return null;
  const lat = coord(m.latitude, 90);
  const lng = coord(m.longitude, 180);
  const day = weekday(Number(m.weekday_tinyint) - 1);
  const dist = Number(m.distance_in_miles);
  return {
    id: `na:${text(String(m.id_bigint ?? name), 40)}:${day ?? ''}:${clock(m.start_time) ?? ''}`,
    name,
    day,
    time: clock(m.start_time),
    place: text(m.location_text, 120),
    address: [text(m.location_street, 120), text(m.location_municipality, 60), text(m.location_province, 30)].filter(Boolean).join(', '),
    ...(lat !== undefined && lng !== undefined ? { lat, lng } : {}),
    ...(Number.isFinite(dist) && dist >= 0 ? { miles: Math.round(dist * 10) / 10 } : {}),
    inPerson,
    online,
    ...(url ? { url } : {}),
    ...(phone ? { phone } : {}),
    tags: [...new Set(formats.map((f) => NA_TAGS[f] ?? '').filter((t) => KNOWN.has(t)))],
    ...(text(m.comments, 300) ? { notes: text(m.comments, 300) } : {}),
    source: 'NA',
  };
}

/** One online AA meeting from the Online Intergroup's list, which gives each meeting's next start time. */
export function fromOiaa(m: Raw): Meeting | null {
  if (!m || typeof m !== 'object') return null;
  const name = text(m.name, 120);
  const url = safeUrl(m.conference_url);
  const phone = text(m.conference_phone, 60) || undefined;
  const starts = typeof m.nextEventUTC === 'string' && Number.isFinite(Date.parse(m.nextEventUTC)) ? new Date(m.nextEventUTC).toISOString() : undefined;
  if (!name || (!url && !phone) || !starts) return null;
  // Open or closed is given on its own, as `type`.
  // Who a meeting is for (women, men, LGBTQ, young people) is given apart too, as `communities`.
  const formats: string[] = [...(Array.isArray(m.formats) ? m.formats : []), ...(Array.isArray(m.types) ? m.types : []), ...(Array.isArray(m.communities) ? m.communities : []), m.type].filter((t): t is string => typeof t === 'string');
  const langs: string[] = Array.isArray(m.languages) ? m.languages.filter((t: unknown): t is string => typeof t === 'string') : [];
  return {
    id: `oiaa:${text(String(m.slug ?? name), 80)}:${starts}`,
    name,
    day: null,
    time: null,
    place: '',
    address: '',
    inPerson: false,
    online: true,
    ...(url ? { url } : {}),
    ...(phone ? { phone } : {}),
    tags: [...new Set([...formats.filter((t) => KNOWN.has(t)), ...(langs.includes('es') ? ['S'] : [])])],
    ...(text(m.conference_url_notes ?? m.notes, 300) ? { notes: text(m.conference_url_notes ?? m.notes, 300) } : {}),
    source: 'AA online',
    ...(typeof m.timezone === 'string' && m.timezone.length <= 64 ? { timezone: m.timezone } : {}),
    startsAt: starts,
  };
}

/**
 * The feeds whose area could hold a meeting within `radius` miles of the search. `reach` is how far most of a list's
 * meetings lie from its middle, not all of them (College Station is on Houston's list, past its reach), so the lists
 * read are chosen a quarter wider. Which of them really serves the place is decided from their meetings (coversPlace).
 */
export const feedsCovering = (feeds: Feed[], at: { lat: number; lng: number }, radius: number): Feed[] =>
  feeds.filter((f) => miles(at, f) <= f.reach * 1.25 + radius).sort((a, b) => miles(at, a) - miles(at, b));

const byTime = (a: Meeting, b: Meeting) => (a.day ?? 9) - (b.day ?? 9) || (a.time ?? '99').localeCompare(b.time ?? '99') || (a.miles ?? 0) - (b.miles ?? 0);

/**
 * In-person meetings within `radius` miles, on `day` when one is asked for. Over `limit`, the nearest are kept, and
 * what is kept is put in day and time order.
 */
export function nearby(all: Meeting[], at: { lat: number; lng: number }, radius: number, day: number | null, limit: number): { meetings: Meeting[]; truncated: boolean } {
  const seen = new Set<string>();
  const hits: Meeting[] = [];
  for (const m of all) {
    if (!m.inPerson || m.lat === undefined || m.lng === undefined) continue;
    if (day !== null && m.day !== day) continue;
    const d = m.miles ?? miles(at, { lat: m.lat, lng: m.lng });
    if (d > radius || seen.has(m.id)) continue;
    seen.add(m.id);
    hits.push({ ...m, miles: Math.round(d * 10) / 10 });
  }
  const truncated = hits.length > limit;
  const kept = truncated ? hits.sort((a, b) => (a.miles ?? 0) - (b.miles ?? 0)).slice(0, limit) : hits;
  return { meetings: kept.sort(byTime), truncated };
}

/** How close an in-person meeting has to be for a list to count as this place's own. */
export const COVER_MILES = 5;
/**
 * Whether the lists that answered cover a place: one of their in-person meetings is right there, whatever distance
 * was searched. Standing inside the circle an office's list reaches is not enough (Maine's reaches to Boston, which
 * has its own office and none of Maine's meetings), and neither is a neighbour's meeting a town away (San Francisco
 * from the East Bay's list, Austin from San Antonio's). A small town with one weekly meeting is covered by it.
 */
export function coversPlace(all: Meeting[], at: { lat: number; lng: number }): boolean {
  return all.some((m) => m.inPerson && m.lat !== undefined && m.lng !== undefined && miles(at, { lat: m.lat, lng: m.lng }) <= COVER_MILES);
}

/** How far a time zone is from UTC at an instant, in minutes; null for a zone this runtime doesn't know. */
function zoneOffsetMinutes(tz: string, atMs: number): number | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(atMs));
    const get = (k: string) => Number(parts.find((p) => p.type === k)?.value);
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
    const minutes = Math.round((asUtc - Math.floor(atMs / 1000) * 1000) / 60e3);
    return Number.isFinite(minutes) ? minutes : null;
  } catch {
    return null;
  }
}

/** A meeting that began this recently still counts as starting now: someone can still join. */
export const JUST_STARTED_MS = 10 * 60e3;

/**
 * When a weekly meeting (its weekday and clock time in its own zone) next starts: at or after `nowMs`, or within the
 * last ten minutes. Null for a time or a zone that can't be read (it is then left out, not shown at a guessed time).
 */
export function nextStart(day: number, time: string, tz: string, nowMs: number): number | null {
  const [h, min] = time.split(':').map(Number);
  const offsetNow = zoneOffsetMinutes(tz, nowMs);
  if (!Number.isInteger(day) || !Number.isFinite(h) || !Number.isFinite(min) || offsetNow === null) return null;
  const local = new Date(nowMs + offsetNow * 60e3); // the zone's wall clock, read through UTC getters
  for (let ahead = -1; ahead <= 7; ahead++) {
    const wall = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + ahead, h, min);
    if (new Date(wall).getUTCDay() !== day) continue;
    // The zone's offset on that day may differ from today's (clocks change): read it at the answer, and once more
    // at the corrected answer, so the hour is right on either side of a change.
    let at = wall - offsetNow * 60e3;
    for (let pass = 0; pass < 2; pass++) {
      const offset = zoneOffsetMinutes(tz, at);
      if (offset === null) return null;
      at = wall - offset * 60e3;
    }
    if (at >= nowMs - JUST_STARTED_MS) return at;
  }
  return null;
}

/** Online meetings from a weekly list that start within `hours`, soonest first. */
export function onlineSoon(all: Meeting[], nowMs: number, hours: number, limit: number): { meetings: Meeting[]; truncated: boolean } {
  const until = nowMs + hours * 3600e3;
  const hits: Meeting[] = [];
  const seen = new Set<string>();
  for (const m of all) {
    if (!m.online || !(m.url || m.phone) || seen.has(m.id)) continue;
    const at = m.startsAt ? Date.parse(m.startsAt) : m.day !== null && m.time && m.timezone ? nextStart(m.day, m.time, m.timezone, nowMs) : null;
    if (at === null || !Number.isFinite(at) || at < nowMs - JUST_STARTED_MS || at > until) continue;
    seen.add(m.id);
    hits.push({ ...m, startsAt: new Date(at).toISOString() });
  }
  hits.sort((a, b) => a.startsAt!.localeCompare(b.startsAt!) || a.name.localeCompare(b.name));
  return { meetings: hits.slice(0, limit), truncated: hits.length > limit };
}
