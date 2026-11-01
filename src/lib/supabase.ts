import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

/** Null when the build has no backend configured (or is a demo-only build) — the app then runs demo-only. */
const demoOnly = process.env.EXPO_PUBLIC_DEMO_ONLY === '1';

/** How long a database request (PostgREST) may wait for an answer, once sent, before it counts as a network failure. */
export const REST_TIMEOUT_MS = 20_000;
/**
 * Database requests sent at once. Phones queue requests to one host beyond a few connections (Android's OkHttp: 5 per
 * host; iOS and browsers: 6 over HTTP/1.1), and a request waiting there would use up its timeout without being sent.
 * Holding them here instead keeps the timer honest, leaves a connection free for auth, edge functions and uploads,
 * and lets saves go ahead of a caseload read.
 */
export const REST_MAX_IN_FLIGHT = 4;

/**
 * Database functions that only read. rpc() always POSTs, so without this they would count as saves and go ahead of
 * real ones. Kept to the functions the app's reads call; any other function is treated as a save.
 */
export const READ_ONLY_RPCS: ReadonlySet<string> = new Set(['pro_family', 'family_plan_status', 'active_labs', 'alignment_map', 'my_pending_family', 'is_app_admin']);
const isRead = (href: string, method: string) => {
  if (method === 'GET' || method === 'HEAD') return true;
  const rpc = /\/rest\/v1\/rpc\/([^/?#]+)/.exec(href);
  return method === 'POST' && !!rpc && READ_ONLY_RPCS.has(rpc[1]);
};

/** The failure a request that timed out gives: named AbortError so the client doesn't retry it (one deadline per
 *  request), with the message a dropped connection gives so it reads as one (see friendlyError). */
const timedOut = () => Object.assign(new Error('Network request failed'), { name: 'AbortError' });

/**
 * The client has no request timeout of its own, and a phone's may be none at all (Android) or a minute (iOS): a save
 * whose answer never comes would hold every later save and read. Database requests (rest/v1) go out at most
 * `maxInFlight` at a time, writes ahead of reads, and fail `ms` after they are sent like a dropped connection, so the
 * app undoes and warns as for any failed save. Edge functions (AI calls can run long), storage uploads and auth keep
 * the platform's own behaviour; realtime is a websocket.
 */
export function withRestTimeout(base: typeof fetch, ms = REST_TIMEOUT_MS, maxInFlight = REST_MAX_IN_FLIGHT): typeof fetch {
  let inFlight = 0;
  const writes: (() => void)[] = [];
  const reads: (() => void)[] = [];
  const pump = () => {
    while (inFlight < maxInFlight) {
      const next = writes.shift() ?? reads.shift();
      if (!next) return;
      inFlight++;
      next();
    }
  };
  return (input, init) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
    if (!href.includes('/rest/v1/')) return base(input, init);
    const method = (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase();
    const lane = isRead(href, method) ? reads : writes;
    const outer = init?.signal;
    return new Promise<Response>((resolve, reject) => {
      const send = () => {
        outer?.removeEventListener('abort', cancel);
        const controller = new AbortController();
        const onAbort = () => controller.abort();
        if (outer?.aborted) controller.abort();
        else outer?.addEventListener('abort', onAbort, { once: true });
        // The timer starts now that the request is actually sent.
        const timer = setTimeout(() => {
          controller.abort();
          reject(timedOut());
        }, ms);
        base(input, { ...init, signal: controller.signal })
          .then(resolve, reject)
          .finally(() => {
            clearTimeout(timer);
            outer?.removeEventListener('abort', onAbort);
            inFlight--;
            pump();
          });
      };
      // Cancelled by the caller while still waiting here: it never goes out.
      const cancel = () => {
        const i = lane.indexOf(send);
        if (i >= 0) lane.splice(i, 1);
        reject(Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' }));
      };
      if (outer?.aborted) return cancel();
      outer?.addEventListener('abort', cancel, { once: true });
      lane.push(send);
      pump();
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
