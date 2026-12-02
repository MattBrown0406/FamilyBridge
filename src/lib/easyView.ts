import type { CareContact, Role } from '../types';

/**
 * Easy view (Matt, November 24): a per-person switch that makes the app simpler for family members who aren't
 * comfortable with phones (mainly grandparents): bigger text, three tabs (Home, Family, Help) and a Home with just the
 * essentials. It is always the person's own choice, saved on their own account; switching it off brings back
 * everything exactly as it was (nothing is deleted or locked). Pure rules only: the switch itself is in EasyView.tsx.
 */

/** Where it is saved on the person's account (auth user metadata, as the AI consent is): follows them across devices. */
export const EASY_META = 'easy_view';

/** How much bigger text gets in Easy view (on top of the phone's own text size, which is always respected). */
export const EASY_SCALE = 1.25;

/**
 * Tabs in the full app (7.0's six jobs: Today, Plan, Talk, Life, Chat, Help), and the three in Easy view. Hidden tabs
 * keep their routes: links and notifications still open them (the AI Coach at /coach, and /tools, which opens Life).
 */
export const FULL_TABS = ['index', 'plan', 'talk', 'life', 'chat', 'help'] as const;
export const EASY_TABS = ['index', 'chat', 'help'] as const;

export function tabShown(name: string, easy: boolean): boolean {
  return (easy ? EASY_TABS : FULL_TABS).includes(name as never);
}

/** Only a family's own app has Easy view (a practice's hub and the screens before a family don't). */
export function easyApplies(mode: string): boolean {
  return mode === 'synced' || mode === 'demo';
}

/** The account's saved answer: true, false, or undefined when it was never chosen. */
export function easyFromMeta(meta: Record<string, unknown> | null | undefined): boolean | undefined {
  const v = meta?.[EASY_META];
  return typeof v === 'boolean' ? v : undefined;
}

/** Setup offers Easy view to grandparents (on unless they say no); anyone else can turn it on in Settings. */
export function offersEasyView(role: Role): boolean {
  return role === 'grandparent';
}

/** A font size (and line height) for Easy view: never smaller than it was. */
export function easySize(size: number | undefined, scale: number): number | undefined {
  if (typeof size !== 'number') return size;
  return scale > 1 ? Math.round(size * scale * 10) / 10 : size;
}

/** The text part of a (flattened) style, made bigger for Easy view; nothing when it is off. */
export function easyText(style: { fontSize?: number; lineHeight?: number } | null | undefined, scale: number): { fontSize?: number; lineHeight?: number } | null {
  if (!(scale > 1) || !style) return null;
  const out: { fontSize?: number; lineHeight?: number } = {};
  if (typeof style.fontSize === 'number') out.fontSize = easySize(style.fontSize, scale);
  if (typeof style.lineHeight === 'number') out.lineHeight = easySize(style.lineHeight, scale);
  return out;
}

/** The least room the words in a row get beside a tag (TextCol): fits a money amount or a first name in a heading. */
export const TEXT_COLUMN_MIN = 110;

/** Room for the picture before the words (an avatar and the gap after it) when a text column leads with one. */
export const TEXT_COLUMN_LEAD = 46;

/** That room in points: it grows with Easy view's bigger text (never shrinks), so the same words still fit. */
export function textColumnBasis(min: number | undefined, scale: number): number {
  const base = typeof min === 'number' && min > 0 ? min : TEXT_COLUMN_MIN;
  return Math.round(base * (scale > 1 ? scale : 1));
}

/** "Call someone": the family's care contacts that have a phone number to call. */
export function callableContacts(careTeam: readonly CareContact[] | undefined): CareContact[] {
  return (careTeam ?? []).filter((c) => (c.phone ?? '').replace(/\D/g, '').length >= 3);
}
