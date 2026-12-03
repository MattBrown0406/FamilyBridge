import i18n from '@/i18n';
import { supabase } from '@/lib/supabase';
import { isResponseLike } from '@/lib/responseLike';

export type Temperament = 'guarded' | 'defensive' | 'volatile' | 'tearful';
export const TEMPERAMENTS: readonly Temperament[] = ['guarded', 'defensive', 'volatile', 'tearful'];
export const MAX_TURNS = 12;
export type Gender = 'male' | 'female';
export type Age = 'teen' | 'youngAdult' | 'adult' | 'older';
export const GENDERS: readonly Gender[] = ['male', 'female'];
export const AGES: readonly Age[] = ['teen', 'youngAdult', 'adult', 'older'];

const has = (relation: string, words: string[]) => {
  const tokens = relation.toLowerCase().normalize('NFC').match(/\p{L}+/gu) ?? [];
  return tokens.some((token) => words.includes(token));
};
/** A starting guess from the relationship ("Son", "Esposa"…); the person can change it. */
export function guessGender(relation = ''): Gender | null {
  if (has(relation, ['son', 'brother', 'husband', 'father', 'dad', 'boyfriend', 'grandson', 'nephew', 'uncle', 'grandpa', 'grandfather', 'stepson', 'hijo', 'hermano', 'esposo', 'marido', 'padre', 'papá', 'papa', 'novio', 'nieto', 'sobrino', 'tío', 'tio', 'abuelo'])) return 'male';
  if (has(relation, ['daughter', 'sister', 'wife', 'mother', 'mom', 'girlfriend', 'granddaughter', 'niece', 'aunt', 'grandma', 'grandmother', 'stepdaughter', 'hija', 'hermana', 'esposa', 'madre', 'mamá', 'mama', 'novia', 'nieta', 'sobrina', 'tía', 'tia', 'abuela'])) return 'female';
  return null;
}
export function guessAge(relation = ''): Age {
  if (has(relation, ['father', 'dad', 'mother', 'mom', 'grandpa', 'grandfather', 'grandma', 'grandmother', 'uncle', 'aunt', 'padre', 'papá', 'madre', 'mamá', 'abuelo', 'abuela', 'tío', 'tía'])) return 'older';
  if (has(relation, ['husband', 'wife', 'esposo', 'esposa', 'marido'])) return 'adult';
  return 'youngAdult';
}

export interface PracticeLine {
  role: 'user' | 'partner';
  text: string;
}
export interface PracticeDebrief {
  scores: { warmth: number; clarity: number; boundaries: number; calm: number };
  wentWell: string[];
  workOn: string[];
  tryThis: string;
}

/** Calls the `rehearse` function; throws with the server's error code (e.g. 'limit_plus', 'ai_consent_required'). */
async function call<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('offline');
  const { data, error } = await supabase.functions.invoke('rehearse', { body });
  if (error) {
    // An HTTP error carries the Response; a network failure carries the fetch error instead.
    const ctx = (error as { context?: unknown }).context;
    const b = isResponseLike(ctx) ? ((await ctx.json().catch(() => null)) as { code?: string; error?: string } | null) : null;
    throw new Error(b?.code ?? b?.error ?? 'offline');
  }
  return data as T;
}

export const startPractice = (familyId: string, topic: string, temperament: Temperament, gender: Gender, age: Age) =>
  call<{ sessionId: string; lovedName: string; turnsLeft: number; plus: boolean }>({
    action: 'start',
    familyId,
    topic,
    temperament,
    gender,
    age,
    language: i18n.language === 'es' ? 'es' : 'en',
  });
export const sendLine = (sessionId: string, text: string) => call<{ reply: string; turnsLeft: number; breakCharacter: boolean }>({ action: 'reply', sessionId, text });
/** The latest reply as ElevenLabs audio (base64 mp3), voiced for the loved one's age and gender. */
export const fetchVoice = (sessionId: string) => call<{ audio: string; format: 'mp3' }>({ action: 'speak', sessionId });
export const getDebrief = (sessionId: string) => call<PracticeDebrief>({ action: 'debrief', sessionId });
/** The conversation as the server has it (after a failed send, to put the screen back in step). */
export async function loadPractice(sessionId: string): Promise<{ lines: PracticeLine[]; turnsLeft: number; ended: boolean } | null> {
  if (!supabase) return null;
  const { data } = await supabase.from('rehearsal_sessions').select('transcript, turns, ended_at, broke_character').eq('id', sessionId).maybeSingle();
  if (!data) return null;
  const lines = ((data.transcript ?? []) as PracticeLine[]).filter((l) => (l.role === 'user' || l.role === 'partner') && typeof l.text === 'string');
  return { lines, turnsLeft: MAX_TURNS - lines.filter((l) => l.role === 'user').length, ended: !!data.ended_at || !!data.broke_character };
}

/** Offline demo: a short scripted partner (clearly labelled as a sample in the UI), in the app's language. */
export function demoReply(temperament: Temperament, turn: number): string {
  const replies = i18n.t(`rehearse:demoReplies.${temperament}`, { returnObjects: true }) as unknown;
  const list = Array.isArray(replies) ? (replies as string[]) : [];
  return list[Math.min(turn, list.length - 1)] ?? '';
}
export function demoDebrief(): PracticeDebrief {
  const d = i18n.t('rehearse:demoDebrief', { returnObjects: true }) as { wentWell?: string[]; workOn?: string[]; tryThis?: string };
  return { scores: { warmth: 4, clarity: 3, boundaries: 4, calm: 5 }, wentWell: d?.wentWell ?? [], workOn: d?.workOn ?? [], tryThis: d?.tryThis ?? '' };
}
