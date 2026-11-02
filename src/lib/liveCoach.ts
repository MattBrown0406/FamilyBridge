import i18n from '@/i18n';
import { supabase } from '@/lib/supabase';

export type LiveState = 'calm' | 'tense' | 'escalating' | 'crisis';
export interface LiveCue {
  state: LiveState;
  cue: string;
}

export class LiveError extends Error {
  /** not_in_family: this account is no longer in the session's family, so asking again can't work. */
  constructor(readonly code: 'offline' | 'consent' | 'limit' | 'plus_required' | 'not_in_family' | 'generic', message?: string) {
    super(message ?? code);
  }
}

/** familyId: the family the session is for, so the server adds only that family's practice guidance. */
export async function askLive(familyId: string, kind: 'cue' | 'help' | 'debrief', transcript: string, setting: 'phone' | 'in_person', talkingTo?: string): Promise<LiveCue> {
  if (!supabase) throw new Error('offline');
  const { data, error } = await supabase.functions.invoke('live-coach', {
    body: { familyId, kind, transcript, setting, talkingTo, language: i18n.language === 'es' ? 'es' : 'en' },
  });
  if (error) {
    // An HTTP error carries the Response; a network failure carries the fetch error instead.
    const ctx = (error as { context?: unknown }).context;
    const b = ctx instanceof Response ? ((await ctx.json().catch(() => null)) as { error?: string; code?: string } | null) : null;
    const status = ctx instanceof Response ? ctx.status : 0;
    // Codes the screen translates; the Family Plus message already comes back in the person's language.
    if (b?.code === 'plus_required' && b.error) throw new LiveError('plus_required', b.error);
    if (status === 403 && b?.error === 'not_in_family') throw new LiveError('not_in_family');
    throw new LiveError(!ctx || !(ctx instanceof Response) ? 'offline' : b?.error === 'ai_consent_required' ? 'consent' : status === 429 ? 'limit' : 'generic');
  }
  return data as LiveCue;
}

/** Scripted sample for the offline demo (clearly labelled as a sample in the UI), in the app's language. */
export function demoScript(): { line: string; cue?: LiveCue }[] {
  const steps = i18n.t('live:demoScript', { returnObjects: true }) as unknown;
  if (!Array.isArray(steps)) return [];
  return (steps as { line: string; cue?: string; state?: LiveCue['state'] }[]).map((x) => ({
    line: x.line,
    ...(x.cue ? { cue: { state: x.state ?? 'calm', cue: x.cue } as LiveCue } : {}),
  }));
}
