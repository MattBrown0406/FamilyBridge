import i18n from '@/i18n';
import { supabase } from '@/lib/supabase';
import { isResponseLike } from '@/lib/responseLike';

export interface OutreachSuggestion {
  /** The draft or their message sounds like an emergency: call before texting. */
  safety: boolean;
  safetyNote: string;
  versions: { text: string; why: string }[];
  avoid: string;
}

/** Calls the `outreach` function; throws with its error code ('plus_required', 'free_limit', 'ai_consent_required', 'limit', …). */
export async function suggestTexts(body: { action: 'rewrite' | 'reply'; familyId: string; draft?: string; theirMessage?: string }): Promise<OutreachSuggestion> {
  if (!supabase) throw new Error('offline');
  const { data, error } = await supabase.functions.invoke('outreach', { body: { ...body, language: i18n.language === 'es' ? 'es' : 'en' } });
  if (error) {
    // An HTTP error carries the Response; a network failure carries the fetch error instead.
    const ctx = (error as { context?: unknown }).context;
    const b = isResponseLike(ctx) ? ((await ctx.json().catch(() => null)) as { error?: string; code?: string; reason?: string } | null) : null;
    // The free rewrites ran out: same upgrade screen as plus_required, but the screen says they come back tomorrow.
    throw new Error(b?.code === 'plus_required' && b.reason === 'free_limit' ? 'free_limit' : (b?.code ?? b?.error ?? 'offline'));
  }
  const out = data as OutreachSuggestion;
  if (!out || !Array.isArray(out.versions)) throw new Error('unavailable');
  return out;
}

/** Offline demo: sample suggestions (labelled as samples in the UI), in the app's language. */
export function demoSuggestion(action: 'rewrite' | 'reply'): OutreachSuggestion {
  const d = i18n.t(`safety:outreach.demo.${action}`, { returnObjects: true }) as Partial<OutreachSuggestion> | string;
  const v = typeof d === 'object' && d ? d : {};
  return { safety: false, safetyNote: '', versions: Array.isArray(v.versions) ? v.versions : [], avoid: v.avoid ?? '' };
}
