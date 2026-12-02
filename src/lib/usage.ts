import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';
import { dayKey } from '@/lib/dayKeys';
import { featureOn } from '@/lib/featureSwitches';
import type { FamilyState } from '@/types';

/**
 * Privacy-safe usage numbers (7.0). An event is ONLY its name (from the list below, which the database also enforces),
 * the app version, the platform, the day, and a random id made on this phone's first open that is linked to nobody.
 * Never a user id, family id, name or anything typed. Events go out without the person's sign-in (the anonymous key),
 * a few at a time, and never hold up the screen: a failure drops them. Only for a signed-in account (never a signed-out
 * visitor); off in the website's demo and the in-app demos, when the person turns them off (Family Members, or the
 * Practice tab for a practice account), when Matt switches usage_analytics off, and for the rest of the session once
 * the server says it has no track_usage.
 * (supabase/migrations/20261201000100_usage_events.sql)
 */
export const USAGE_EVENTS = [
  'first_open',
  'onboarding_started',
  'onboarding_finished',
  'first_coach_question',
  'first_plan_item',
  'family_invited',
  'invite_accepted',
  'first_check_in',
  'subscription_started',
  'app_open',
  'progress_viewed',
] as const;
export type UsageEvent = (typeof USAGE_EVENTS)[number];
/** Counted once per install, ever (the funnel's steps); the others once a day. The database enforces the same. */
export const ONCE: ReadonlySet<UsageEvent> = new Set<UsageEvent>(USAGE_EVENTS.filter((e) => e !== 'app_open' && e !== 'progress_viewed'));

export const INSTALL_KEY = 'familybridge:usage:install';
export const OFF_KEY = 'familybridge:usage:off';
export const SENT_KEY = 'familybridge:usage:sent';
/** How long events wait to go out together. */
export const BATCH_MS = 4000;
/** The most events kept waiting (more are dropped: these are counts, not records). */
export const MAX_QUEUE = 20;

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
const demoSite = process.env.EXPO_PUBLIC_DEMO_SITE === '1' || process.env.EXPO_PUBLIC_DEMO_ONLY === '1';

