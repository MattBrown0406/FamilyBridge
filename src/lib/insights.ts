import i18n from '@/i18n';
import { aiFailureText, functionFailure } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import { insightFrom } from '@/store/sync';
import type { FamilyInsight } from '@/types';

/** No free read left (this month's is used, or the server has no free allowance); the screen shows the upgrade card. */
export class InsightsFreeLimit extends Error {
  constructor(message: string, readonly reason: string | null) {
    super(message);
  }
}

/**
 * Ask the server to analyze the family's recent communication now. Returns the new insight.
 * Throws 'not_enough' or 'insights_off' (the screen explains those), otherwise a message in the person's language.
 */
export async function refreshInsights(familyId: string): Promise<FamilyInsight> {
  if (!supabase) throw new Error(i18n.t('auth:errors.network'));
  const { data, error } = await supabase.functions.invoke('insights', { body: { familyId, language: i18n.language === 'es' ? 'es' : 'en' } });
  if (error) {
    const f = await functionFailure(error);
    // Free allowance used up, or a server from before the free allowance: either way the upgrade card shows.
    if (f.code === 'plus_required') throw new InsightsFreeLimit(aiFailureText(f), f.reason ?? null);
    throw new Error(f.error === 'not_enough' || f.error === 'insights_off' ? f.error : aiFailureText(f));
  }
  return insightFrom((data as { insight: Record<string, unknown> }).insight);
}
