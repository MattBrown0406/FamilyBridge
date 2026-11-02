import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// crisis-close: every message of a long session is in its report; reports waiting from earlier runs are emailed
// before this run's summaries; summaries have a time limit and stop starting late in a run; a report's email carries
// an idempotency key and a failed "emailed" save is noticed.
type Row = Record<string, any>;

function harness(o: { messages?: number; sessions?: number; consent?: boolean; failMark?: boolean; emailMs?: number; failConfig?: boolean; email?: Row } = {}) {
  const sessions = Array.from({ length: o.sessions ?? 1 }, (_, i) => ({ id: `s${i}`, family_id: 'f1', link_id: 'l1', started_at: '2026-10-30T00:00:00Z', ends_at: '2026-10-31T00:00:00Z', reported_at: null }));
  // Several messages share a timestamp, so paging must break ties by id.
  const msgs = Array.from({ length: o.messages ?? 1 }, (_, i) => ({
    id: `c${String(i).padStart(5, '0')}`, family_id: 'f1', org_id: 'o1', at: new Date(Date.UTC(2026, 9, 30, 1) + Math.floor(i / 7) * 1000).toISOString(),
    text: `m${i}`, urgent: false, sender_member_id: 'm1',
  }));
  const tables: Record<string, Row[]> = {
    app_config: [], crisis_sessions: sessions, crisis_session_reports: [],
    family_links: [{ id: 'l1', org_id: 'o1' }], families: [{ id: 'f1', name: 'Fam' }],
    family_members: [{ id: 'm1', family_id: 'f1', name: 'Ann', relation: 'mom', user_id: 'u1' }],
    org_staff: [{ id: 'st1', org_id: 'o1', name: 'Pat' }], care_messages: msgs,
  };
  const events: string[] = [];
  let n = 0;
  const from = (t: string) => {
    let op = 'select', val: Row = {}, one = false, lim = 0;
    const f: ((r: Row) => boolean)[] = [];
    const orders: string[] = [];
    const q: any = {
      select: () => q,
      // Range filters on a column the row has (ISO times compare as strings).
      gte: (c: string, v: string) => (f.push((r) => !(c in r) || r[c] >= v), q),
      lte: (c: string, v: string) => (f.push((r) => !(c in r) || r[c] <= v), q),
      lt: (c: string, v: string) => (f.push((r) => !(c in r) || r[c] < v), q),
      order: (c: string) => (orders.push(c), q),
      limit: (k: number) => ((lim = k), q),
      // Only the keyset filter crisis-close uses: at.gt."X",and(at.eq."X",id.gt.Y)
      or: (s: string) => {
        const m = s.match(/^at\.gt\."([^"]+)",and\(at\.eq\."([^"]+)",id\.gt\.([^)]+)\)$/);
        assert.ok(m, `unexpected or(): ${s}`);
        const [, at, , id] = m!;
        f.push((r) => r.at > at || (r.at === at && r.id > id));
        return q;
      },
      eq: (c: string, v: any) => (f.push((r) => r[c] === v), q),
      is: (c: string, v: any) => (f.push((r) => (r[c] ?? null) === v), q),
      in: (c: string, vs: any[]) => (f.push((r) => vs.includes(r[c])), q),
      insert: (v: Row) => ((op = 'insert'), (val = v), q), update: (v: Row) => ((op = 'update'), (val = v), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      then: (res: any) => {
        const rows = (tables[t] ??= []);
        if (t === 'app_config' && o.failConfig) return res({ data: null, error: { message: 'timeout' } });
        if (op === 'insert') { rows.push({ id: `r${++n}`, emailed_at: null, created_at: `2026-10-31T00:00:0${n}Z`, ...val }); return res({ data: null, error: null }); }
        if (op === 'update' && t === 'crisis_session_reports' && o.failMark && 'emailed_at' in val) return res({ data: null, error: { message: 'connection lost' } });
        let m = rows.filter((r) => f.every((fn) => fn(r)));
        if (op === 'update') { m.forEach((r) => Object.assign(r, val)); return res({ data: m, error: null }); }
        if (orders.length) m = [...m].sort((a, b) => { for (const c of orders) if (a[c] !== b[c]) return a[c] < b[c] ? -1 : 1; return 0; });
        // Like PostgREST: never more than 1000 rows in one read.
        m = m.slice(0, Math.min(lim || 1000, 1000));
        return res({ data: one ? m[0] ?? null : m, error: null });
      },
    };
    return q;
  };
  const db = { from, auth: { admin: { getUserById: async () => ({ data: { user: { user_metadata: o.consent ? { ai_consent_at: 'x' } : {} } }, error: null }) } } };
  let handler: any;
  const sent: any[][] = [];
  const clients: Row[] = [];
  let offset = 0;
  class FakeDate extends Date { static now() { return Date.now() + offset; } }
  class Anthropic {
    static TextBlock = class {};
    constructor(opts: Row) { clients.push(opts); }
    messages = { create: async () => { events.push('summary'); offset += 330_000; return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Summary.' }] }; } };
  }
  loadModule('supabase/functions/crisis-close/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { __esModule: true, default: Anthropic },
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/email.ts': { esc: (s: string) => s, sendEmail: async (...a: any[]) => (events.push('email'), sent.push(a), (offset += o.emailMs ?? 0), o.email ?? { ok: true }) },
  }, { Deno: { env: { get: (k: string) => (k === 'INTERNAL_HOOK_SECRET' ? 's' : 'x') }, serve: (h: any) => { handler = h; } }, Date: FakeDate });
  const run = async () => {
    const e = console.error;
    console.error = () => {};
    try {
      const r = await handler(new Request('https://x', { method: 'POST', headers: { 'x-internal-secret': 's' } }));
      return (await r.json()).results as string[];
    } finally {
      console.error = e;
    }
  };
  return { tables, sent, run, events, clients };
}

