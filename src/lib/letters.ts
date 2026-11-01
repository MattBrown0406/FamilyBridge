import type { InterventionLetter, LetterFeedback } from '@/types';

/**
 * Put AI feedback on a letter when it arrives. It goes on the latest version: the one open in the editor if that is
 * still this letter (text typed during the read is kept), otherwise the stored one. A letter never saved is stored as
 * it was sent for feedback. One that was saved when the read started and is gone now (deleted here or on another
 * device) stays deleted: the feedback is dropped. The editor is never reopened.
 */
export function withFeedback(
  letters: InterventionLetter[],
  open: InterventionLetter | null,
  asked: InterventionLetter,
  feedback: LetterFeedback,
  at: string,
  /** Whether the letter was saved when the read started (only a never-saved letter is added). */
  wasStored = true,
): { letters: InterventionLetter[]; open: InterventionLetter | null } {
  const stillOpen = !!open && open.id === asked.id;
  const stored = letters.find((x) => x.id === asked.id);
  if (!stored && wasStored) return { letters, open };
  const next: InterventionLetter = { ...(stillOpen ? open! : stored ?? asked), feedback, updatedAt: at };
  return {
    letters: stored ? letters.map((x) => (x.id === asked.id ? next : x)) : [...letters, next],
    open: stillOpen ? next : open,
  };
}
