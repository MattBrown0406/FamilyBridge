// Minimal Resend sender for server functions. Without RESEND_API_KEY it reports "not configured"
// so callers can store the work and retry later.
export interface EmailResult {
  ok: boolean;
  error?: string;
}

// `idempotencyKey`: Resend sends at most one email per key (for a day), so a retried send can't email twice.
export async function sendEmail(to: string | string[], subject: string, html: string, text: string, opts: { idempotencyKey?: string } = {}): Promise<EmailResult> {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return { ok: false, error: 'email not configured' };
  const from = Deno.env.get('EMAIL_FROM') ?? 'FamilyBridge <onboarding@resend.dev>';
  // Never throws: a network failure is reported like any other send failure, so a caller's other work
  // (a crisis push, the next report in a batch) still happens.
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(opts.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : {}) },
      body: JSON.stringify({ from, to: Array.isArray(to) ? to : [to], subject, html, text }),
    });
    if (res.ok) return { ok: true };
    const error = `${res.status} ${(await res.text().catch(() => '')).slice(0, 300)}`;
    console.error('sendEmail failed', error);
    return { ok: false, error };
  } catch (e) {
    const error = `send failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300);
    console.error('sendEmail failed', error);
    return { ok: false, error };
  }
}

/**
 * The same email to each address on its own (Resend takes at most 50 recipients per email, and nobody sees the others'
 * addresses), a few at a time. Never throws; failures are logged and counted.
 */
export async function sendEach(to: string[], subject: string, html: string, text: string): Promise<{ sent: number; failed: number }> {
  const list = [...new Set(to.filter(Boolean))];
  let sent = 0, failed = 0;
  for (let i = 0; i < list.length; i += 5) {
    const results = await Promise.all(list.slice(i, i + 5).map((addr) => sendEmail(addr, subject, html, text)));
    for (const r of results) r.ok ? sent++ : failed++;
  }
  if (failed) console.error('email not sent to', failed, 'of', list.length);
  return { sent, failed };
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
