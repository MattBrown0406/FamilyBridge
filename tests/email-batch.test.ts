import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// Resend allows 10 requests a second per team and answers 429 beyond that. sendEach goes through the batch endpoint
// (one request per 100 recipients, each email still to one address), and a 429 is tried again after Retry-After.
type Body = { from: string; to: string[] };
function limited(opts: { first429?: boolean } = {}) {
  const stamps: number[] = [];
  const calls: { url: string; body: Body | Body[]; key: string | null }[] = [];
  let refused = 0;
  const fetch = async (url: string, init: { body: string; headers: Record<string, string> }) => {
    const now = Date.now();
    const recent = stamps.filter((t) => now - t < 1000).length;
    stamps.push(now);
    calls.push({ url, body: JSON.parse(init.body), key: init.headers['Idempotency-Key'] ?? null });
    await new Promise((r) => setTimeout(r, 20));
    if (recent >= 10 || (opts.first429 && calls.length === 1)) {
      refused++;
      return new Response('rate_limit_exceeded', { status: 429, headers: { 'retry-after': '1' } });
    }
    const body = JSON.parse(init.body);
    return Array.isArray(body) ? Response.json({ data: body.map((_: unknown, i: number) => ({ id: `e${i}` })) }) : Response.json({ id: 'e' });
  };
  const deno = { env: { get: (k: string) => (k === 'RESEND_API_KEY' ? 'k' : undefined) } };
  const email = loadModule('supabase/functions/_shared/email.ts', {}, { Deno: deno, fetch });
  return { email, calls, refused: () => refused };
}

const quiet = async <T>(fn: () => Promise<T>) => {
  const e = console.error; console.error = () => {};
  try { return await fn(); } finally { console.error = e; }
};

test('sendEach: 60 staff are emailed one address each without hitting the rate limit', async () => {
  const h = limited();
  const r = await quiet(() => h.email.sendEach(Array.from({ length: 60 }, (_, i) => `u${i}@x.com`), 's', 'h', 't'));
  assert.deepEqual(r, { sent: 60, failed: 0 });
  assert.equal(h.refused(), 0);
  const emails = h.calls.flatMap((c) => (Array.isArray(c.body) ? c.body : [c.body]));
  assert.equal(emails.length, 60);
  assert.ok(emails.every((m) => m.to.length === 1), 'one recipient per email');
});

test('sendEach: a 429 is tried again, with the same idempotency key', async () => {
  const h = limited({ first429: true });
  const r = await quiet(() => h.email.sendEach(['a@x.com', 'b@x.com'], 's', 'h', 't'));
  assert.deepEqual(r, { sent: 2, failed: 0 });
  assert.equal(h.calls.length, 2);
  assert.ok(h.calls[0].key && h.calls[0].key === h.calls[1].key);
});

test('sendEmail: a 429 is tried again and keeps the caller\'s idempotency key', async () => {
  const h = limited({ first429: true });
  const r: { ok: boolean } = await quiet(() => h.email.sendEmail('a@x.com', 's', 'h', 't', { idempotencyKey: 'crisis-report-1' }));
  assert.equal(r.ok, true);
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.calls.map((c) => c.key), ['crisis-report-1', 'crisis-report-1']);
});
