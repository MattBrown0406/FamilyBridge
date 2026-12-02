import { isFamilyHelper, TOOLS, type ToolKey } from '@/data/tools';
import { locksNewRequests, requesterMustAct } from '@/lib/moneyTypes';
import type { FamilyStage, FinanceRequest, FinanceRules } from '@/types';

/**
 * FamilyBridge 7.0, "six jobs instead of forty screens" (docs/7.0/PLAN.md): which hub every former Tools entry lives in,
 * and what each hub puts first for this person at this stage. Pure rules only; the screens are app/(tabs)/plan.tsx,
 * talk.tsx, life.tsx and app/whats-going-on.tsx.
 *
 * Nothing is ever removed: what doesn't fit the stage folds under "More of the plan" / "Everything else", one tap away.
 * Who may see what is unchanged from the Tools tab: a family-helper tool (TOOLS[].helpersOnly) never shows for the person
 * in recovery or a professional member (their screens refuse them anyway).
 */

export type Hub = 'plan' | 'talk' | 'life' | 'whatsGoingOn' | 'help';

/** Where every former Tools entry lives now. A Record over ToolKey: a new tool that isn't placed fails typecheck. */
export const HUB_HOME: Record<ToolKey, Hub> = {
  // Our plan: the living document, and how the family works together on it.
  pact: 'plan', boundaries: 'plan', treatment: 'plan', trust: 'plan', relapse: 'plan', aftercare: 'plan', goals: 'plan',
  alignment: 'plan', ask: 'plan', program: 'plan', meeting: 'plan', family: 'plan',
  // Talk: before → during → after, plus checking a message.
  rehearse: 'talk', letters: 'talk', liveCoach: 'talk', outreach: 'talk',
  // Daily life (+ Money).
  checkin: 'life', wins: 'life', meetings: 'life', finder: 'life', medications: 'life', appointments: 'life', documents: 'life',
  location: 'life', tests: 'life', care: 'life', professionals: 'life', directory: 'life', support: 'life', finances: 'life',
  // What's going on.
  insights: 'whatsGoingOn', radar: 'whatsGoingOn',
  // Help now (the Help tab).
  crisis: 'help', naloxone: 'help', rightNow: 'help',
};

/** Whether this person may see a tool (the Tools tab's rule: family-helper tools only for family helpers). */
export function allowed(role: string, key: ToolKey): boolean {
  const tool = TOOLS.find((x) => x.key === key);
  return !!tool && !(tool.helpersOnly && !isFamilyHelper(role));
}

const keep = <T extends ToolKey>(role: string, keys: readonly T[]) => keys.filter((k) => allowed(role, k));
const without = <T>(all: readonly T[], taken: readonly T[]) => all.filter((k) => !taken.includes(k));

/* ---------- Our plan ---------- */

export type PlanSection = 'pact' | 'boundaries' | 'treatment' | 'trust' | 'relapse' | 'aftercare' | 'goals';
/** The plan's sections in their usual order (a family that hasn't chosen its stage sees them all, in this order). */
export const PLAN_SECTIONS: readonly PlanSection[] = ['pact', 'boundaries', 'goals', 'treatment', 'trust', 'relapse', 'aftercare'];

/** What each stage puts first, most useful first. The rest folds under "More of the plan". */
export const PLAN_STAGE: Record<FamilyStage, readonly PlanSection[]> = {
  // Still using: what we agree on, the lines we hold, and a plan ready for the moment they say yes.
  active: ['pact', 'boundaries', 'treatment', 'goals'],
  // In treatment: the family's own agreements, and getting ready for when they come home.
  treatment: ['pact', 'boundaries', 'aftercare', 'relapse', 'goals'],
  // Early recovery: trust earned back, a plan for a slip, and the plan from treatment.
  recovery: ['trust', 'relapse', 'pact', 'boundaries', 'aftercare', 'goals'],
};

/** The plan's sections for this person: `main` in the stage's order, `more` folded (never removed). */
export function planSections(role: string, stage: FamilyStage | undefined): { main: PlanSection[]; more: PlanSection[] } {
  const mine = keep(role, PLAN_SECTIONS);
  if (!stage) return { main: mine, more: [] };
  const main = keep(role, PLAN_STAGE[stage]);
  return { main, more: without(mine, main) };
}

/** How the family works on the plan together (as the Together tab had them): helpers' cards, then the family meeting. */
export type TogetherItem = 'alignment' | 'ask' | 'program' | 'meeting';
export const PLAN_TOGETHER: readonly TogetherItem[] = ['alignment', 'ask', 'program', 'meeting'];
export const planTogether = (role: string): TogetherItem[] => keep(role, PLAN_TOGETHER);

/* ---------- Talk ---------- */

