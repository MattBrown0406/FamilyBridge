import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * The family this account is waiting to join, kept on this device while the waiting screen shows. A request that was
 * declined just disappears, so the account lands on onboarding: this is how onboarding can say why.
 */
const KEY = 'fb.pendingJoinRequest';

export async function rememberPendingRequest(userId: string, family: string | null): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify({ userId, family })).catch(() => {});
}

/** The request is over and needs no explaining: approved, or cancelled by the person themselves. */
export async function forgetPendingRequest(): Promise<void> {
  await AsyncStorage.removeItem(KEY).catch(() => {});
}

/** A request this account was waiting on that ended without them: told once. `family` is null if its name wasn't known. */
export async function takeEndedRequest(userId: string): Promise<{ family: string | null } | null> {
  const raw = await AsyncStorage.getItem(KEY).catch(() => null);
  if (!raw) return null;
  await forgetPendingRequest();
  try {
    const was = JSON.parse(raw) as { userId?: string; family?: string | null };
    return was.userId === userId ? { family: was.family ?? null } : null;
  } catch {
    return null;
  }
}
