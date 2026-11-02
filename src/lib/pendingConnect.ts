import AsyncStorage from '@react-native-async-storage/async-storage';
import { cleanCode } from '@/lib/links';

/**
 * A provider connect code from sign-up or a connect link, kept on this device until the family connects.
 * Connecting always goes through Tools → Our Professionals, so a parent/partner still chooses what to share.
 */
const KEY = 'fb.pendingConnectCode';

export async function savePendingConnect(code: string): Promise<void> {
  // The same cleaning as the code fields: a pasted connect link keeps only its code.
  const c = cleanCode(code);
  if (c.length >= 6) await AsyncStorage.setItem(KEY, c).catch(() => {});
}

export async function readPendingConnect(): Promise<string | null> {
  const v = await AsyncStorage.getItem(KEY).catch(() => null);
  if (v === null || v.length <= 12) return v;
  // Saved by a build that ran a pasted link together (HTTPS…CONNECTAB12CD34): the code is what follows the last
  // CONNECT or JOIN. Anything else that long isn't a code, so it's dropped.
  const legacy = /(?:CONNECT|JOIN)([A-Z0-9]{6,12})$/.exec(v)?.[1];
  if (legacy) return legacy;
  await AsyncStorage.removeItem(KEY).catch(() => {});
  return null;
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
 * with their answer kept here too (a server without the focus column can't save it). Kept with that family's id: on
 * this device after a removal and a join of another family, it isn't that family's first step.
 */
const FRESH_KEY = 'fb.freshFamily';

export async function markFreshFamily(familyId: string, focus?: string | null): Promise<void> {
  await AsyncStorage.setItem(FRESH_KEY, JSON.stringify({ familyId, focus: focus || '' })).catch(() => {});
}

/**
 * null: not just created here (or created as another family, or an older mark that doesn't say which family).
 * Otherwise the focus they picked ('' if none).
 */
export async function readFreshFamily(familyId?: string | null): Promise<string | null> {
  if (!familyId) return null;
  const v = await AsyncStorage.getItem(FRESH_KEY).catch(() => null);
  if (v === null) return null;
  try {
    const mark = JSON.parse(v) as unknown;
    if (mark && typeof mark === 'object' && (mark as { familyId?: unknown }).familyId === familyId) {
      const focus = (mark as { focus?: unknown }).focus;
      return typeof focus === 'string' ? focus : '';
    }
  } catch {
    /* an older mark (no family id): not fresh */
  }
  return null;
}

export async function clearFreshFamily(): Promise<void> {
  await AsyncStorage.removeItem(FRESH_KEY).catch(() => {});
}

/** On sign-out: a code saved on a shared device isn't carried into the next person's account. */
export async function clearPendingCodes(): Promise<void> {
  await AsyncStorage.multiRemove([KEY, INVITE_KEY, FRESH_KEY]).catch(() => {});
}
