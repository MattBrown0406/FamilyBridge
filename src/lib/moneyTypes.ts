import { MONEY_TYPES, MONEY_TYPE_RULES, moneyType, needsBillProof, receiptScreenshotOk } from '../../supabase/functions/_shared/moneyTypes';
import type { FinanceRequest, FinanceRules, Member, ReceiptSource } from '../types';

// The kinds of help and what each takes come from one list, shared with the server (see that file). The rules below
// mirror the database's (guard_finance_request and money_receipt_owing in 20261127000000_money_proof.sql), so the app
// says what the server will do; the server enforces it either way.
export { MONEY_TYPES, MONEY_TYPE_RULES, moneyType, needsBillProof, receiptScreenshotOk };

/** "Receipt required" (on unless turned off). */
export const receiptsOn = (rules: Partial<FinanceRules> | null | undefined) => rules?.requireReceipt !== false;
/** "Proof required for bills" (on unless turned off). */
export const proofForBillsOn = (rules: Partial<FinanceRules> | null | undefined) => rules?.proofForBills !== false;

/** Whether this kind of request needs the bill before it can be sent, with the family's rules. */
export const proofRequired = (category: string | null | undefined, rules: Partial<FinanceRules> | null | undefined) =>
  !!category && needsBillProof(category) && proofForBillsOn(rules);

/** Where the bill may come from: always the camera, a photo or screenshot, or a file (bills arrive by email). */
export const PROOF_SOURCES: readonly ReceiptSource[] = ['camera', 'library', 'file'];
/** Where the receipt may come from: a live photo only for in-person purchases; a bill's may be a screenshot or file. */
export const receiptSources = (category: string | null | undefined): readonly ReceiptSource[] =>
  receiptScreenshotOk(category) ? PROOF_SOURCES : ['camera'];

/**
 * Where a request's receipt stands.
 * none: nothing owed (approved before proof for money requests began, or with "Receipt required" off then);
 * owed: none sent yet; retake: a parent asked for a new photo; checking: sent, the AI's check not back yet;
 * looks_ok: a live camera photo the AI found nothing in (clears the lock by itself); looks_ok_parent: the AI found
 * nothing, but it is a screenshot, a file, from an older app, or an earlier photo was flagged, so a parent confirms;
 * needs_look: the AI flagged something; not_checked: the AI didn't look;
 * accepted: a parent accepted it; unlocked: a parent let it go (new requests unlocked).
 */
export type ReceiptState = 'none' | 'owed' | 'retake' | 'checking' | 'looks_ok' | 'looks_ok_parent' | 'needs_look' | 'not_checked' | 'accepted' | 'unlocked';

/** The AI flagged this request's receipt at some point (any photo): only a parent can clear it after that. */
export const everFlagged = (r: Pick<FinanceRequest, 'receiptCheck' | 'receiptChecks'>) =>
  r.receiptCheck?.verdict === 'needs_review' || (r.receiptChecks ?? []).some((c) => c.verdict === 'needs_review');

export function receiptState(r: FinanceRequest): ReceiptState {
  if (r.status !== 'approved') return 'none';
  if (r.receiptAcceptedAt) return 'accepted';
  if (r.receiptWaivedAt) return 'unlocked';
  if (!r.receiptOwed) return 'none';
  if (!r.receiptPath) return 'owed';
  if (r.receiptRetakeAt) return 'retake';
  const c = r.receiptCheck;
  // A check of an earlier file says nothing about this one (the demo's sample has no path).
  if (!c || (c.path && c.path !== r.receiptPath)) return 'checking';
  if (c.verdict === 'looks_ok') return r.receiptSource === 'camera' && !everFlagged(r) ? 'looks_ok' : 'looks_ok_parent';
  return c.verdict === 'needs_review' ? 'needs_look' : 'not_checked';
}

/** Whether this request keeps its requester from asking again (the database's money_receipt_owing). */
export const locksNewRequests = (r: FinanceRequest, rules: Partial<FinanceRules> | null | undefined) =>
  receiptsOn(rules) && ['owed', 'retake', 'checking', 'looks_ok_parent', 'needs_look', 'not_checked'].includes(receiptState(r));

/**
 * The receipt that keeps a member from asking again, or undefined. One they can do something about (none sent yet, or a
 * new photo asked for) comes first, so the message says what to send; then one waiting on a parent. Oldest first in each.
 */
export function owingRequest(requests: FinanceRequest[], memberId: string, rules: Partial<FinanceRules> | null | undefined): FinanceRequest | undefined {
  const theirs = (r: FinanceRequest) => (['owed', 'retake'].includes(receiptState(r)) ? 0 : 1);
  return requests
    .filter((r) => r.requesterId === memberId && locksNewRequests(r, rules))
    .sort((a, b) => theirs(a) - theirs(b) || (a.decidedAt ?? a.createdAt).localeCompare(b.decidedAt ?? b.createdAt) || a.id.localeCompare(b.id))[0];
}

/** Whether the person whose request it is must act (send a receipt), rather than wait for a parent. */
export const requesterMustAct = (r: FinanceRequest) => ['owed', 'retake'].includes(receiptState(r));

