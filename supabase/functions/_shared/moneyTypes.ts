// Money requests: the kinds of help a family can be asked for, and the proof each one takes. ONE list, used by the app
// (src/lib/moneyTypes.ts), the money-proof function and, mirrored by hand, the database (money_bill_proof() and
// money_receipt_screenshot_ok() in supabase/migrations/20261127000000_money_proof.sql; tests/money-proof.test.ts fails
// if the two drift apart). No imports: the app and Deno both load it.

/** The kinds of help, in the order the app offers them. Older requests' categories (rent, transport, phone, food,
 *  medical, legal, other) are all still here, so nothing stored before needs to change. */
export const MONEY_TYPES = ['utility', 'rent', 'phone', 'medical', 'legal', 'fuel', 'food', 'transport', 'other'] as const;
export type MoneyType = (typeof MONEY_TYPES)[number];

export interface MoneyTypeRule {
  /** A bill comes with it: a photo, screenshot or PDF of the bill must be added before the request can be sent. */
  billProof: boolean;
  /**
   * What the receipt after payment may be. 'camera': a photo taken in the app, right then (an in-person purchase: there
   * is a paper receipt to photograph). 'camera_or_screenshot': a camera photo, a screenshot or a file too (a bill is often
   * paid from the phone, and the payment confirmation is on the screen, not on paper).
   */
  receipt: 'camera' | 'camera_or_screenshot';
}

/** Change a kind's rule here (and in the migration's two SQL functions, which the test checks against this list). */
export const MONEY_TYPE_RULES: Record<MoneyType, MoneyTypeRule> = {
  utility: { billProof: true, receipt: 'camera_or_screenshot' },
  rent: { billProof: true, receipt: 'camera_or_screenshot' },
  phone: { billProof: true, receipt: 'camera_or_screenshot' },
  medical: { billProof: true, receipt: 'camera_or_screenshot' },
  legal: { billProof: true, receipt: 'camera_or_screenshot' },
  fuel: { billProof: false, receipt: 'camera' },
  food: { billProof: false, receipt: 'camera' },
  transport: { billProof: false, receipt: 'camera' },
  other: { billProof: false, receipt: 'camera' },
};

/** A stored category this list doesn't know (none should exist) is read as 'other'. */
export const moneyType = (category: string | null | undefined): MoneyType =>
  (MONEY_TYPES as readonly string[]).includes(category ?? '') ? (category as MoneyType) : 'other';

/** Whether this kind needs the bill before the request is sent (the family's "Proof required for bills" rule aside). */
export const needsBillProof = (category: string | null | undefined) => MONEY_TYPE_RULES[moneyType(category)].billProof;

/** Whether this kind's receipt may be a screenshot or a file, not only a live camera photo. */
export const receiptScreenshotOk = (category: string | null | undefined) => MONEY_TYPE_RULES[moneyType(category)].receipt === 'camera_or_screenshot';
