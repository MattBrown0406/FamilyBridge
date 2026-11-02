/** The server keeps at most this many characters of a practice's AI guidance (set_link_guidance). */
export const GUIDANCE_MAX = 2000;

/**
 * The link's guidance changed from `base` to `next`. A change that undoes this person's own last save (`lastSaved`)
 * while a save error shows is that save being refused and rolled back (ProStore): the screen keeps what they typed and
 * says it wasn't saved, rather than putting the old guidance back in the box.
 */
export const saveUndone = (base: string, next: string, lastSaved: string | null, saveFailed: boolean): boolean =>
  saveFailed && lastSaved !== null && base === lastSaved && next !== lastSaved;

/** What the guidance box holds after that change: kept on a refused save or mid-edit, otherwise the new guidance. */
export const followGuidance = (draft: string, base: string, next: string, lastSaved: string | null, saveFailed: boolean): string =>
  saveUndone(base, next, lastSaved, saveFailed) || draft !== base ? draft : next;
