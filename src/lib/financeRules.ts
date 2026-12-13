import type { FinanceRequest, FinanceRules } from '../types';

/** The family's default, as on the server (finance_rules' default and its vote check). */
export const DEFAULT_APPROVALS = 2;
/** The rules every family starts with (finance_rules' column default): nobody has agreed to them yet. */
export const DEFAULT_FINANCE_RULES: FinanceRules = { monthlyCap: 600, noCash: true, requireReceipt: true, approvalsNeeded: DEFAULT_APPROVALS };
// Proof for bills defaults to on, including on older rows where the field is absent.
export function startingRules(r: FinanceRules): boolean {
  const d = DEFAULT_FINANCE_RULES;
  return r.monthlyCap === d.monthlyCap && r.noCash === d.noCash && r.requireReceipt === d.requireReceipt
    && r.approvalsNeeded === d.approvalsNeeded && r.proofForBills !== false;
}

/** The most a new save stores; the server also caps it at the number of approvers when it counts votes. */
export const MAX_APPROVALS = 10;
/** How the server reads a stored value of more than six digits. */
export const HUGE_APPROVALS = 999999;

/** "Approvals needed" as typed: digits only, at least 1, at most MAX_APPROVALS (an empty field means 1). */
export function parseApprovals(text: string): number {
  const n = Number(text.replace(/\D/g, ''));
  return Math.min(MAX_APPROVALS, Math.max(1, Number.isFinite(n) ? Math.floor(n) || 1 : 1));
}

/**
 * The stored value, read as the server's vote check reads it: a whole non-negative number counts (at least 1, and a
 * huge one stays huge, meaning everyone); a string, a fraction, a negative number or nothing falls back to the default.
 */
export function approvalsNeeded(rules: Partial<FinanceRules> | null | undefined): number {
  const n = rules?.approvalsNeeded as unknown;
  if (typeof n !== 'number' || Number.isNaN(n) || n < 0) return DEFAULT_APPROVALS;
  if (n > HUGE_APPROVALS) return HUGE_APPROVALS;
  return Number.isInteger(n) ? Math.max(1, n) : DEFAULT_APPROVALS;
}

/** How many approvals a request actually needs with `approvers` who can vote (as the server counts it). */
export const neededWith = (rules: Partial<FinanceRules> | null | undefined, approvers: number) => Math.min(approvalsNeeded(rules), Math.max(1, approvers));

/** When a money request's latest event happened: asked while pending, approved or declined once decided. */
export const moneyEventAt = (x: Pick<FinanceRequest, 'status' | 'createdAt' | 'decidedAt'>): string => (x.status === 'pending' ? x.createdAt : x.decidedAt ?? x.createdAt);
