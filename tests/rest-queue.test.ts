import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import * as careMap from '../src/store/careMap';
import { loadModule, tick } from './helpers/module';
import { virtualClock } from './helpers/virtualClock';

// Whole-app audit round 10: database requests from a large caseload. The real withRestTimeout, supabase-js,
// loadPractice and loadFamily run against a fetch double modelled on React Native's on Android (OkHttp runs at most 5
// calls per host; the rest wait in its queue after JS has called fetch). Time is scaled 1:100: a 200 ms timeout
// stands for 20 s, 2.5 ms per request for 250 ms. Those tests run on a virtual clock (tests/helpers/virtualClock.ts):
// the platform's answers, the client's request deadlines and the store's own timers all wait on it, so a loaded
// machine runs the same sequence as an idle one (on real timers a slow turn let a request pass its 200 ms deadline,
// and a family went unread).

const SCALE = 100;
const TIMEOUT = 20_000 / SCALE;
const LAT = 250 / SCALE;

const supa = loadModule('src/lib/supabase.ts', { '@react-native-async-storage/async-storage': {}, '@supabase/supabase-js': { createClient: () => null } }, { process: { env: {} } });

/** The real client queue, family reads and caseload read, with every timer on one virtual clock. */
function rig() {
  const clock = virtualClock();
  const timers = { setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout };
  const supa = loadModule('src/lib/supabase.ts', { '@react-native-async-storage/async-storage': {}, '@supabase/supabase-js': { createClient: () => null } }, { process: { env: {} }, ...timers });
  const syncModule = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/store/careMap': careMap }, timers);
  const proSync = loadModule('src/store/proSync.ts', { '@/store/careMap': careMap, '@/store/sync': syncModule }, timers);
  const client = (fetch: any) => createClient('https://x.supabase.co', 'k', { global: { fetch: supa.withRestTimeout(fetch, TIMEOUT) }, auth: { persistSession: false, autoRefreshToken: false } });
  /** Moves the clock on until `work` settles (at most `limit` virtual ms), then gives its result. */
  const finish = async <T,>(work: PromiseLike<T>, limit = 60_000): Promise<T> => {
    let done = false;
    const p = Promise.resolve(work);
    p.then(() => { done = true; }, () => { done = true; });
    for (let t = 0; !done && t < limit; t++) await clock.sleep(1);
    assert.ok(done, `still running after ${limit} virtual ms`);
    return p;
  };
  return { clock, supa, proSync, client, finish };
}
const membership = { orgId: 'o1', staffId: 's1', status: 'active' };
const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });

/** A platform fetch that sends at most `perHost` requests at once and queues the rest, like OkHttp's dispatcher. */
function platformFetch(clock: ReturnType<typeof virtualClock>, families: number, perHost = 5) {
  const stats = { sent: 0, maxRunning: 0 };
  let running = 0;
  const queue: (() => void)[] = [];
  const next = () => { while (running < perHost && queue.length) { running++; stats.maxRunning = Math.max(stats.maxRunning, running); queue.shift()!(); } };
  const fetch = (input: any, init: any) => new Promise<Response>((resolve, reject) => {
    stats.sent++;
    const run = () => clock.setTimeout(() => {
      running--;
      next();
      if (init?.signal?.aborted) return reject(abortError());
      const path = new URL(String(input)).pathname;
      let body: any = [];
      if (path.endsWith('/organizations')) body = { id: 'o1', name: 'P', kind: 'interventionist' };
      else if (path.endsWith('/family_links')) body = Array.from({ length: families }, (_, i) => ({ id: `l${i}`, family_id: `f${i}`, org_id: 'o1', status: 'active', scopes: {}, kind: 'ongoing', created_at: '2026-10-01T00:00:00Z' }));
      else if (path.endsWith('/rpc/pro_family')) body = [{ id: 'f', name: 'F', invite_code: 'x' }];
      else if (path.endsWith('/rpc/family_plan_status')) body = {};
      resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
    }, LAT);
    queue.push(run);
    next();
  });
  return { fetch, stats };
}

