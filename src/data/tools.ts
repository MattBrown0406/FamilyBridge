import type { Href } from 'expo-router';
import type { IconName } from '@/components/ui';
import { colors } from '@/theme';
import type { FamilyStage } from '@/types';

/** Stable group ids; display text lives in the `tools` namespace under `groups.<id>`. */
export type ToolGroup = 'accountability' | 'samePage' | 'wellbeing' | 'safety';
export const TOOL_GROUPS: readonly ToolGroup[] = ['accountability', 'samePage', 'wellbeing', 'safety'];

export type ToolKey = 'finances' | 'meetings' | 'appointments' | 'medications' | 'boundaries' | 'goals' | 'relapse' | 'meeting' | 'checkin' | 'wins' | 'care' | 'crisis' | 'family' | 'professionals' | 'liveCoach' | 'insights' | 'tests' | 'aftercare' | 'letters' | 'rehearse' | 'alignment' | 'pact' | 'ask' | 'program' | 'treatment' | 'trust' | 'support' | 'rightNow' | 'outreach' | 'radar' | 'naloxone' | 'finder' | 'location' | 'documents' | 'directory';

/** Title/blurb display text lives in the `tools` namespace under `items.<key>.{title,blurb}`. */
export interface ToolDef {
  key: ToolKey;
  icon: IconName;
  color: string;
  href: Href;
  group: ToolGroup;
  /** Hidden from the person in recovery (family-helper tools). */
  helpersOnly?: boolean;
  /** Stages this tool is for; shown at every stage when absent. Others are one tap away under "Show all tools". */
  stages?: FamilyStage[];
}

const LATER: FamilyStage[] = ['treatment', 'recovery'];

/** The tools for this person and this stage, and how many more "Show all tools" would add. */
/**
 * Family helpers for the TOOLS LIST: everyone in the family but the person in recovery and a professional who is a member.
 * (The server's is_family_helper still lets a professional member read and write helper tables; this only keeps helper
 * tools out of their list, since those screens show them a "family helpers only" note.)
 */
export const isFamilyHelper = (role: string) => role !== 'recovery' && role !== 'professional';

export function toolsFor(role: string, stage: FamilyStage | undefined, showAll = false): { shown: ToolDef[]; hidden: number } {
  // The family helpers' tools (Before you say yes, the Alignment Check, Right now, the program…) refuse anyone else.
  const helper = isFamilyHelper(role);
  const mine = TOOLS.filter((x) => !(x.helpersOnly && !helper));
  // The person in recovery (and a professional) always sees all of their own tools: they log tests, medicines and
  // appointments themselves, and only helpers can change the family's stage.
  const shown = showAll || !stage || !helper ? mine : mine.filter((x) => !x.stages || x.stages.includes(stage));
  return { shown, hidden: mine.length - shown.length };
}

/**
 * The stage the family chose, or undefined while it is only the starting "still using" (families from before
 * stage-first setup, a starter who tapped "Not now"): a stage other than the default, or one saved with what's hardest.
 */
export const chosenStage = (s: { stage: FamilyStage; focus?: string | null }): FamilyStage | undefined => (s.stage !== 'active' || s.focus ? s.stage : undefined);

/**
 * What the Tools tab lists for this person: the stage filter (as before), and for a family helper in a family that chose
 * its stage, that stage's tools first. Nobody else gets a "Start with these" (it is made for helpers, who can change the
 * stage); for them the order stays as it was.
 */
export function toolsView(role: string, stage: FamilyStage | undefined, showAll = false) {
  const { shown, hidden } = toolsFor(role, stage, showAll);
  const filters = toolsFor(role, stage, false).hidden > 0;
  const { first, rest } = orderForStage(shown, isFamilyHelper(role) ? stage : undefined);
  return { first, rest, hidden, filters };
}

/**
 * The tools that matter most at each stage, most useful first. The Tools tab lists them first ("Start with these") and
 * sorts each group by them; it only reorders, never hides (the stage filter above is separate). Keys a person doesn't
 * have (a helper's tool, for the person in recovery) are skipped.
 */
export const STAGE_FIRST: Record<FamilyStage, readonly ToolKey[]> = {
  // Still using: one voice on asks, hard moments, and getting ready for the talk.
  active: ['ask', 'rightNow', 'alignment', 'rehearse', 'outreach', 'boundaries', 'treatment', 'letters', 'naloxone'],
  // In treatment: the family's own work while they're away, and getting ready for when they come home.
  treatment: ['program', 'meeting', 'aftercare', 'professionals', 'appointments', 'boundaries', 'ask', 'rehearse'],
  // Early recovery: rebuilding trust, a plan for a slip, and everyday check-ins.
  recovery: ['trust', 'relapse', 'checkin', 'radar', 'meetings', 'appointments', 'tests', 'meeting'],
};

/** How many of the stage's tools go in "Start with these" at the top of Tools. */
export const STAGE_FIRST_COUNT = 4;

/**
 * Orders tools for a stage: `first` is up to STAGE_FIRST_COUNT of the stage's tools (in its order), `rest` is every other
 * tool, its stage tools first and the rest in their usual order. Together they are exactly the tools given.
 */
