// Square, Expo push and Resend calls give up after a timeout: a stalled call fails like a network error (Square
// throws, push and email report a failed send) instead of holding up the rest of a run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

/** A fetch that never answers unless its signal aborts; AbortSignal.timeout fires at once and records the limit. */
function stalled() {
  const limits: number[] = [];
  const AbortSignal = {
    timeout: (ms: number) => {
      limits.push(ms);
      const c = new AbortController();
      setTimeout(() => c.abort(new DOMException('timed out', 'TimeoutError')), 5);
      return c.signal;
    },
  };
  const fetch = (_u: string, init: { signal?: globalThis.AbortSignal } = {}) => new Promise((_res, rej) => {
    if (!init.signal) return setTimeout(() => rej(new Error('no timeout: this call would hang')), 50);
    init.signal.addEventListener('abort', () => rej(init.signal!.reason));
  });
  return { limits, globals: { fetch, AbortSignal, console: { ...console, error: () => {} } } };
}
const env = (vars: Record<string, string>) => ({ env: { get: (k: string) => vars[k] } });

test('Square: a stalled call throws a timeout after 10 to 15 s, not hangs', async () => {
  const s = stalled();
  const { sq } = loadModule('supabase/functions/_shared/square.ts', {}, { ...s.globals, Deno: env({ SQUARE_ACCESS_TOKEN: 't' }) });
  await assert.rejects(sq('/v2/subscriptions/x'), (e: Error) => e.name === 'TimeoutError');
  assert.ok(s.limits.length === 1 && s.limits[0] >= 10_000 && s.limits[0] <= 15_000, String(s.limits));
});

test('Expo push: a stalled chunk counts as failed and the next chunk still goes', async () => {
  const s = stalled();
  const { sendPushMessages } = loadModule('supabase/functions/_shared/push.ts', {}, s.globals);
  const msgs = Array.from({ length: 150 }, (_, i) => ({ to: `T${i}` }));
  assert.deepEqual(await sendPushMessages(msgs), { sent: 0, failed: 150, dead: [] });
  assert.equal(s.limits.length, 2, 'both chunks tried, each with a timeout');
  assert.ok(s.limits.every((ms) => ms >= 10_000 && ms <= 15_000), String(s.limits));
});

test('Resend: a stalled send is reported as failed, not hung', async () => {
  const s = stalled();
  const { sendEmail } = loadModule('supabase/functions/_shared/email.ts', {}, { ...s.globals, Deno: env({ RESEND_API_KEY: 'k' }) });
  const r = await sendEmail('a@example.com', 's', '<p>h</p>', 'h');
  assert.equal(r.ok, false);
  assert.ok(s.limits.length === 1 && s.limits[0] >= 10_000 && s.limits[0] <= 15_000, String(s.limits));
});

test('Resend: a timed-out send says so (timedOut), so a caller with more to send can stop', async () => {
  const s = stalled();
  const { sendEmail } = loadModule('supabase/functions/_shared/email.ts', {}, { ...s.globals, Deno: env({ RESEND_API_KEY: 'k' }) });
  const r = await sendEmail('a@example.com', 's', '<p>h</p>', 'h');
  assert.equal(r.timedOut, true);
});
