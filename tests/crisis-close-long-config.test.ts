// crisis-close: a long SOS transcript is shortened for the summary from the middle (the end is kept, and the prompt,
// the stored summary and the email say it was shortened); and a crisis_report_email that isn't an address or a list
// of addresses is never silently replaced by the default address.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;

function harness(o: { messages?: Row[]; config?: Row[] } = {}) {
  const tables: Record<string, Row[]> = {
    app_config: o.config ?? [],
    crisis_sessions: [{ id: 's1', family_id: 'f1', link_id: 'l1', started_at: '2026-10-30T00:00:00Z', ends_at: '2026-10-31T00:00:00Z', reported_at: null }],
    crisis_session_reports: [],
    family_links: [{ id: 'l1', org_id: 'o1' }],
    families: [{ id: 'f1', name: 'Fam' }],
    family_members: [{ id: 'm1', family_id: 'f1', name: 'Ann', relation: 'mom', user_id: 'u1' }],
    org_staff: [{ id: 'st1', org_id: 'o1', name: 'Pat' }],
    care_messages: o.messages ?? [{ id: 'c1', family_id: 'f1', org_id: 'o1', at: '2026-10-30T01:00:00Z', text: 'hello', urgent: false, sender_member_id: 'm1' }],
  };
  const from = (t: string) => {
    let op = 'select', val: Row = {}, one = false;
    const f: ((r: Row) => boolean)[] = [];
    const q: any = {
      select: () => q, order: () => q, limit: () => q, gte: () => q, lte: () => q, lt: () => q, or: () => q,
      eq: (c: string, v: any) => (f.push((r) => r[c] === v), q),
      is: (c: string, v: any) => (f.push((r) => (r[c] ?? null) === v), q),
      in: (c: string, vs: any[]) => (f.push((r) => vs.includes(r[c])), q),
      insert: (v: Row) => ((op = 'insert'), (val = v), q), update: (v: Row) => ((op = 'update'), (val = v), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      then: (res: any) => {
        const rows = (tables[t] ??= []);
        if (op === 'insert') { rows.push({ id: 'r1', emailed_at: null, created_at: 'now', ...val }); return res({ data: null, error: null }); }
        const m = rows.filter((r) => f.every((fn) => fn(r)));
        if (op === 'update') { m.forEach((r) => Object.assign(r, val)); return res({ data: m, error: null }); }
        return res({ data: one ? m[0] ?? null : m, error: null });
      },
    };
    return q;
  };
  const db = { from, auth: { admin: { getUserById: async () => ({ data: { user: { user_metadata: { ai_consent_at: 'x' } } }, error: null }) } } };
  const asked: Row[] = [];
  const sent: any[] = [];
  let handler: any;
  loadModule('supabase/functions/crisis-close/index.ts', {
    'npm:@anthropic-ai/sdk': { __esModule: true, default: class { messages = { create: async (p: Row) => (asked.push(p), { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Summary.' }] }) }; } },
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/email.ts': { esc: (s: string) => s, sendEmail: async (...a: any[]) => (sent.push(a), { ok: true }) },
  }, { Deno: { env: { get: (k: string) => (k === 'INTERNAL_HOOK_SECRET' ? 's' : 'k') }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const run = async () => (await (await handler(new Request('https://x', { method: 'POST', headers: { 'x-internal-secret': 's' } }))).json()).results as string[];
  return { tables, sent, run, asked };
}

const long = () => Array.from({ length: 400 }, (_, i) => ({
  id: `c${String(i).padStart(4, '0')}`, family_id: 'f1', org_id: 'o1', at: new Date(Date.parse('2026-10-30T01:00:00Z') + i * 60e3).toISOString(),
  text: i === 0 ? 'FIRST-MESSAGE' : i === 399 ? 'LAST-MESSAGE: he said he has pills and wants it to stop' : `message ${i} ${'x'.repeat(1000)}`,
  urgent: false, sender_member_id: 'm1',
}));

test('crisis-close: a long transcript keeps its beginning and its end for the summary, and says it was shortened', async () => {
  const h = harness({ messages: long() });
  await h.run();
  const prompt = h.asked[0].messages[0].content as string;
  assert.match(prompt, /FIRST-MESSAGE/);
  assert.match(prompt, /LAST-MESSAGE: he said he has pills/, 'the end of the session reaches the summary');
  const omitted = Number(/\[(\d+) messages omitted\]/.exec(prompt)?.[1]);
  assert.ok(omitted > 0 && omitted < 400, String(omitted));
  assert.match(prompt, new RegExp(`${omitted} of its 400 messages, from the middle, are left out`));
  assert.ok(prompt.length < 160_000, String(prompt.length));
  const rep = h.tables.crisis_session_reports[0];
  assert.match(rep.summary, new RegExp(`^Note: made from a shortened transcript \\(${omitted} of 400 messages`));
  assert.match(rep.summary, /Summary\.$/);
  assert.equal(rep.transcript.length, 400, 'the stored transcript is whole');
  assert.match(h.sent[0][3], /shortened transcript/, 'the email says so');
});

test('crisis-close: a transcript that fits is sent whole, with no shortened note', async () => {
  const h = harness();
  await h.run();
  const prompt = h.asked[0].messages[0].content as string;
  assert.doesNotMatch(prompt, /messages omitted|left out/);
  assert.equal(h.tables.crisis_session_reports[0].summary, 'Summary.');
});

test('crisis-close: a crisis_report_email that is not an address or a list of addresses sends nothing, never to the default', async () => {
  for (const value of [5, {}, null, [], [''], ['a@x.org', 2], '', true]) {
    const h = harness({ config: [{ key: 'crisis_report_email', value }] });
    const results = await h.run();
    assert.equal(h.sent.length, 0, JSON.stringify(value));
    assert.ok(results.includes('email skipped: report address unavailable'), JSON.stringify(value));
    // The report is still made and saved, unsent, for a later run.
    assert.equal(h.tables.crisis_session_reports.length, 1);
    assert.equal(h.tables.crisis_session_reports[0].emailed_at, null);
  }
});

test('crisis-close: crisis_report_email as an address or a list of addresses; a missing row uses the default', async () => {
  const one = harness({ config: [{ key: 'crisis_report_email', value: 'team@practice.org' }] });
  await one.run();
  assert.equal(one.sent[0][0], 'team@practice.org');
  assert.equal(one.tables.crisis_session_reports[0].emailed_to, 'team@practice.org');
  const many = harness({ config: [{ key: 'crisis_report_email', value: ['a@practice.org', ' b@practice.org '] }] });
  await many.run();
  assert.deepEqual(many.sent[0][0], ['a@practice.org', 'b@practice.org']);
  assert.equal(many.tables.crisis_session_reports[0].emailed_to, 'a@practice.org, b@practice.org');
  const none = harness();
  await none.run();
  assert.equal(none.sent[0][0], 'matt@freedominterventions.com');
});
