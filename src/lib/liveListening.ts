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
  /** Listening may start again by itself when the app is back in front, for a short while (canAutoResume); never when
   *  access was refused: it would fail again. */
  resume: boolean;
}

/**
 * What to do with a recognizer error that arrived while listening. `heard`: any words were heard so far.
 * Mid-conversation, 'audio-capture' is what iOS reports when she leaves the app for a moment (the sound route is taken
 * away as the app goes back): the microphone worked until then, so it reads as an interruption, not as "the microphone
 * is busy, a call is active on this iPhone" (that wording is for a microphone that never started).
 */
export function afterRecognizerError(error: string, heard: boolean): AfterError {
  if (!heard) return { phase: 'setup', reason: stopReason(error), resume: false };
  const reason = error === 'audio-capture' ? 'interrupted' : stopReason(error);
  return { phase: 'ask', reason, resume: reason !== 'permission' };
}

/**
 * How long after listening stopped by itself it may start again by itself. An interruption that goes with leaving the
 * app (a call answered, Siri, a look at a message) is over within a minute or so; after that the conversation has
 * moved on, and a microphone that switched itself on hours later, when she unlocks the phone, would be listening to a
 * room that never asked for it. Past this, only her own tap on "Keep listening" starts it.
 */
export const AUTO_RESUME_MS = 90_000;

/**
 * Whether listening may start again by itself now that the app (or, on the web, the tab) is back in front.
 * `stoppedAt`: when listening stopped by itself (null: it didn't, or she has chosen since). `focused`: Live Coaching is
 * the screen in front, not one underneath another.
 */
export function canAutoResume(stoppedAt: number | null, now: number, focused: boolean): boolean {
  return stoppedAt !== null && focused && now >= stoppedAt && now - stoppedAt <= AUTO_RESUME_MS;
}
