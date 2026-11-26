import i18n from '@/i18n';
import { supabase } from '@/lib/supabase';
import { isResponseLike } from '@/lib/responseLike';

export type LiveState = 'calm' | 'tense' | 'escalating' | 'crisis';
export interface LiveCue {
  state: LiveState;
  cue: string;
  /** A cue's 3–6-word version, for the earbuds (from the coach; absent from older servers, the demo and help/debrief). */
  ear?: string;
}

export class LiveError extends Error {
  constructor(readonly code: 'offline' | 'consent' | 'limit' | 'plus_required' | 'generic', message?: string) {
    super(message ?? code);
  }
}

export async function askLive(kind: 'cue' | 'help' | 'debrief', transcript: string, setting: 'phone' | 'in_person', talkingTo?: string, familyId?: string, plan?: string): Promise<LiveCue> {
  if (!supabase) throw new Error('offline');
  const { data, error } = await supabase.functions.invoke('live-coach', {
    // Only the latest words go out for a cue, as the screen says; the summary at the end reads the conversation (up to
    // its last 40,000 characters, which is what the server reads; nothing is stored).
    body: { kind, transcript: transcript.slice(kind === 'debrief' ? -40_000 : -4000), setting, talkingTo, familyId, plan: plan || undefined, language: i18n.language === 'es' ? 'es' : 'en' },
  });
  if (error) {
    // An HTTP error carries the Response; a network failure carries the fetch error instead.
    const ctx = (error as { context?: unknown }).context;
    const b = isResponseLike(ctx) ? ((await ctx.json().catch(() => null)) as { error?: string; code?: string } | null) : null;
    const status = isResponseLike(ctx) ? ctx.status : 0;
    // Codes the screen translates; the Family Plus message already comes back in the person's language.
    if (b?.code === 'plus_required' && b.error) throw new LiveError('plus_required', b.error);
    throw new LiveError(!ctx || !isResponseLike(ctx) ? 'offline' : b?.error === 'ai_consent_required' ? 'consent' : status === 429 ? 'limit' : 'generic');
  }
  return data as LiveCue;
}

/**
 * Scripted sample for the demo (clearly labelled as a sample in the UI), in the app's language: a talk in the same room
 * or a phone call, so the website's tour can show both.
 */
export function demoScript(setting: 'phone' | 'in_person' = 'in_person'): { line: string; cue?: LiveCue }[] {
  const steps = i18n.t(`live:demoScripts.${setting}`, { returnObjects: true }) as unknown;
  if (!Array.isArray(steps)) return [];
  return (steps as { line: string; cue?: string; state?: LiveCue['state'] }[]).map((x) => ({
    line: x.line,
    ...(x.cue ? { cue: { state: x.state ?? 'calm', cue: x.cue } as LiveCue } : {}),
  }));
}
