import type { FinanceRules } from '../types';

/** The family's default, as on the server (finance_rules' default and its vote check). */
export const DEFAULT_APPROVALS = 2;
/** More approvals than any family has approvers; the server also caps it at the number of approvers when it counts votes. */
export const MAX_APPROVALS = 10;

/** "Approvals needed" as typed: digits only, at least 1, at most MAX_APPROVALS (an empty field means 1). */
export function parseApprovals(text: string): number {
  const n = Number(text.replace(/\D/g, ''));
  return Math.min(MAX_APPROVALS, Math.max(1, Number.isFinite(n) ? Math.floor(n) || 1 : 1));
}

/** The stored value, read safely: a non-number, a fraction or an out-of-range number falls back to the default. */
export function approvalsNeeded(rules: Partial<FinanceRules> | null | undefined): number {
  const n = rules?.approvalsNeeded as unknown;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MAX_APPROVALS ? n : DEFAULT_APPROVALS;
}
