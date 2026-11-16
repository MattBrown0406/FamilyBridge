// Meeting finder: searches the meeting lists that fellowships publish openly (see feeds.ts) and answers in one small
// shape. Signed-in users only. The app sends a fellowship and a point already rounded to about a kilometer; nothing
// about the person is sent on to any list, and nothing is stored.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { readJson, SMALL_BODY, tooLarge } from '../_shared/body.ts';
import { AA_FEEDS, AA_ONLINE, NA_SEARCH, NATIONAL } from './feeds.ts';
import { coversPlace, feedsCovering, fromBmlt, fromOiaa, fromTsml, miles, nearby, onlineSoon, type Meeting } from './normalize.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const FELLOWSHIPS = ['aa', 'na', 'dharma', 'cma', 'refuge'] as const;
type Fellowship = (typeof FELLOWSHIPS)[number];

/** The most meetings one answer carries. */
const LIMIT = 80;
/** A list is asked for at most this often per running copy of the function; a search in between reads the copy. */
const KEEP_MS = 6 * 3600e3;
const FETCH_MS = 25_000;
/** At most this many of a city's neighbouring AA lists are read for one search. */
const MAX_FEEDS = 3;
/** Searches one person can make a minute (per running copy: a brake, not a meter). */
const PER_MINUTE = 20;

const kept = new Map<string, { at: number; meetings: Meeting[] }>();
const recent = new Map<string, number[]>();

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'FamilyBridge meeting finder' }, signal: AbortSignal.timeout(FETCH_MS) });
  if (!res.ok) throw new Error(`list answered ${res.status}`);
  return await res.json();
}

/** A whole "12 Step Meeting List" feed, in our shape, kept for a while (these are a few megabytes each). */
async function tsmlList(url: string, source: string): Promise<Meeting[]> {
  const hit = kept.get(url);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.meetings;
  let meetings: Meeting[];
  try {
    const data = await getJson(url);
    // deno-lint-ignore no-explicit-any
    const rows: unknown[] | null = Array.isArray(data) ? data : Array.isArray((data as any)?.meetings) ? (data as any).meetings : null;
    // Not a list at all (an error page that answered 200): a failure, never "this place has no meetings".
    if (!rows) throw new Error('list answered something that is not a list');
    // deno-lint-ignore no-explicit-any
    meetings = rows.map((r) => fromTsml(r as any, source)).filter((m): m is Meeting => !!m);
  } catch (e) {
    // The list didn't answer: yesterday's copy is better than nothing, if this copy of the function still has one.
    if (hit && Date.now() - hit.at < 4 * KEEP_MS) return hit.meetings;
    throw e;
  }
  kept.set(url, { at: Date.now(), meetings });
  // Only the lists searched lately stay in memory.
  if (kept.size > 8) kept.delete([...kept.entries()].sort((a, b) => a[1].at - b[1].at)[0][0]);
  return meetings;
}

Deno.serve((req) => handle(req).catch((e) => {
  console.error('meetings', e instanceof Error ? e.message : e);
  return json({ error: 'The meeting list could not be reached. Try again in a moment.', code: 'list_unreachable' }, 502);
}));

