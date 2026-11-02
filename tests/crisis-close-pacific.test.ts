// crisis-close gives the summary AI the same US Pacific times the email shows (not raw UTC), and says so.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;

async function run(session: Row, messages: Row[]) {
  const tables: Record<string, Row[]> = {
    app_config: [],
    crisis_sessions: [{ id: 's1', family_id: 'f1', link_id: 'l1', reported_at: null, ...session }],
    crisis_session_reports: [], family_links: [{ id: 'l1', org_id: 'o1' }], families: [{ id: 'f1', name: 'Fam' }],
    family_members: [{ id: 'm1', family_id: 'f1', name: 'Ann', relation: 'mom', user_id: 'u1' }], org_staff: [],
    care_messages: messages.map((m, i) => ({ id: `c${i + 1}`, family_id: 'f1', org_id: 'o1', urgent: false, sender_member_id: 'm1', ...m })),
  };
  const from = (t: string) => {
    let op = 'select', val: Row = {}, one = false;
    const f: ((r: Row) => boolean)[] = [];
    const q: any = {
      select: () => q, order: () => q, limit: () => q, gte: () => q, lt: () => q, or: () => q,
      eq: (c: string, v: any) => (f.push((r) => r[c] === v), q), is: (c: string, v: any) => (f.push((r) => (r[c] ?? null) === v), q),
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
  await handler(new Request('https://x', { method: 'POST', headers: { 'x-internal-secret': 's' } }));
  return { content: asked[0].messages[0].content as string, system: asked[0].system[0].text as string, email: sent[0][3] as string };
}

test('crisis-close: the Session line and each transcript line are in US Pacific time, and the prompt says so', async () => {
  const { content, system, email } = await run(
    { started_at: '2026-11-02T02:00:00.000000+00:00', ends_at: '2026-11-02T05:00:00.000000+00:00' },
    [{ at: '2026-11-02T03:15:00.123456+00:00', text: 'he took pills', urgent: true }],
  );
  // 02:00Z to 05:00Z on Nov 2 is 6:00 PM to 9:00 PM on Nov 1 (PST); the message at 03:15Z is 7:15 PM.
  assert.match(content, /Session \(US Pacific time\): Nov 1, 2026, 6:00\sPM PST to Nov 1, 2026, 9:00\sPM PST\n/);
  assert.match(content, /\n\[Nov 1, 2026, 7:15\sPM PST\] "Ann \(mom\)" \[URGENT\]: "he took pills"/);
  assert.doesNotMatch(content, /2026-11-02T/);
  assert.match(system, /US Pacific time \(America\/Los_Angeles\)/);
  // The same times as the email.
  assert.match(email, /\[Nov 1, 2026, 7:15\sPM PST\] Ann \(mom\) \[URGENT\]: he took pills/);
});

test('crisis-close: the two 1:30 AMs of the night the clocks go back read differently (PDT, then PST)', async () => {
  // 08:30Z and 09:30Z on Nov 1, 2026 are both 1:30 AM in Los Angeles: first in PDT, then (after 2:00 AM PDT) in PST.
  const { content, email } = await run(
    { started_at: '2026-11-01T08:00:00+00:00', ends_at: '2026-11-01T10:00:00+00:00' },
    [{ at: '2026-11-01T08:30:00+00:00', text: 'first' }, { at: '2026-11-01T09:30:00+00:00', text: 'second' }],
  );
  assert.match(content, /\n\[Nov 1, 2026, 1:30\sAM PDT\] "Ann \(mom\)": "first"/);
  assert.match(content, /\n\[Nov 1, 2026, 1:30\sAM PST\] "Ann \(mom\)": "second"/);
  // The session's two hours show as 1:00 AM PDT to 2:00 AM PST, not an hour apart.
  assert.match(content, /Session \(US Pacific time\): Nov 1, 2026, 1:00\sAM PDT to Nov 1, 2026, 2:00\sAM PST\n/);
  assert.match(email, /\[Nov 1, 2026, 1:30\sAM PDT\] Ann \(mom\): first\n\[Nov 1, 2026, 1:30\sAM PST\] Ann \(mom\): second/);
});
