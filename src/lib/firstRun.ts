import AsyncStorage from '@react-native-async-storage/async-storage';
import type { FamilyFocus, FamilyStage, Role } from '@/types';

/**
 * First run (7.0, "useful for one person first"): the first screen after sign-up asks "What's happening?". Each answer
 * says how the family starts (where things are and what's hardest, which pick the first step), and Today opens with
 * words and a plan for that answer, for this one person, before anyone else is invited.
 */

/** What a family helper can say is happening. */
export const HELPER_SITUATIONS = ['using', 'scary', 'money', 'treatment', 'recovery', 'myself'] as const;
export type HelperSituation = (typeof HELPER_SITUATIONS)[number];
/** Every answer that starts a family here: a helper's, or the person in recovery's own. */
export type Situation = HelperSituation | 'inRecovery';
export const SITUATIONS: readonly Situation[] = [...HELPER_SITUATIONS, 'inRecovery'];
export const isSituation = (v: unknown): v is Situation => typeof v === 'string' && (SITUATIONS as readonly string[]).includes(v);

/**
 * How each answer starts the family. `stage` when the answer says where things are (the family is made with it, and
 * Today doesn't ask again); without one ("something scary happened", money, "support for myself") the family starts
 * as "still using" and Today asks where things are, as before. `focus` (what's hardest) picks the first step either way.
 */
export const SITUATION_START: Record<Situation, { stage?: FamilyStage; focus?: FamilyFocus; role?: Role }> = {
  using: { stage: 'active', focus: 'treatment' },
  scary: { focus: 'safety' },
  money: { focus: 'money' },
  treatment: { stage: 'treatment', focus: 'treatment' },
  recovery: { stage: 'recovery', focus: 'relapse' },
  myself: { focus: 'myself' },
  inRecovery: { role: 'recovery' },
};

/**
 * What createFamily gets for a helper's answer: the stage and focus when the answer gives the stage, else "still
 * using" alone (without a stage the store would start the day count today; Today asks where things are).
 */
export function familyStart(situation: Situation | null): { stage: FamilyStage; focus?: FamilyFocus } {
  const s = situation ? SITUATION_START[situation] : undefined;
  return s?.stage ? { stage: s.stage, focus: s.focus } : { stage: 'active' };
}

/** The days field: shown for an answer that says the loved one has stopped (in treatment, or in recovery). */
export const asksDaysFor = (situation: Situation | null) => situation === 'treatment' || situation === 'recovery';

/** The words they typed, kept on this phone for Today's first card (cut to what a Coach question takes). */
export const OWN_WORDS_MAX = 1500;

export interface FirstRun {
  familyId: string;
  situation: Situation;
  /** Their own words (optional), sent to the Coach only when they tap to send them. */
  text: string;
  at: string;
  /** They sent their words to the Coach from the card. */
  asked?: boolean;
}

const KEY = 'fb.firstRun';

export async function saveFirstRun(run: FirstRun): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify({ ...run, text: run.text.slice(0, OWN_WORDS_MAX) })).catch(() => {});
}

/** The first-run answer for this family (made on this phone), or null. */
export async function readFirstRun(familyId?: string | null): Promise<FirstRun | null> {
  if (!familyId) return null;
  const v = await AsyncStorage.getItem(KEY).catch(() => null);
  if (!v) return null;
  try {
    const r = JSON.parse(v) as Partial<FirstRun>;
    if (r && r.familyId === familyId && isSituation(r.situation)) {
      return { familyId, situation: r.situation, text: typeof r.text === 'string' ? r.text : '', at: typeof r.at === 'string' ? r.at : '', asked: r.asked === true };
    }
  } catch {
    /* unreadable: nothing */
  }
  return null;
}

export async function markFirstRunAsked(familyId: string): Promise<void> {
  const r = await readFirstRun(familyId);
  if (r) await AsyncStorage.setItem(KEY, JSON.stringify({ ...r, asked: true })).catch(() => {});
}

/** "Got it": the card goes, and their words with it. */
export async function clearFirstRun(): Promise<void> {
  await AsyncStorage.removeItem(KEY).catch(() => {});
}

/** The words count as today's (for the crisis step) for a day after they were typed. */
export const typedWithinADay = (at: string, now = Date.now()) => {
  const t = Date.parse(at);
  return Number.isFinite(t) && now - t >= -60e3 && now - t < 864e5;
};

/**
 * Onboarding milestones. SEAM for track B (usage analytics): point this at `track()` once it exists. Names only, never
 * what anyone typed.
 */
export type OnboardingMilestone = 'situation_picked' | 'onboarding_finished' | 'first_plan_seen' | 'first_plan_coach' | 'first_plan_done';
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function milestone(_name: OnboardingMilestone): void {
  // Intentionally empty until track B's analytics land (7.0 plan item 7).
}
