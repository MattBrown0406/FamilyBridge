import i18n from '@/i18n';
import { aiFailureText } from '@/lib/errors';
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

/** A coach failure, with the HTTP status (0 when there was no answer at all), the server's `error`, and its code and reason (plus_required + free_limit when the free questions ran out). */
export class CoachError extends Error {
  constructor(message: string, readonly code?: string, readonly reason?: string, readonly status = 0, readonly serverError: string | null = null) {
    super(message);
  }
}

/** A failed coach question in the person's language — never the server's English sentence or a raw network error (except the free-limit sentence, which the server writes in their language). */
export function coachFailureText(e: unknown): string {
  // A screenshot over the AI's size limit (any device): the same "too long" words the screen shows for a big file.
  if (e instanceof CoachError && e.status === 422 && e.code === 'too_large') return i18n.t('common:errors.docTooLong');
  if (e instanceof CoachError) return aiFailureText({ status: e.status, error: e.serverError, code: e.code ?? null, reason: e.reason ?? null });
  return aiFailureText({ status: 0, error: null, code: null, reason: null });
}

/** The largest screenshot file picked on the web (raw bytes): its base64 stays under the server's 5,000,000 characters. */
export const MAX_SHOT_BYTES = 3_700_000;

export interface CoachImage {
  media_type: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
  data: string;
}

/** familyId: the family this conversation is about, so the server adds only that family's practice guidance. */
export async function askCoach(familyId: string, history: CoachMessage[], context: string, images: CoachImage[] = []): Promise<string> {
  if (!coachConfigured || !supabase) throw new CoachError('not-configured', undefined, undefined, 503);
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  if (!token) throw new CoachError('sign-in-required', undefined, undefined, 401);
  let res: Response;
  try {
    res = await fetch(`${URL_BASE}/functions/v1/coach`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, apikey: ANON! },
      body: JSON.stringify({
        familyId,
        context,
        language: i18n.language === 'es' ? 'es' : 'en',
        messages: history.map((m) => ({ role: m.from === 'me' ? 'user' : 'assistant', content: m.text })),
        images,
      }),
    });
  } catch (e) {
    // No answer at all (offline, timed out): status 0.
    throw new CoachError(e instanceof Error ? e.message : 'network', undefined, undefined, 0);
  }
  const data = (await res.json().catch(() => ({}))) as { reply?: unknown; error?: unknown; code?: unknown; reason?: unknown };
  if (!res.ok || typeof data.reply !== 'string' || !data.reply) {
    const error = typeof data.error === 'string' ? data.error : null;
    throw new CoachError(
      error ?? `Coach error ${res.status}`,
      typeof data.code === 'string' ? data.code : undefined,
      typeof data.reason === 'string' ? data.reason : undefined,
      // A 200 without a reply is still a failed answer.
      res.ok ? 500 : res.status,
      error,
    );
  }
  return data.reply;
}
