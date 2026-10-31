import i18n from '@/i18n';
import { supabase } from '@/lib/supabase';
import type { CoachMessage } from '@/types';

const URL_BASE = process.env.EXPO_PUBLIC_SUPABASE_URL;
const ANON = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

export const coachConfigured = Boolean(URL_BASE && ANON);

const CRISIS = /\b(overdos\w*|od'?d|not breathing|unresponsive|blue lips|suicid\w*|kill (myself|himself|herself|themselves)|end (my|his|her|their) life|want to die|self.?harm|cutting (myself|himself|herself)|seizure|dt'?s|delirium tremens|he hit me|she hit me|hitting me|threatened to kill|gun)\b/i;
const CRISIS_ES = /\b(sobredosis|no respira|no reacciona|inconsciente|labios azules|suicid\w*|matarme|quitarme la vida|quiero morir(me)?|no quiero vivir|hacerme daño|cortarme|convulsi\w*|me peg(ó|a)|amenaz(ó|a) con matar|pistola|arma)\b/i;

export function looksLikeCrisis(text: string): boolean {
  return CRISIS.test(text) || CRISIS_ES.test(text.normalize('NFC'));
}

/** A coach failure, with the server's code and reason (plus_required + free_limit when the free questions ran out). */
export class CoachError extends Error {
  constructor(message: string, readonly code?: string, readonly reason?: string) {
    super(message);
  }
}

export interface CoachImage {
  media_type: 'image/jpeg' | 'image/png';
  data: string;
}

export async function askCoach(history: CoachMessage[], context: string, images: CoachImage[] = []): Promise<string> {
  if (!coachConfigured || !supabase) throw new Error('not-configured');
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  if (!token) throw new Error('sign-in-required');
  const res = await fetch(`${URL_BASE}/functions/v1/coach`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, apikey: ANON! },
    body: JSON.stringify({
      context,
      language: i18n.language === 'es' ? 'es' : 'en',
      messages: history.map((m) => ({ role: m.from === 'me' ? 'user' : 'assistant', content: m.text })),
      images,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { reply?: string; error?: string; code?: string; reason?: string };
  if (!res.ok || !data.reply) throw new CoachError(data.error ?? `Coach error ${res.status}`, data.code, data.reason);
  return data.reply;
}
