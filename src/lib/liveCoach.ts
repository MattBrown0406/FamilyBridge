import { Platform } from 'react-native';
import i18n from '@/i18n';
import { supabase } from '@/lib/supabase';
import { isResponseLike } from '@/lib/responseLike';

export type LiveState = 'calm' | 'tense' | 'escalating' | 'crisis';
export interface LiveCue {
  state: LiveState;
  cue: string;
  /** A cue's 3–6-word version, for the earbuds (from the coach; absent from older servers, the demo and help/debrief). */
  ear?: string;
  /** The cue in the coach's voice (base64 mp3), sent only when the app asked for it; `spoken` is what it says. */
  audio?: string;
  spoken?: string;
  voiceSource?: 'coach-v1';
}

export class LiveError extends Error {
  constructor(readonly code: 'offline' | 'consent' | 'limit' | 'plus_required' | 'agreements' | 'generic', message?: string) {
    super(message ?? code);
  }
}

export async function askLive(kind: 'cue' | 'help' | 'debrief', transcript: string, setting: 'phone' | 'in_person', talkingTo?: string, familyId?: string, plan?: string, voice?: boolean, useAgreements = false): Promise<LiveCue> {
  if (!supabase) throw new Error('offline');
  // Enforce visual-only Android at the request and response boundary, even if
  // a caller retained an old preference or the server sends unexpected audio.
  const allowVoice = Platform.OS !== 'android' && !!voice;
  const { data, error } = await supabase.functions.invoke('live-coach', {
    // Only the latest words go out for a cue, as the screen says; the summary at the end reads the conversation (up to
    // its last 40,000 characters, which is what the server reads; nothing is stored). `voice`: the cue also comes back
    // in the coach's voice, for the earbuds.
    body: { kind, transcript: transcript.slice(kind === 'debrief' ? -40_000 : -4000), setting, talkingTo, familyId, useAgreements, plan: plan || undefined, language: i18n.language === 'es' ? 'es' : 'en', ...(allowVoice && kind !== 'debrief' ? { voice: true } : {}) },
  });
  if (error) {
    // An HTTP error carries the Response; a network failure carries the fetch error instead.
    const ctx = (error as { context?: unknown }).context;
    const b = isResponseLike(ctx) ? ((await ctx.json().catch(() => null)) as { error?: string; code?: string } | null) : null;
    const status = isResponseLike(ctx) ? ctx.status : 0;
    // Codes the screen translates; the Family Plus message already comes back in the person's language.
    if (b?.error?.startsWith('agreements_')) throw new LiveError('agreements');
    if (b?.code === 'plus_required' && b.error) throw new LiveError('plus_required', b.error);
    throw new LiveError(!ctx || !isResponseLike(ctx) ? 'offline' : b?.error === 'ai_consent_required' ? 'consent' : status === 429 ? 'limit' : 'generic');
  }
  if (!data || typeof data.cue !== 'string' || !data.cue.trim()) throw new LiveError('generic');
  if (kind !== 'cue' || !allowVoice || data.voiceSource !== 'coach-v1') {
    return { state: data.state, cue: data.cue, ear: data.ear };
  }
  return data as LiveCue;
}

/** "Test my earbuds": the test line in the coach's voice, or null (no voice set up, no Plus or AI consent, offline). */
export async function askTestVoice(): Promise<string | null> {
  if (Platform.OS === 'android' || !supabase) return null;
  try {
    // A stalled network doesn't leave the button on "Testing…": after 8 s the screen shows the voice is unavailable.
    const got = await Promise.race([
      supabase.functions.invoke('live-coach', { body: { kind: 'voice_test', language: i18n.language === 'es' ? 'es' : 'en' } }),
      new Promise<null>((done) => setTimeout(() => done(null), 8000)),
    ]);
    if (!got) return null;
    const { data, error } = got;
    const audio = (data as { audio?: unknown } | null)?.audio;
    return !error && data?.voiceSource === 'coach-v1' && typeof audio === 'string' && audio ? audio : null;
  } catch {
    return null;
  }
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
