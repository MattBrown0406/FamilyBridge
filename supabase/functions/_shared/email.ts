// Minimal Resend sender for server functions. Without RESEND_API_KEY it reports "not configured"
// so callers can store the work and retry later.
export interface EmailResult {
  ok: boolean;
  error?: string;
  /** Resend didn't answer in time (SEND_TIMEOUT_MS): it may be stalled, so a caller with more to send can stop. */
  timedOut?: boolean;
}

const RETRIES = 2;
const MAX_WAIT_MS = 5_000;
/** A send Resend hasn't answered by then is reported as failed (not retried), so a stalled call can't hold up a run. */
const SEND_TIMEOUT_MS = 15_000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * One POST to Resend. A 429 (Resend allows 10 requests a second per team) or a 5xx is tried again up to RETRIES times,
 * after the Retry-After it gives (at most MAX_WAIT_MS). Every try carries the same Idempotency-Key (made up when the
 * caller gave none), so a retry after a 5xx that did go through can't email twice.
 */
async function post(path: string, body: unknown, idempotencyKey?: string): Promise<{ ok: true; res: Response } | { ok: false; error: string; timedOut?: boolean }> {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return { ok: false, error: 'email not configured' };
  const idem = idempotencyKey ?? crypto.randomUUID();
  // Never throws: a network failure is reported like any other send failure, so a caller's other work
  // (a crisis push, the next report in a batch) still happens.
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`https://api.resend.com${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': idem },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      if (res.ok) return { ok: true, res };
      const error = `${res.status} ${(await res.text().catch(() => '')).slice(0, 300)}`;
      if ((res.status === 429 || res.status >= 500) && attempt < RETRIES) {
        const after = Number(res.headers.get('retry-after'));
        await wait(Math.min(MAX_WAIT_MS, Number.isFinite(after) && after > 0 ? after * 1000 : 1000 * (attempt + 1)));
        continue;
      }
      console.error('email send failed', error);
      return { ok: false, error };
    } catch (e) {
      const error = `send failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300);
      console.error('email send failed', error);
      return { ok: false, error, ...((e as { name?: string })?.name === 'TimeoutError' ? { timedOut: true } : {}) };
    }
  }
}

const sender = () => Deno.env.get('EMAIL_FROM') ?? 'FamilyBridge <onboarding@resend.dev>';

// `idempotencyKey`: Resend sends at most one email per key (for a day), so a retried send can't email twice.
export async function sendEmail(to: string | string[], subject: string, html: string, text: string, opts: { idempotencyKey?: string } = {}): Promise<EmailResult> {
  const r = await post('/emails', { from: sender(), to: Array.isArray(to) ? to : [to], subject, html, text }, opts.idempotencyKey);
  return r.ok ? { ok: true } : { ok: false, error: r.error, ...(r.timedOut ? { timedOut: true } : {}) };
}

/**
 * The same email to each address on its own (nobody sees the others' addresses), through Resend's batch endpoint:
 * one request per 100 recipients, which stays within Resend's rate limit. A batch is accepted or refused as a whole.
 * Never throws; failures are logged and counted.
 */
export async function sendEach(to: string[], subject: string, html: string, text: string, opts: { idempotencyKey?: string } = {}): Promise<{ sent: number; failed: number }> {
  const list = [...new Set(to.filter(Boolean))];
  const from = sender();
  let sent = 0, failed = 0;
  for (let i = 0; i < list.length; i += 100) {
    const chunk = list.slice(i, i + 100);
    const r = await post('/emails/batch', chunk.map((addr) => ({ from, to: [addr], subject, html, text })),
      opts.idempotencyKey ? `${opts.idempotencyKey}-${i / 100}` : undefined);
    const ids = r.ok ? ((await r.res.json().catch(() => ({}))) as { data?: unknown[] }).data : undefined;
    const ok = r.ok ? (Array.isArray(ids) ? Math.min(ids.length, chunk.length) : chunk.length) : 0;
    sent += ok;
    failed += chunk.length - ok;
  }
  if (failed) console.error('email not sent to', failed, 'of', list.length);
  return { sent, failed };
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