type Queued = { name: UsageEvent; day: string };
let queue: Queued[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
/** Counting runs only for a signed-in account outside the demos (SwitchesAndUsage sets it). */
let active = false;
/** The server has no track_usage yet (the migration isn't applied): nothing more is sent this session. */
let unavailable = false;
let off: boolean | null = null;
/** What this install has already sent (once-events) or sent today (daily ones), so a repeat isn't even queued. */
let sent: Record<string, string> | null = null;

/** The app version as the database takes it (digits and dots only), or null. */
export function cleanVersion(v: unknown): string | null {
  return typeof v === 'string' && /^[0-9]{1,4}(\.[0-9]{1,4}){0,3}$/.test(v) ? v : null;
}
const platform = (): 'ios' | 'android' | 'web' | null => (Platform.OS === 'ios' || Platform.OS === 'android' || Platform.OS === 'web' ? Platform.OS : null);

/**
 * Count only while a real account is signed in, outside the demos: a signed-out visitor (the welcome screen, the web)
 * is never counted, so there is nothing for them to turn off. Inactive drops anything waiting.
 */
export function setUsageActive(on: boolean): void {
  active = on;
  if (!on) queue = [];
}

async function readSent(): Promise<Record<string, string>> {
  if (sent) return sent;
  try {
    const v = JSON.parse((await AsyncStorage.getItem(SENT_KEY)) ?? '{}');
    sent = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    sent = {};
  }
  return sent!;
}

/** Whether the person turned usage counts off on this phone. */
export async function usageOff(): Promise<boolean> {
  if (off !== null) return off;
  try {
    off = (await AsyncStorage.getItem(OFF_KEY)) === '1';
  } catch {
    off = false;
  }
  return off;
}

/** Turn usage counts off (or back on) for this phone. Off drops anything waiting and forgets the install id. */
export async function setUsageOff(value: boolean): Promise<void> {
  off = value;
  if (value) {
    queue = [];
    if (timer) clearTimeout(timer);
    timer = null;
    await Promise.all([AsyncStorage.setItem(OFF_KEY, '1'), AsyncStorage.removeItem(INSTALL_KEY), AsyncStorage.removeItem(SENT_KEY)]).catch(() => {});
    sent = {};
  } else {
    await AsyncStorage.removeItem(OFF_KEY).catch(() => {});
  }
}

/** This install's random id (made the first time; a new one after the person turned counts off and on again). */
async function installId(): Promise<{ id: string; isNew: boolean } | null> {
  try {
    const have = await AsyncStorage.getItem(INSTALL_KEY);
    if (have) return { id: have, isNew: false };
    const id = randomUUID();
    await AsyncStorage.setItem(INSTALL_KEY, id);
    return { id, isNew: true };
  } catch {
    return null;
  }
}

const allowed = () => !demoSite && active && !unavailable && !!url && !!anonKey && featureOn('usage_analytics');

/**
 * Count one event. Fire and forget: returns at once, never throws, and sends later with others. A funnel step already
 * sent from this phone, or a daily event already sent today, isn't sent again.
 */
export function track(name: UsageEvent): void {
  if (!allowed() || !(USAGE_EVENTS as readonly string[]).includes(name)) return;
  void (async () => {
    try {
      if (await usageOff()) return;
      const day = dayKey();
      const done = await readSent();
      if (ONCE.has(name) ? !!done[name] : done[name] === day) return;
      if (queue.some((q) => q.name === name && (ONCE.has(name) || q.day === day))) return;
      if (queue.length >= MAX_QUEUE) return;
      queue.push({ name, day });
      if (!timer) timer = setTimeout(() => void flushUsage(), BATCH_MS);
    } catch {
      /* counts never get in the way */
    }
  })();
}

/** Send what's waiting now (the batch timer calls this; also when the app goes to the background). Never throws. */
export async function flushUsage(fetcher: typeof fetch = (...a) => fetch(...a)): Promise<number> {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!queue.length || !allowed()) return 0;
  const batch = queue;
  queue = [];
  try {
    if (await usageOff()) return 0;
    const version = cleanVersion(Constants.expoConfig?.version);
    const os = platform();
    const install = await installId();
    if (!version || !os || !install) return 0;
    const res = await fetcher(`${url}/rest/v1/rpc/track_usage`, {
      method: 'POST',
      // The anonymous key, never the person's session: nothing ties the event to an account.
      headers: { apikey: anonKey!, Authorization: `Bearer ${anonKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_install: install.id, p_version: version, p_platform: os, p_events: batch }),
    });
    // 404: the server has no track_usage (PGRST202, the migration isn't applied yet). Stop for this session rather
    // than send the same batch on every launch; any other failure drops the batch as before.
    if (res.status === 404) {
      unavailable = true;
      queue = [];
      return 0;
    }
    if (!res.ok) return 0;
    const done = await readSent();
    for (const q of batch) done[q.name] = q.day;
    await AsyncStorage.setItem(SENT_KEY, JSON.stringify(done)).catch(() => {});
    return batch.length;
  } catch {
    return 0;
  }
}

/**
 * At launch: count the first open (once ever) and the day's open. The install id is made on the first send, so a phone
 * that never sends (demo, turned off) never gets one.
 */
export function startUsage(): void {
  track('first_open');
  track('app_open');
}

type Watched = Pick<FamilyState, 'familyId' | 'currentMemberId' | 'checkIns' | 'coach' | 'boundaries' | 'goals' | 'trustSteps' | 'scripts' | 'pacts'>;
const added = <T extends { id: string }>(before: T[] | undefined, after: T[] | undefined, mine: (x: T) => boolean) => {
  const had = new Set((before ?? []).map((x) => x.id));
  return (after ?? []).some((x) => !had.has(x.id) && mine(x));
};

/**
 * The funnel steps one change of the family's data on this phone shows: this person's first check-in, first Coach
 * question, first plan item (a line, goal, trust step, our words, or the pact). Only between two copies of the same
 * family (a family that just loaded or changed adds nothing), and only what this person did themselves.
 */
export function eventsFromChange(prev: Watched | null | undefined, next: Watched): UsageEvent[] {
  if (!prev || !prev.familyId || prev.familyId !== next.familyId || !next.currentMemberId) return [];
  const me = next.currentMemberId;
  const out: UsageEvent[] = [];
  if (added(prev.checkIns, next.checkIns, (c) => c.memberId === me)) out.push('first_check_in');
  if (added(prev.coach, next.coach, (m) => m.from === 'me')) out.push('first_coach_question');
  if (
    added(prev.boundaries, next.boundaries, (b) => b.ownerId === me) ||
    added(prev.goals, next.goals, (g) => g.ownerId === me) ||
    added(prev.trustSteps, next.trustSteps, (s) => s.createdBy === me) ||
    added(prev.scripts, next.scripts, (s) => s.createdBy === me) ||
    added(prev.pacts, next.pacts, (p) => p.updatedBy === me)
  ) out.push('first_plan_item');
  return out;
}

/** Tests only. */
export function resetUsage(): void {
  queue = [];
  if (timer) clearTimeout(timer);
  timer = null;
  active = false;
  unavailable = false;
  off = null;
  sent = null;
}
