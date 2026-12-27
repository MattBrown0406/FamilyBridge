import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { supabase } from '@/lib/supabase';

/**
 * Feature switches (7.0): turn a feature on or off without a build, for everyone, for families at one stage, or for one
 * family (supabase/migrations/20261201000000_feature_switches.sql). Every switch has a default coded here: a key the
 * server has no row for, an app with no network, or a copy kept from long ago all fall back to it.
 *
 * To add a switch: add its key and default below (and, if Matt should see it described, a line in
 * locales/<lang>/switches.json under keys.<key>). Server code reads the same rows with feature_on(key, family, default).
 */
export const SWITCH_DEFAULTS = {
  /** Today: "Tell me what happened" opens the Coach (the front door). */
  coach_front_door: true,
  /** Today: one next step instead of a dashboard. */
  one_next_step: true,
  /** The AI crisis check behind the word check (src/lib/crisisCheck.ts). Off: the word check alone, as before. */
  ai_crisis_check: true,
  /** The Talk tab (plan, practice, Live Coaching, debrief, reply check, letters in one place). */
  talk_tab: true,
  /** "What's going on" (insights, radar, patterns, outcomes in one place). */
  whats_going_on: true,
  /** The family's own progress (outcomes proof). */
  family_progress: true,
  /** Enabled by the migration that installs helper_programs. */
  family_programs: false,
  /** Enabled when the shared practice and family program API is installed. */
  organization_programs: false,
  /** Requires a verified source, current organization clearance and a recipient binding. */
  clinical_updates: false,
  aftercare_progress: false,
  program_guide: false,
  support_center: false,
  provider_lab_alerts: false,
  /** The practice report's outcome measures (alignment, lines held, treatment started). */
  practice_outcomes: true,
  /**
   * Edits made offline kept on the phone and sent when it is back online (src/data/writeQueue.ts). Off: saves behave as
   * before 7.0 (an offline or failed save is undone with its error); edits already waiting are still sent.
   */
  offline_queue: true,
  /** Anonymous usage counts (src/lib/usage.ts). Each person can also turn them off in Family settings. */
  usage_analytics: true,
  /** Help in a crisis: always on (PROTECTED). Listed so screens can ask, but no row can turn it off. */
  crisis_help: true,
  /** The Help tab: always on (PROTECTED). */
  help_tab: true,
} as const satisfies Record<string, boolean>;

export type SwitchKey = keyof typeof SWITCH_DEFAULTS;
export type Switches = Record<SwitchKey, boolean>;
export const SWITCH_KEYS = Object.keys(SWITCH_DEFAULTS) as SwitchKey[];

/** Crisis and help features: on whatever the server, an old copy or a missing network says. */
export const PROTECTED: ReadonlySet<SwitchKey> = new Set<SwitchKey>(['crisis_help', 'help_tab']);

/**
 * Switches only a practice's screens read (the practice report). A practice account has no family, so the server
 * answers it with the row for everyone (my_feature_switches): a row for a stage or for one family is never read. The
 * admin's screen offers only "Everyone" for these.
 */
export const PRACTICE_SIDE: ReadonlySet<SwitchKey> = new Set<SwitchKey>(['practice_outcomes']);

/** The set the app uses: the server's answer for known keys (true/false only), the coded default for the rest. */
export function resolveSwitches(remote: unknown): Switches {
  const r = remote && typeof remote === 'object' && !Array.isArray(remote) ? (remote as Record<string, unknown>) : {};
  const out = { ...SWITCH_DEFAULTS } as Switches;
  for (const k of SWITCH_KEYS) {
    if (PROTECTED.has(k)) continue;
    if (typeof r[k] === 'boolean') out[k] = r[k] as boolean;
  }
  return out;
}

export const CACHE_KEY = 'familybridge:switches:v1';
/** The copy kept for offline: whose it is (the family, or '' for an account without one) and the server's rows. */
interface Cached {
  family: string;
  switches: Record<string, unknown>;
  at: number;
}

let current: Switches = resolveSwitches(null);
let loadedFor: string | null = null;
let seq = 0;
const listeners = new Set<() => void>();
const publish = (next: Switches) => {
  if (SWITCH_KEYS.every((k) => next[k] === current[k])) return;
  current = next;
  listeners.forEach((l) => l());
};

/** The current value of a switch, outside React (libraries). */
export const featureOn = (key: SwitchKey): boolean => (PROTECTED.has(key) ? true : current[key]);
/** The whole current set (tests, the admin screen). */
export const currentSwitches = (): Switches => ({ ...current });

async function readCache(): Promise<Cached | null> {
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && typeof v.family === 'string' && v.switches && typeof v.switches === 'object' ? (v as Cached) : null;
  } catch {
    return null;
  }
}

/**
 * Read the switches for this account's family: the kept copy first (if it is this family's), then the server. Call at
 * launch and whenever the family changes (`family`: its id, '' for none, null while signed out or in a demo). Never
 * throws; a failed read keeps what is already in use.
 */
export async function loadFeatureSwitches(family: string | null): Promise<void> {
  const mine = ++seq;
  if (family === null) {
    // Signed out, or a demo: the coded defaults.
    loadedFor = null;
    publish(resolveSwitches(null));
    return;
  }
  if (loadedFor !== family) {
    const cached = await readCache();
    if (mine !== seq) return;
    publish(resolveSwitches(cached && cached.family === family ? cached.switches : null));
  }
  if (!supabase) return;
  try {
    const { data, error } = await supabase.rpc('my_feature_switches');
    if (mine !== seq || error || !data || typeof data !== 'object') return;
    const answer = data as { family?: unknown; switches?: unknown };
    const switches = answer.switches && typeof answer.switches === 'object' && !Array.isArray(answer.switches) ? (answer.switches as Record<string, unknown>) : {};
    loadedFor = family;
    publish(resolveSwitches(switches));
    const keep: Cached = { family, switches, at: Date.now() };
    await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(keep)).catch(() => {});
  } catch {
    /* Offline or an older server (no my_feature_switches): keep the copy or the defaults. */
  }
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Whether a feature is on for this family right now (re-renders when the switches are read again). */
export function useFeature(key: SwitchKey): boolean {
  return useSyncExternalStore(subscribe, () => featureOn(key), () => featureOn(key));
}

/** Tests only: back to the defaults, nothing loaded. */
export function resetFeatureSwitches(): void {
  seq++;
  loadedFor = null;
  current = resolveSwitches(null);
}
