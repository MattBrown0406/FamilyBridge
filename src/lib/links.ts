/**
 * Links the app hands out or opens. Anything marked PLACEHOLDER is a guess that must be confirmed before release;
 * each can be set without a code change through the EXPO_PUBLIC_* variable next to it (EAS env / Vercel env).
 */
const env = (v: string | undefined, fallback: string) => (v && /^https:\/\//.test(v) ? v.replace(/\/+$/, '') : fallback);

/** Where the FamilyBridge web app is served (it handles /join/<code> and /connect/<code>): the Vercel production domain. */
export const APP_WEB_URL = env(process.env.EXPO_PUBLIC_APP_URL, 'https://familybridge-app.vercel.app');

/** The App Store listing. PLACEHOLDER: the search page until the real listing URL is set. */
export const APP_STORE_URL = env(process.env.EXPO_PUBLIC_APP_STORE_URL, 'https://apps.apple.com/us/search?term=Family%20Bridge%20Recovery');

/**
 * An invite or connect code as the server stores it: upper-case, with spaces, dashes and anything else not A-Z0-9
 * dropped. A pasted invite or connect link (https://…/join/AB12CD34, familybridge://connect/…, or just the path) gives
 * the code from its last /join/ or /connect/ segment, not the whole address run together.
 */
export function cleanCode(code: string): string {
  const segment = /(?:^|\/)(?:join|connect)\/([^/?#\s]+)/gi;
  let fromLink: string | undefined;
  for (let m = segment.exec(code); m; m = segment.exec(code)) fromLink = m[1];
  return (fromLink ?? code).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}
const clean = cleanCode;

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

// Each offer stays hidden until its real https link is set, so no family is sent to a page that doesn't exist.
const opt = (v: string | undefined) => (v && /^https:\/\//.test(v) ? v.replace(/\/+$/, '') : null);

/** Family Squares, the family support meeting (EXPO_PUBLIC_FAMILY_SQUARES_URL). Offer hidden until set. */
export const FAMILY_SQUARES_URL = opt(process.env.EXPO_PUBLIC_FAMILY_SQUARES_URL);
/** Book a family coaching session (EXPO_PUBLIC_COACHING_URL). Offer hidden until set. */
export const COACHING_URL = opt(process.env.EXPO_PUBLIC_COACHING_URL);
/** Consult with a Freedom Interventions interventionist (EXPO_PUBLIC_FREEDOM_CONSULT_URL). Offer hidden until set. */
export const FREEDOM_CONSULT_URL = opt(process.env.EXPO_PUBLIC_FREEDOM_CONSULT_URL);

/** Tags a service link so each brand can see which app moment sent the family. */
export function tracked(url: string, campaign: 'meetings' | 'after_sos' | 'insights_window'): string {
  // String-built: React Native's URL has no working searchParams.
  const [base, hash = ''] = url.split('#');
  const tag = `utm_source=familybridge&utm_medium=app&utm_campaign=${campaign}`;
  return `${base}${base.includes('?') ? '&' : '?'}${tag}${hash ? `#${hash}` : ''}`;
}
