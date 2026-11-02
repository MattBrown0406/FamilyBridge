import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';
import { sharedPause } from './helpers/shared-pause';

// Round 67: every urgent message is pushed, but a practice is emailed about one family's urgent messages at most once
// every 10 minutes (worked out from the messages' own times), and the email says more may follow in the app. A
// failed read never holds an urgent email back.
type Row = Record<string, any>;
const T0 = Date.parse('2026-11-02T10:00:00Z');
const at = (min: number) => new Date(T0 + min * 60e3).toISOString();

function setup(messages: Row[], readFails = false) {
  const tables: Record<string, Row[]> = {
    care_messages: messages,
    organizations: [{ id: 'o1', name: 'Center' }], families: [{ id: 'f1', name: 'Fam' }],
    org_staff: [{ id: 's1', user_id: 'su1', name: 'S1', org_id: 'o1', status: 'active' }],
    family_members: [{ id: 'fm1', family_id: 'f1', user_id: 'fu1', name: 'Mom', role: 'parent', status: 'active' }],
    push_tokens: [{ user_id: 'su1', token: 'T1', locale: 'en', updated_at: '2026-10-01' }],
  };
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let one = false, ranged = false;
    const sorts: [string, boolean][] = [];
    const q: any = {
      select: () => q, limit: () => q,
      order: (c: string, o?: { ascending?: boolean }) => (sorts.push([c, o?.ascending !== false]), q),
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
      in: (c: string, vs: unknown[]) => (f.push((r) => vs.includes(r[c])), q),
      gte: (c: string, v: string) => ((ranged = true), f.push((r) => r[c] >= v), q),
      lte: (c: string, v: string) => ((ranged = true), f.push((r) => r[c] <= v), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      then: (res: any) => {
        if (readFails && t === 'care_messages' && ranged) return res({ data: null, error: { message: 'timeout' } });
        const m = (tables[t] ?? []).filter((r) => f.every((fn) => fn(r)));
        for (const [c, asc] of [...sorts].reverse()) m.sort((x, y) => (x[c] < y[c] ? -1 : x[c] > y[c] ? 1 : 0) * (asc ? 1 : -1));
        return res({ data: one ? m[0] ?? null : m, error: null });
      },
    };
    return q;
  };
  const db = { from, auth: { admin: { getUserById: async (id: string) => ({ data: { user: { email: `${id}@example.com` } } }) } } };
  const emails: Row[] = [];
  const pushes: Row[] = [];
  let handler: any;
  loadModule('supabase/functions/notify/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/email.ts': { esc: (s: string) => s, sendEach: async (to: string[], subject: string, html: string, text: string) => (emails.push({ to, subject, html, text }), { sent: to.length, failed: 0 }) },
    '../_shared/pause.ts': sharedPause(),
    '../_shared/push.ts': { sendPush: async (_a: unknown, m: Row[]) => (pushes.push(...m), { sent: m.length, failed: 0, dead: [] }) },
  }, { Deno: { env: { get: (k: string) => (k === 'INTERNAL_HOOK_SECRET' ? 'sec' : 'x') }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const send = async (id: string) => {
    const r = await handler(new Request('http://x/notify', { method: 'POST', headers: { 'x-internal-secret': 'sec' }, body: JSON.stringify({ event: 'care_message', id }) }));
    assert.equal(r.status, 200);
  };
  return { send, emails, pushes };
}

const urgent = (id: string, min: number, more: Row = {}) => ({ id, family_id: 'f1', org_id: 'o1', sender_member_id: 'fm1', text: `msg ${id}`, urgent: true, at: at(min), ...more });

test('notify: urgent messages are all pushed, but emailed at most once every 10 minutes per family and practice', async () => {
  const msgs = [
    urgent('m1', 0), urgent('m2', 3), urgent('m3', 11), urgent('m4', 14), urgent('m5', 22),
    // Not this family's, or not to this practice, or not urgent, or the practice's own: none of these count.
    urgent('x1', 2, { family_id: 'f2' }), urgent('x2', 2, { org_id: 'o2' }), urgent('x3', 2, { urgent: false }), urgent('x4', 2, { sender_member_id: null, sender_staff_id: 's1' }),
  ];
  const h = setup(msgs);
  for (const id of ['m1', 'm2', 'm3', 'm4', 'm5']) await h.send(id);
  assert.equal(h.pushes.length, 5, 'every urgent message is pushed');
  assert.deepEqual(h.emails.map((e) => e.text.match(/msg (m\d)/)?.[1]), ['m1', 'm3', 'm5']);
  for (const e of h.emails) assert.match(e.text, /More urgent messages may follow in the app/);
});

test('notify: a failed read of earlier messages still sends the urgent email', async () => {
  const h = setup([urgent('m1', 0), urgent('m2', 3)], true);
  await h.send('m2');
  assert.equal(h.emails.length, 1);
  assert.equal(h.pushes.length, 1);
});
