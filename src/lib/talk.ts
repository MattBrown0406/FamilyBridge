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

/** The longest question these screens send to the Coach (the server takes 4000 per message). */
export const TALK_QUESTION_MAX = 3000;

// Only these screens may make the Coach send a question by itself. The question waits here, in memory, under a
// one-time token that is all the navigation carries: a link from outside (familybridge://coach?send=…) can't send
// anything, and on the web the person's words never sit in the address bar or the browser's history.
const armed = new Map<string, string>();
export function armAutoSend(question: string): string {
  const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  armed.set(token, question);
  return token;
}
/** The question waiting under this token (once), or null. */
export function takeAutoSend(token: string | undefined): string | null {
  if (!token || !armed.has(token)) return null;
  const q = armed.get(token)!;
  armed.delete(token);
  return q;
}

// Words one screen hands to another to be looked at or edited there (a chat message to reword in the Coach, a next
// step to practice): the same one-time token, for the same reason. Nothing is sent by itself: the other screen only
// puts the words in its box. Kept apart from the questions above, so such a token can never make the Coach send.
const carried = new Map<string, string>();
export function carryText(text: string): string {
  const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  carried.set(token, text);
  return token;
}
/** The words waiting under this token (once), or null: a link from outside, or a page loaded again, carries none. */
export function takeCarried(token: string | string[] | undefined): string | null {
  if (typeof token !== 'string' || !carried.has(token)) return null;
  const text = carried.get(token)!;
  carried.delete(token);
  return text;
}

/** Keeps the start and the end of a long text (how a talk ended matters as much as how it began). */
export function clipMiddle(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  if (max < 20) return chars.slice(0, max).join('');
  const half = Math.floor((max - 3) / 2);
  return `${chars.slice(0, half).join('').trimEnd()} … ${chars.slice(chars.length - (max - 3 - half)).join('').trimStart()}`;
}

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

/** Per account on this phone (the topic and worry can be sensitive); removed on sign-out and account deletion. */
export const talkPlanKey = (owner: string) => `familybridge:talkPlan:${owner}`;
/** A plan is for the talk at hand: Live Coaching and the debrief use it for two days. */
export const PLAN_MAX_AGE_MS = 2 * 864e5;

export async function saveTalkPlan(owner: string, plan: TalkPlan): Promise<void> {
  await AsyncStorage.setItem(talkPlanKey(owner), JSON.stringify(plan)).catch(() => {});
}

export async function clearTalkPlan(owner: string): Promise<void> {
  await AsyncStorage.removeItem(talkPlanKey(owner)).catch(() => {});
}

/** The plan kept on this phone, if it's for this family (and, when given, this person) and not older than two days. */
export async function readTalkPlan(owner: string, familyId: string, talkingTo?: string, now = Date.now()): Promise<TalkPlan | null> {
  const raw = await AsyncStorage.getItem(talkPlanKey(owner)).catch(() => null);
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
  return clip(t('talk:request.plan', { who, topic: clip(plan.topic.trim(), 300), goal: t(`talk:plan.goals.${plan.goal}`), worry }), TALK_QUESTION_MAX);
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

/** The question the AI Coach gets after a talk: the request first, then the story, cut in the middle if it's long. */
export function debriefQuestion(t: TFunction, d: Debrief, plan: TalkPlan | null): string {
  const vars = {
    who: d.who,
    how: t(`talk:request.how.${d.channel}`),
    mood: t(`insights:moods.${d.mood}`).toLowerCase(),
    help: d.help ? t('talk:request.debriefHelp') : '',
    plan: plan ? t('talk:request.debriefPlan', { plan: planForLive(t, plan) }) : '',
  };
  const room = TALK_QUESTION_MAX - Array.from(t('talk:request.debrief', { ...vars, story: '' })).length;
  const story = clipMiddle(d.story.trim(), Math.max(200, room));
  return clip(t('talk:request.debrief', { ...vars, story: /[.!?…]$/.test(story) ? story : `${story}.` }), TALK_QUESTION_MAX);
}

/** The question the AI Coach gets to check a reply before it's sent (the person sends it themselves). */
export function replyQuestion(t: TFunction, who: string, theirs: string, mine: string): string {
  const their = theirs.trim() ? t('talk:request.replyTheirs', { theirs: clip(theirs.trim(), 600) }) : '';
  return clip(t('talk:request.reply', { who, theirs: their, mine: clip(mine.trim(), 600) }), TALK_QUESTION_MAX);
}
