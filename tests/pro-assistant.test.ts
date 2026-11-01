import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// The professional's assistant gets a family snapshot as JSON. For a long-standing family it must keep the latest
// sessions and the private notes, and stay valid JSON (lists trimmed, not the string cut).
type Row = Record<string, any>;
const DAY = 864e5;

function setup(tables: Record<string, Row[]>) {
  const sent: string[] = [];
  const reads: Record<string, { order?: [string, boolean]; limit?: number }> = {};
  const from = (t: string) => {
    const r: { order?: [string, boolean]; limit?: number } = (reads[t] = {});
    const q: any = {
      select: () => q, eq: () => q, in: () => q, or: () => q, gte: () => q,
      order: (c: string, o?: { ascending?: boolean }) => ((r.order ??= [c, o?.ascending !== false]), q),
      limit: (n: number) => ((r.limit = n), q),
      then: (res: any) => {
        let rows = [...(tables[t] ?? [])];
        if (r.order) { const [c, asc] = r.order; rows.sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (asc ? 1 : -1)); }
        if (r.limit) rows = rows.slice(0, r.limit);
        return res({ data: rows, error: null });
      },
    };
    return q;
  };
  const sb = {
    auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) },
    from,
    rpc: async (name: string) => ({ data: name === 'bump_pro_usage' ? true : { name: 'Fam' }, error: null }),
  };
  class Anthropic {
    static RateLimitError = class {};
    static APIError = class {};
    messages = { create: async (p: { messages: { content: string }[] }) => (sent.push(p.messages[0].content), { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] }) };
  }
  let handler: any;
  loadModule('supabase/functions/pro-assistant/index.ts', {
    'npm:@anthropic-ai/sdk': { default: Anthropic, __esModule: true },
    'npm:@supabase/supabase-js@2': { createClient: () => sb },
    '../_shared/plus.ts': { paidPlanRequired: () => new Response('x', { status: 402 }) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
  const call = async () => {
    const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ family_id: 'f1', task: 'session_prep' }) }));
    return r.status;
  };
  return { call, sent };
}

test('pro assistant: a long-standing family keeps its latest sessions and private notes, as valid JSON', async () => {
  const long = 'x'.repeat(1500);
  const sessions = Array.from({ length: 300 }, (_, i) => ({ at: new Date(Date.now() - (300 - i) * 7 * DAY).toISOString(), status: 'done', summary: `session ${i} ${long}`, org_id: 'o1' }));
  const h = setup({
    org_staff: [{ org_id: 'o1' }],
    family_links: [{ org_id: 'o1', scopes: { plan: true }, guidance: 'g', organizations: { name: 'P' } }],
    organizations: [{ id: 'o1', plan: 'practice', plan_until: new Date(Date.now() + 30 * DAY).toISOString() }],
    care_sessions: sessions,
    pro_notes: [{ body: 'Dad drinks too — raise carefully', created_at: new Date().toISOString() }],
    check_ins: Array.from({ length: 400 }, (_, i) => ({ member_id: 'm1', day: new Date(Date.now() - (i % 21) * DAY).toISOString().slice(0, 10), mood: 3, stress: 2, craving: 1, self_care: long.slice(0, 200) })),
  });
  assert.equal(await h.call(), 200);
  const content = h.sent[0];
  const json = content.slice(content.indexOf('\n') + 1, content.indexOf('\n\nRequest: '));
  assert.ok(json.length <= 60000);
  const snap = JSON.parse(json); // valid JSON
  assert.deepEqual(snap.our_private_notes.map((n: Row) => n.body), ['Dad drinks too — raise carefully']);
  assert.ok(snap.sessions_newest_first.length > 0);
  assert.match(snap.sessions_newest_first[0].summary, /^session 299 /, 'the latest session is there');
});
