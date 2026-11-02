import i18n from '@/i18n';
import { aiFailureText, functionFailure } from '@/lib/errors';
import { supabase } from '@/lib/supabase';

export type AssistantTask = 'summary' | 'draft_message' | 'next_steps' | 'session_prep' | 'handoff';

/** Throws with a message in the person's language (never the server's English). */
export async function askProAssistant(familyId: string, task: AssistantTask | null, question?: string): Promise<string> {
  if (!supabase) throw new Error(i18n.t('common:errors.aiNotReady'));
  const { data, error } = await supabase.functions.invoke('pro-assistant', {
    body: { family_id: familyId, task, question, language: i18n.language === 'es' ? 'es' : 'en', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
  });
  if (error) throw new Error(aiFailureText(await functionFailure(error)));
  if (!data?.reply) throw new Error(i18n.t('common:errors.aiUnavailable'));
  return data.reply as string;
}
