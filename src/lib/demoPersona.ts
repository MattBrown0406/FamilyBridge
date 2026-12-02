import type { FamilyState } from '../types';

/**
 * The demo's "see FamilyBridge through their eyes" (Family Members, and the website tour's switch). The demo has one
 * sample family on the phone and no accounts, so the AI Coach conversation, which in a real family is kept per account
 * and never shared, would follow the visitor from one person to the next: Jordan would be shown what Dana asked the
 * Coach. Looking as someone else starts their Coach conversation empty. Picking the same person again changes nothing.
 */
export function viewAs(s: FamilyState, memberId: string): FamilyState {
  if (s.currentMemberId === memberId) return s;
  return { ...s, currentMemberId: memberId, coach: [] };
}
