import { isResponseLike } from '@/lib/responseLike';
import { supabase } from '@/lib/supabase';
import type { NotifyEvent } from '@/store/sync';

/**
 * Asking the server to push a family event to the right people (supabase/functions/notify), without holding up the
 * screen. It used to ask once and never look at the answer: a dropped connection, or an Expo outage the function
 * answered with a 5xx "so the app can try again", lost the push for good ("needs the family right now", "asked for
 * help") while the sender's screen said the family had been told. Now it asks again, a few times over half a minute.
 *
 * Asking twice can't push twice, for the events the app sends this way (the family's own: money, pause, a missed
 * appointment, wins, boundaries, asks, the pact, trust steps, hard moments, warning signs, came home, location, a join
 * request). The function claims each of those before it sends (push_claims' onceKey, a receipt's own claim, the
 * radar's and a location request's compare-and-set) and gives the claim back only when no push was accepted, so a
 * second ask after a push that did go out answers "nothing more to send". And the function's own 5xx answers ('push
 * failed', 'temporarily unavailable') always mean nothing was accepted.
 *
 * NOT every event the function knows is claimed: care_message, care_task and crisis_started are sent as often as they
 * are asked for. The app never asks for those from here (the database's triggers and the server's own functions do).
 * They must not be routed through notifyFamily, whose retry would push them twice, without a claim in the function
 * first.
 */

/** The waits before the second and third try (three tries over about half a minute). */
export const NOTIFY_RETRY_MS: readonly number[] = [5_000, 25_000];

/**
 * Events the function doesn't claim on servers from before this change, so an ask whose answer never came isn't asked
 * again (the push may have gone out, and the approvers would hear twice). The function's own "nothing was sent" is
 * still tried again.
 */
const UNCLAIMED_ON_OLDER_SERVERS: ReadonlySet<string> = new Set(['member_pending']);

/** 'done': answered (sent, nothing to send, or refused: asking again changes nothing). 'failed': the function answered
 *  that nothing was sent. 'unanswered': no answer of the function's came (the connection, a gateway error), so whether
 *  it was sent isn't known. */
export type NotifyOutcome = 'done' | 'failed' | 'unanswered';

export interface NotifyDeps {
  /** One ask. Resolves with invoke's `{ error }` (or throws on some network failures). */
  invoke: (event: NotifyEvent, id: string) => Promise<{ error?: unknown } | null | undefined>;
  /** The account signed in now (null: none). A retry never goes out for another account than the one that asked. */
  account: () => Promise<string | null>;
  wait: (ms: number) => Promise<void>;
}

async function outcomeOf(ask: () => Promise<{ error?: unknown } | null | undefined>): Promise<NotifyOutcome> {
  let error: unknown;
  try {
    error = (await ask())?.error;
  } catch {
    return 'unanswered';
  }
  if (!error) return 'done';
  // An HTTP error carries the Response; a network failure carries the fetch error instead.
  const ctx = (error as { context?: unknown } | null)?.context;
  if (!isResponseLike(ctx)) return 'unanswered';
  // Turned away before it ran (too many requests): nothing was sent.
  if (ctx.status === 429) return 'failed';
  // Any other refusal (not signed in, not theirs, no such row) is final.
  if (ctx.status < 500) return 'done';
  // The function's own 5xx (it couldn't read, or Expo accepted no push) says nothing was sent. Another 5xx (the gateway
  // timed out, the function was cut off) doesn't say: it may have been sent.
  const body = (await ctx.json().catch(() => null)) as { error?: unknown } | null;
  return body?.error === 'push failed' || body?.error === 'temporarily unavailable' ? 'failed' : 'unanswered';
}

/** Ask, and ask again while it is worth it. Resolves with the last outcome (for tests; callers don't wait for it). */
export async function deliverNotify(event: NotifyEvent, id: string, deps: NotifyDeps): Promise<NotifyOutcome> {
  const who = await deps.account().catch(() => null);
  let last: NotifyOutcome = 'unanswered';
  for (let attempt = 0; ; attempt++) {
    last = await outcomeOf(() => deps.invoke(event, id));
    if (last === 'done') return last;
    if (last === 'unanswered' && UNCLAIMED_ON_OLDER_SERVERS.has(event)) return last;
    if (attempt >= NOTIFY_RETRY_MS.length) return last;
    await deps.wait(NOTIFY_RETRY_MS[attempt]);
    // Signed out (or another account signed in) meanwhile: what that account saved is no longer this session's to announce.
    if ((await deps.account().catch(() => null)) !== who) return last;
  }
}

/** Fire-and-forget: ask the server to push this family event to the right people. */
export function notifyFamily(event: NotifyEvent, id: string): void {
  const sb = supabase;
  if (!sb) return;
  void deliverNotify(event, id, {
    invoke: (e, i) => sb.functions.invoke('notify', { body: { event: e, id: i } }),
    account: async () => (await sb.auth.getSession()).data.session?.user.id ?? null,
    wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  }).catch(() => {});
}
