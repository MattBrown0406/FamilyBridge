import i18n from '@/i18n';
import { supabase } from '@/lib/supabase';
import { insightFrom } from '@/store/sync';
import type { FamilyInsight } from '@/types';

/** Ask the server to analyze the family's recent communication now. Returns the new insight. */
export async function refreshInsights(familyId: string): Promise<FamilyInsight> {
  if (!supabase) throw new Error('offline');
  const { data, error } = await supabase.functions.invoke('insights', { body: { familyId, language: i18n.language === 'es' ? 'es' : 'en' } });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const b = ctx ? await ctx.json().catch(() => null) : null;
    throw new Error(b?.error ?? error.message);
  }
  return insightFrom((data as { insight: Record<string, unknown> }).insight);
}
