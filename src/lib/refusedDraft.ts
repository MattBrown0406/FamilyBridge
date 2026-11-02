/**
 * A composer clears as soon as Send is tapped; if the server then refuses the save, what was typed goes back in the box.
 * Anything typed since stays too, under it.
 */
export const restoreDraft = (current: string, refused: string): string => (current.trim() ? `${refused}\n${current}` : refused);
