import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import * as careMap from '../src/store/careMap';
import { loadModule } from './helpers/module';
import { virtualClock } from './helpers/virtualClock';

// Year-end audit: supabase-js answers a failed request with { error }, so a Promise.all over a family's 38 reads waited
// for all of them before noticing the first failure: about 206 s on a dead connection, holding the write queue when it
// was a failed save's read back. The first required read that fails now fails the read and cancels the rest.

const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/store/careMap': careMap });
const supa = loadModule('src/lib/supabase.ts', { '@react-native-async-storage/async-storage': {}, '@supabase/supabase-js': { createClient: () => null } }, { process: { env: {} } });
const local = { coach: [], chatBlockedCount: 0 };
const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
const network = { message: 'Network request failed' };

/** Every read stays unanswered, except those `answer` returns something for; records the signals it was given. */
function pendingClient(answer: (table: string) => any = () => undefined) {
  const signals: AbortSignal[] = [];
  const read = (table: string) => {
    const known = answer(table);
    const chain: any = {
      select: () => chain, eq: () => chain, order: () => chain, limit: () => chain, in: () => chain, single: () => chain,
      abortSignal: (s: AbortSignal) => { signals.push(s); return chain; },
      then: (a: any, b: any) => (known !== undefined ? Promise.resolve(known) : new Promise(() => {})).then(a, b),
    };
    return chain;
  };
  return { signals, sb: { from: read, rpc: (fn: string) => read(`rpc:${fn}`) } };
}

test('year-end: the first failed read fails the family read at once and cancels the others', async () => {
  const c = pendingClient((t) => (t === 'goals' ? { data: null, error: network } : undefined));
  await assert.rejects(sync.loadFamily(c.sb, 'f', 'u', local, { care: false }), (e: any) => e.message === network.message);
  assert.ok(c.signals.length > 20, `reads carry the signal (${c.signals.length})`);
  assert.ok(c.signals.every((s) => s.aborted), 'every read still out is cancelled');
});

test('year-end: the care part stops with the rest, but its own failure is not fatal', async () => {
  const c = pendingClient((t) => (t === 'lab_kits' ? { data: null, error: network } : undefined));
  await assert.rejects(sync.loadFamily(c.sb, 'f', 'u', local), (e: any) => e.message === network.message);
  assert.ok(c.signals.every((s) => s.aborted));
  // The care part alone failing still answers, with the copy kept (load-family-partial and family-care-rollback cover the rest).
  let told = 0;
  const empty = { data: [], error: null };
  const ok = pendingClient((t) => (t === 'family_links' ? { data: null, error: network } : t === 'families' ? { data: { id: 'f', name: 'F', invite_code: 'X' }, error: null } : t === 'rpc:family_plan_status' ? { data: {}, error: null } : t === 'rpc:server_now' ? { data: null, error: null } : empty));
  const s = await sync.loadFamily(ok.sb, 'f', 'u', local, { prevCare: { links: [] }, onCareUnreadable: () => { told++; } });
  assert.deepEqual(s.care, { links: [] });
  assert.equal(told, 1);
  assert.ok(ok.signals.every((x) => !x.aborted), 'nothing was cancelled');
});

test('year-end: a server without a table or function does not stop the read; a refused family does, with its own error', async () => {
  const c = pendingClient((t) => (t === 'family_insights' ? { data: null, error: { code: '42P01', message: 'no table' } } : undefined));
  const clock = virtualClock();
  const timedSync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/store/careMap': careMap }, { setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
  const deadline = assert.rejects(timedSync.loadFamily(c.sb, 'f', 'u', local, { care: false, deadlineMs: 30 }), /Network request failed/);
  await clock.sleep(29);
  assert.ok(c.signals.every((s) => !s.aborted), 'still reading');
  await clock.sleep(1);
  await deadline;
  const refused = pendingClient((t) => (t === 'rpc:pro_family' ? { data: null, error: null } : undefined));
  await assert.rejects(sync.loadFamily(refused.sb, 'f', 'u', local, { care: false, asPro: true }), (e: unknown) => sync.isFamilyUnavailable(e));
  assert.ok(refused.signals.every((s) => s.aborted));
});

test('year-end: a read with a deadline gives up like a dropped connection when nothing fails but nothing finishes', async () => {
  const c = pendingClient();
  await assert.rejects(sync.loadFamily(c.sb, 'f', 'u', local, { deadlineMs: 20 }), (e: any) => /^Network request failed/.test(e.message));
  assert.ok(c.signals.every((s) => s.aborted));
});

test('year-end: on the real client a dead connection fails the read after one timeout, and the queued requests are never sent', async () => {
  const TIMEOUT = 60;
  // The client's deadlines run on a virtual clock (tests/helpers/virtualClock.ts): on real timers a loaded machine
  // stretched one timeout's worth past the bound below.
  const clock = virtualClock();
  const timers = { setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout };
  const timedSupa = loadModule('src/lib/supabase.ts', { '@react-native-async-storage/async-storage': {}, '@supabase/supabase-js': { createClient: () => null } }, { process: { env: {} }, ...timers });
  const timedSync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/store/careMap': careMap }, timers);
  let sent = 0;
  const hang = (_input: any, init: any) => { sent++; return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(abortError()))); };
  const sb = createClient('https://x.supabase.co', 'k', { global: { fetch: timedSupa.withRestTimeout(hang, TIMEOUT) }, auth: { persistSession: false, autoRefreshToken: false } });
  let failure: unknown;
  let done = false;
  timedSync.loadFamily(sb, 'f', 'u', local).then(() => { done = true; }, (e: unknown) => { failure = e; done = true; });
  for (let t = 0; !done && t < TIMEOUT * 20; t++) await clock.sleep(1);
  assert.ok(done, 'the read ended');
  assert.match(String((failure as any)?.message), /Network request failed/);
  assert.ok(clock.now() < TIMEOUT * 4, `failed in ${clock.now()} ms, one timeout's worth`);
  await clock.sleep(TIMEOUT * 2);
  assert.ok(sent <= supa.REST_MAX_IN_FLIGHT * 2, `requests sent: ${sent} of about 45`);
});
