// Minimal Resend sender for server functions. Without RESEND_API_KEY it reports "not configured"
// so callers can store the work and retry later.
export interface EmailResult {
  ok: boolean;
  error?: string;
}

export async function sendEmail(to: string | string[], subject: string, html: string, text: string): Promise<EmailResult> {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return { ok: false, error: 'email not configured' };
  const from = Deno.env.get('EMAIL_FROM') ?? 'FamilyBridge <onboarding@resend.dev>';
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: Array.isArray(to) ? to : [to], subject, html, text }),
  });
  if (res.ok) return { ok: true };
  return { ok: false, error: `${res.status} ${(await res.text()).slice(0, 300)}` };
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