/** Talk's items. Keys that aren't Tools entries (they were reached from the Coach) have their own routes below. */
export type TalkItem = 'talkPlan' | 'rehearse' | 'letters' | 'liveCoach' | 'debrief' | 'replyCheck' | 'outreach';
export type TalkStep = 'before' | 'during' | 'after' | 'check';
export const TALK_STEPS: readonly TalkStep[] = ['before', 'during', 'after', 'check'];

export const TALK_ROUTES: Record<TalkItem, string> = {
  talkPlan: '/tools/talk-plan',
  rehearse: '/tools/rehearse',
  letters: '/tools/letters',
  liveCoach: '/tools/live-coach',
  debrief: '/tools/talk-debrief',
  replyCheck: '/tools/reply-check',
  outreach: '/tools/outreach',
};

/** Live Coaching's three ways in: a talk in person, a phone call (live-coach's ?setting=), or a text (Check my reply). */
export const LIVE_WAYS = [
  { key: 'inPerson', href: { pathname: '/tools/live-coach', params: { setting: 'in_person' } } },
  { key: 'phone', href: { pathname: '/tools/live-coach', params: { setting: 'phone' } } },
  { key: 'text', href: '/tools/reply-check' },
] as const;

/**
 * The family helpers' talk tools: plan a talk, "How did it go?" and Check my reply (Live Coaching's "text" way). As in
 * 6.3.2's Coach screen (and coachRoutes' HELPER_ONLY), the person in recovery doesn't get them.
 */
const HELPERS_TALK: ReadonlySet<TalkItem> = new Set<TalkItem>(['talkPlan', 'debrief', 'replyCheck']);

/** Live Coaching's ways in for this person: the "text" way is Check my reply, a helper's tool. */
export const liveWays = (role: string) => LIVE_WAYS.filter((w) => w.key !== 'text' || role !== 'recovery');

const TALK_FLOW: Record<TalkStep, readonly TalkItem[]> = {
  before: ['talkPlan', 'rehearse', 'letters'],
  during: ['liveCoach'],
  after: ['debrief'],
  check: ['replyCheck', 'outreach'],
};

/** A Talk item's Tools entry, when it has one (its helpers-only and stage rules then apply). */
const TALK_TOOL: Partial<Record<TalkItem, ToolKey>> = { rehearse: 'rehearse', letters: 'letters', liveCoach: 'liveCoach', outreach: 'outreach' };

/**
 * Talk for this person: each step's items in flow order. Letters are for the time before an intervention: once the
 * family chose another stage they fold under `more` (still one tap away).
 */
export function talkFlow(role: string, stage: FamilyStage | undefined): { steps: { step: TalkStep; items: TalkItem[] }[]; more: TalkItem[] } {
  const ok = (k: TalkItem) => {
    if (role === 'recovery' && HELPERS_TALK.has(k)) return false;
    const tool = TALK_TOOL[k];
    return !tool || allowed(role, tool);
  };
  const later = (k: TalkItem) => k === 'letters' && !!stage && stage !== 'active';
  const steps = TALK_STEPS.map((step) => ({ step, items: TALK_FLOW[step].filter((k) => ok(k) && !later(k)) })).filter((s) => s.items.length);
  const more = TALK_STEPS.flatMap((s) => TALK_FLOW[s]).filter((k) => ok(k) && later(k));
  return { steps, more };
}

/* ---------- Daily life ---------- */

export type LifeItem = 'checkin' | 'wins' | 'meetings' | 'finder' | 'medications' | 'appointments' | 'documents' | 'location' | 'tests' | 'care' | 'professionals' | 'directory' | 'support';
/** Everything on Life (Money is its own section), in the usual order for "Everything else". */
export const LIFE_ITEMS: readonly LifeItem[] = ['checkin', 'meetings', 'finder', 'appointments', 'medications', 'tests', 'wins', 'documents', 'location', 'care', 'professionals', 'directory', 'support'];

/** What fits each stage first, most useful first (the rest is under "Everything else"). */
export const LIFE_STAGE: Record<FamilyStage, readonly LifeItem[]> = {
  // Still using: looking after yourself, support, and who can help.
  active: ['checkin', 'support', 'finder', 'directory', 'care', 'documents'],
  // In treatment: the program's team, appointments, and the family's own support.
  treatment: ['professionals', 'appointments', 'checkin', 'support', 'documents', 'finder'],
  // Early recovery: everyday check-ins and the routine that keeps recovery going.
  recovery: ['checkin', 'meetings', 'appointments', 'medications', 'tests', 'wins', 'location'],
};
/** A family that hasn't chosen its stage. */
export const LIFE_DEFAULT: readonly LifeItem[] = ['checkin', 'meetings', 'finder', 'appointments', 'care', 'documents'];
/** The person in recovery logs these themselves, whatever the stage (the Tools tab never filtered their own tools). */
export const LIFE_MINE: readonly LifeItem[] = ['checkin', 'meetings', 'appointments', 'medications', 'tests', 'wins'];

