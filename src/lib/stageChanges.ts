import { stageChangeFrom, type StageChange } from '@/lib/outcomes7';
import { supabase } from '@/lib/supabase';

/** Families per request: a long caseload's ids in one address could be too long for the server. */
const CHUNK = 100;

/**
 * The stage history of these families (family_stage_changes), as far as the reader may see it: their own family, or the
 * families connected to their practice. Null when it couldn't be read (offline, or a server without the table yet), so
 * "unknown" is never shown as "no change".
 */
export async function loadStageChanges(familyIds: string[]): Promise<StageChange[] | null> {
  const ids = [...new Set(familyIds.filter(Boolean))];
  if (!ids.length) return [];
  if (!supabase) return null;
  const out: StageChange[] = [];
  try {
    for (let i = 0; i < ids.length; i += CHUNK) {
      const { data, error } = await supabase
        .from('family_stage_changes')
        .select('family_id, from_stage, to_stage, changed_at, at_start, before_records')
        .in('family_id', ids.slice(i, i + CHUNK))
        .order('changed_at')
        .limit(5000);
      if (error) return null;
      for (const r of (data ?? []) as Record<string, unknown>[]) {
        const c = stageChangeFrom(r);
        if (c) out.push(c);
      }
    }
  } catch {
    return null;
  }
  return out;
}
