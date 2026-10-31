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
