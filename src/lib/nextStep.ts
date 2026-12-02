import type { FamilyStage, Role } from '@/types';

/**
 * Today's ONE next step (7.0): the single most useful thing for this person in this family right now, picked from what
 * Today already works out (its to-dos) and a few facts around them. Pure: Today gathers the facts, this ranks them.
 *
 * The order, first wins:
 * 1. Safety. Words that look like an emergency, a safety warning in the latest Family Insights read, an overdose-risk
 *    window with no usable naloxone, warning signs adding up. Crisis always wins and can't be put aside.
 * 2. The loved one asking for help (the window may be open).
 * 3. Someone waiting on this person: asked where they are, a relative struggling, someone asking to join, a practice's
 *    recommended next step to decide, a money request to decide, a receipt to look at or to send, an appointment to
 *    check in on, family messages not read, a new message from the care team.
 * 4. A new family's first step (from what they said is happening at sign-up).
 * 5. Today's own, time-bound things: an appointment today, a family meeting in the next day, their outreach day,
 *    doses left, today's check-in, naloxone to replace, tasks from the care team.
 * 6. The plan: the family agreement to sign, a boundary to answer, taking care of themselves, this month's Alignment
 *    Check, the part of the plan that isn't written yet for the stage, this week's lesson; then an overdose-risk window
 *    while naloxone is at hand (a reminder, no longer a crisis: it can be put aside).
 * 7. Everything else on the list (what changed lately, an answer to "where are you", a refill, a receipt waiting on a
 *    parent, a practice's recommendation a parent decides), then the offer to bring the family in.
 * 8. Nothing waiting: a calm suggestion for the stage (practise the words, write a letter, share a win), or for the
 *    person in recovery, their own progress.
 */

/** Kinds of to-do Today makes, and the steps that come from facts rather than a to-do. */
export type StepKind =
  | 'crisisWords' | 'insightSafety' | 'overdoseRisk' | 'huddle'
  | 'helpWindow'
  | 'locationAsked' | 'someoneStruggling' | 'joinRequest' | 'handoff' | 'moneyVote' | 'receiptToLook' | 'receiptOwed' | 'apptCheckIn' | 'unreadChat' | 'careMessage'
  | 'firstStep'
  | 'apptToday' | 'meetingSoon' | 'outreachDay' | 'doses' | 'checkIn' | 'kit' | 'careTask'
  | 'pactToSign' | 'boundaryToAgree' | 'carrying' | 'alignmentCheck' | 'planGap' | 'lesson' | 'overdoseWatch'
  | 'shift' | 'locationAnswered' | 'refill' | 'receiptWaiting' | 'handoffInfo' | 'invite'
  | 'restPractice' | 'restLetter' | 'restWin' | 'restProgress';

/**
 * The ranking, first wins. An overdose-risk to-do ('overdoseRisk') becomes 'overdoseWatch' while the family has usable
 * naloxone (see rankSteps): a reminder after the plan, not a crisis.
 */
export const STEP_ORDER: readonly StepKind[] = [
  'crisisWords', 'insightSafety', 'overdoseRisk', 'huddle',
  'helpWindow',
  'locationAsked', 'someoneStruggling', 'joinRequest', 'handoff', 'moneyVote', 'receiptToLook', 'receiptOwed', 'apptCheckIn', 'unreadChat', 'careMessage',
  'firstStep',
  'apptToday', 'meetingSoon', 'outreachDay', 'doses', 'checkIn', 'kit', 'careTask',
  'pactToSign', 'boundaryToAgree', 'carrying', 'alignmentCheck', 'planGap', 'lesson', 'overdoseWatch',
  'shift', 'locationAnswered', 'refill', 'receiptWaiting', 'handoffInfo', 'invite',
  'restPractice', 'restLetter', 'restWin', 'restProgress',
];

/** Safety steps: shown as "Safety first", never below anything else. */
export const CRISIS_KINDS: readonly StepKind[] = ['crisisWords', 'insightSafety', 'overdoseRisk', 'huddle'];

/** One of Today's to-dos, tagged with its kind (the title and words stay Today's own). */
export interface StepTodo {
  key: string;
  kind: StepKind;
  href: string;
}

/** The plan sections a family helper can start, by what's written so far. */
export interface PlanFacts {
  pact: boolean;
  boundaries: number;
  relapsePlan: boolean;
  trustSteps: number;
  /** The money rules were changed from the starting suggestion (nothing records an explicit save). */
  moneyRulesSet: boolean;
}

export type PlanSection = 'pact' | 'boundaries' | 'money' | 'relapse' | 'trust';

export interface NextStepFacts {
  role: Role;
  stage: FamilyStage;
  /** A family helper (not the person in recovery, not a professional). */
  helper: boolean;
  /** A parent or partner (or anyone while none has an account): sets the money rules. */
  canManage: boolean;
  /** Today's to-dos for this person, each tagged by kind. */
  todos: readonly StepTodo[];
  /** Words that look like an emergency, typed by this person in the last day (the regex check, as the Coach uses). */
  crisisWords?: boolean;
  /**
   * The latest Family Insights read (recent) carries a safety warning (helpers only, while Family Insights is on): its
   * 911/988 note is on the Insights screen, first.
   */
  insightSafety?: boolean;
  /** At least one naloxone kit in the family that hasn't expired. */
  naloxoneReady?: boolean;
  /** Family chat messages from others since this person last opened the chat here. */
  unreadChat?: number;
  /** A family meeting is scheduled in the next 24 hours. */
  meetingSoon?: boolean;
  /** The new family's first step, while it applies (FirstStepCard's rules). */
  firstStep?: { key: string; href: string } | null;
  /** What's written in the family's plan (helpers only; leave out to skip the plan step). */
  plan?: PlanFacts;
  /** Steps put aside for now ("Not now"), by key. They stay in the list below. Safety steps are never put aside. */
  skip?: readonly string[];
}

