import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RealtimeClient } from '@supabase/realtime-js';
import * as careMap from '../src/store/careMap';
import { loadModule } from './helpers/module';

// The real subscribeFamily on the real realtime-js client, against a fake socket that answers the way Supabase Realtime
// does: the join replies ok with an id per binding, then the channel's postgres_changes bindings are set up in ONE
// transaction. A binding whose table isn't there fails them all (final, never retried), reported only as a "system"
// message; the channel still shows SUBSCRIBED. Changes are delivered only for ids that were set up.

const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-11-01' }, '@/store/careMap': careMap });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
// realtime-js leaves long timers behind after disconnect (a 10 s fallback in its socket adapter): don't let them hold
// the test process open. Short timers (this file's waits, the fake socket) keep it alive as usual.
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = ((fn: any, ms?: number, ...args: any[]) => {
  const t = realSetTimeout(fn, ms, ...args);
  if ((ms ?? 0) >= 1000) (t as any).unref?.();
  return t;
}) as typeof setTimeout;

function fakeServer(published: Set<string>) {
  let sock: any;
  // Per topic: each binding's table by id, and the ids that were set up.
  const topics = new Map<string, { tables: Map<number, string>; live: Set<number> }>();
  // Topics whose bindings the server has finished setting up (its "system" answer is sent).
  const setUp = new Set<string>();
  let nextId = 1000;
  class FakeWS {
    static OPEN = 1;
    readyState = 0;
    binaryType = 'arraybuffer';
    onopen: any; onmessage: any; onclose: any; onerror: any;
    constructor() { sock = this; setTimeout(() => { this.readyState = 1; this.onopen?.({}); }, 0); }
    send(raw: string) {
      const { join_ref: joinRef, ref, topic, event, payload } = JSON.parse(raw);
      const reply = (ev: string, p: any, r: any = null) => this.onmessage?.({ data: JSON.stringify({ join_ref: joinRef, ref: r, topic, event: ev, payload: p }) });
      if (event === 'phx_join') {
        const pcs = (payload.config.postgres_changes ?? []).map((p: any) => ({ ...p, id: nextId++ }));
        const t = { tables: new Map<number, string>(pcs.map((p: any) => [p.id, p.table])), live: new Set<number>() };
        topics.set(topic, t);
        reply('phx_reply', { status: 'ok', response: { postgres_changes: pcs } }, ref);
        if (!pcs.length) return void setUp.add(topic);
        setTimeout(() => {
          const ok = pcs.every((p: any) => published.has(p.table));
          if (ok) pcs.forEach((p: any) => t.live.add(p.id));
          reply('system', { extension: 'postgres_changes', status: ok ? 'ok' : 'error', message: ok ? 'Subscribed to PostgreSQL' : 'Unable to subscribe to changes with given parameters' });
          setUp.add(topic);
        }, 5);
      } else if (event === 'heartbeat' || event === 'phx_leave') reply('phx_reply', { status: 'ok', response: {} }, ref);
    }
    close(code = 1000, reason = '') { this.readyState = 3; setTimeout(() => this.onclose?.({ code, reason, wasClean: true }), 0); }
  }
  /** A committed insert into `table`: sent on every topic with a live binding for it. */
  const change = (table: string) => {
    for (const [topic, t] of topics) {
      const ids = [...t.live].filter((id) => t.tables.get(id) === table);
      if (!ids.length) continue;
      sock.onmessage?.({ data: JSON.stringify({ join_ref: null, ref: null, topic, event: 'postgres_changes', payload: { ids, data: { schema: 'public', table, type: 'INSERT', commit_timestamp: '', columns: [], record: { id: 'x' } } } }) });
    }
  };
  return { FakeWS, change, topics, setUp };
}

async function run(published: Set<string>) {
  const srv = fakeServer(published);
  const client = new RealtimeClient('ws://fake/realtime/v1', { transport: srv.FakeWS as any, params: { apikey: 'k' }, vsn: '1.0.0', heartbeatIntervalMs: 100, timeout: 200 } as any); // short: their last timers outlive disconnect
  const statuses: string[] = [];
  const changes: string[] = [];
  let table = '';
  sync.subscribeFamily({ channel: (n: string) => client.channel(n) } as any, 'fam', () => changes.push(table), (s: string) => statuses.push(s));
  // Changes are sent once both channels are joined and the server has set up their bindings (a fixed wait here
  // was too short on a loaded machine, and the first change went out before anything was listening).
  for (let i = 0; i < 5000 && !(srv.topics.size === 2 && srv.setUp.size === 2 && statuses.length); i++) await wait(1);
  for (table of ['chat_messages', 'dose_logs', 'family_change_events']) { srv.change(table); await wait(5); }
  const seen = { statuses: [...statuses], changes, topics: [...srv.topics.keys()] };
  for (const ch of [...client.getChannels()]) await client.removeChannel(ch);
  await client.disconnect();
  return seen;
}

test('round 21: with family_change_events on the server, table changes and delete cues both arrive', async () => {
  const r = await run(new Set([...sync.SYNCED_TABLES, 'family_change_events']));
  assert.deepEqual(r.topics, ['realtime:family:fam', 'realtime:family-events:fam']);
  assert.deepEqual(r.statuses, ['SUBSCRIBED']);
  assert.deepEqual(r.changes, ['chat_messages', 'dose_logs', 'family_change_events']);
});

test('round 21: a server without family_change_events yet still sends every table\'s changes (only delete cues are lost)', async () => {
  const r = await run(new Set(sync.SYNCED_TABLES));
  assert.deepEqual(r.statuses, ['SUBSCRIBED']);
  assert.deepEqual(r.changes, ['chat_messages', 'dose_logs']);
});
