import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

/** Null when the build has no backend configured (or is a demo-only build) — the app then runs demo-only. */
const demoOnly = process.env.EXPO_PUBLIC_DEMO_ONLY === '1';

/** How long a database request (PostgREST) may wait for an answer before it counts as a network failure. */
export const REST_TIMEOUT_MS = 20_000;

/**
 * The client has no request timeout of its own, and a phone's may be none at all (Android) or a minute (iOS): a save
 * whose answer never comes would hold every later save and read. Database requests (rest/v1) fail after
 * REST_TIMEOUT_MS like a dropped connection, so the app undoes and warns as for any failed save. Edge functions (AI
 * calls can run long), storage uploads and auth keep the platform's own behaviour; realtime is a websocket.
 */
export function withRestTimeout(base: typeof fetch, ms = REST_TIMEOUT_MS): typeof fetch {
  return (input, init) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
    if (!href.includes('/rest/v1/')) return base(input, init);
    const controller = new AbortController();
    const outer = init?.signal;
    if (outer) {
      if (outer.aborted) controller.abort();
      else outer.addEventListener('abort', () => controller.abort(), { once: true });
    }
    return new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => {
        controller.abort();
        // The message the platform gives a dropped connection, so it reads as one (see friendlyError).
        reject(new TypeError('Network request failed'));
      }, ms);
      base(input, { ...init, signal: controller.signal }).then(resolve, reject).finally(() => clearTimeout(timer));
    });
  };
}

export const supabase =
  url && key && !demoOnly
    ? createClient(url, key, {
        global: { fetch: withRestTimeout((...args) => fetch(...args)) },
        auth: { storage: AsyncStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
      })
    : null;
