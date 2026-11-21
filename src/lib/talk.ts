import AsyncStorage from '@react-native-async-storage/async-storage';
import type { TFunction } from 'i18next';
import { clip } from '@/lib/limits';
import type { ConversationLog, LovedOneMood } from '@/types';

/**
 * Plan a talk → have it (Live Coaching) → "How did it go?" (Matt, November 20). The plan and the debrief go through the
 * AI Coach (same voice, the family's pact and professional guidance, the same free questions and Family Plus), and the
 * debrief also becomes a conversation note for Family Insights, so Insights has the family's own account to work with
 * when the loved one never uses the app.
 */

export const TALK_GOALS = ['boundary', 'money', 'help', 'worry', 'reconnect', 'other'] as const;
export type TalkGoal = (typeof TALK_GOALS)[number];

export interface TalkPlan {
  familyId: string;
  /** A member id, or 'other'. */
  talkingTo: string;
  topic: string;
  goal: TalkGoal;
  worry: string;
  at: number;
}

const KEY = 'familybridge:talkPlan';
/** A plan is for the talk at hand: Live Coaching and the debrief use it for two days. */
export const PLAN_MAX_AGE_MS = 2 * 864e5;

export async function saveTalkPlan(plan: TalkPlan): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(plan)).catch(() => {});
}

export async function clearTalkPlan(): Promise<void> {
  await AsyncStorage.removeItem(KEY).catch(() => {});
}

/** The plan kept on this phone, if it's for this family (and, when given, this person) and not older than two days. */
export async function readTalkPlan(familyId: string, talkingTo?: string, now = Date.now()): Promise<TalkPlan | null> {
  const raw = await AsyncStorage.getItem(KEY).catch(() => null);
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as TalkPlan;
    if (!p || p.familyId !== familyId || typeof p.at !== 'number' || now - p.at > PLAN_MAX_AGE_MS || now < p.at - 60_000) return null;
    if (talkingTo && p.talkingTo !== talkingTo) return null;
    if (!TALK_GOALS.includes(p.goal)) return null;
    return p;
  } catch {
    return null;
  }
}

/** The goal in the person's words, for the Coach, Live Coaching and the debrief. */
export function goalText(t: TFunction, plan: Pick<TalkPlan, 'goal' | 'topic'>): string {
  return `${t(`talk:plan.goals.${plan.goal}`)}${plan.topic.trim() ? ` (${plan.topic.trim()})` : ''}`;
}

/** The question the AI Coach gets for a plan. */
export function planQuestion(t: TFunction, plan: TalkPlan, who: string): string {
  const worry = plan.worry.trim() ? t('talk:request.planWorry', { worry: clip(plan.worry.trim(), 300) }) : '';
  return clip(t('talk:request.plan', { who, topic: clip(plan.topic.trim(), 300), goal: t(`talk:plan.goals.${plan.goal}`), worry }), 1500);
}

/** What Live Coaching is told about the plan (the person's own answers; the AI's plan stays in the Coach). */
export function planForLive(t: TFunction, plan: TalkPlan): string {
  return clip([goalText(t, plan), plan.worry.trim() ? t('talk:request.planWorry', { worry: plan.worry.trim() }).trim() : ''].filter(Boolean).join(' '), 600);
}

export interface Debrief {
  who: string;
  channel: ConversationLog['channel'];
  mood: LovedOneMood;
  help: boolean;
  story: string;
}

/** The question the AI Coach gets after a talk. */
export function debriefQuestion(t: TFunction, d: Debrief, plan: TalkPlan | null): string {
  const story = clip(d.story.trim(), 1100);
  return clip(
    t('talk:request.debrief', {
      who: d.who,
      how: t(`talk:request.how.${d.channel}`),
      mood: t(`insights:moods.${d.mood}`).toLowerCase(),
      help: d.help ? t('talk:request.debriefHelp') : '',
      story: /[.!?]$/.test(story) ? story : `${story}.`,
      plan: plan ? t('talk:request.debriefPlan', { plan: planForLive(t, plan) }) : '',
    }),
    1500,
  );
}

/** The question the AI Coach gets to check a reply before it's sent (the person sends it themselves). */
export function replyQuestion(t: TFunction, who: string, theirs: string, mine: string): string {
  const their = theirs.trim() ? t('talk:request.replyTheirs', { theirs: clip(theirs.trim(), 600) }) : '';
  return clip(t('talk:request.reply', { who, theirs: their, mine: clip(mine.trim(), 600) }), 1500);
}
