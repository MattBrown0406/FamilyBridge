import AsyncStorage from '@react-native-async-storage/async-storage';
import { cleanCode } from '@/lib/links';

/**
 * A provider connect code from sign-up or a connect link, kept on this device until the family connects.
 * Connecting always goes through Tools → Our Professionals, so a parent/partner still chooses what to share.
 */
const KEY = 'fb.pendingConnectCode';
/**
 * The family a saved code is for, once a family is made with it: { code, familyId }, under its own key so the code key
 * keeps a plain code that any build can read. It counts only while it names the code saved now, so a code saved later
 * (by any build) isn't taken as that family's.
 */
const FAMILY_KEY = 'fb.pendingConnectFamily';

export async function savePendingConnect(code: string): Promise<void> {
  // The same cleaning as the code fields: a pasted connect link keeps only its code.
  const c = cleanCode(code);
  if (c.length >= 6) {
    await AsyncStorage.setItem(KEY, c).catch(() => {});
    await AsyncStorage.removeItem(FAMILY_KEY).catch(() => {});
  }
}

async function readFamilyTag(code: string): Promise<string | undefined> {
  const v = await AsyncStorage.getItem(FAMILY_KEY).catch(() => null);
  if (!v) return undefined;
  try {
    const o = JSON.parse(v) as { code?: unknown; familyId?: unknown };
    if (o.code === code && typeof o.familyId === 'string') return o.familyId;
  } catch {
    /* not a tag */
  }
  return undefined;
}

/**
 * The saved code, and the family it was saved for once one is made with it. A code with no family was saved before
 * any family existed here (sign-up, or a connect link opened first) and is for whichever family this person is in.
 */
async function readStored(): Promise<{ code: string; familyId?: string } | null> {
  const v = await AsyncStorage.getItem(KEY).catch(() => null);
  if (v === null) return null;
  if (v.startsWith('{')) {
    // Kept as { code, familyId } under the code key by 031bbf7: moved to the two keys, so older builds read a code.
    try {
      const o = JSON.parse(v) as { code?: unknown; familyId?: unknown };
      if (typeof o.code === 'string' && typeof o.familyId === 'string') {
        // The family first: stopped between the two writes, the code is still this family's (the JSON stays, or the
        // tag already names it), never a plain code offered in any family.
        if (await writeFamilyTag(o.code, o.familyId)) await AsyncStorage.setItem(KEY, o.code).catch(() => {});
        return { code: o.code, familyId: o.familyId };
      }
    } catch {
      /* not a saved code: dropped below */
    }
  } else if (v.length <= 12) return { code: v, familyId: await readFamilyTag(v) };
  else {
    // Saved by a build that ran a pasted link together (HTTPS…CONNECTAB12CD34): the code is what follows the last
    // CONNECT or JOIN. Anything else that long isn't a code, so it's dropped.
    // The recovered code is written back, so a family tag made for it later names what is stored.
    const legacy = /(?:CONNECT|JOIN)([A-Z0-9]{6,12})$/.exec(v)?.[1];
    if (legacy) {
      await AsyncStorage.setItem(KEY, legacy).catch(() => {});
      return { code: legacy, familyId: await readFamilyTag(legacy) };
    }
  }
  await AsyncStorage.multiRemove([KEY, FAMILY_KEY]).catch(() => {});
  return null;
}

/** Whether the tag was written. */
const writeFamilyTag = (code: string, familyId: string): Promise<boolean> =>
  AsyncStorage.setItem(FAMILY_KEY, JSON.stringify({ code, familyId })).then(() => true, () => false);

/**
 * The saved code for `familyId` (the family this person is in now; none before they have one). A code saved while
 * making another family on this device is that family's, so it isn't offered in a family joined later.
 */
export async function readPendingConnect(familyId?: string | null): Promise<string | null> {
  const s = await readStored();
  return s && (!s.familyId || s.familyId === familyId) ? s.code : null;
}

/** A family was just made with the saved code: from now on it is offered in that family only. */
export async function tagPendingConnect(familyId: string): Promise<void> {
  const s = await readStored();
  if (s && !s.familyId) await writeFamilyTag(s.code, familyId);
}

export async function clearPendingConnect(): Promise<void> {
  await AsyncStorage.multiRemove([KEY, FAMILY_KEY]).catch(() => {});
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
  await AsyncStorage.multiRemove([KEY, FAMILY_KEY, INVITE_KEY, FRESH_KEY]).catch(() => {});
}
