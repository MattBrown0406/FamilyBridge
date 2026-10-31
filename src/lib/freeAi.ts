import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';

/** AI features free families get a small taste of before the upgrade screen (see migration free_ai_taste). */
export type FreeAiKind = 'coach' | 'outreach' | 'insights';

export interface FreeAllowance {
  limit: number;
  used: number;
  remaining: number;
}

export type AiAllowance = { plus: boolean } & Record<FreeAiKind, FreeAllowance>;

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

  const refresh = useCallback(async () => {
    if (mode !== 'synced' || plus) return;
    const a = await fetchAllowance(familyId);
    if (!a) return;
    setLeft(a[kind]?.remaining ?? null);
    setLimit(a[kind]?.limit ?? null);
  }, [mode, plus, familyId, kind]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return {
    /** Free uses left (null = unknown). Always null with Plus or in the demo. */
    left: plus || mode !== 'synced' ? null : left,
    limit,
    /** True when this person has no Plus and the free allowance is known to be used up. */
    usedUp: !plus && mode === 'synced' && left === 0,
    refresh,
    markUsedUp: () => setLeft(0),
  };
}

/** The server's answer when the free allowance ran out: plus_required with reason free_limit. */
export const isFreeLimit = (reason: string | null | undefined) => reason === 'free_limit';
