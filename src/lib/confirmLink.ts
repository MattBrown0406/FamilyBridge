import { APP_WEB_URL } from '@/lib/links';

/**
 * Where an email-confirmation link lands (November 23: confirmation turned on so a typo at sign-up can't lock someone
 * out). A web page, not the app's familybridge:// address: the email is often opened on a computer, where that address
 * goes nowhere. The page says the email is confirmed and offers the app. Must be on Supabase Auth's redirect list.
 */
export const CONFIRM_REDIRECT = `${APP_WEB_URL}/email-confirmed`;

/** What the confirmation link brought back: an error (expired, already used), a one-time code to check, or a plain success. */
export function confirmResult(url: string | null | undefined): 'ok' | 'expired' {
  if (!url) return 'ok';
  const raw = [url.split('#')[1] ?? '', url.split('?')[1]?.split('#')[0] ?? ''].join('&');
  const p = new URLSearchParams(raw);
  return p.get('error') || p.get('error_description') || p.get('error_code') ? 'expired' : 'ok';
}

/** The one-time code in a confirmation link that points straight at this page (email template, Nov 26), or null. */
export function confirmTokenHash(url: string | null | undefined): string | null {
  if (!url) return null;
  const p = new URLSearchParams(url.split('?')[1]?.split('#')[0] ?? '');
  const t = p.get('token_hash');
  return t && /^[A-Za-z0-9_-]{8,200}$/.test(t) ? t : null;
}

/**
 * Confirms the email with the link's one-time code, without signing this browser in (the page may be on a shared
 * computer): a direct call to the auth server, nothing stored. Opening the page is what a person does; a mail scanner
 * that only fetches the page never runs this, so it can't use the link up.
 */
export async function confirmWithToken(tokenHash: string, base = process.env.EXPO_PUBLIC_SUPABASE_URL, key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY): Promise<'ok' | 'expired'> {
  if (!base || !key) return 'expired';
  try {
    const r = await fetch(`${base.replace(/\/+$/, '')}/auth/v1/verify`, {
      method: 'POST',
      headers: { apikey: key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'email', token_hash: tokenHash }),
    });
    return r.ok ? 'ok' : 'expired';
  } catch {
    return 'expired';
  }
}
