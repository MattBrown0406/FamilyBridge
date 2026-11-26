import { APP_WEB_URL } from '@/lib/links';

/**
 * Where an email-confirmation link lands (November 23: confirmation turned on so a typo at sign-up can't lock someone
 * out). A web page, not the app's familybridge:// address: the email is often opened on a computer, where that address
 * goes nowhere. The page says the email is confirmed and offers the app. Must be on Supabase Auth's redirect list.
 */
export const CONFIRM_REDIRECT = `${APP_WEB_URL}/email-confirmed`;

/** What the confirmation link brought back: an error (expired, already used) or a plain success. */
export function confirmResult(url: string | null | undefined): 'ok' | 'expired' {
  if (!url) return 'ok';
  const raw = [url.split('#')[1] ?? '', url.split('?')[1]?.split('#')[0] ?? ''].join('&');
  const p = new URLSearchParams(raw);
  return p.get('error') || p.get('error_description') || p.get('error_code') ? 'expired' : 'ok';
}
