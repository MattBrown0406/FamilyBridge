// Request bodies are read with a byte cap: a declared or actual body over it answers 413 before it's read whole
// (the Square webhook reads its body before the signature check; insights checks who's asking before reading it).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHmac } from 'node:crypto';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;
const body = () => loadModule('supabase/functions/_shared/body.ts', {});

/** A body that arrives in chunks, with no Content-Length. */
const streamed = (bytes: number, chunk = 16 * 1024) => {
  let sent = 0;
  return new ReadableStream<Uint8Array>({
    pull(c) {
      if (sent >= bytes) return c.close();
      const n = Math.min(chunk, bytes - sent);
      sent += n;
      c.enqueue(new Uint8Array(n).fill(0x61));
    },
  });
};
const post = (b: BodyInit, headers: Record<string, string> = {}) => new Request('https://x', { method: 'POST', headers, body: b, duplex: 'half' } as RequestInit);

test('readText: under the cap reads it all; a declared or streamed body over the cap is refused', async () => {
  const { readText, readJson, BodyTooLarge } = body();
  assert.equal(await readText(post('{"a":1}'), 100), '{"a":1}');
  await assert.rejects(readText(post('x', { 'content-length': '101' }), 100), (e) => e instanceof BodyTooLarge);
  await assert.rejects(readText(post(streamed(200_000)), 100_000), (e) => e instanceof BodyTooLarge);
  assert.equal((await readText(post(streamed(100_000)), 100_000)).length, 100_000, 'exactly at the cap is fine');
  assert.deepEqual(await readJson(post('{"a":1}'), 100), { ok: true, value: { a: 1 } });
  assert.deepEqual(await readJson(post('not json'), 100), { ok: false, tooLarge: false });
  assert.deepEqual(await readJson(post(streamed(200)), 100), { ok: false, tooLarge: true });
});

test('square-webhook: an oversized body answers 413 without being read whole or checked', async () => {
  let handler: any;
  loadModule('supabase/functions/square-webhook/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => ({}) },
    '../_shared/square.ts': {},
  }, { Deno: { env: { get: (k: string) => (k === 'SQUARE_WEBHOOK_SIGNATURE_KEY' ? 'sig' : 'x') }, serve: (h: any) => { handler = h; } } });
  const big = await handler(post(streamed(5_000_000)));
  assert.equal(big.status, 413);
  // A normal-sized one still reaches the signature check.
  const raw = JSON.stringify({ type: 'x' });
  assert.equal((await handler(post(raw, { 'x-square-hmacsha256-signature': 'bad' }))).status, 401);
  const sig = createHmac('sha256', 'sig').update('https://x/functions/v1/square-webhook' + raw).digest('base64');
  assert.notEqual((await handler(post(raw, { 'x-square-hmacsha256-signature': sig }))).status, 413);
});

function insights(signedIn: boolean) {
  let handler: any;
  const db = {
    auth: { getUser: async () => ({ data: { user: signedIn ? { id: 'u1', user_metadata: { ai_consent_at: 'x' } } : null } }) },
    from: () => { const q: any = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: null, error: null }), single: async () => ({ data: null, error: null }) }; return q; },
    rpc: async () => ({ data: null, error: null }),
  };
  loadModule('supabase/functions/insights/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { __esModule: true, default: class {} },
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/plus.ts': { freeLimitReached: () => new Response('free', { status: 403 }), plusRequired: () => new Response('plus', { status: 403 }) },
    '../_shared/pause.ts': { pauseText: () => '', pausedNow: () => false },
    '../_shared/push.ts': { sendPush: async () => ({ sent: 0, failed: 0, dead: [] }) },
  }, { Deno: { env: { get: (k: string) => (k === 'INTERNAL_HOOK_SECRET' ? 'sec' : 'x') }, serve: (h: any) => { handler = h; } }, EdgeRuntime: { waitUntil: () => {} } });
  return handler;
}

test('insights: who is asking is checked before the body is read; an oversized body from a signed-in user is 413', async () => {
  const anon = post(streamed(5_000_000), { Authorization: 'Bearer bad' });
  assert.equal((await insights(false)(anon)).status, 401);
  assert.equal(anon.bodyUsed, false, 'not read for a caller who isn\'t signed in');
  assert.equal((await insights(true)(post(streamed(5_000_000), { Authorization: 'Bearer t' }))).status, 413);
  assert.equal((await insights(true)(post(streamed(5_000_000), { 'x-internal-secret': 'sec' }))).status, 413);
});

test('the app shows a 413 as its "too long, send less" words', () => {
  const i18n = { t: (k: string) => k, language: 'en' };
  const errors = loadModule('src/lib/errors.ts', { '@/i18n': { __esModule: true, default: i18n } });
  assert.equal(errors.aiFailureText({ status: 413, error: 'That request is too large.', code: 'too_large' }), 'common:errors.docTooLong');
});