test('crisis-close: a session with more than 1000 messages has all of them in its report, in order', async () => {
  const h = harness({ messages: 2500 });
  await h.run();
  const rep = h.tables.crisis_session_reports[0];
  assert.equal(rep.message_count, 2500);
  assert.deepEqual(rep.transcript.map((t: Row) => t.text), Array.from({ length: 2500 }, (_, i) => `m${i}`));
});

test('crisis-close: waiting reports are emailed before summaries; summaries are time-limited and stop late in a run', async () => {
  const h = harness({ sessions: 2, consent: true });
  h.tables.crisis_session_reports.push({ id: 'old', session_id: 'x', family_id: 'f1', started_at: '2026-10-29T00:00:00Z', ended_at: '2026-10-30T00:00:00Z', message_count: 0, summary: 's', transcript: [], emailed_at: null, created_at: '2026-10-30T00:00:00Z', families: { name: 'Fam' } });
  const results = await h.run();
  assert.equal(h.events[0], 'email', 'the waiting report goes out first');
  assert.deepEqual([h.clients[0]?.timeout, h.clients[0]?.maxRetries], [120_000, 0]);
  assert.equal(h.events.filter((e) => e === 'summary').length, 1, 'no second summary started after the time budget');
  assert.ok(results.some((r) => /left for the next run/.test(r)), results.join('; '));
  assert.equal(h.tables.crisis_sessions.find((s) => s.id === 's1')?.reported_at, null);
  // The new report is emailed in the same run.
  assert.equal(h.sent.length, 2);
});

test('crisis-close: a report email carries an idempotency key, and a failed save of the send is reported', async () => {
  const h = harness({ failMark: true });
  const results = await h.run();
  const rep = h.tables.crisis_session_reports[0];
  assert.equal(h.sent[0][4]?.idempotencyKey, `crisis-report-${rep.id}`);
  assert.ok(results.some((r) => /sent, not marked/.test(r)), results.join('; '));
});

const OLD_REPORT = { id: 'old', session_id: 'x', family_id: 'f1', started_at: '2026-10-29T00:00:00Z', ended_at: '2026-10-30T00:00:00Z', message_count: 0, summary: 's', transcript: [], emailed_at: null, created_at: '2026-10-30T00:00:00Z', families: { name: 'Fam' } };

test('crisis-close: a summary started late gets only the time left before the safe end, and no retry', async () => {
  const h = harness({ sessions: 1, consent: true, emailMs: 280_000 }); // the waiting report's email takes 280 s
  h.tables.crisis_session_reports.push({ ...OLD_REPORT });
  await h.run();
  assert.equal(h.events.filter((e) => e === 'summary').length, 1);
  assert.ok(h.clients[0].timeout <= 70_000, `timeout ${h.clients[0].timeout}`);
  assert.equal(h.clients[0].maxRetries, 0);
});

