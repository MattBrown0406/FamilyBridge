import i18n from '@/i18n';
import { supabase } from '@/lib/supabase';

export type Temperament = 'guarded' | 'defensive' | 'volatile' | 'tearful';
export const TEMPERAMENTS: readonly Temperament[] = ['guarded', 'defensive', 'volatile', 'tearful'];
export const MAX_TURNS = 12;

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

/** Calls the `rehearse` function; throws with the server's error code (e.g. 'limit_free', 'ai_consent_required'). */
async function call<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('offline');
  const { data, error } = await supabase.functions.invoke('rehearse', { body });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const b = ctx ? ((await ctx.json().catch(() => null)) as { error?: string } | null) : null;
    throw new Error(b?.error ?? error.message);
  }
  return data as T;
}

export const startPractice = (familyId: string, topic: string, temperament: Temperament) =>
  call<{ sessionId: string; lovedName: string; turnsLeft: number; plus: boolean }>({
    action: 'start',
    familyId,
    topic,
    temperament,
    language: i18n.language === 'es' ? 'es' : 'en',
  });
export const sendLine = (sessionId: string, text: string) => call<{ reply: string; turnsLeft: number; breakCharacter: boolean }>({ action: 'reply', sessionId, text });
export const getDebrief = (sessionId: string) => call<PracticeDebrief>({ action: 'debrief', sessionId });

/** Offline demo: a short scripted partner (clearly labelled as a sample in the UI). */
export const DEMO_REPLIES: Record<Temperament, string[]> = {
  guarded: ["I'm fine. Why are we doing this?", "I said I'm handling it.", "...Okay. What do you want me to say?", "Maybe. I'll think about it."],
  defensive: ["Here we go again. It's not that bad.", "You drank plenty when I was a kid, so don't lecture me.", "I'm not the only one who messes up in this family.", "Fine. I hear you. I just don't like being ganged up on."],
  volatile: ["Are you SERIOUS right now? I don't need this.", "Forget it, I'm leaving.", "You never listen to me!", "...Okay. I'm still mad, but okay."],
  tearful: ["You think I'm a failure, don't you?", "Nobody in this family even cares about me.", "I just need a little help. Please.", "I know. I'm sorry. I'm trying."],
};
export const DEMO_DEBRIEF: PracticeDebrief = {
  scores: { warmth: 4, clarity: 3, boundaries: 4, calm: 5 },
  wentWell: ['You stayed calm when things got heated.', 'You led with how much you care before making your point.'],
  workOn: ['Make one clear, specific ask so they know exactly what you’re hoping for.'],
  tryThis: 'I love you, and I’m not going to argue — I’m asking you to come to one meeting with me this week.',
};
