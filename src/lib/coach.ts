import type { CoachMessage } from '@/types';

const URL_BASE = process.env.EXPO_PUBLIC_SUPABASE_URL;
const ANON = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

export const coachConfigured = Boolean(URL_BASE && ANON);

const CRISIS = /\b(overdos\w*|od'?d|not breathing|unresponsive|blue lips|suicid\w*|kill (myself|himself|herself|themselves)|end (my|his|her|their) life|want to die|self.?harm|cutting (myself|himself|herself)|seizure|dt'?s|delirium tremens|he hit me|she hit me|hitting me|threatened to kill|gun)\b/i;

export function looksLikeCrisis(text: string): boolean {
  return CRISIS.test(text);
}

export async function askCoach(history: CoachMessage[], context: string): Promise<string> {
  if (!coachConfigured) throw new Error('not-configured');
  const res = await fetch(`${URL_BASE}/functions/v1/coach`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ANON}`, apikey: ANON! },
    body: JSON.stringify({
      context,
      messages: history.map((m) => ({ role: m.from === 'me' ? 'user' : 'assistant', content: m.text })),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { reply?: string; error?: string };
  if (!res.ok || !data.reply) throw new Error(data.error ?? `Coach error ${res.status}`);
  return data.reply;
}
