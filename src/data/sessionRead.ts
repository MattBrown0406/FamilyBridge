import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

/* Reading the stored auth session without waiting out auth-js's retries (moved out of FamilyStore.tsx unchanged). */

/** How long a launch waits for the stored session: with an expired token and no network, auth-js retries for 25 s. */
export const SESSION_READ_MS = 4_000;

/** `work`'s answer, or `otherwise` if it hasn't come within `ms` (`work` goes on). */
export function within<T>(work: Promise<T>, ms: number, otherwise: T): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => resolve(otherwise), ms);
    work.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}


export type SessionRead = { data: { session: Session | null }; error: unknown } | null;
/** supabase.auth.getSession(), never throwing and never waiting out a refresh's retries (null: it failed or is slow). */
export const readSession = (): Promise<SessionRead> => (supabase ? within<SessionRead>(supabase.auth.getSession().catch(() => null), SESSION_READ_MS, null) : Promise.resolve(null));
export type SessionAnswer = { data: { session: Session | null }; error?: unknown };
/** What a session read that is taking too long answers meanwhile: an error, so it isn't taken for a sign-out. */
export const SESSION_SLOW: SessionAnswer = { data: { session: null }, error: new Error('Network request failed: session read timed out') };
export const askSession = (): Promise<SessionAnswer> => supabase!.auth.getSession().catch((error: unknown) => ({ data: { session: null }, error }));
/** The access token of a session read, when it is `uid`'s and had no error ('' if the token is absent); else null. */
export const sessionToken = (r: SessionRead, uid: string): string | null =>
  r && !r.error && r.data.session?.user.id === uid ? (r.data.session.access_token ?? '') : null;

