/**
 * Live Coaching, when the phone's speech recognition stops by itself in the middle of a conversation: a call rings, an
 * alarm goes off, she leaves the app for a moment (iOS interrupts the microphone), the earbuds change, or the phone's
 * speech service drops out. Before, any of those sent the screen back to its first step and the conversation so far
 * could no longer be summed up. Now the words heard stay where they were (on the screen only: nothing is recorded or
 * saved, as before) and she is asked whether she wants her summary, with a way to keep listening. Pure rules only.
 */

/** Why listening stopped, as the screen words it (live:errors.<reason>). */
export type StopReason = 'permission' | 'micBusy' | 'interrupted' | 'unavailable';

/** A pause in speech, or the screen's own stop: not an error to act on (the recognizer is started again as usual). */
export const quietError = (error: string): boolean => error === 'no-speech' || error === 'aborted';

/** The recognizer's error code in the screen's words. */
export function stopReason(error: string): StopReason {
  if (error === 'not-allowed') return 'permission';
  if (error === 'interrupted') return 'interrupted';
  if (error === 'audio-capture' || error === 'busy') return 'micBusy';
  return 'unavailable';
}

export interface AfterError {
  /** 'ask': the words heard are kept and the summary is offered. 'setup': nothing was heard, so back to the start. */
  phase: 'ask' | 'setup';
  reason: StopReason;
  /** Listening starts again by itself when the app is back in front (never when access was refused: it would fail again). */
  resume: boolean;
}

/** What to do with a recognizer error that arrived while listening. `heard`: any words were heard so far. */
export function afterRecognizerError(error: string, heard: boolean): AfterError {
  const reason = stopReason(error);
  if (!heard) return { phase: 'setup', reason, resume: false };
  return { phase: 'ask', reason, resume: reason !== 'permission' };
}
