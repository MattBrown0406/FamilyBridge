import { requireOptionalNativeModule } from 'expo-modules-core';

type AudioRouteNative = { isPrivateListening(): boolean; outputKinds(): string[] };

// Optional: on the web, in tests and in an app built before this module existed, it's absent (then nothing is private).
const native = requireOptionalNativeModule<AudioRouteNative>('AudioRoute');

/** True only when sound would go to headphones or earbuds alone (never the speaker, a car or AirPlay). */
export function isPrivateListening(): boolean {
  try {
    return native?.isPrivateListening() === true;
  } catch {
    return false;
  }
}
