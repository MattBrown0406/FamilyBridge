import { useCallback, useMemo, useRef, useState } from 'react';
import { friendlyError } from '@/lib/errors';
import { visibleMeds } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import type { FamilyState, Member } from '@/types';

/*
 * Feature hooks over the family store (7.0 data layer, docs/7.0/DATA_LAYER.md). New screens and components read and
 * write one feature's list through these instead of the whole family state; existing screens keep useFamily().
 *
 * The family id, the account and the demo are the store's (a list is always the family on screen); what the viewer may
 * see is filtered here the same way the screens do it (role filtering); and a save answers with the app's friendly
 * error (src/lib/errors.ts) when the server refuses it, after the store has undone it and read the family again.
 */

/** The lists the hooks serve (the features moved onto the data layer: src/data/features). */
export type FeatureList = 'wins' | 'meetings' | 'medications' | 'doseLogs' | 'appointments' | 'checkIns' | 'goals' | 'financeRequests' | 'chat';

/** What the viewer may see of a list. Medications: their own, the ones they look after, and the shared ones. */
export function visibleRows<K extends FeatureList>(key: K, state: FamilyState, me: Member | undefined, synced: boolean): FamilyState[K] {
  if (key === 'medications' || key === 'doseLogs') {
    const meds = me ? visibleMeds(state, me.id, synced) : [];
    if (key === 'medications') return meds as FamilyState[K];
    const ids = new Set(meds.map((m) => m.id));
    return state.doseLogs.filter((d) => ids.has(d.medId)) as FamilyState[K];
  }
  return state[key];
}

export interface FamilyQueryResult<T> {
  /** The list, as the viewer may see it. */
  data: T;
  /** The family's id (none in a family that isn't loaded yet). */
  familyId: string | undefined;
  me: Member | undefined;
  /** A real family (not the demo): saves go to the server. */
  synced: boolean;
  /** Edits made offline that are still waiting to be sent (the whole family's). */
  waiting: number;
}

/** One feature's list of the family on screen, filtered for the viewer. */
export function useFamilyQuery<K extends FeatureList>(key: K): FamilyQueryResult<FamilyState[K]> {
  const { state, me, mode, waitingToSend } = useFamily();
  const synced = mode === 'synced' || mode === 'offline';
  const list = state[key];
  const data = useMemo(() => visibleRows(key, state, me, synced), [key, list, state.members, state.medications, me, synced]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, familyId: state.familyId, me, synced, waiting: waitingToSend };
}

export interface FamilyMutation<T> {
  /** Change the list. Answers the friendly refusal, or null (saved, or kept on the phone to send when online). */
  mutate: (fn: (rows: T, state: FamilyState) => T) => Promise<string | null>;
  /** A save of this hook is on its way. */
  isPending: boolean;
  /** The last refusal, friendly (cleared by the next save). */
  error: string | null;
}

/** Edit one feature's list. The store saves it (or keeps it while offline, if the feature allows) and undoes a refusal. */
export function useFamilyMutation<K extends FeatureList>(key: K): FamilyMutation<FamilyState[K]> {
  const { save } = useFamily();
  const [pending, setPending] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const saveRef = useRef(save);
  saveRef.current = save;
  const mutate = useCallback(async (fn: (rows: FamilyState[K], state: FamilyState) => FamilyState[K]) => {
    setPending((n) => n + 1);
    setError(null);
    try {
      const refused = await saveRef.current((s) => {
        const rows = fn(s[key], s);
        return rows === s[key] ? s : { ...s, [key]: rows };
      });
      const shown = refused ? friendlyError(refused) : null;
      setError(shown);
      return shown;
    } finally {
      setPending((n) => n - 1);
    }
  }, [key]);
  return { mutate, isPending: pending > 0, error };
}
