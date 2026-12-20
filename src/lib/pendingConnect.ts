import AsyncStorage from '@react-native-async-storage/async-storage';
import { cleanCode } from '@/lib/codes';
import { inviteCardHidden, nextInviteCardMark, readInviteCardMark } from '@/lib/inviteCardSnooze';

/**
 * A provider connect code from sign-up or a connect link, kept on this device until the family connects.
 * Connecting always goes through Tools → Our Professionals, so a parent/partner still chooses what to share.
 */
const KEY = 'fb.pendingConnectCode';

export async function savePendingConnect(code: string): Promise<void> {
  const c = cleanCode(code);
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

/**
 * Today's start cards, put away for the family they showed for: the "invite your family" card (InviteNextCard), which
 * comes back later while the person is still on their own, and the "where are things right now" card
 * (StartDetailsCard), answered or put off once (its family id is what's kept).
 */
const INVITE_CARD_KEY = 'fb.inviteCardDismissed';
const DETAILS_KEY = 'fb.startDetailsDone';

const markedFor = async (key: string, familyId?: string | null) => !!familyId && (await AsyncStorage.getItem(key).catch(() => null)) === familyId;
const markFor = async (key: string, familyId?: string | null) => {
  if (familyId) await AsyncStorage.setItem(key, familyId).catch(() => {});
};

// The invite card comes back while the person is still on their own (src/lib/inviteCardSnooze.ts): after 3 days,
// then 14, then not at all.
const inviteCardMark = async () => readInviteCardMark(await AsyncStorage.getItem(INVITE_CARD_KEY).catch(() => null));
export const inviteCardDismissed = async (familyId?: string | null) => inviteCardHidden(await inviteCardMark(), familyId, Date.now());
export const dismissInviteCard = async (familyId?: string | null) => {
  if (!familyId) return;
  const next = nextInviteCardMark(await inviteCardMark(), familyId, Date.now());
  await AsyncStorage.setItem(INVITE_CARD_KEY, JSON.stringify(next)).catch(() => {});
};
export const startDetailsDone = (familyId?: string | null) => markedFor(DETAILS_KEY, familyId);
export const markStartDetailsDone = (familyId?: string | null) => markFor(DETAILS_KEY, familyId);

/** The first-run answer and the words typed with it (src/lib/firstRun.ts FIRST_RUN_KEY): an account's own, never the next person's. */
const FIRST_RUN_KEY = 'fb.firstRun';

/**
 * On sign-out (and any account leaving this phone): a code saved on a shared device isn't carried into the next person's
 * account, and neither are the words typed at setup.
 */
export async function clearPendingCodes(): Promise<void> {
  await AsyncStorage.multiRemove([KEY, INVITE_KEY, FRESH_KEY, INVITE_CARD_KEY, DETAILS_KEY, FIRST_RUN_KEY]).catch(() => {});
}
