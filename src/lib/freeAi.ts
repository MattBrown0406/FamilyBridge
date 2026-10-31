import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { dayKey } from '@/lib/dayKeys';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';

/** AI features free families get a small taste of before the upgrade screen (see migration free_ai_taste). */
export type FreeAiKind = 'coach' | 'outreach' | 'insights';

export interface FreeAllowance {
  limit: number;
  used: number;
  remaining: number;
}

/** family_plus: the family has Plus, which is what Family Insights goes by (older servers leave it out). */
export type AiAllowance = { plus: boolean; family_plus?: boolean } & Record<FreeAiKind, FreeAllowance>;

/** A server without the free-AI migration: no free allowance at all (everything AI needs Plus, as before). */
const NONE: FreeAllowance = { limit: 0, used: 0, remaining: 0 };
export const NO_FREE_AI: AiAllowance = { plus: false, coach: NONE, outreach: NONE, insights: NONE };

/** The RPC isn't there (PostgREST "function not found"): the server predates the free allowance. */
export const isMissingFunction = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === 'PGRST202' || e.code === '42883' || /could not find the function/i.test(e.message ?? ''));

/** Reads the server's free allowance (null while unknown: offline, or demo mode). */
export async function fetchAllowance(familyId?: string | null): Promise<AiAllowance | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('ai_allowance', { p_family: familyId ?? null });
  if (isMissingFunction(error)) return NO_FREE_AI;
  if (error || !data) return null;
  return data as AiAllowance;
}

/**
 * How many free uses of `kind` are left, for someone without Family Plus.
 * `left` is null while unknown (still loading, offline, or an older server): screens let the request through and the
 * server decides. `usedUp()` marks it as 0 when the server says the free allowance ran out.
 */
export function useFreeAi(kind: FreeAiKind, plus: boolean) {
  const { state, mode } = useFamily();
  const [left, setLeft] = useState<number | null>(null);
  const [limit, setLimit] = useState<number | null>(null);
  const familyId = state.familyId;

  /** Re-reads the allowance; resolves to the free uses left (null if unknown or not counted). */
  const refresh = useCallback(async (): Promise<number | null> => {
    if (mode !== 'synced' || plus) return null;
    const a = await fetchAllowance(familyId);
    if (!a) return null;
    // Plus from somewhere the app doesn't know yet (another family, or a purchase still syncing): no free count to show.
    if (kind === 'insights' ? a.family_plus : a.plus) {
      setLeft(null);
      setLimit(null);
      return null;
    }
    const remaining = a[kind]?.remaining ?? null;
    setLeft(remaining);
    setLimit(a[kind]?.limit ?? null);
    return remaining;
  }, [mode, plus, familyId, kind]);

  // Re-read on every visit, so a new day (or a month for Insights) or an upgrade elsewhere shows up.
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  return {
    /** Free uses left (null = unknown). Always null with Plus or in the demo. */
    left: plus || mode !== 'synced' ? null : left,
    limit,
    /** True when this person has no Plus and no free use left (used up, or none on offer). */
    usedUp: !plus && mode === 'synced' && left === 0,
    /** There was a free allowance and it's used up (the upgrade card says it comes back), vs. none on offer. */
    hadFree: (limit ?? 0) > 0,
    refresh,
    /** The server refused: with reason free_limit the allowance is used up; otherwise it offers none. */
    markUsedUp: (reason?: string | null) => {
      setLeft(0);
      if (reason !== 'free_limit') setLimit(0);
    },
  };
}

/**
 * When today's free Coach questions and rewrites come back, in the person's own time zone: the server's day turns at
 * midnight UTC. `context` picks the "today at 5:00 PM" or "tomorrow at 5:00 PM" wording.
 */
export function freeResetTime(language: string, now = new Date()): { time: string; context: 'today' | 'tomorrow'; count: number } {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return {
    time: next.toLocaleTimeString(language === 'es' ? 'es-US' : 'en-US', { hour: 'numeric', minute: '2-digit' }),
    context: dayKey(next) === dayKey(now) ? 'today' : 'tomorrow',
    // The hour on a 12-hour clock, for Spanish "a la 1:00" vs "a las 5:00" (English has no _one/_other forms here).
    count: next.getHours() % 12 || 12,
  };
}

/** The server's answer when the free allowance ran out: plus_required with reason free_limit. */
export const isFreeLimit = (reason: string | null | undefined) => reason === 'free_limit';
