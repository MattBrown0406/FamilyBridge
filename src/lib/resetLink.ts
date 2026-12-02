import type { Session, SupabaseClient } from '@supabase/supabase-js';

export interface ResetLink {
  access?: string | null;
  refresh?: string | null;
  code?: string | null;
  /** The emailed link's one-time code (token_hash), verified by this page itself: the email's link points straight at
   *  the web page, so it works in any browser and mail scanners that open links don't use it up (Nov 26). */
  tokenHash?: string | null;
  error?: string | null;
}

/** Tokens from the reset link: implicit flow puts them in the #fragment, PKCE sends ?code=. */
export function parseResetLink(url: string | null): ResetLink {
  if (!url) return {};
  const raw = [url.split('#')[1] ?? '', url.split('?')[1]?.split('#')[0] ?? ''].join('&');
  const p = new URLSearchParams(raw);
  return { access: p.get('access_token'), refresh: p.get('refresh_token'), code: p.get('code'), tokenHash: p.get('type') === 'recovery' || !p.get('type') ? p.get('token_hash') : null, error: p.get('error_description') };
}

/** Which sign-in the link carries (tokens or a code), or null when it carries none. The same link is used only once. */
export function resetLinkKey(link: ResetLink): string | null {
  if (link.access && link.refresh) return `tokens:${link.access}`;
  if (link.code) return `code:${link.code}`;
  if (link.tokenHash) return `hash:${link.tokenHash}`;
  return null;
}

/**
 * The reset link this page uses, from the URLs it can see (newest first): useLinkingURL's, then getLinkingURL's. Unlike
 * getInitialURL (launch URL only), these also see a link opened while the app was already running. The first URL that
 * carries a sign-in (tokens or a code) or an error wins; with none, the link is empty and the page is invalid.
 */
export function pickResetLink(...urls: (string | null | undefined)[]): ResetLink {
  for (const url of urls) {
    const link = parseResetLink(url ?? null);
    if (link.error || resetLinkKey(link)) return link;
  }
  return {};
}

/**
 * The session a reset link signs in, or null when the link didn't work (expired, already used, offline).
 * Never falls back to whoever is already signed in on this browser: the new password would go to their account.
 */
export async function sessionFromResetLink(auth: Pick<SupabaseClient['auth'], 'setSession' | 'exchangeCodeForSession' | 'verifyOtp'>, link: ResetLink): Promise<Session | null> {
  try {
    const r =
      link.access && link.refresh
        ? await auth.setSession({ access_token: link.access, refresh_token: link.refresh })
        : link.code
          ? await auth.exchangeCodeForSession(link.code)
          : link.tokenHash
            ? await auth.verifyOtp({ token_hash: link.tokenHash, type: 'recovery' })
            : null;
    if (!r || r.error) return null;
    return r.data.session ?? null;
  } catch {
    return null;
  }
}

/**
 * The link the reset page last read, and its sign-in, kept apart from the screen. The link's one-time code works once,
 * and the page takes it out of the address bar once read; but signing the link in loads the account, and for a practice
 * account or a family with a white label that redraws every screen (the app's stack is keyed by the brand,
 * BrandProvider), which starts the reset page over with its own memory gone and nothing left in the address: it read
 * that as "this link is invalid". Kept here, the page started over picks up the same sign-in.
 * `done`: the new password is saved (the page says so rather than offering the form again).
 */
export interface ResetAttempt {
  key: string;
  session: Promise<Session | null>;
  at: number;
  done?: boolean;
  /** The account the link signed in, once that is known: what is kept goes when that account leaves this device. */
  userId?: string;
}
/**
 * A link read longer ago than this is forgotten for a page opened with no link: that is invalid again. The limit is on
 * opening the page, not on the form: a form already open keeps its link however long she takes over the new password
 * (heldResetAttempt), as it did before the link was kept here.
 */
export const RESET_ATTEMPT_MS = 30 * 60e3;
let attempt: ResetAttempt | null = null;

/** The link this page last read, if it was read recently: for a page opening with no link in its address. */
export function resetAttempt(now = Date.now()): ResetAttempt | null {
  if (attempt && now - attempt.at > RESET_ATTEMPT_MS) attempt = null;
  return attempt;
}
/**
 * The link kept now, however long ago it was read: for the form already on screen (its Save, and the address it reads
 * again while open). Null once the reset is over (endResetAttempt) or its account has left this device
 * (forgetResetOf), so a form left open after a sign-out saves nothing.
 */
export function heldResetAttempt(): ResetAttempt | null {
  return attempt;
}
/** A link's sign-in, started once per link (`session` is tried only when this link hasn't been read yet). */
export function startResetAttempt(key: string, session: () => Promise<Session | null>, now = Date.now()): ResetAttempt {
  const last = resetAttempt(now);
  if (last?.key === key) return last;
  const made: ResetAttempt = { key, session: session(), at: now };
  // Whose link it was, as soon as it has signed in. Until then nobody's: an account that leaves meanwhile (the one that
  // was signed in here before the link opened) is not this link's.
  void made.session.then((s) => { if (s) made.userId = s.user.id; }, () => {});
  attempt = made;
  return attempt;
}
/** The reset is over (saved and left, or given up): the page with no link is invalid again. */
export function endResetAttempt(): void {
  attempt = null;
}
/**
 * This account is leaving this device (Sign out, a session that ended, another account signing in): if the kept link
 * is the one that signed it in, it goes too, with the sign-in it holds. The next person pressing Back to this page
 * finds no form and nobody's email. A link still signing in, or another account's, is left alone (the account that
 * was here before a link opened is told to leave by that very link).
 */
export function forgetResetOf(userId: string | null | undefined): void {
  if (userId && attempt?.userId === userId) attempt = null;
}