async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const auth = req.headers.get('Authorization') ?? '';
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
  const { data: u } = await sb.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
  if (!u?.user) return json({ error: 'Please sign in first.' }, 401);

  const now = Date.now();
  const mine = (recent.get(u.user.id) ?? []).filter((t) => now - t < 60e3);
  if (mine.length >= PER_MINUTE) return json({ error: 'Too many searches. Try again in a minute.', code: 'slow_down' }, 429);
  recent.set(u.user.id, [...mine, now]);
  if (recent.size > 2000) recent.clear();

  const got = await readJson(req, SMALL_BODY);
  if (!got.ok && got.tooLarge) return tooLarge(CORS);
  const body = ((got.ok ? got.value : null) ?? {}) as { fellowship?: string; mode?: string; lat?: unknown; lng?: unknown; radius?: unknown; day?: unknown };
  const fellowship = FELLOWSHIPS.find((f) => f === body.fellowship) as Fellowship | undefined;
  if (!fellowship) return json({ error: 'Unknown fellowship.' }, 400);

  if (body.mode === 'online') {
    // Online meetings starting in the next few hours. NA's online meetings are on its own site (the app links there).
    if (fellowship === 'na') return json({ error: 'Not available here.' }, 400);
    if (fellowship === 'aa') {
      const data = await getJson(`${AA_ONLINE}?hours=3`);
      // deno-lint-ignore no-explicit-any
      const all = (Array.isArray(data) ? data : []).map((r) => fromOiaa(r as any)).filter((m): m is Meeting => !!m);
      return json({ ...onlineSoon(all, now, 3, LIMIT), covered: true, areas: ['AA online'] });
    }
    const list = NATIONAL[fellowship];
    return json({ ...onlineSoon(await tsmlList(list.url, list.name), now, 24, LIMIT), covered: true, areas: [list.name] });
  }

  const lat = Number(body.lat);
  const lng = Number(body.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return json({ error: 'A place to search near is needed.' }, 400);
  // Rounded here too (about a kilometer), whatever the app sent: a precise position is never passed on or logged.
  const at = { lat: Math.round(lat * 100) / 100, lng: Math.round(lng * 100) / 100 };
  const radius = Math.min(50, Math.max(5, Math.round(Number(body.radius) || 15)));
  const day = Number.isInteger(body.day) && (body.day as number) >= 0 && (body.day as number) <= 6 ? (body.day as number) : null;

  if (fellowship === 'na') {
    const q = new URLSearchParams({
      switcher: 'GetSearchResults', lat_val: String(at.lat), long_val: String(at.lng), geo_width: String(radius), sort_results_by_distance: '1',
      data_field_key: 'id_bigint,meeting_name,weekday_tinyint,start_time,location_text,location_street,location_municipality,location_province,latitude,longitude,formats,virtual_meeting_link,phone_meeting_number,venue_type,comments,distance_in_miles',
    });
    if (day !== null) q.set('weekdays', String(day + 1));
    const data = await getJson(`${NA_SEARCH}?${q}`);
    // deno-lint-ignore no-explicit-any
    const all = (Array.isArray(data) ? data : []).map((r) => fromBmlt(r as any)).filter((m): m is Meeting => !!m);
    return json({ ...nearby(all, at, radius, day, LIMIT), covered: true, areas: ['NA'] });
  }

  if (fellowship === 'aa') {
    const feeds = feedsCovering(AA_FEEDS, at, radius).slice(0, MAX_FEEDS);
    // No open AA list reaches this place: say so, so the app points to AA's own finder instead of showing "none".
    if (!feeds.length) return json({ meetings: [], truncated: false, covered: false, areas: [] });
    const lists = await Promise.allSettled(feeds.map((f) => tsmlList(f.url, f.name)));
    const read = lists.flatMap((l) => (l.status === 'fulfilled' ? l.value : []));
    // Every list for this place failed: an error, not "no meetings".
    if (lists.every((l) => l.status === 'rejected')) throw new Error('every AA list for this place failed');
    // A neighbouring office's list can reach a few miles into a city whose own list is closed (Los Angeles, from Orange
    // County's): those meetings are shown, but the place itself isn't covered, and the app says so.
    const own = feeds.map((f, i) => ({ ok: lists[i].status === 'fulfilled', here: miles(at, f) <= f.reach }));
    const found = nearby(read, at, radius, day, LIMIT);
    // This place's own list is the one that failed: that is "couldn't reach the list", whatever a neighbouring list
    // has in range. A handful of meetings from next door must not pass for this place's meetings, or for "none here".
    if (own.some((f) => f.here && !f.ok)) throw new Error('the AA list for this place failed');
    // Covered only when this place's own list has meetings near it. A wide list's circle takes in cities with an
    // office of their own that isn't open to the app (Boston inside Maine's, Austin inside San Antonio's): there the
    // answer is "not covered", with the official finder, never "no meetings".
    const ownMeetings = lists.flatMap((l, i) => (l.status === 'fulfilled' && own[i].here ? l.value : []));
    return json({ ...found, covered: coversPlace(ownMeetings, at, radius), areas: feeds.filter((_, i) => lists[i].status === 'fulfilled').map((f) => f.name) });
  }

  const list = NATIONAL[fellowship];
  return json({ ...nearby(await tsmlList(list.url, list.name), at, radius, day, LIMIT), covered: true, areas: [list.name] });
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