test('round 10 H: a 50-family caseload loads in full when the phone queues requests per host', async () => {
  const { clock, supa, proSync, client, finish } = rig();
  const platform = platformFetch(clock, 50);
  let unreadable: string[] = [];
  const practice: any = await finish(proSync.loadPractice(client(platform.fetch), membership, 'u1', { assistant: [] }, { prev: null, onUnreadable: (ids: string[]) => { unreadable = ids; } }));
  assert.equal(practice.cases.length, 50);
  assert.deepEqual(unreadable, []);
  assert.ok(platform.stats.maxRunning <= supa.REST_MAX_IN_FLIGHT, 'never more requests out than the client allows');
});

test('round 10 H: a save made during a caseload read lands promptly, ahead of the queued reads', async () => {
  // Measured in requests, not milliseconds (a loaded machine stretches every timer): what the client sends between
  // the save being made and the save going out. Ahead of the queue, that is no read at all; behind it, every read
  // still waiting.
  const { clock, supa, proSync, finish } = rig();
  const platform = platformFetch(clock, 15);
  const log: string[] = [];
  let made = 0;
  let sent = 0;
  const base = (input: any, init: any) => {
    sent++;
    log.push(`send ${init?.method ?? 'GET'} ${new URL(String(input)).pathname}`);
    return platform.fetch(input, init);
  };
  const wrapped = supa.withRestTimeout(base, TIMEOUT);
  const sb = createClient('https://x.supabase.co', 'k', { global: { fetch: (input: any, init: any) => { made++; return wrapped(input, init); } }, auth: { persistSession: false, autoRefreshToken: false } });
  const load = proSync.loadPractice(sb, membership, 'u1', { assistant: [] }, { prev: null });
  // Into the read: wait until reads are waiting in the client's queue, more than it sends at once.
  for (let i = 0; i < 2000 && made - sent <= supa.REST_MAX_IN_FLIGHT; i++) await clock.sleep(1);
  const waiting = made - sent;
  assert.ok(waiting > supa.REST_MAX_IN_FLIGHT, `reads waiting when the save is made: ${waiting}`);
  const from = log.length;
  const { error } = await finish(sb.from('care_messages').insert({ id: 'm1', family_id: 'f1', org_id: 'o1', text: 'hi' }));
  assert.equal(error, null);
  const after = log.slice(from);
  const saveAt = after.indexOf('send POST /rest/v1/care_messages');
  assert.ok(saveAt >= 0, 'the save was sent');
  assert.deepEqual(after.slice(0, saveAt), [], `the save went out before any waiting read (${waiting} waiting)`);
  const practice: any = await finish(load);
  assert.equal(practice.cases.length, 15);
});

test('round 10 L: a read that never answers fails once after the timeout, without the client retrying it', async () => {
  const calls: string[] = [];
  const hang = (input: any, init: any) => { calls.push(`${init?.method} ${new URL(String(input)).pathname}`); return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(abortError()))); };
  const { clock, client, finish } = rig();
  const sb = client(hang);
  const t0 = clock.now();
  const r = await finish(sb.from('org_staff').select('*'));
  assert.match(r.error?.message ?? '', /Network request failed/, 'still reads as a dropped connection');
  assert.equal(calls.length, 1, 'not retried');
  assert.ok(clock.now() - t0 < TIMEOUT * 2, `failed after ${clock.now() - t0} virtual ms`);
  assert.ok(clock.now() - t0 >= TIMEOUT, 'not before the timeout');
});

// ---------- the queue itself, with fake timers ----------

