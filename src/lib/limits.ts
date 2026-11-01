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
