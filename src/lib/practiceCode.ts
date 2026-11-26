import { supabase } from '@/lib/supabase';

/**
 * The practice a code belongs to, by the name it shows families, or null (no practice has it, no backend, or the lookup
 * failed). For "Join my family": a practice's connect code and a family's invite code look alike (8 characters), and a
 * family whose professional gave them a code types it there (November 23: the first family Matt sent never got in).
 */
export async function practiceNameForCode(code: string): Promise<string | null> {
  const r = await checkPracticeCode(code);
  return r !== 'failed' && r.found ? r.name || null : null;
}

/**
 * What a code is, telling "no practice has it" apart from "couldn't ask" (offline, no backend, a server error), so
 * Start our family can stop on a code that is plainly wrong without blocking a family that is only offline.
 * `name` is '' for a practice found without a name to show.
 */
export async function checkPracticeCode(code: string): Promise<{ found: true; name: string } | { found: false } | 'failed'> {
  const c = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!supabase) return 'failed';
  if (c.length < 6) return { found: false };
  try {
    const { data, error } = await supabase.rpc('preview_org', { p_code: c });
    if (error || !Array.isArray(data)) return 'failed';
    const row = (data as { name?: string | null }[])[0];
    return row ? { found: true, name: row.name?.trim() ?? '' } : { found: false };
  } catch {
    return 'failed';
  }
}