export interface NextStep {
  kind: StepKind;
  /** Unique: a to-do's own key, or the kind (plan steps: `plan-<section>`). */
  key: string;
  href: string;
  /** The to-do this step is (its title and words show on the card). */
  todoKey?: string;
  /** The plan section, for planGap. */
  section?: PlanSection;
  /** How many (unread messages). */
  count?: number;
}

const PLAN_HREF: Record<PlanSection, string> = {
  pact: '/tools/pact',
  boundaries: '/tools/boundaries',
  money: '/tools/finances',
  relapse: '/tools/relapse-plan',
  trust: '/tools/trust',
};

/** The first part of the plan that isn't written yet, for the stage. Only helpers start plan sections. */
export function planGap(stage: FamilyStage, plan: PlanFacts, canManage: boolean): PlanSection | null {
  const order: PlanSection[] =
    stage === 'recovery' ? ['relapse', 'trust', 'boundaries', 'money']
    : stage === 'treatment' ? ['boundaries', 'relapse', 'pact', 'money']
    : ['pact', 'boundaries', 'money'];
  const missing = (s: PlanSection) =>
    s === 'pact' ? !plan.pact
    : s === 'boundaries' ? plan.boundaries === 0
    : s === 'relapse' ? !plan.relapsePlan
    : s === 'trust' ? plan.trustSteps === 0
    // Only a parent or partner sets the money rules.
    : canManage && !plan.moneyRulesSet;
  return order.find(missing) ?? null;
}

/** The calm step when nothing is waiting. */
function restStep(f: NextStepFacts): NextStep {
  if (f.role === 'recovery') return { kind: 'restProgress', key: 'restProgress', href: '/tools/my-progress' };
  if (f.stage === 'treatment') return { kind: 'restLetter', key: 'restLetter', href: '/tools/letters' };
  if (f.stage === 'recovery') return { kind: 'restWin', key: 'restWin', href: '/tools/wins' };
  return { kind: 'restPractice', key: 'restPractice', href: '/tools/rehearse' };
}

/** Where a step sits in the ranking (lower comes first). */
const rank = (step: NextStep) => STEP_ORDER.indexOf(step.kind);

/** Every candidate step for this person right now, best first (skipped ones left out). */
export function rankSteps(f: NextStepFacts): NextStep[] {
  const out: NextStep[] = [];
  if (f.crisisWords) out.push({ kind: 'crisisWords', key: 'crisisWords', href: '/tools/crisis' });
  if (f.insightSafety && f.helper) out.push({ kind: 'insightSafety', key: 'insightSafety', href: '/tools/insights' });
  // An overdose-risk window is a crisis while the family has no usable naloxone. With a kit at hand it is a reminder
  // after the plan (it lasts up to a month after coming home): not "Safety first", and it can be put aside.
  for (const t of f.todos) out.push({ kind: t.kind === 'overdoseRisk' && f.naloxoneReady ? 'overdoseWatch' : t.kind, key: t.key, href: t.href, todoKey: t.key });
  if ((f.unreadChat ?? 0) > 0) out.push({ kind: 'unreadChat', key: 'unreadChat', href: '/(tabs)/chat', count: f.unreadChat });
  if (f.meetingSoon && f.role !== 'professional') out.push({ kind: 'meetingSoon', key: 'meetingSoon', href: '/tools/family-meeting' });
  if (f.firstStep) out.push({ kind: 'firstStep', key: `first-${f.firstStep.key}`, href: f.firstStep.href });
  const gap = f.helper && f.plan ? planGap(f.stage, f.plan, f.canManage) : null;
  if (gap) out.push({ kind: 'planGap', key: `plan-${gap}`, href: PLAN_HREF[gap], section: gap });
  const skip = new Set(f.skip ?? []);
  // Stable: two to-dos of one kind keep Today's order (oldest money request first, and so on).
  return out
    .map((s, i) => ({ s, i, r: rank(s) }))
    // A safety step can't be put aside: a new emergency (or the same one) always comes first.
    .filter(({ s }) => isCrisisStep(s) || !skip.has(s.key))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map(({ s }) => s);
}

/** The one next step. Crisis always wins; with nothing waiting, a calm step for the stage. */
export function nextStep(f: NextStepFacts): NextStep {
  return rankSteps(f)[0] ?? restStep(f);
}

/**
 * Whether this person's own check-in note from today or yesterday has words that look like an emergency (the word check
 * the Coach uses, passed in). A check-in keeps its day, not its hour, so "the last day" is today's and yesterday's: a
 * note written late at night is still Today's safety step the next morning. Only their own note is read, never anyone
 * else's (a helper's note may be about the person in recovery, who can't read it).
 */
export function crisisInOwnCheckIn(
  checkIns: readonly { memberId: string; day: string; note?: string }[],
  memberId: string,
  today: string,
  yesterday: string,
  looksLikeCrisis: (text: string) => boolean,
): boolean {
  return checkIns.some((c) => c.memberId === memberId && (c.day === today || c.day === yesterday) && !!c.note && looksLikeCrisis(c.note));
}

/** Whether a step is a safety step (the card says "Safety first"). */
export const isCrisisStep = (s: Pick<NextStep, 'kind'>) => CRISIS_KINDS.includes(s.kind);
