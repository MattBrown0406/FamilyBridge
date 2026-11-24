import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ChatMessage } from '@/types';

/**
 * Easy view's "Message the family" shows how many family messages came in since this person last opened the family
 * chat on this phone. Kept on the phone only (nothing new on the server): the newest message they had when they last
 * looked at the chat.
 */
const keyFor = (familyId: string, memberId: string) => `familybridge:chatSeen:${familyId}:${memberId}`;

export async function readChatSeen(familyId: string | undefined, memberId: string): Promise<string | null> {
  if (!familyId) return null;
  return AsyncStorage.getItem(keyFor(familyId, memberId)).catch(() => null);
}

/** Opened the chat: everything up to its newest message counts as seen. */
export async function markChatSeen(familyId: string | undefined, memberId: string, chat: readonly ChatMessage[]): Promise<string | null> {
  if (!familyId) return null;
  const newest = chat.reduce<string | null>((x, m) => (!x || m.at > x ? m.at : x), null);
  if (!newest) return null;
  await AsyncStorage.setItem(keyFor(familyId, memberId), newest).catch(() => {});
  return newest;
}

/** Messages from someone else since the chat was last opened here. Never opened here: none (no surprise "47 new"). */
export function unreadCount(chat: readonly ChatMessage[], memberId: string, seenAt: string | null): number {
  if (!seenAt) return 0;
  return chat.filter((m) => m.at > seenAt && m.memberId !== memberId && m.memberId !== 'system').length;
}
