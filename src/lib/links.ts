/**
 * Links the app hands out or opens. Anything marked PLACEHOLDER is a guess that must be confirmed before release;
 * each can be set without a code change through the EXPO_PUBLIC_* variable next to it (EAS env / Vercel env).
 */
const env = (v: string | undefined, fallback: string) => (v && /^https:\/\//.test(v) ? v.replace(/\/+$/, '') : fallback);

/**
 * Where the FamilyBridge web app is served (it handles /join/<code> and /connect/<code>): app.familybridgeapp.com
 * (November 20; the Vercel address familybridge-app.vercel.app still serves the same app).
 */
export const APP_WEB_URL = env(process.env.EXPO_PUBLIC_APP_URL, 'https://app.familybridgeapp.com');

/** The App Store listing. */
export const APP_STORE_URL = env(process.env.EXPO_PUBLIC_APP_STORE_URL, 'https://apps.apple.com/app/id6757375159');

const clean = (code: string) => code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Where invite and connect links point: familybridgeapp.com, whose /join/* and /connect/* the iPhone app claims (universal
 * links: app.json associatedDomains + the site's /.well-known/apple-app-site-association). With the app installed the link
 * opens it; otherwise the site's page shows the code, the App Store and a way on in the browser (the web app above).
 */
export const LINK_URL = env(process.env.EXPO_PUBLIC_LINK_URL, 'https://familybridgeapp.com');

/** Opens the app (or the site's join page) with the family invite code filled in. */
export const inviteLink = (code: string) => `${LINK_URL}/join/${clean(code)}`;

/** Keeps the practice's connect code, and Today offers it (the family still chooses what to share). */
export const connectLink = (code: string) => `${LINK_URL}/connect/${clean(code)}`;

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