function queued(maxInFlight = 2) {
  const timers = new Map<number, () => void>();
  let id = 0;
  const mod = loadModule('src/lib/supabase.ts', { '@react-native-async-storage/async-storage': {}, '@supabase/supabase-js': { createClient: () => ({}) } }, {
    setTimeout: (cb: any) => { timers.set(++id, cb); return id; }, clearTimeout: (i: number) => timers.delete(i),
  });
  const sent: { url: string; method: string; init: any; answer: (r: any) => void }[] = [];
  const base = (input: any, init: any) => new Promise((resolve) => sent.push({ url: String(input), method: init?.method ?? 'GET', init, answer: resolve }));
  return { wrapped: mod.withRestTimeout(base, 20_000, maxInFlight), sent, timers };
}

test('round 10 H: requests over the limit wait unsent, and their timeout starts only when they go out', async () => {
  const q = queued(2);
  const replies = [1, 2, 3, 4].map((i) => q.wrapped(`https://x.supabase.co/rest/v1/t${i}`, { method: 'GET' }));
  assert.equal(q.sent.length, 2);
  assert.equal(q.timers.size, 2, 'no timer for a request still waiting');
  q.sent[0].answer('a');
  assert.equal(await replies[0], 'a');
  await tick();
  assert.equal(q.sent.length, 3);
  assert.equal(q.timers.size, 2);
});

test('round 10 H: a waiting save goes out before waiting reads', async () => {
  const q = queued(1);
  void q.wrapped('https://x.supabase.co/rest/v1/a', { method: 'GET' });
  void q.wrapped('https://x.supabase.co/rest/v1/b', { method: 'GET' });
  void q.wrapped('https://x.supabase.co/rest/v1/wins', { method: 'POST' });
  q.sent[0].answer('a');
  await tick(); await tick();
  assert.deepEqual(q.sent.map((s) => s.method), ['GET', 'POST']);
});

test('round 10 H: a request the caller cancels while waiting is never sent', async () => {
  const q = queued(1);
  void q.wrapped('https://x.supabase.co/rest/v1/a', { method: 'GET' });
  const outer = new AbortController();
  const waiting = q.wrapped('https://x.supabase.co/rest/v1/b', { method: 'GET', signal: outer.signal });
  outer.abort();
  await assert.rejects(waiting, (e: any) => e.name === 'AbortError');
  q.sent[0].answer('a');
  await tick(); await tick();
  assert.equal(q.sent.length, 1);
});

test('round 10 H: edge functions and auth are not held by the database queue', async () => {
  const q = queued(1);
  void q.wrapped('https://x.supabase.co/rest/v1/a', { method: 'GET' });
  void q.wrapped('https://x.supabase.co/functions/v1/coach', { method: 'POST' });
  void q.wrapped('https://x.supabase.co/auth/v1/token', { method: 'POST' });
  assert.equal(q.sent.length, 3);
});

test('round 11 L: a read-only rpc waits in the read lane, behind a save; any other rpc is a write', async () => {
  const q = queued(1);
  void q.wrapped('https://x.supabase.co/rest/v1/a', { method: 'GET' });
  void q.wrapped('https://x.supabase.co/rest/v1/rpc/pro_family', { method: 'POST' });
  void q.wrapped('https://x.supabase.co/rest/v1/rpc/family_plan_status?x=1', { method: 'POST' });
  void q.wrapped('https://x.supabase.co/rest/v1/wins', { method: 'POST' });
  void q.wrapped('https://x.supabase.co/rest/v1/rpc/approve_staff', { method: 'POST' });
  for (let i = 0; i < 5; i++) {
    q.sent[i].answer('ok');
    await tick(); await tick();
  }
  assert.deepEqual(q.sent.map((s) => new URL(s.url).pathname.replace('/rest/v1/', '')), ['a', 'wins', 'rpc/approve_staff', 'rpc/pro_family', 'rpc/family_plan_status']);
  assert.ok(supa.READ_ONLY_RPCS.has('alignment_map') && supa.READ_ONLY_RPCS.has('active_labs'));
});
