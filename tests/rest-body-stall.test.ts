import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { loadModule } from './helpers/module';
import { virtualClock } from './helpers/virtualClock';

// Round 47: fetch resolves once the headers are in (in browsers as here), and the client then read the body with no
// deadline. A body that stalled mid-transfer hung the read for good and held one of the queue's slots. A real fetch
// against a local server that sends the headers and part of a body, then nothing.
const TIMEOUT = 200;
// The client's deadline runs on a virtual clock (tests/helpers/virtualClock.ts) that only the test moves; the HTTP
// is real. On real timers a loaded machine let the 200 ms deadline pass before a good answer had arrived.
function timed() {
  const clock = virtualClock();
  const supa = loadModule('src/lib/supabase.ts', { '@react-native-async-storage/async-storage': {}, '@supabase/supabase-js': { createClient: () => null } }, { process: { env: {} }, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
  return { clock, supa };
}

function server(handler: http.RequestListener): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const socks = new Set<import('node:net').Socket>();
    const srv = http.createServer(handler);
    srv.on('connection', (s) => { socks.add(s); s.on('close', () => socks.delete(s)); });
    srv.listen(0, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${(srv.address() as any).port}`,
      close: () => new Promise((done) => { socks.forEach((s) => s.destroy()); srv.close(() => done()); }),
    }));
  });
}
const client = (url: string, base: typeof fetch = fetch) => createClient(url, 'k', { global: { fetch: timed().supa.withRestTimeout(base, TIMEOUT, 1) }, auth: { persistSession: false, autoRefreshToken: false } });
/** Real time, for the real server: polls until `ready` (at most `ms`). */
const until = async (ready: () => boolean, ms = 10_000) => {
  for (const end = Date.now() + ms; !ready() && Date.now() < end;) await new Promise((r) => setTimeout(r, 5));
  return ready();
};
const within = <T,>(p: PromiseLike<T>, ms: number) => Promise.race([Promise.resolve(p), new Promise<'hung'>((r) => (setTimeout(() => r('hung'), ms) as any).unref?.())]);

test('round 47: a body that stalls mid-transfer fails at the deadline like a dropped connection, and frees its slot', async (t) => {
  let n = 0;
  const s = await server((req, res) => {
    n++;
    if (req.url?.includes('/stall')) { res.writeHead(200, { 'content-type': 'application/json' }); res.write('[{"id":"a"},'); return; }
    res.writeHead(200, { 'content-type': 'application/json', 'content-range': '0-0/1' });
    res.end('[{"id":"b"}]');
  });
  t.after(() => s.close());
  const { clock, supa } = timed();
  let headers = 0;
  const base = ((input: any, init: any) => fetch(input, init).then((r) => { headers++; return r; })) as typeof fetch;
  const sb = createClient(s.url, 'k', { global: { fetch: supa.withRestTimeout(base, TIMEOUT, 1) }, auth: { persistSession: false, autoRefreshToken: false } });
  let settled = false;
  const reading = Promise.resolve(sb.from('stall').select('*')).finally(() => { settled = true; });
  // The headers and part of the body are in; the rest never comes. Up to the deadline the read still waits.
  assert.ok(await until(() => headers === 1), 'the headers arrived');
  await clock.sleep(TIMEOUT - 1);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(settled, false, 'still reading the body before the deadline');
  // At the deadline it fails like a dropped connection.
  await clock.sleep(1);
  const stalled: any = await within(reading, 10_000);
  assert.notEqual(stalled, 'hung', 'the read ends at the deadline');
  assert.match(String(stalled.error?.message), /AbortError|Network request failed/);
  // The one slot is free again: the next read goes out and answers, with its count read from content-range.
  const next: any = await within(sb.from('ok').select('*', { count: 'exact' }), 10_000);
  assert.notEqual(next, 'hung', 'the queue moves on');
  assert.deepEqual(next.data, [{ id: 'b' }]);
  assert.equal(next.count, 1);
  assert.equal(n, 2);
});

test('round 47: answers without a body (204, HEAD) pass through, with their headers', async (t) => {
  const s = await server((req, res) => {
    if (req.method === 'HEAD') { res.writeHead(200, { 'content-range': '*/7' }); res.end(); return; }
    res.writeHead(204, { 'content-range': '*/0' });
    res.end();
  });
  t.after(() => s.close());
  const sb = client(s.url);
  const head: any = await within(sb.from('x').select('*', { count: 'exact', head: true }), 10_000);
  assert.equal(head.error, null);
  assert.equal(head.count, 7);
  const del: any = await within(sb.from('x').delete().eq('id', 'a'), 10_000);
  assert.equal(del.error, null);
  assert.equal(del.status, 204);
});