export function orderForStage<T extends { key: ToolKey }>(tools: readonly T[], stage: FamilyStage | undefined): { first: T[]; rest: T[] } {
  if (!stage) return { first: [], rest: [...tools] };
  const order = STAGE_FIRST[stage];
  const rank = (k: ToolKey) => {
    const i = order.indexOf(k);
    return i < 0 ? order.length : i;
  };
  const sorted = tools.map((x, i) => ({ x, i })).sort((a, b) => rank(a.x.key) - rank(b.x.key) || a.i - b.i).map((e) => e.x);
  const first = sorted.filter((x) => order.includes(x.key)).slice(0, STAGE_FIRST_COUNT);
  return { first, rest: sorted.filter((x) => !first.includes(x)) };
}

export const TOOLS: ToolDef[] = [
  { key: 'finances', icon: 'wallet', color: colors.sage, href: '/tools/finances', group: 'accountability' },
  { key: 'meetings', icon: 'people', color: colors.bridge, href: '/tools/meetings', group: 'accountability' },
  { key: 'finder', icon: 'search', color: colors.bridge, href: '/tools/meeting-finder', group: 'accountability' },
  { key: 'location', icon: 'location', color: colors.sage, href: '/tools/location', group: 'accountability' },
  { key: 'tests', icon: 'flask', color: colors.plum, href: '/tools/drug-tests', group: 'accountability', stages: LATER },
  { key: 'appointments', icon: 'calendar', color: colors.coral, href: '/tools/appointments', group: 'accountability', stages: LATER },
  { key: 'medications', icon: 'medical', color: colors.plum, href: '/tools/medications', group: 'accountability', stages: LATER },
  { key: 'outreach', icon: 'chatbubbles', color: colors.bridge, href: '/tools/outreach', group: 'samePage', helpersOnly: true },
  { key: 'radar', icon: 'radio', color: colors.plum, href: '/tools/radar', group: 'samePage' },
  { key: 'alignment', icon: 'git-network', color: colors.plum, href: '/tools/alignment', group: 'samePage', helpersOnly: true },
  { key: 'pact', icon: 'ribbon', color: colors.plum, href: '/tools/pact', group: 'samePage' },
  { key: 'ask', icon: 'hand-left', color: colors.plum, href: '/tools/ask', group: 'samePage', helpersOnly: true },
  { key: 'program', icon: 'school', color: colors.bridge, href: '/tools/program', group: 'samePage', helpersOnly: true },
  { key: 'insights', icon: 'sparkles', color: colors.plum, href: '/tools/insights', group: 'samePage', helpersOnly: true },
  { key: 'boundaries', icon: 'shield-checkmark', color: colors.plum, href: '/tools/boundaries', group: 'samePage' },
  { key: 'goals', icon: 'flag', color: colors.sunrise, href: '/tools/goals', group: 'samePage' },
  { key: 'relapse', icon: 'git-branch', color: colors.coral, href: '/tools/relapse-plan', group: 'samePage', stages: LATER },
  { key: 'aftercare', icon: 'document-text', color: colors.bridge, href: '/tools/aftercare', group: 'samePage', stages: LATER },
  { key: 'documents', icon: 'folder-open', color: colors.bridge, href: '/tools/documents', group: 'samePage' },
  { key: 'letters', icon: 'mail', color: colors.plum, href: '/tools/letters', group: 'samePage', helpersOnly: true, stages: ['active'] },
  { key: 'meeting', icon: 'people-circle', color: colors.bridge, href: '/tools/family-meeting', group: 'samePage' },
  { key: 'rehearse', icon: 'chatbubbles', color: colors.bridge, href: '/tools/rehearse', group: 'wellbeing', helpersOnly: true },
  { key: 'liveCoach', icon: 'ear', color: colors.plum, href: '/tools/live-coach', group: 'wellbeing' },
  // Written for relatives (Al-Anon, Nar-Anon, a counselor of your own): not on the list of the person in recovery.
  { key: 'support', icon: 'heart-circle', color: colors.coral, href: '/tools/support', group: 'wellbeing', helpersOnly: true },
  { key: 'checkin', icon: 'heart', color: colors.coral, href: '/tools/check-in', group: 'wellbeing' },
  { key: 'wins', icon: 'trophy', color: colors.sunrise, href: '/tools/wins', group: 'wellbeing', stages: LATER },
  { key: 'professionals', icon: 'briefcase', color: colors.bridgeDeep, href: '/tools/professionals', group: 'samePage' },
  { key: 'directory', icon: 'compass', color: colors.bridge, href: '/tools/find-professional', group: 'samePage', helpersOnly: true },
  { key: 'rightNow', icon: 'flash', color: colors.coral, href: '/tools/right-now', group: 'safety', helpersOnly: true },
  { key: 'naloxone', icon: 'medkit', color: colors.sage, href: '/tools/naloxone', group: 'safety' },
  { key: 'treatment', icon: 'medkit', color: colors.sage, href: '/tools/treatment-plan', group: 'safety', helpersOnly: true, stages: ['active', 'recovery'] },
  { key: 'trust', icon: 'trending-up', color: colors.sage, href: '/tools/trust', group: 'samePage', stages: LATER },
  { key: 'care', icon: 'call', color: colors.bridge, href: '/tools/care-team', group: 'safety' },
  { key: 'crisis', icon: 'medkit', color: colors.coral, href: '/tools/crisis', group: 'safety' },
  { key: 'family', icon: 'person-add', color: colors.muted, href: '/tools/family', group: 'safety' },
];
