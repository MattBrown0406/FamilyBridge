import { featureForKey } from '@/data/features';
import { appQueryClient } from '@/data/queryClient';
import { EDIT_KEY, mayKeep, type QueuedEdit } from '@/data/writeQueue';
import type { FamilyState } from '@/types';

type Row = Record<string, unknown>;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export function reviewQueue(uid?: string, fid?: string) {
  if (!uid || !fid) return [];
  const cache = appQueryClient().getMutationCache();
  return cache.findAll({ mutationKey: [EDIT_KEY, uid] }).flatMap((m) => {
    const e = m.state.variables as QueuedEdit | undefined;
    const refused = m.state.status === 'success' && !!m.state.data;
    if (!e || e.uid !== uid || e.familyId !== fid || !mayKeep(e) || (!refused && m.state.status !== 'pending')) return [];
    return [{ edit: e, refused, retrying: !!m.state.failureCount, paused: m.state.isPaused,
      dismiss: () => { if (refused) cache.remove(m); } }];
  });
}

// Replay only the fields the author changed. Never resurrect a removed row, delete a changed
// record, or replace a completed appointment. The normal save path still enforces server rules.
export function reviewChanges(state: FamilyState, edit: QueuedEdit) {
  const details: { list: string; before?: Row; local?: Row; current?: Row }[] = [];
  let blocked = state.familyId !== edit.familyId;
  let result = state;
  const rows = (s: FamilyState, k: string) => (s as unknown as Record<string, Row[]>)[k];
  for (const k of Object.keys(edit.next)) {
    const feature = featureForKey(k);
    const spec = feature?.specs[k];
    if (!feature?.queueOffline || !spec) continue;
    const index = (s: FamilyState) => new Map(rows(s, k).map((r) => [spec.key(r), r]));
    const before = index(edit.prev), local = index(edit.next), current = index(state);
    let changed = false;
    for (const id of new Set([...before.keys(), ...local.keys()])) {
      const was = before.get(id), wanted = local.get(id), now = current.get(id);
      details.push({ list: k, before: was, local: wanted, current: now });
      if (same(now, wanted)) continue;
      if (!wanted) {
        if (!same(was, now)) blocked = true;
        else current.delete(id);
      } else if (!was) {
        if (now) blocked = true;
        else current.set(id, wanted);
      } else if (!now || spec.insertOnly || spec.queueUpdates === false ||
        (k === 'appointments' && (was.status !== now.status || was.at !== now.at))) {
        blocked = true;
      } else {
        const merged = { ...now };
        for (const field of new Set([...Object.keys(was), ...Object.keys(wanted)])) {
          if (!same(was[field], wanted[field])) merged[field] = wanted[field];
        }
        current.set(id, merged);
      }
      changed = true;
    }
    if (changed) result = { ...result, [k]: [...current.values()] };
  }
  return { details, blocked, result: blocked ? state : result };
}
