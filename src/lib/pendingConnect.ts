import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * A provider connect code from sign-up or a connect link, kept on this device until the family connects.
 * Connecting always goes through Tools → Our Professionals, so a parent/partner still chooses what to share.
 */
const KEY = 'fb.pendingConnectCode';

export async function savePendingConnect(code: string): Promise<void> {
  const c = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (c.length >= 6) await AsyncStorage.setItem(KEY, c).catch(() => {});
}

export async function readPendingConnect(): Promise<string | null> {
  return AsyncStorage.getItem(KEY).catch(() => null);
}

export async function clearPendingConnect(): Promise<void> {
  await AsyncStorage.removeItem(KEY).catch(() => {});
}

/** A family invite code from a /join link, kept until this person creates an account and joins. */
const INVITE_KEY = 'fb.pendingInviteCode';

export async function savePendingInvite(code: string): Promise<void> {
  await AsyncStorage.setItem(INVITE_KEY, code).catch(() => {});
}

export async function readPendingInvite(): Promise<string | null> {
  return AsyncStorage.getItem(INVITE_KEY).catch(() => null);
}

export async function clearPendingInvite(): Promise<void> {
  await AsyncStorage.removeItem(INVITE_KEY).catch(() => {});
}

/**
 * Set when this person just created their family, so Today shows a first step even if they skipped "What's hardest?",
 * with their answer kept here too (a server without the focus column can't save it).
 */
const FRESH_KEY = 'fb.freshFamily';

export async function markFreshFamily(focus?: string | null): Promise<void> {
  await AsyncStorage.setItem(FRESH_KEY, focus || '1').catch(() => {});
}

/** null: not just created here. Otherwise the focus they picked ('' if none). */
export async function readFreshFamily(): Promise<string | null> {
  const v = await AsyncStorage.getItem(FRESH_KEY).catch(() => null);
  return v === null ? null : v === '1' ? '' : v;
}

export async function clearFreshFamily(): Promise<void> {
  await AsyncStorage.removeItem(FRESH_KEY).catch(() => {});
}

/** On sign-out: a code saved on a shared device isn't carried into the next person's account. */
export async function clearPendingCodes(): Promise<void> {
  await AsyncStorage.multiRemove([KEY, INVITE_KEY, FRESH_KEY]).catch(() => {});
}
