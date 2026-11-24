// Expo SDK 58 replaced the native fetch: its responses act like a Response but aren't `instanceof Response` (Nov 25 audit).
// Server errors must still be read (status and body), or every one looks like "no connection" on iPhone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadModule } from './helpers/module';

const { isResponseLike } = loadModule('src/lib/responseLike.ts', {});

/** Like expo/fetch's FetchResponse: the Response shape on a class that isn't Response. */
class NativeLikeResponse {
  status = 403;
  headers = new Headers({ 'content-type': 'application/json' });
  body = null;
  async json() { return { error: 'free_limit', code: 'plus_required', reason: 'free_limit' }; }
  async text() { return '{"error":"free_limit"}'; }
}

test('a response from Expo\'s fetch counts as a response', () => {
  const r = new NativeLikeResponse();
  assert.equal(r instanceof Response, false, 'the case that broke');
  assert.equal(isResponseLike(r), true);
  assert.equal(isResponseLike(new Response('{}', { status: 500 })), true);
});

test('a network error is not a response', () => {
  for (const x of [null, undefined, new Error('Network request failed'), { status: 'x' }, { status: 500 }, 'oops']) assert.equal(isResponseLike(x), false);
});

test('functionFailure reads the status and the server\'s code from an Expo-style response', async () => {
  const { functionFailure } = loadModule('src/lib/errors.ts', { '@/i18n': { default: { t: (k: string) => k } } });
  const f = await functionFailure({ context: new NativeLikeResponse() });
  assert.deepEqual([f.status, f.error, f.code, f.reason], [403, 'free_limit', 'plus_required', 'free_limit']);
});

test('nothing in the app checks `instanceof Response` any more', () => {
  const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) ? [p] : []; });
  const hits = [...walk('src'), ...walk('app')].filter((f) => !f.endsWith('responseLike.ts') && /instanceof Response\b/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(hits, []);
});

test('a dropped connection on iPhone (Expo fetch) reads as "check your connection", in any phone language', () => {
  const { friendlyError } = loadModule('src/lib/errors.ts', { '@/i18n': { default: { t: (k: string) => k } } });
  for (const m of [
    'Error: fetch failed: The network connection was lost.',
    'fetch failed: Could not connect to the server.',
    'TypeError: fetch failed: A server with the specified hostname could not be found.',
    'Error: fetch failed: Se perdió la conexión de red.',
    'fetch failed: An SSL error has occurred and a secure connection to the server cannot be made.',
    'Network request failed',
  ]) assert.equal(friendlyError(m), 'auth:errors.network', m);
});
