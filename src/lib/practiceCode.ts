import { supabase } from '@/lib/supabase';

/**
 * The practice a code belongs to, by the name it shows families, or null (no practice has it, no backend, or the lookup
 * failed). For "Join my family": a practice's connect code and a family's invite code look alike (8 characters), and a
 * family whose professional gave them a code types it there (November 23: the first family Matt sent never got in).
 */
export async function practiceNameForCode(code: string): Promise<string | null> {
  const c = code.trim().toUpperCase();
  if (!supabase || c.length < 6) return null;
  try {
    const { data, error } = await supabase.rpc('preview_org', { p_code: c });
    if (error) return null;
    const row = (data as { name?: string | null }[] | null)?.[0];
    return row?.name?.trim() || null;
  } catch {
    return null;
  }
}
