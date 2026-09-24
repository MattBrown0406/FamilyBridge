import i18n from '@/i18n';
import { supabase } from '@/lib/supabase';

export type LiveState = 'calm' | 'tense' | 'escalating' | 'crisis';
export interface LiveCue {
  state: LiveState;
  cue: string;
}

export async function askLive(kind: 'cue' | 'help' | 'debrief', transcript: string, setting: 'phone' | 'in_person', talkingTo?: string): Promise<LiveCue> {
  if (!supabase) throw new Error('offline');
  const { data, error } = await supabase.functions.invoke('live-coach', {
    body: { kind, transcript, setting, talkingTo, language: i18n.language === 'es' ? 'es' : 'en' },
  });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const b = ctx ? await ctx.json().catch(() => null) : null;
    throw new Error(b?.error ?? error.message);
  }
  return data as LiveCue;
}

/** Scripted sample for the offline demo, clearly labelled as a sample in the UI. */
export const DEMO_SCRIPT: { line: string; cue?: LiveCue }[] = [
  { line: "Hey mom, I need two hundred dollars for rent today or I'm getting kicked out." },
  { line: "I already told you I'm not giving cash." },
  { line: "You always do this. You don't even care if I end up on the street.", cue: { state: 'escalating', cue: 'Don\'t defend yourself. Try: "I hear you\'re scared about rent. My answer on cash is still no."' } },
  { line: "I do care about you. I'm scared too." },
  { line: "Then just give me the money, it's not a big deal. You're being so controlling.", cue: { state: 'tense', cue: 'Stay steady — this is guilt, not an emergency you must fix with cash. Offer the landlord call instead.' } },
  { line: "I can call the landlord with you tomorrow and pay it directly." },
  { line: "Fine. Okay. Thanks, mom.", cue: { state: 'calm', cue: 'Nice work — you held the boundary and offered real help. Say "I love you" and end calmly.' } },
];
