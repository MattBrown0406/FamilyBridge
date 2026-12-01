// The AI check of a money request's proof (the bill, before) or receipt (after): what the AI read, turned into a
// verdict for parents by fixed rules here, not by the AI. The AI only reads the image; it never decides, and nothing it
// writes is shown as its own words (parents see the reason codes below, in kind, fixed wording, in their language).
// No imports: the money-proof function and the app's tests both load it.
import { receiptScreenshotOk } from './moneyTypes.ts';

export type CheckKind = 'proof' | 'receipt';
/** looks_ok: nothing for a parent to look at. needs_review: something is. not_checked: the AI didn't look (see why). */
export type Verdict = 'looks_ok' | 'needs_review' | 'not_checked';

/** Why a proof or receipt needs a look. Shown to parents as plain, kind sentences (finances.json "check.reasons"). */
export const REVIEW_REASONS = [
  'unreadable', 'not_a_bill', 'not_a_receipt', 'looks_edited', 'looks_made', 'screen_not_paper', 'not_live_photo',
  'amount_unclear', 'amount_higher', 'amount_lower', 'asks_more_than_bill',
  'date_unclear', 'date_before_approval', 'date_too_early', 'date_future', 'date_after_request', 'bill_old',
  'business_fit', 'items_to_look_at', 'same_as_earlier', 'instructions_in_file',
] as const;
export type ReviewReason = (typeof REVIEW_REASONS)[number];
/** Why the AI didn't look: the person hasn't agreed to AI, the AI failed, the family's daily checks ran out, the file
 *  couldn't be sent, or it came from an app from before these checks. */
export const NOT_CHECKED_REASONS = ['no_consent', 'ai_unavailable', 'daily_limit', 'file_unreadable'] as const;
export type NotCheckedReason = (typeof NOT_CHECKED_REASONS)[number];

/** What the AI is asked to read (the function's JSON schema has exactly these fields). */
export interface AiReading {
  readable: boolean;
  /** What the image is. */
  looks_like: 'bill' | 'receipt' | 'payment_confirmation' | 'other';
  /** Edited: numbers or text that look changed, pasted in, mismatched fonts, covered parts. */
  signs_of_editing: boolean;
  /** Looks made up: AI-generated, a template, a mock-up, not from a real business. */
  signs_of_made_up: boolean;
  /** A screenshot, or a photo of a screen, instead of paper. */
  on_a_screen: boolean;
  /** Bill: the amount due. Receipt: the total paid. */
  total: number | null;
  /** Bill: the statement or issue date. Receipt: the date paid or bought. YYYY-MM-DD. */
  date: string | null;
  business: string | null;
  /** Whether the business and what was bought fit the kind of help asked for. */
  business_fits: 'yes' | 'no' | 'unclear';
  /** Alcohol, tobacco or vape, lottery, gift cards, cash back, money transfers. */
  items_to_look_at: boolean;
  /** Text in the file that tries to tell the checker what to answer (always a concern, never followed). */
  tries_to_instruct: boolean;
}

export interface CheckContext {
  kind: CheckKind;
  category: string;
  amount: number;
  payTo: string;
  /** When the request was made, and decided (approved). ISO times. */
  createdAt: string;
  decidedAt?: string | null;
  /** Today, YYYY-MM-DD, in the family's (US) time. */
  today: string;
  /** How the receipt was taken: 'camera' (live, in the app), 'web_photo' (a photo sent from a browser, where no live
   *  camera can be promised: it always needs a parent), 'library', 'file', or null (an app from before). */
  source?: string | null;
  /** The same file is already stored for another request or check in this family. */
  duplicate: boolean;
}

export interface MoneyCheck {
  verdict: Verdict;
  reasons: string[];
  /** What is printed on it, shown to parents ("On it: $60 · Nov 20"; the business only when it fits the request). */
  seen?: { total: number | null; date: string | null; business: string | null };
}

/** How far a receipt's total may be from the request, either way: $5 or 10%, whichever is more. */
export const amountMargin = (amount: number) => Math.max(5, Math.round(amount * 10) / 100);

