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
