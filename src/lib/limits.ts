/**
 * The database's length checks on text the app writes (supabase/migrations: char_length(...) <= N). Inputs take these
 * as maxLength, and a send checks them again, so typed text is kept with a message instead of a save failing later.
 */
export const LIMITS = {
  /** chat_messages.text, care_messages.text */
  message: 4000,
  /** drug_tests.note */
  testNote: 1000,
  /** lab_kits.kit_code (4 to 40 letters, digits or dashes) */
  kitCode: 40,
  /** letters.recipient, letters.body */
  letterRecipient: 80,
  letterBody: 20000,
  /** conversation_logs.summary */
  conversationSummary: 4000,
  /** care_handoffs.note */
  handoffNote: 4000,
  /** family_links.care_end_note and end_note */
  careEndNote: 2000,
  /** organizations.brand_name */
  brandName: 40,
} as const;

/** Longer than the database takes. It counts characters as Postgres does (code points), not UTF-16 units. */
export const overLimit = (text: string, max: number) => Array.from(text).length > max;

/**
 * Typed text cut to `max` characters as the database counts them (code points). A native maxLength counts UTF-16
 * units, so an emoji would use two and stop a message the server would take.
 */
export const clip = (text: string, max: number) => {
  if (!overLimit(text, max)) return text;
  const chars = Array.from(text);
  return chars.slice(0, cutAt(chars, max)).join('');
};

/** A code point that joins onto the one before it: ZWJ, a variation selector, a skin tone, a tag, or a combining mark. */
const JOINERS = '[\\u200D\\uFE0F]|[\\u{1F3FB}-\\u{1F3FF}]|[\\u{E0020}-\\u{E007F}]';
// Combining marks are \p{M}; an engine without Unicode property escapes gets the combining-mark blocks instead, so the
// module never fails to load.
const MARK_BLOCKS = '[\\u0300-\\u036F\\u0483-\\u0489\\u0591-\\u05BD\\u0610-\\u061A\\u064B-\\u065F\\u0900-\\u0903\\u093A-\\u094F\\u1AB0-\\u1AFF\\u1DC0-\\u1DFF\\u20D0-\\u20FF\\uFE20-\\uFE2F]';
const EXTENDS = (() => {
  try {
    return new RegExp(`^(?:${JOINERS}|\\p{M})$`, 'u');
  } catch {
    return new RegExp(`^(?:${JOINERS}|${MARK_BLOCKS})$`, 'u');
  }
})();
const REGIONAL = /^[\u{1F1E6}-\u{1F1FF}]$/u;

/**
 * Where to cut `chars` (code points) at most `max` in, backed off so the cut never splits a character people see as one:
 * not before a joiner, variation selector, skin tone or combining mark, not just after a joiner, and not between the
 * two letters of a flag. (A regex back-off: Hermes has no Intl.Segmenter.)
 */
export function cutAt(chars: string[], max: number): number {
  let k = Math.min(max, chars.length);
  const splitsFlag = (i: number) => {
    if (i >= chars.length || !REGIONAL.test(chars[i])) return false;
    let run = 0;
    while (i - 1 - run >= 0 && REGIONAL.test(chars[i - 1 - run])) run++;
    return run % 2 === 1;
  };
  while (k > 0 && k < chars.length && (EXTENDS.test(chars[k]) || chars[k - 1] === '\u200D' || splitsFlag(k))) k--;
  return k;
}

/**
 * A typed change to a limited field, as a native maxLength takes it: under the limit it is taken as is; over it, only
 * the inserted part is cut (to what still fits), never the text that was already there. The edit is found by comparing
 * with the value before it (the shared start and end), so a paste in the middle keeps the end of the existing text.
 */
export const limitTyped = (prev: string, next: string, max: number): string => {
  if (!overLimit(next, max)) return next;
  const a = Array.from(prev);
  const b = Array.from(next);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const head = b.slice(0, start);
  const tail = b.slice(b.length - end);
  const inserted = b.slice(start, b.length - end);
  const room = Math.max(0, max - head.length - tail.length);
  // Cut whole: an emoji that doesn't fit is left out, not kept as a broken part (👍🏽 as 👍, 🇺🇸 as 🇺).
  return [...head, ...inserted.slice(0, cutAt(inserted, room)), ...tail].join('');
};

/** finance_requests.amount and asks.amount are numeric(10,2) and above 0: 0.01 to 99,999,999.99 once rounded to cents. */
export const MONEY = { min: 0.01, max: 99_999_999.99 } as const;

/** The amount the database would store, rounded to cents, or null when it is outside what the column takes. */
export const centsAmount = (n: number): number | null => {
  // Shift decimal digits before rounding: multiplying a binary float can turn 10.075 into 1007.499… .
  if (!Number.isFinite(n) || n < 0.005 || n >= MONEY.max + 1) return null;
  const c = Math.round(Number(`${n}e2`)) / 100;
  return c >= MONEY.min && c <= MONEY.max ? c : null;
};

/** A medication's refill is at most ten years out, as trust steps' days are. */
export const MAX_REFILL_DAYS = 3650;

/** "Refill due in (days)": blank is no refill date, 1 to 3650 whole days is one, anything else is null (a mistake to show). */
export const parseRefillDays = (input: string): number | undefined | null => {
  const s = input.trim();
  if (!s) return undefined;
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= MAX_REFILL_DAYS ? n : null;
};
