import { useState, type Dispatch, type SetStateAction } from 'react';

export type Draft = [string, Dispatch<SetStateAction<string>>];

/**
 * What's typed in a screen's tabs, kept above them: a tab's own state goes when another tab is picked. `draft(key)` is
 * used like useState(''); `dirty` says something is still typed, for useUnsavedGuard.
 */
export function useTabDrafts() {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  return {
    draft: (key: string): Draft => [
      drafts[key] ?? '',
      (next) => setDrafts((all) => ({ ...all, [key]: typeof next === 'function' ? next(all[key] ?? '') : next })),
    ],
    dirty: Object.values(drafts).some((text) => !!text.trim()),
  };
}
