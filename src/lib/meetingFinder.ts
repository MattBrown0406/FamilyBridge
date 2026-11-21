import i18n from '@/i18n';
import type { SearchKey } from '@/data/fellowships';
import { functionFailure } from '@/lib/errors';
import { coarse } from '@/lib/locationRules';
import { supabase } from '@/lib/supabase';

/** One meeting, as the `meetings` function answers (supabase/functions/meetings/normalize.ts). */
export interface FoundMeeting {
  id: string;
  name: string;
  /** 0 = Sunday … 6 = Saturday. */
  day: number | null;
  /** HH:MM (24h), in the meeting's own time zone. */
  time: string | null;
  place: string;
  address: string;
  lat?: number;
  lng?: number;
  miles?: number;
  inPerson: boolean;
  online: boolean;
  url?: string;
  phone?: string;
  tags: string[];
  notes?: string;
  source: string;
  timezone?: string;
  startsAt?: string;
}

export interface MeetingResults {
  meetings: FoundMeeting[];
  /** More matched than are shown: a smaller radius or a single day narrows it. */
  truncated: boolean;
  /** False when no open list reaches this place (AA in many cities): point to the fellowship's own finder. */
  covered: boolean;
  /** Whose lists were read, e.g. ["Denver"]. */
  areas: string[];
}

export const RADII = [5, 15, 30] as const;
export type Radius = (typeof RADII)[number];

/** Why a search failed: 'offline', 'slow_down' (too many searches), 'unreachable' (the list itself didn't answer). */
export type SearchError = 'offline' | 'slow_down' | 'unreachable' | 'sign_in';

const shaped = (data: unknown): MeetingResults => {
  const d = (data ?? {}) as Partial<MeetingResults>;
  return {
    meetings: Array.isArray(d.meetings) ? d.meetings.filter((m) => m && typeof m.id === 'string' && typeof m.name === 'string' && Array.isArray(m.tags)) : [],
    truncated: !!d.truncated,
    covered: d.covered !== false,
    areas: Array.isArray(d.areas) ? d.areas.filter((a): a is string => typeof a === 'string') : [],
  };
};

async function ask(body: Record<string, unknown>): Promise<MeetingResults> {
  if (!supabase) throw new Error('offline' satisfies SearchError);
  const { data, error } = await supabase.functions.invoke('meetings', { body });
  if (error) {
    const f = await functionFailure(error);
    const why: SearchError = f.status === 0 ? 'offline' : f.status === 401 ? 'sign_in' : f.status === 429 ? 'slow_down' : 'unreachable';
    throw new Error(why);
  }
  return shaped(data);
}

/** In-person meetings near a place. The point is rounded to about a kilometer before it leaves the phone. */
export const meetingsNear = (fellowship: SearchKey, at: { lat: number; lng: number }, radius: Radius, day: number | null): Promise<MeetingResults> =>
  ask({ fellowship, mode: 'near', ...coarse(at), radius, day });

/** Online meetings starting soon (AA: the next three hours; the others: the next day). */
export const meetingsOnline = (fellowship: SearchKey): Promise<MeetingResults> => ask({ fellowship, mode: 'online' });

/** The offline demo: sample meetings (labelled as samples on the screen), nothing fetched. */
export function demoMeetings(mode: 'near' | 'online', day: number | null, now: Date = new Date()): MeetingResults {
  const lines = (key: string): string[] => {
    const v = i18n.t(`finder:demo.${key}`, { returnObjects: true }) as string[] | string;
    return Array.isArray(v) ? v : [];
  };
  const places = lines('places');
  const addresses = lines('addresses');
  const meetings: FoundMeeting[] = lines('names').slice(0, 4).map((name, i) => ({
    id: `demo-${mode}-${i}`,
    name,
    day: mode === 'near' ? day ?? now.getDay() : null,
    time: mode === 'near' ? ['07:00', '12:00', '18:30', '20:00'][i] : null,
    place: mode === 'near' ? places[i] ?? '' : '',
    address: mode === 'near' ? addresses[i] ?? '' : '',
    ...(mode === 'near' ? { miles: [0.8, 2.1, 3.4, 5.2][i] } : { startsAt: new Date(now.getTime() + (i + 1) * 30 * 60e3).toISOString() }),
    inPerson: mode === 'near',
    online: mode === 'online',
    tags: [['O'], ['O', 'BE'], ['C', 'W'], ['O', 'X']][i],
    source: 'Demo',
  }));
  return { meetings, truncated: false, covered: true, areas: [] };
}

/** "18:30" as the reader's clock ("6:30 PM"); the meeting's own time zone when it differs isn't converted. */
export function clockText(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(2000, 0, 1, h || 0, m || 0);
  return d.toLocaleTimeString(i18n.language === 'es' ? 'es-US' : 'en-US', { hour: 'numeric', minute: '2-digit' });
}

/** A weekday's name in the reader's language (0 = Sunday). */
export function weekdayName(day: number, long = false): string {
  // 2023-01-01 was a Sunday.
  return new Date(2023, 0, 1 + day).toLocaleDateString(i18n.language === 'es' ? 'es-US' : 'en-US', { weekday: long ? 'long' : 'short' });
}

/** Only an https address opens from a meeting list (the server checks too): nothing in a list can open anything else. */
export const openable = (url: string | undefined): url is string => !!url && /^https:\/\/[^\s<>"']+$/i.test(url);