/**
 * Life for this person: `first` fits the stage (for the person in recovery, what they log themselves); `rest` is every
 * other item, in the usual order. A family connected to a practice gets Our Professionals first.
 */
export function lifeView(role: string, stage: FamilyStage | undefined, connected = false): { first: LifeItem[]; rest: LifeItem[] } {
  const mine = keep(role, LIFE_ITEMS);
  let first = keep(role, role === 'recovery' ? LIFE_MINE : stage ? LIFE_STAGE[stage] : LIFE_DEFAULT);
  if (connected && mine.includes('professionals')) first = ['professionals', ...first.filter((k) => k !== 'professionals')];
  return { first, rest: without(mine, first) };
}

/* ---------- What's going on ---------- */

export type WgoItem = 'shifts' | 'insights' | 'patterns' | 'radar' | 'progress';

/**
 * What's going on for this person. Insights, what changed lately and family patterns are the family helpers' (the
 * person in recovery never sees them); the radar is everyone's (its screen shows the person in recovery their own part
 * unless the family shared it); progress (outcomes) is everyone's once its screen ships.
 */
export function whatsGoingOn(role: string, progressReady: boolean): WgoItem[] {
  const helper = isFamilyHelper(role);
  const items: WgoItem[] = helper ? ['shifts', 'insights', 'patterns', 'radar'] : ['radar'];
  return progressReady ? [...items, 'progress'] : items;
}

/**
 * Warning signs logged in the last two weeks, as the radar would show them to this person: a family helper sees the
 * family's; anyone else (the person in recovery, a professional) only their own unless the radar was shared with them.
 */
export function recentSigns(observations: readonly { memberId: string; createdAt: string }[], role: string, meId: string, radarShared: boolean, now = Date.now()): number {
  const all = isFamilyHelper(role) || radarShared;
  return observations.filter((o) => (all || o.memberId === meId) && now - Date.parse(o.createdAt) < 14 * 86_400_000).length;
}

/* ---------- With a hub switched off ---------- */

/**
 * What the AI Coach screen offers about talks itself (its mode cards and buttons; 6.3.2's rules): Live Coaching for
 * everyone, and practice, plan a talk, "How did it go?" and Check my reply for everyone but the person in recovery.
 */
export const coachScreenTalk = (role: string): TalkItem[] => (role === 'recovery' ? ['liveCoach'] : ['liveCoach', 'rehearse', 'talkPlan', 'debrief', 'replyCheck']);

/**
 * With a hub's feature switch off, what Life shows so nothing it held is lost:
 * - whats_going_on off (no card leads to What's going on): its parts as tiles (what changed lately and family patterns
 *   are on the Insights screen, so Insights covers them), with the family at a glance;
 * - talk_tab off (the AI Coach has its tab back): every Talk item the Coach screen doesn't offer (letters, outreach).
 */
export function switchedOffOnLife(role: string, stage: FamilyStage | undefined, on: { whatsGoingOn: boolean; talkTab: boolean }, progressReady: boolean): { wgo: WgoItem[]; talk: TalkItem[] } {
  const wgo = on.whatsGoingOn ? [] : whatsGoingOn(role, progressReady).filter((k) => k !== 'shifts' && k !== 'patterns');
  const flow = talkFlow(role, stage);
  const coach = coachScreenTalk(role);
  const talk = on.talkTab ? [] : [...flow.steps.flatMap((s) => s.items), ...flow.more].filter((k) => !coach.includes(k));
  return { wgo, talk };
}

/* ---------- Help now ---------- */

/** The Help tab's quick links beside Crisis & Safety (Right now is the family helpers' 60-second plan). */
export const helpLinks = (role: string): ('rightNow' | 'naloxone')[] => keep(role, ['rightNow', 'naloxone'] as const);

/* ---------- Money ---------- */

/** What the Money section says at a glance. Counts only; the money screen has the details. */
export interface MoneySummary {
  /** Requests still waiting for votes. */
  pending: number;
  /** Approved requests whose receipt still keeps someone from asking again (sent or not). */
  receiptsWaiting: number;
  /** This person owes a receipt (or a new photo) before they can ask again. */
  iOwe: boolean;
}

export function moneySummary(requests: readonly FinanceRequest[], rules: Partial<FinanceRules> | null | undefined, meId: string): MoneySummary {
  const waiting = requests.filter((r) => locksNewRequests(r, rules));
  return {
    pending: requests.filter((r) => r.status === 'pending').length,
    receiptsWaiting: waiting.length,
    iOwe: waiting.some((r) => r.requesterId === meId && requesterMustAct(r)),
  };
}
