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
  members.find((m) => m.role === 'recovery' && !m.left) ?? members.find((m) => m.role === 'recovery');

/** Whom a new item for the person in recovery goes to: only someone still in the family (never a removed row). */
export const activeRecoveryId = (members: Member[]): string | undefined => {
  const r = currentRecovery(members);
  return r && !r.left ? r.id : undefined;
};

const nameKey = (m: Member) => (m.name ?? '').trim().toLowerCase();

/**
 * The rows whose history is the current person in recovery's: their own row, plus removed recovery rows that look like
 * the same person (same name, ignoring case and spaces). Role 'recovery' isn't unique, so another active recovery
 * member, or a removed one with another name, is someone else.
 */
export function recoveryHistoryIds(members: Member[]): string[] {
  const cur = currentRecovery(members);
  if (!cur) return [];
  const key = nameKey(cur);
  const earlier = key ? members.filter((m) => m.id !== cur.id && m.role === 'recovery' && m.left && nameKey(m) === key) : [];
  return [cur.id, ...earlier.map((m) => m.id)];
}
