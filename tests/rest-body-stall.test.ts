import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { loadModule } from './helpers/module';

// Round 47: fetch resolves once the headers are in (in browsers as here), and the client then read the body with no
// deadline. A body that stalled mid-transfer hung the read for good and held one of the queue's slots. A real fetch
// against a local server that sends the headers and part of a body, then nothing.
const supa = loadModule('src/lib/supabase.ts', { '@react-native-async-storage/async-storage': {}, '@supabase/supabase-js': { createClient: () => null } }, { process: { env: {} } });
const TIMEOUT = 200;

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
const client = (url: string) => createClient(url, 'k', { global: { fetch: supa.withRestTimeout(fetch, TIMEOUT, 1) }, auth: { persistSession: false, autoRefreshToken: false } });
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
  const sb = client(s.url);
  const t0 = Date.now();
  const stalled: any = await within(sb.from('stall').select('*'), TIMEOUT * 10);
  assert.notEqual(stalled, 'hung', 'the read ends');
  assert.ok(Date.now() - t0 < TIMEOUT * 5);
  assert.match(String(stalled.error?.message), /AbortError|Network request failed/);
  // The one slot is free again: the next read goes out and answers, with its count read from content-range.
  const next: any = await within(sb.from('ok').select('*', { count: 'exact' }), TIMEOUT * 10);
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
  const head: any = await within(sb.from('x').select('*', { count: 'exact', head: true }), TIMEOUT * 10);
  assert.equal(head.error, null);
  assert.equal(head.count, 7);
  const del: any = await within(sb.from('x').delete().eq('id', 'a'), TIMEOUT * 10);
  assert.equal(del.error, null);
  assert.equal(del.status, 204);
});