test('crisis-close: no summary starts with too little time left, and the second email pass still runs', async () => {
  const h = harness({ sessions: 1, consent: true, emailMs: 330_000 });
  h.tables.crisis_session_reports.push({ ...OLD_REPORT });
  const results = await h.run();
  assert.equal(h.events.filter((e) => e === 'summary').length, 0);
  assert.ok(results.some((r) => /left for the next run/.test(r)), results.join('; '));
  assert.equal(h.events.filter((e) => e === 'email').length, 1, 'the waiting report was emailed once, not again');
});

test('crisis-close: a failed read of the report address emails nothing; reports stay unsent for the next run', async () => {
  const h = harness({ failConfig: true });
  h.tables.crisis_session_reports.push({ ...OLD_REPORT });
  const results = await h.run();
  assert.equal(h.sent.length, 0, 'nothing goes to the default address');
  assert.ok(h.tables.crisis_session_reports.every((r) => r.emailed_at == null), 'every report stays unsent');
  assert.equal(h.tables.crisis_session_reports.length, 2, "this run's new report is still saved");
  assert.ok(results.some((r) => /email skipped/.test(r)), results.join('; '));
});

test('crisis-close: with no address configured, reports still go to the default one', async () => {
  const h = harness({});
  await h.run();
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0][0], 'matt@freedominterventions.com');
});

const waiting = (n: number) => Array.from({ length: n }, (_, i) => ({ ...OLD_REPORT, id: `old${i}`, created_at: `2026-10-30T00:00:0${i}Z` }));

test('crisis-close: a report email that timed out stops that pass; the second pass doesn\'t resend what the first tried', async () => {
  const h = harness({ sessions: 0, email: { ok: false, error: 'send failed: Signal timed out.', timedOut: true } });
  h.tables.crisis_session_reports.push(...waiting(3));
  const results = await h.run();
  const ids = h.sent.map((a) => a[4]?.idempotencyKey);
  assert.deepEqual(ids, ['crisis-report-old0', 'crisis-report-old1'], 'one try per pass, never the same report twice');
  assert.ok(results.some((r) => /timed out, the rest go out on the next run/.test(r)), results.join('; '));
});

test('crisis-close: a report whose send failed in the first pass isn\'t sent again in the second', async () => {
  const h = harness({ sessions: 0, email: { ok: false, error: '422 bad address' } });
  h.tables.crisis_session_reports.push(...waiting(2));
  await h.run();
  assert.equal(h.sent.length, 2, 'each tried once this run');
});

test('crisis-close: no report email starts late in a run (the rest wait for the next run)', async () => {
  const h = harness({ sessions: 0, emailMs: 200_000 });
  h.tables.crisis_session_reports.push(...waiting(3));
  const results = await h.run();
  assert.equal(h.sent.length, 2, 'the third would start 400 s in');
  assert.ok(results.some((r) => /out of time/.test(r)), results.join('; '));
  assert.equal(h.tables.crisis_session_reports.filter((r) => r.emailed_at == null).length, 1);
});

// Round 61: a session's transcript ends at its ends_at. A message there is sent while the link is live (expires_at, set
// with ends_at, > now()) and timed by the server (at := now()), so any later one belongs to what came next: here, the
// next SOS session, started on the same link a minute after this one ended.
test("crisis-close: a session's transcript stops at its end, without the next session's first messages", async () => {
  const h = harness({ messages: 0 });
  const end = '2026-10-31T00:00:00Z';
  const next = { id: 's9', family_id: 'f1', link_id: 'l1', started_at: '2026-10-31T00:01:00.000Z', ends_at: '2026-11-01T00:01:00.000Z', reported_at: null };
  h.tables.crisis_sessions.push(next);
  h.tables.care_messages.push(
    { id: 'c1', family_id: 'f1', org_id: 'o1', at: '2026-10-30T23:59:59.000Z', text: 'last of this session', urgent: false, sender_member_id: 'm1' },
    { id: 'c2', family_id: 'f1', org_id: 'o1', at: '2026-10-31T00:02:00.000Z', text: 'first of the next session', urgent: true, sender_member_id: 'm1' },
  );
  await h.run();
  const report = (id: string) => h.tables.crisis_session_reports.find((r) => r.session_id === id) as Row;
  assert.equal(h.tables.crisis_sessions[0].ends_at, end);
  assert.deepEqual(report('s0').transcript.map((t: Row) => t.text), ['last of this session']);
  assert.equal(report('s0').message_count, 1);
  assert.deepEqual(report('s9').transcript.map((t: Row) => t.text), ['first of the next session']);
});
