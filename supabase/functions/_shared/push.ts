// Expo push for the edge functions: Expo takes at most 100 messages per request and refuses a bigger one whole, so
// messages go out in chunks of 100, one after another, and each chunk's answer is checked on its own.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

const EXPO = 'https://exp.host/--/api/v2/push/send';
const CHUNK = 100;
/** A chunk Expo hasn't answered by then counts as failed, so a stalled call can't hold up the rest of a run. */
const PUSH_TIMEOUT_MS = 15_000;

export type PushMessage = { to: string; [k: string]: unknown };
/** sent: accepted by Expo · failed: refused or not answered · dead: tokens Expo says no longer exist. */
export type PushResult = { sent: number; failed: number; dead: string[] };

export async function sendPushMessages(messages: PushMessage[]): Promise<PushResult> {
  const result: PushResult = { sent: 0, failed: 0, dead: [] };
  for (let i = 0; i < messages.length; i += CHUNK) {
    const chunk = messages.slice(i, i + CHUNK).map((m) => {
      if (!m.privateLocale) return m;
      // Only the routing identifiers reach the app. No personal details in the OS preview.
      return { to: m.to, data: m.data, sound: m.sound, title: 'FamilyBridge',
        body: m.privateLocale === 'es' ? 'Abre FamilyBridge para ver una actualización.' : 'Open FamilyBridge to see an update.' };
    });
    // deno-lint-ignore no-explicit-any
    let out: any = null;
    let ok = false;
    try {
      const res = await fetch(EXPO, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(chunk), signal: AbortSignal.timeout(PUSH_TIMEOUT_MS) });
      out = await res.json().catch(() => null);
      ok = res.ok && !out?.errors?.length && Array.isArray(out?.data);
      if (!ok) console.error('expo push refused', res.status, JSON.stringify(out?.errors ?? out).slice(0, 500));
    } catch (e) {
      console.error('expo push failed', e);
    }
    if (!ok) { result.failed += chunk.length; continue; }
    // One ticket per message, in the order sent.
    chunk.forEach((m, j) => {
      const ticket = out.data[j];
      if (ticket?.status === 'ok') result.sent++;
      else if (ticket?.details?.error === 'DeviceNotRegistered') result.dead.push(m.to);
      else result.failed++;
    });
  }
  return result;
}

/** Forget tokens Expo says are dead. Best effort: a token kept by mistake is only tried again next time. */
export async function pruneDeadTokens(admin: SupabaseClient, dead: string[]): Promise<void> {
  for (let i = 0; i < dead.length; i += CHUNK) {
    const { error } = await admin.from('push_tokens').delete().in('token', dead.slice(i, i + CHUNK));
    if (error) console.error('prune push tokens', error.message);
  }
}

/** Send, then forget dead tokens. */
export async function sendPush(admin: SupabaseClient, messages: PushMessage[]): Promise<PushResult> {
  const result = await sendPushMessages(messages);
  if (result.dead.length) await pruneDeadTokens(admin, result.dead);
  return result;
}
