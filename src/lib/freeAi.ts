import { useCallback, useRef, useState } from 'react';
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
  const familyId = state.familyId;
  // A change in focus can switch the first-step card between Coach and
  // Outreach without remounting it. Each has a separate allowance.
  const scope = JSON.stringify([familyId, state.currentMemberId, kind, mode, plus]);
  const [read, setRead] = useState<{ scope: string; left: number | null; limit: number | null }>({ scope, left: null, limit: null });
  const left = read.scope === scope ? read.left : null;
  const limit = read.scope === scope ? read.limit : null;
  const current = useRef(scope);
  current.current = scope;
  const sequence = useRef(0);

  const readAllowance = useCallback(async () => {
    if (mode !== 'synced' || plus || current.current !== scope) return null;
    const request = ++sequence.current;
    const a = await fetchAllowance(familyId).catch(() => null);
    if (!a || current.current !== scope || request !== sequence.current) return null;
    const covered = kind === 'insights' ? a.family_plus : a.plus;
    const left = covered ? null : a[kind]?.remaining ?? null;
    setRead({ scope, left, limit: covered ? null : a[kind]?.limit ?? null });
    return { left };
  }, [scope, mode, plus, familyId, kind]);

  const refresh = useCallback(async () => (await readAllowance())?.left ?? null, [readAllowance]);

  // Re-read on every visit, so a new day (or a month for Insights) or an upgrade elsewhere shows up.
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  /**
   * Whether the free allowance is gone right now. A count of zero (or none read yet) is read again first: the screen
   * may have been open since yesterday, and the allowance comes back with the new day. If that read fails, what was
   * last known stands.
   */
  const checkUsedUp = useCallback(async (): Promise<boolean> => {
    if (plus || mode !== 'synced') return false;
    if (left !== null && left > 0) return false;
    const result = await readAllowance();
    // Only a failed read falls back to the old count. Confirmed Plus clears a previous zero.
    return result ? result.left === 0 : left === 0;
  }, [plus, mode, left, readAllowance]);

  return {
    checkUsedUp,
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
      // For the family this render was for: a refusal that comes back after a move doesn't mark the new one.
      if (current.current !== scope) return;
      sequence.current++;
      setRead((r) => ({ scope, left: 0, limit: reason !== 'free_limit' ? 0 : r.scope === scope ? r.limit : null }));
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
