import type { Member } from '../types';

/**
 * Who the person in recovery is, across a remove-and-rejoin. Pure (no app imports) so scores.ts and the case signals
 * share it.
 */

/**
 * The current person in recovery: the member who hasn't left, else a removed row (kept for its history: tests, days,
 * the journey). For anything someone acts on (a dose, a check-in, a new item), use activeRecoveryId.
 */
export const currentRecovery = (members: Member[]): Member | undefined =>
  // Someone with an account first: a loved one added without a phone who later joined has both rows, and the one with
  // the check-ins is the real one.
  members.find((m) => m.role === 'recovery' && !m.left && m.userId) ?? members.find((m) => m.role === 'recovery' && !m.left) ?? members.find((m) => m.role === 'recovery');

/** Whom a new item for the person in recovery goes to: only someone still in the family (never a removed row). */
export const activeRecoveryId = (members: Member[]): string | undefined => {
  const r = currentRecovery(members);
  return r && !r.left ? r.id : undefined;
};

/** Everyone a safety read should cover: every active person in recovery, plus the current one's earlier rows. */
export const recoveryWatchIds = (members: Member[]): string[] => [
  ...new Set([...members.filter((m) => m.role === 'recovery' && !m.left).map((m) => m.id), ...recoveryHistoryIds(members)]),
];

/**
 * The same, one list per person: the current person's rows, then each other active person in recovery. A warning about
 * one must be read on their own numbers, or a brother's good week hides it. Rows with different names count as two
 * people until an approver says otherwise (merge_placeholder_member).
 */
export const recoveryPeople = (members: Member[]): string[][] => {
  const theirs = recoveryHistoryIds(members);
  const others = members.filter((m) => m.role === 'recovery' && !m.left && !theirs.includes(m.id)).map((m) => [m.id]);
  return theirs.length ? [theirs, ...others] : others;
};

const nameKey = (m: Member) => (m.name ?? '').trim().toLowerCase();

/**
 * The rows whose history is the current person in recovery's: their own row, plus removed recovery rows that look like
 * the same person (same name, ignoring case and spaces), and a row added for them without a phone. Role 'recovery' isn't
 * unique, so another active recovery member with an account, or a removed one with another name, is someone else.
 */
export function recoveryHistoryIds(members: Member[]): string[] {
  const cur = currentRecovery(members);
  if (!cur) return [];
  const key = nameKey(cur);
  const earlier = key ? members.filter((m) => m.id !== cur.id && m.role === 'recovery' && (m.left || !m.userId) && nameKey(m) === key) : [];
  return [cur.id, ...earlier.map((m) => m.id)];
}
