import { useEffect, useState } from 'react';
import type { StageChange } from '@/lib/outcomes7';
import { loadStageChanges } from '@/lib/stageChanges';

/**
 * These families' stage history, read when the list (or `key`, e.g. the family's stage) changes. `changes` is null
 * while reading and when it couldn't be read; `loading` says which. A new `again` reads it once more and keeps what is
 * showing until the new answer is in (back on the screen, or a read that came in before the save it should show).
 */
export function useStageChanges(familyIds: string[], enabled: boolean, key = '', again = 0): { changes: StageChange[] | null; loading: boolean } {
  const ids = familyIds.join(',');
  const [got, setGot] = useState<{ ids: string; key: string; changes: StageChange[] | null } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void loadStageChanges(ids ? ids.split(',') : []).then((changes) => {
      if (live) setGot({ ids, key, changes });
    });
    return () => {
      live = false;
    };
  }, [ids, enabled, key, again]);
  if (!enabled) return { changes: null, loading: false };
  const current = got && got.ids === ids && got.key === key ? got : null;
  return { changes: current?.changes ?? null, loading: !current };
}
