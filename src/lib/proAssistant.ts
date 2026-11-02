import i18n from '@/i18n';
import { aiFailureText, functionFailure } from '@/lib/errors';
import { supabase } from '@/lib/supabase';

export type AssistantTask = 'summary' | 'draft_message' | 'next_steps' | 'session_prep' | 'handoff';

/** The family hasn't let this practice use AI on what it shares (they choose per practice). */
export const FAMILY_AI_OFF = 'family_ai_off';

/** Throws with a message in the person's language (never the server's English), and `code` when the screen acts on it. */
export async function askProAssistant(familyId: string, task: AssistantTask | null, question?: string): Promise<string> {
  if (!supabase) throw new Error(i18n.t('common:errors.aiNotReady'));
  const { data, error } = await supabase.functions.invoke('pro-assistant', {
    body: { family_id: familyId, task, question, language: i18n.language === 'es' ? 'es' : 'en' },
  });
  if (error) {
    const failure = await functionFailure(error);
    if (failure.error === FAMILY_AI_OFF) throw Object.assign(new Error(i18n.t('pro:familyAiOff')), { code: FAMILY_AI_OFF });
    throw new Error(aiFailureText(failure));
  }
  if (!data?.reply) throw new Error(i18n.t('common:errors.aiUnavailable'));
  return data.reply as string;
}