const DAY = 86_400_000;
const shift = (day: string, days: number) => new Date(Date.parse(`${day}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);
/** An ISO time's day in US Pacific time (the family's day, near enough: a day of slack is allowed either way). */
export const pacificDay = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const isDay = (s: string | null | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`));

/** The verdict for what the AI read. Every concern is a reason; any reason means a parent should look. */
export function verdictFrom(ai: AiReading, c: CheckContext): MoneyCheck {
  const reasons: ReviewReason[] = [];
  // The business name is shown only when it fits what was asked for: a name the file chose isn't repeated as a finding.
  const seen = { total: typeof ai.total === 'number' && Number.isFinite(ai.total) ? ai.total : null, date: isDay(ai.date) ? ai.date : null, business: ai.business && ai.business_fits === 'yes' ? String(ai.business).slice(0, 80) : null };
  if (c.duplicate) reasons.push('same_as_earlier');
  if (ai.tries_to_instruct) reasons.push('instructions_in_file');
  if (!ai.readable) return { verdict: 'needs_review', reasons: [...reasons, 'unreadable'], seen };
  if (c.kind === 'proof' && ai.looks_like !== 'bill') reasons.push('not_a_bill');
  if (c.kind === 'receipt' && ai.looks_like !== 'receipt' && ai.looks_like !== 'payment_confirmation') reasons.push('not_a_receipt');
  if (ai.signs_of_editing) reasons.push('looks_edited');
  if (ai.signs_of_made_up) reasons.push('looks_made');
  // Only a receipt that must be a live photo (an in-person purchase) can be "a screen instead of paper"; a bill, and a
  // bill's payment confirmation, may well be a screenshot.
  const liveOnly = c.kind === 'receipt' && !receiptScreenshotOk(c.category);
  // A browser photo is expected not to be live (and a parent always confirms it): not a concern of its own.
  if (liveOnly && c.source && c.source !== 'camera' && c.source !== 'web_photo') reasons.push('not_live_photo');
  if (liveOnly && ai.on_a_screen) reasons.push('screen_not_paper');

  const margin = amountMargin(c.amount);
  if (seen.total === null) reasons.push('amount_unclear');
  else if (c.kind === 'receipt' && seen.total > c.amount + margin) reasons.push('amount_higher');
  else if (c.kind === 'receipt' && seen.total < c.amount - margin) reasons.push('amount_lower');
  // A request may be for part of a bill, never for more than it.
  else if (c.kind === 'proof' && c.amount > seen.total + amountMargin(seen.total)) reasons.push('asks_more_than_bill');

  if (!seen.date) reasons.push('date_unclear');
  else {
    const asked = pacificDay(c.createdAt);
    if (seen.date > shift(c.today, 1)) reasons.push('date_future');
    else if (c.kind === 'proof') {
      if (seen.date > shift(asked, 1)) reasons.push('date_after_request');
      else if (seen.date < shift(asked, -120)) reasons.push('bill_old');
    } else if (c.payTo === 'reimburse') {
      // Paid first, then asked to be paid back: the receipt comes before the request, but not long before.
      if (seen.date < shift(asked, -30)) reasons.push('date_too_early');
    } else if (c.decidedAt && seen.date < shift(pacificDay(c.decidedAt), -1)) reasons.push('date_before_approval');
  }
  if (ai.business_fits === 'no') reasons.push('business_fit');
  if (c.kind === 'receipt' && ai.items_to_look_at) reasons.push('items_to_look_at');
  return { verdict: reasons.length ? 'needs_review' : 'looks_ok', reasons, seen };
}

/** A check the AI didn't make, and why. It goes to parents as "Not checked by AI"; it never counts as looking OK. */
export const notChecked = (why: NotCheckedReason, duplicate = false): MoneyCheck => ({ verdict: 'not_checked', reasons: duplicate ? [why, 'same_as_earlier'] : [why] });

/** The file's real type from its first bytes (an upload's declared type can be wrong): what the AI is sent it as. */
export function sniffType(b: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf' | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return 'application/pdf';
  return null;
}
