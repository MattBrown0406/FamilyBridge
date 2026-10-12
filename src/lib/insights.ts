import i18n from '@/i18n';
import { aiFailureText, functionFailure } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import { insightFrom } from '@/store/sync';
import type { FamilyInsight } from '@/types';

/**
 * Ask the server to analyze the family's recent communication now. Returns the new insight.
 * Throws 'not_enough' or 'insights_off' (the screen explains those), otherwise a message in the person's language.
 */
export async function refreshInsights(familyId: string): Promise<FamilyInsight> {
  if (!supabase) throw new Error(i18n.t('auth:errors.network'));
  const { data, error } = await supabase.functions.invoke('insights', { body: { familyId, language: i18n.language === 'es' ? 'es' : 'en' } });
  if (error) {
    const f = await functionFailure(error);
    throw new Error(f.error === 'not_enough' || f.error === 'insights_off' ? f.error : aiFailureText(f));
  }
  return insightFrom((data as { insight: Record<string, unknown> }).insight);
}
