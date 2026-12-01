import type { FinanceRequest, MoneyCheck } from '@/types';
import { opt, ts, type Feature, type Row, type Spec } from '@/data/features/spec';

/*
 * Money (7.0 data layer). Requests, votes, receipts and the money-proof columns. Moved here unchanged from
 * src/store/sync.ts. Never queued offline: an approval, a withdrawal or a receipt needs the server's answer at once
 * (guard_finance_request, guard_finance_delete and money_receipt_action decide them, and a receipt is a file upload).
 */

/** A stored check: only its known shape (a server write, but read defensively). */
const checkFrom = (v: unknown): MoneyCheck | undefined => {
  const c = v as Row | null | undefined;
  if (!c || typeof c !== 'object' || !['looks_ok', 'needs_review', 'not_checked'].includes(c.verdict)) return undefined;
  const seen = c.seen && typeof c.seen === 'object' ? { total: typeof c.seen.total === 'number' ? c.seen.total : null, date: typeof c.seen.date === 'string' ? c.seen.date : null, business: typeof c.seen.business === 'string' ? c.seen.business : null } : undefined;
  return { verdict: c.verdict, reasons: Array.isArray(c.reasons) ? c.reasons.filter((x: unknown): x is string => typeof x === 'string') : [], seen, path: typeof c.path === 'string' ? c.path : undefined, checkedAt: typeof c.checked_at === 'string' ? c.checked_at : undefined };
};
/** Proof for money requests (20261127000000): columns an older database doesn't have read as nothing. */
export const moneyProofFrom = (r: Row): Partial<FinanceRequest> => ({
  proofPath: opt(r.proof_path), receiptSource: opt(r.receipt_source), proofCheck: checkFrom(r.proof_check), receiptCheck: checkFrom(r.receipt_check),
  loggedBy: opt(r.logged_by), receiptChecks: Array.isArray(r.receipt_checks) ? r.receipt_checks.map(checkFrom).filter((c: MoneyCheck | undefined): c is MoneyCheck => !!c) : [],
  receiptOwed: !!r.receipt_owed, receiptAcceptedBy: opt(r.receipt_accepted_by), receiptAcceptedAt: ts(r.receipt_accepted_at),
  receiptRetakeBy: opt(r.receipt_retake_by), receiptRetakeAt: ts(r.receipt_retake_at),
  receiptWaivedBy: opt(r.receipt_waived_by), receiptWaivedAt: ts(r.receipt_waived_at), receiptWaiveNote: opt(r.receipt_waive_note),
});

export const finance: Spec<FinanceRequest> = {
  table: 'finance_requests',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, requester_id: x.requesterId, amount: x.amount, purpose: x.purpose, category: x.category, pay_to: x.payTo, status: x.status, votes: x.votes, receipt_confirmed: x.receiptConfirmed, receipt_path: x.receiptPath ?? null, receipt_source: x.receiptSource ?? null, proof_path: x.proofPath ?? null }),
  // The checks, receipt_owed and a parent's accept / new photo / unlock are the server's (never sent: see toRow).
  // Withdraw deletes a pending request. Matching its status too means a request someone else decided meanwhile (which
  // guard_finance_delete lets an approver delete) is never deleted from a stale copy; that delete is read back.
  deleteMatch: (x) => (x.status === 'pending' ? { id: x.id, status: 'pending' } : { id: x.id }),
  deleteReadBack: (x) => x.status === 'pending',
  fromRow: (r) => ({ id: r.id, requesterId: r.requester_id, amount: Number(r.amount), purpose: r.purpose, category: r.category, payTo: r.pay_to, status: r.status, votes: r.votes ?? {}, receiptConfirmed: r.receipt_confirmed, receiptPath: opt(r.receipt_path), createdAt: ts(r.created_at)!, decidedAt: ts(r.decided_at),
    ...moneyProofFrom(r) }),
};

export const MONEY_FEATURE: Feature = { name: 'money', specs: { financeRequests: finance }, queueOffline: false };
