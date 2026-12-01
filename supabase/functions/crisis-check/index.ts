// AI crisis check (7.0): a fast, small model reads one short text a person just submitted in the app (a question to the
// Coach, a check-in note, a chat message they sent, a note about a talk) and says whether it may be an emergency, so
// the app can show its crisis help. The app's word check (looksLikeCrisis) runs first, on the phone, and stays: this
// only catches what the words miss (indirect, misspelled, slang, Spanish).
//   POST { text } → { level: 'none' | 'concern' | 'emergency', categories: ('overdose' | 'suicide' | 'violence' | 'medical' | 'other')[] }
// Signed-in people who agreed to AI features only; rate-limited per person (bump_crisis_check, migration
// 20261201000300); short timeout. Nothing is stored and the text is never logged.
// Deploy: supabase functions deploy crisis-check --no-verify-jwt (auth is checked below). Secret: ANTHROPIC_API_KEY.
import Anthropic from 'npm:@anthropic-ai/sdk@0.137.0';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { readJson, SMALL_BODY, tooLarge } from '../_shared/body.ts';
import { classifyText } from '../_shared/crisisClassifier.ts';

// The app waits about 10 s and then keeps its word check alone: the model gives up first, with no retry.
const AI_REQUEST = { timeout: 8_000, maxRetries: 0 };

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const client = new Anthropic({ apiKey: Deno.env.get('ANTHROPIC_API_KEY') });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const auth = req.headers.get('Authorization') ?? '';
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
  const { data: u } = await sb.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
  if (!u?.user) return json({ error: 'Please sign in.' }, 401);
  // App Store 5.1.2: what someone writes goes to the AI only with their agreement (Settings → AI features).
  if (!u.user.user_metadata?.ai_consent_at) return json({ error: 'ai_consent_required' }, 403);
  const got = await readJson(req, SMALL_BODY);
  if (!got.ok && got.tooLarge) return tooLarge(CORS);
  if (!got.ok) return json({ error: 'Invalid JSON' }, 400);
  const raw = typeof (got.value as { text?: unknown })?.text === 'string' ? ((got.value as { text: string }).text).trim() : '';
  if (!raw) return json({ error: 'empty' }, 400);
  if (!Deno.env.get('ANTHROPIC_API_KEY')) return json({ error: 'not_configured' }, 503);

  // Counted before the model runs. A failed count (or the limit's table not there yet) is "busy", never unmetered:
  // the app keeps its word check alone.
  const { data: allowed, error: usageError } = await sb.rpc('bump_crisis_check');
  if (usageError) {
    console.error('crisis-check usage failed', usageError.code ?? usageError.message);
    return json({ error: 'busy' }, 503);
  }
  if (allowed !== true) return json({ error: 'limit' }, 429);

  try {
    const { stop, verdict } = await classifyText(client, raw, AI_REQUEST);
    // A refusal on a message like this most often means it is about self-harm or violence: crisis help is shown (a
    // false alarm costs one tap on the X).
    if (stop === 'refusal') return json({ level: 'concern', categories: ['other'] });
    if (!verdict) return json({ error: 'unavailable' }, 502);
    return json(verdict);
  } catch (error) {
    // Never the text: only what failed.
    if (error instanceof Anthropic.RateLimitError) return json({ error: 'busy' }, 503);
    console.error('crisis-check error', error instanceof Anthropic.APIError ? error.status : error instanceof Error ? error.name : 'unknown');
    return json({ error: 'unavailable' }, 502);
  }
});

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
