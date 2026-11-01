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
} as const;

/** Longer than the database takes. It counts characters as Postgres does (code points), not UTF-16 units. */
export const overLimit = (text: string, max: number) => Array.from(text).length > max;

/**
 * Typed text cut to `max` characters as the database counts them (code points). A native maxLength counts UTF-16
 * units, so an emoji would use two and stop a message the server would take.
 */
export const clip = (text: string, max: number) => (overLimit(text, max) ? Array.from(text).slice(0, max).join('') : text);

/** finance_requests.amount and asks.amount are numeric(10,2) and above 0: 0.01 to 99,999,999.99 once rounded to cents. */
export const MONEY = { min: 0.01, max: 99_999_999.99 } as const;

/** The amount the database would store, rounded to cents, or null when it is outside what the column takes. */
export const centsAmount = (n: number): number | null => {
  if (!Number.isFinite(n)) return null;
  const c = Math.round(n * 100) / 100;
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
