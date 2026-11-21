import { requireOptionalNativeModule, type EventSubscription } from 'expo-modules-core';

export type Output = { uid: string; name: string; kind: 'wired' | 'bluetooth' | 'other' };
type AudioRouteNative = {
  currentOutputs(): Output[];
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
