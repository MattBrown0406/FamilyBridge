import { looksLikeCrisis } from '@/lib/coach';
import { useFeature } from '@/lib/featureSwitches';
import { supabase } from '@/lib/supabase';

// The AI crisis check (7.0). The word check (looksLikeCrisis) always runs first, on the phone, instantly and offline,
// and is never removed: if it says crisis, the screen shows its crisis help whatever the model says. Only when the
// words find nothing does the model (supabase/functions/crisis-check) read the text in the background; if it says
// "emergency" or "concern", the same crisis help is shown. No answer (offline, slow, an error, no AI agreement) leaves
// the word check's result as it was. Nothing is stored.

const URL_BASE = process.env.EXPO_PUBLIC_SUPABASE_URL;
const ANON = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

export type CrisisLevel = 'none' | 'concern' | 'emergency';
export interface CrisisVerdict {
  level: CrisisLevel;
  categories: string[];
}
/** Reads one text; null when there's no answer. The signal ends a call that took too long. */
export type Classify = (text: string, signal: AbortSignal) => Promise<CrisisVerdict | null>;

/** The app waits this long for the model, then keeps the word check alone. */
export const AI_CHECK_TIMEOUT_MS = 10_000;
/** Shorter texts ("ok", "fine") aren't sent: too little to read, and the word check has them. */
export const AI_CHECK_MIN_CHARS = 8;

/** Feature switch `ai_crisis_check` (default ON; src/lib/featureSwitches.ts). Off: the word check alone. */
export const useAiCrisisSwitch = (): boolean => useFeature('ai_crisis_check');

/** Whether a verdict calls for the crisis help. */
export const showsCrisis = (v: CrisisVerdict | null | undefined): boolean => v?.level === 'emergency' || v?.level === 'concern';

/** The model's verdict within `ms`, or null (timed out, failed, or an answer that isn't a verdict). Never throws. */
export async function verdictWithin(text: string, classify: Classify, ms = AI_CHECK_TIMEOUT_MS): Promise<CrisisVerdict | null> {
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      ctrl.abort();
      resolve(null);
    }, ms);
  });
  try {
    const v = await Promise.race([classify(text, ctrl.signal).catch(() => null), late]);
    return v && (v.level === 'none' || v.level === 'concern' || v.level === 'emergency') ? v : null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// The same text is read once: a save tapped twice, or a note saved again unchanged, doesn't call the model again.
const recent = new Map<string, Promise<CrisisVerdict | null>>();
const RECENT_MAX = 20;
/** For tests. */
export const forgetRecentChecks = () => recent.clear();

export interface CheckOptions {
  /** The feature switch (useAiCrisisSwitch). */
  aiOn?: boolean;
  regex?: (text: string) => boolean;
  classify?: Classify;
  timeoutMs?: number;
}

/**
 * Word check first: a match calls onCrisis at once and the model isn't asked. Otherwise, with the switch on, the model
 * reads the text in the background and onCrisis is called if it says emergency or concern. Resolves to whether the
 * crisis help was called for (tests wait on it; screens don't).
 */
export async function checkCrisisInBackground(text: string, onCrisis: () => void, opts: CheckOptions = {}): Promise<boolean> {
  const t = (text ?? '').trim();
  if (!t) return false;
  if ((opts.regex ?? looksLikeCrisis)(t)) {
    onCrisis();
    return true;
  }
  if (opts.aiOn === false || t.length < AI_CHECK_MIN_CHARS) return false;
  const classify = opts.classify ?? classifyOnServer;
  let pending = opts.classify ? undefined : recent.get(t);
  if (!pending) {
    pending = verdictWithin(t, classify, opts.timeoutMs);
    if (!opts.classify) {
      recent.set(t, pending);
      if (recent.size > RECENT_MAX) recent.delete(recent.keys().next().value as string);
      // A check with no answer may be asked again.
      void pending.then((v) => {
        if (!v) recent.delete(t);
      });
    }
  }
  const v = await pending;
  if (!showsCrisis(v)) return false;
  onCrisis();
  return true;
}

/**
 * For a screen: `const aiCrisis = useCrisisCheck();` then, after the screen's own word check,
 * `aiCrisis(text, () => setCrisis(true))`. It resolves to whether crisis help was called for (within the check's own
 * 10-second limit), for a screen that must wait for the verdict before going on (the Coach before its upgrade screen).
 */
export function useCrisisCheck(): (text: string, onCrisis: () => void) => Promise<boolean> {
  const aiOn = useAiCrisisSwitch();
  return (text, onCrisis) => checkCrisisInBackground(text, onCrisis, { aiOn }).catch(() => false);
}

/** The server check, as the signed-in person. Only for someone who agreed to AI features; null otherwise or on any failure. */
export const classifyOnServer: Classify = async (text, signal) => {
  if (!supabase || !URL_BASE || !ANON) return null;
  const session = (await supabase.auth.getSession()).data.session;
  // What someone writes goes to the AI only with their agreement (Settings → AI features); without it, words only.
  if (!session?.access_token || !session.user?.user_metadata?.ai_consent_at) return null;
  const res = await fetch(`${URL_BASE}/functions/v1/crisis-check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}`, apikey: ANON },
    body: JSON.stringify({ text }),
    signal,
  });
  if (!res.ok) return null;
  const data = (await res.json().catch(() => null)) as { level?: unknown; categories?: unknown } | null;
  if (!data || (data.level !== 'none' && data.level !== 'concern' && data.level !== 'emergency')) return null;
  return { level: data.level, categories: Array.isArray(data.categories) ? data.categories.filter((c): c is string => typeof c === 'string') : [] };
};
