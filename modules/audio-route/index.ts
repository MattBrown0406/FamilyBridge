import { requireOptionalNativeModule, type EventSubscription } from 'expo-modules-core';

export type Output = { uid: string; name: string; kind: 'wired' | 'bluetooth' | 'other' };
type AudioRouteNative = {
  currentOutputs(): Output[];
  /** Absent from app builds made before the coach's voice (then the iPhone's voice speaks cues). */
  playClip?(base64: string, standalone: boolean): boolean;
  stopClip?(): void;
  preparePlayback?(): void;
  endPlayback?(): void;
  addListener(event: 'onPrivateRouteLost', listener: () => void): EventSubscription;
};

// Optional: on the web, in tests and in an app built before this module existed, it's absent (then nothing is private).
const native = requireOptionalNativeModule<AudioRouteNative>('AudioRoute');

/** Where sound would go now (empty when unknown). */
export function currentOutputs(): Output[] {
  try {
    return native?.currentOutputs() ?? [];
  } catch {
    return [];
  }
}

/** Called when the outputs change in a way that may put sound on the speaker (earbuds out, disconnected). */
export function onRouteLost(listener: () => void): () => void {
  if (!native) return () => {};
  try {
    const sub = native.addListener('onPrivateRouteLost', listener);
    return () => sub.remove();
  } catch {
    return () => {};
  }
}

/** Whether this app build can play the coach's voice clips. */
export function canPlayClips(): boolean {
  return typeof native?.playClip === 'function';
}

/**
 * Plays an mp3 clip (base64) without touching the audio session, so listening goes on; `standalone` (the earbud test,
 * before listening) sets the session up to play first. False when it couldn't start: the caller uses the iPhone's voice.
 */
export function playClip(base64: string, standalone = false): boolean {
  try {
    return native?.playClip?.(base64, standalone) === true;
  } catch {
    return false;
  }
}

export function stopClip(): void {
  try {
    native?.stopClip?.();
  } catch {
    /* nothing playing */
  }
}

/** Before the earbud test speaks: sound plays even with the ringer off. Leaves a listening session alone. */
export function preparePlayback(): void {
  try {
    native?.preparePlayback?.();
  } catch {
    /* older build */
  }
}

/** After the earbud test spoke with the iPhone's voice: lets the playback session go, so paused music resumes. */
export function endPlayback(): void {
  try {
    native?.endPlayback?.();
  } catch {
    /* older build */
  }
}
