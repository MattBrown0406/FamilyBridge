/**
 * Links the app hands out or opens. Anything marked PLACEHOLDER is a guess that must be confirmed before release;
 * each can be set without a code change through the EXPO_PUBLIC_* variable next to it (EAS env / Vercel env).
 */
const env = (v: string | undefined, fallback: string) => (v && /^https:\/\//.test(v) ? v.replace(/\/+$/, '') : fallback);

/** Where the FamilyBridge web app is served (it handles /join/<code> and /connect/<code>). PLACEHOLDER. */
export const APP_WEB_URL = env(process.env.EXPO_PUBLIC_APP_URL, 'https://app.familybridgeapp.com');

/** The App Store listing. PLACEHOLDER: the search page until the real listing URL is set. */
export const APP_STORE_URL = env(process.env.EXPO_PUBLIC_APP_STORE_URL, 'https://apps.apple.com/us/search?term=Family%20Bridge%20Recovery');

const clean = (code: string) => code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Opens the app (or the web app) with the family invite code filled in. */
export const inviteLink = (code: string) => `${APP_WEB_URL}/join/${clean(code)}`;

/** Opens Our Professionals with the practice's connect code looked up (the family still chooses what to share). */
export const connectLink = (code: string) => `${APP_WEB_URL}/connect/${clean(code)}`;

/** A code from a /join or /connect path, or null when it doesn't look like one. */
export function codeFromPath(raw: string | string[] | undefined): string | null {
  const c = clean(Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? ''));
  return c.length >= 6 && c.length <= 12 ? c : null;
}

/* ---- Matt's services, offered at the moment they help (src/components/ServiceOffers.tsx) ---- */

/** Family Squares, the family support meeting. PLACEHOLDER: replace with the real sign-up page. */
export const FAMILY_SQUARES_URL = env(process.env.EXPO_PUBLIC_FAMILY_SQUARES_URL, 'https://soberhelpline.com/family-squares');
/** Book a family coaching session. PLACEHOLDER: replace with the real booking page. */
export const COACHING_URL = env(process.env.EXPO_PUBLIC_COACHING_URL, 'https://soberhelpline.com/coaching');
/** Consult with a Freedom Interventions interventionist. PLACEHOLDER: replace with the real booking page. */
export const FREEDOM_CONSULT_URL = env(process.env.EXPO_PUBLIC_FREEDOM_CONSULT_URL, 'https://freedominterventions.com/consult');

/** Tags a service link so each brand can see which app moment sent the family. */
export function tracked(url: string, campaign: 'meetings' | 'after_sos' | 'insights_window'): string {
  // String-built: React Native's URL has no working searchParams.
  const [base, hash = ''] = url.split('#');
  const tag = `utm_source=familybridge&utm_medium=app&utm_campaign=${campaign}`;
  return `${base}${base.includes('?') ? '&' : '?'}${tag}${hash ? `#${hash}` : ''}`;
}
