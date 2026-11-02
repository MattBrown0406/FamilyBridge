import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// A crisis session whose link was deleted (link_id null) is reported with no practice messages instead of failing a
// read for id = null on every run; and a session whose records can't be read for a day is saved with a report that
// says so, so 20 such sessions can't hold every run's places and block all crisis reports.
type Row = Record<string, any>;
// Like PostgREST: eq.<value> on a uuid column with the JS value null is sent as "eq.null" and fails 22P02.
const UUID_COLS = new Set(['id', 'family_id', 'org_id', 'link_id']);
function harness(nullLinks: number, good: number, o: { failMembers?: boolean; endedHoursAgo?: number } = {}) {
  const endedAt = (i: number) => (o.endedHoursAgo != null ? new Date(Date.now() - o.endedHoursAgo * 3600e3 + i * 1000).toISOString() : `2026-10-30T00:00:${String(i).padStart(2, '0')}Z`);
  const sessions = [
    ...Array.from({ length: nullLinks }, (_, i) => ({ id: `n${i}`, family_id: 'f1', link_id: null, started_at: '2026-10-29T00:00:00Z', ends_at: endedAt(i), reported_at: null })),
    ...Array.from({ length: good }, (_, i) => ({ id: `g${i}`, family_id: 'f1', link_id: 'l1', started_at: '2026-10-30T00:00:00Z', ends_at: o.endedHoursAgo != null ? endedAt(i) : '2026-10-31T00:00:00Z', reported_at: null })),
  ];
  const tables: Record<string, Row[]> = { app_config: [], crisis_sessions: sessions, crisis_session_reports: [], family_links: [{ id: 'l1', org_id: 'o1' }], families: [{ id: 'f1', name: 'Fam' }], family_members: [], org_staff: [], care_messages: [] };
  const from = (t: string) => {
    let op = 'select', val: Row = {}, one = false, lim = 0, bad = false;
    const f: ((r: Row) => boolean)[] = []; const orders: string[] = [];
    const q: any = {
      select: () => q, gte: () => q, lte: () => q, lt: () => q, or: () => q,
      order: (c: string) => (orders.push(c), q), limit: (k: number) => ((lim = k), q),
      eq: (c: string, v: any) => { if (v === null && UUID_COLS.has(c)) bad = true; f.push((r) => r[c] === v); return q; },
      is: (c: string, v: any) => (f.push((r) => (r[c] ?? null) === v), q),
      in: (c: string, vs: any[]) => (f.push((r) => vs.includes(r[c])), q),
      insert: (v: Row) => ((op = 'insert'), (val = v), q), update: (v: Row) => ((op = 'update'), (val = v), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      then: (res: any) => {
        if (o.failMembers && t === 'family_members') return res({ data: null, error: { message: 'timeout' } });
        if (bad) return res({ data: null, error: { code: '22P02', message: 'invalid input syntax for type uuid: "null"' } });
        const rows = (tables[t] ??= []);
        if (op === 'insert') { rows.push({ id: `r${rows.length}`, emailed_at: null, ...val }); return res({ data: null, error: null }); }
        let m = rows.filter((r) => f.every((fn) => fn(r)));
        if (op === 'update') { m.forEach((r) => Object.assign(r, val)); return res({ data: m, error: null }); }
        if (orders.length) m = [...m].sort((a, b) => { for (const c of orders) if (a[c] !== b[c]) return a[c] < b[c] ? -1 : 1; return 0; });
        m = m.slice(0, lim || 1000);
        return res({ data: one ? m[0] ?? null : m, error: null });
      },
    };
    return q;
  };
  const db = { from, auth: { admin: { getUserById: async () => ({ data: null, error: null }) } } };
  let handler: any;
  const emails: { html: string; text: string }[] = [];
  class Anthropic { static TextBlock = class {}; messages = { create: async () => ({ stop_reason: 'end_turn', content: [] }) }; }
  loadModule('supabase/functions/crisis-close/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { __esModule: true, default: Anthropic },
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/email.ts': { esc: (s: string) => s, sendEmail: async (_to: string, _subject: string, html: string, text: string) => (emails.push({ html, text }), { ok: true }) },
  }, { Deno: { env: { get: (k: string) => (k === 'INTERNAL_HOOK_SECRET' ? 's' : 'x') }, serve: (h: any) => { handler = h; } } });
  const run = async () => { const e = console.error; console.error = () => {}; try { return (await (await handler(new Request('https://x', { method: 'POST', headers: { 'x-internal-secret': 's' } }))).json()).results as string[]; } finally { console.error = e; } };
  return { tables, run, emails };
}
test('crisis-close: sessions whose link was deleted are reported, and never block the sessions after them', async () => {
  const h = harness(20, 3);
  await h.run();
  await h.run();
  assert.ok(h.tables.crisis_sessions.every((s) => s.reported_at), 'every session is marked reported');
  const reports = h.tables.crisis_session_reports;
  assert.equal(reports.length, 23);
  assert.ok(reports.filter((r) => r.session_id.startsWith('n')).every((r) => r.org_id === null && r.message_count === 0));
  // Not "No messages were exchanged": the practice and its messages were deleted.
  assert.ok(reports.filter((r) => r.session_id.startsWith('n')).every((r) => r.summary === 'Report not built: the practice for this session was deleted, and its messages with it.'));
  assert.ok(reports.filter((r) => r.session_id.startsWith('g')).every((r) => /No messages were exchanged/.test(r.summary)), 'a session with its practice and no messages still says so');
  assert.ok(reports.filter((r) => r.session_id.startsWith('g')).every((r) => r.org_id === 'o1'));
});

test('crisis-close: records that still can\'t be read a day after the session are saved with a report saying so', async () => {
  const recent = harness(0, 1, { failMembers: true, endedHoursAgo: 2 });
  const r1 = await recent.run();
  assert.ok(r1.some((x) => /read failed, will retry/.test(x)));
  assert.equal(recent.tables.crisis_session_reports.length, 0, 'retried while the session is recent');
  assert.equal(recent.tables.crisis_sessions[0].reported_at, null);

  const old = harness(0, 1, { failMembers: true, endedHoursAgo: 25 });
  await old.run();
  assert.equal(old.tables.crisis_session_reports.length, 1);
  assert.match(old.tables.crisis_session_reports[0].summary, /could not be read/);
  assert.ok(old.tables.crisis_sessions[0].reported_at, 'its place is freed');
});

test('crisis-close: the email for a session whose practice was deleted says so, not "No messages."', async () => {
  const h = harness(1, 0);
  await h.run();
  assert.equal(h.emails.length, 1);
  for (const body of [h.emails[0].html, h.emails[0].text]) {
    assert.match(body, /the practice for this session was deleted, and its messages with it/);
    assert.doesNotMatch(body, /No messages/);
  }
});
