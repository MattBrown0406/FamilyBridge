import i18n from '@/i18n';
import { aiFailureText, functionFailure } from '@/lib/errors';
import { supabase } from '@/lib/supabase';

export type AssistantTask = 'summary' | 'draft_message' | 'next_steps' | 'session_prep' | 'handoff' | 'note_dap' | 'note_soap';

/** The family hasn't let this practice use AI on what it shares (they choose per practice). */
export const FAMILY_AI_OFF = 'family_ai_off';

/** Throws with a message in the person's language (never the server's English), and `code` when the screen acts on it. */
export async function askProAssistant(familyId: string, task: AssistantTask | null, question?: string, onTrialLeft?: (left: number) => void): Promise<string> {
  if (!supabase) throw new Error(i18n.t('common:errors.aiNotReady'));
  const { data, error } = await supabase.functions.invoke('pro-assistant', {
    body: { family_id: familyId, task, question, language: i18n.language === 'es' ? 'es' : 'en' },
  });
  if (error) {
    const failure = await functionFailure(error);
    if (failure.error === FAMILY_AI_OFF) throw Object.assign(new Error(i18n.t('pro:familyAiOff')), { code: FAMILY_AI_OFF });
    // The trial's answers are spent (or the plan lapsed): none left to try.
    if (failure.code === 'paid_plan_required') onTrialLeft?.(0);
    throw new Error(aiFailureText(failure));
  }
  if (!data?.reply) throw new Error(i18n.t('common:errors.aiUnavailable'));
  // A practice on the free trial: how many of its trial answers are left after this one.
  if (typeof data.trial_left === 'number') onTrialLeft?.(data.trial_left);
  return data.reply as string;
}

/** The free trial's AI answers a practice has left (5 in all), or null when it can't be read. Never throws. */
export async function trialAnswersLeft(orgId: string): Promise<number | null> {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.from('organizations').select('trial_ai_used').eq('id', orgId).maybeSingle();
    const used = (data as { trial_ai_used?: number } | null)?.trial_ai_used;
    return error || typeof used !== 'number' ? null : Math.max(0, 5 - used);
  } catch {
    return null;
  }
}