/** A file shown as a document, not a photo: a stored PDF, or (in the demo) a picked one. */
export const isPdf = (path: string | undefined, type?: string) =>
  !!path && (type === 'application/pdf' || /\.pdf$/i.test(path) || path.startsWith('data:application/pdf'));

/** The amount the AI read compared with the request: how much more (+) or less (−), for the reason's wording. */
export const amountGap = (r: Pick<FinanceRequest, 'amount'>, seenTotal: number | null | undefined) =>
  typeof seenTotal === 'number' ? Math.round((seenTotal - r.amount) * 100) / 100 : null;

/** The person who asked may send a receipt: none sent yet, or a parent asked for a new photo (or nothing is owed). */
export const requesterCanSend = (r: FinanceRequest) => !r.receiptOwed || !r.receiptPath || !!r.receiptRetakeAt;

/**
 * Receipts waiting for this person to look at them: they decide on money (an approver) and didn't ask. The lock's
 * states, minus those where the person who asked must act (none sent yet, or a new photo asked for).
 */
export function receiptsToLookAt(requests: FinanceRequest[], meId: string, approverIds: string[], rules: Partial<FinanceRules> | null | undefined): FinanceRequest[] {
  if (!approverIds.includes(meId)) return [];
  return requests.filter((r) => r.requesterId !== meId && locksNewRequests(r, rules) && !requesterMustAct(r));
}

/**
 * The receipt that keeps this person from asking (the database's insert check): one they owe, or, unless they are a
 * parent or partner, one owed on a request they logged for a member with no account.
 */
export function myMoneyLock(requests: FinanceRequest[], meId: string, members: Pick<Member, 'id' | 'userId'>[], approverIds: string[], rules: Partial<FinanceRules> | null | undefined): FinanceRequest | undefined {
  const noAccount = (id: string) => !members.find((m) => m.id === id)?.userId;
  return owingRequest(requests, meId, rules)
    ?? (approverIds.includes(meId) ? undefined : requests.find((x) => x.loggedBy === meId && x.requesterId !== meId && noAccount(x.requesterId) && locksNewRequests(x, rules)));
}

/**
 * The receipt that keeps this request from being approved (the database's money_approval_blocked): one the person who
 * asked owes (for someone who isn't a parent or partner, also one they logged for a member with no account), or one owed
 * by whoever logged it for them (not a parent or partner). Undefined when it can be approved.
 */
export function approvalBlockedBy(requests: FinanceRequest[], r: FinanceRequest, members: Pick<Member, 'id' | 'userId'>[], approverIds: string[], rules: Partial<FinanceRules> | null | undefined): FinanceRequest | undefined {
  return myMoneyLock(requests, r.requesterId, members, approverIds, rules)
    ?? (r.loggedBy && r.loggedBy !== r.requesterId && !approverIds.includes(r.loggedBy) ? myMoneyLock(requests, r.loggedBy, members, approverIds, rules) : undefined);
}

/**
 * Where this receipt may come from on this device. On a phone: as receiptSources. In a browser (the only app on Android),
 * where a live camera photo can't be promised: a bill's receipt from a photo, screenshot or file as on a phone; an
 * in-person purchase's from a photo ('web_photo'), which a parent always confirms.
 */
export const receiptSourcesOn = (category: string | null | undefined, web: boolean): readonly ReceiptSource[] =>
  !web ? receiptSources(category) : receiptScreenshotOk(category) ? ['library', 'file'] : ['web_photo'];

/** A member who can be sent for: no account of their own and still in the family (one who left is not). */
export const sendsForThem = (m: Pick<Member, 'userId' | 'left'> | undefined) => !!m && !m.userId && !m.left;

/**
 * Who the server says can't ask for money right now, and the request whose receipt keeps them (money_locks).
 * `senderOnly`: the receipt is owed on a request they logged for a member with no account, not on one of their own. It
 * stops them sending a request; it doesn't stop a parent or partner logging one for them (guard_finance_request holds
 * a logged request against its sender only).
 */
export interface MoneyLock {
  memberId: string;
  requestId: string;
  senderOnly: boolean;
}

/**
 * The receipt that keeps this member from asking, as the server sees it, when the phone's own rules find none: the lock
 * follows the person, and a request from before they were removed and joined again sits on their earlier row, which the
 * phone can't tie to them (the row no longer names an account). Undefined when the phone already shows the lock, when
 * the server named none (or wasn't asked: an older server), or when the request isn't on this phone.
 * `asSender`: whether this member is the one sending (the default: "can they ask?"). False for a request someone else
 * logs for them, which only a receipt owed on a request of their own stops (not a `senderOnly` lock).
 */
export function earlierRowLock(requests: FinanceRequest[], memberId: string, locks: readonly MoneyLock[] | null | undefined, asSender = true): FinanceRequest | undefined {
  const lock = (locks ?? []).find((l) => l.memberId === memberId && (asSender || !l.senderOnly));
  const r = lock ? requests.find((x) => x.id === lock.requestId) : undefined;
  // On their own current row, the phone's rules cover it (and say what to do about it).
  return r && r.requesterId !== memberId && r.status === 'approved' && !r.receiptAcceptedAt && !r.receiptWaivedAt ? r : undefined;
}
