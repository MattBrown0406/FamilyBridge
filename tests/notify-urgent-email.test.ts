import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';
import { sharedPause } from './helpers/shared-pause';

// Round 67: every urgent message is pushed, but a practice is emailed about one family's urgent messages at most once
// every 10 minutes (worked out from the messages' own times), and the email says more may follow in the app. A
// failed read never holds an urgent email back.
// Round 68: the database's times carry microseconds ("…:00.123456+00:00") and are compared as times; and a run's email
// is sent once by whichever of its messages first gets it through (Resend's idempotency key), so a failed send of the
// first one doesn't hold back the next.
type Row = Record<string, any>;
const T0 = Date.parse('2026-11-02T10:00:00Z');
const at = (min: number) => new Date(T0 + min * 60e3).toISOString().replace('Z', '') + '456+00:00';
/** A timestamptz string as microseconds since the epoch, as Postgres compares it. */
const us = (s: string) => {
  const m = s.match(/^(.*T\d\d:\d\d:\d\d)(?:\.(\d+))?(Z|[+-]\d\d:\d\d)$/)!;
  return BigInt(Date.parse(m[1] + m[3])) * 1000n + BigInt(((m[2] ?? '') + '000000').slice(0, 6));
};

function setup(messages: Row[], readFails = false, sendFails: string[] = []) {
  const tables: Record<string, Row[]> = {
    care_messages: messages,
    organizations: [{ id: 'o1', name: 'Center' }], families: [{ id: 'f1', name: 'Fam' }],
    org_staff: [{ id: 's1', user_id: 'su1', name: 'S1', org_id: 'o1', status: 'active' }],
    family_members: [{ id: 'fm1', family_id: 'f1', user_id: 'fu1', name: 'Mom', role: 'parent', status: 'active' }],
    push_tokens: [{ user_id: 'su1', token: 'T1', locale: 'en', updated_at: '2026-10-01' }],
  };
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let one = false, ranged = false, lim = Infinity;
    const sorts: [string, boolean][] = [];
    const q: any = {
      select: () => q, limit: (n: number) => ((lim = n), q),
      order: (c: string, o?: { ascending?: boolean }) => (sorts.push([c, o?.ascending !== false]), q),
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
      in: (c: string, vs: unknown[]) => (f.push((r) => vs.includes(r[c])), q),
      gte: (c: string, v: string) => ((ranged = true), f.push((r) => us(r[c]) >= us(v)), q),
      lte: (c: string, v: string) => ((ranged = true), f.push((r) => us(r[c]) <= us(v)), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      then: (res: any) => {
        if (readFails && t === 'care_messages' && ranged) return res({ data: null, error: { message: 'timeout' } });
        const m = (tables[t] ?? []).filter((r) => f.every((fn) => fn(r)));
        const key = (r: Row, c: string) => (c === 'at' ? us(r[c]) : r[c]);
        for (const [c, asc] of [...sorts].reverse()) m.sort((x, y) => (key(x, c) < key(y, c) ? -1 : key(x, c) > key(y, c) ? 1 : 0) * (asc ? 1 : -1));
        const page = m.slice(0, lim);
        return res({ data: one ? page[0] ?? null : page, error: null });
      },
    };
    return q;
  };
  const db = { from, auth: { admin: { getUserById: async (id: string) => ({ data: { user: { email: `${id}@example.com` } } }) } } };
  const emails: Row[] = [];
  // As Resend: one email per idempotency key (a key reused with another payload is refused); a send that fails isn't kept.
  const keys = new Map<string, string>();
  const sendEach = async (to: string[], subject: string, html: string, text: string, opts: { idempotencyKey?: string } = {}) => {
    const k = opts.idempotencyKey;
    if (sendFails.some((id) => text.includes(`msg ${id}`))) return { sent: 0, failed: to.length };
    if (k && keys.has(k)) return keys.get(k) === text ? { sent: to.length, failed: 0 } : { sent: 0, failed: to.length };
    if (k) keys.set(k, text);
    emails.push({ to, subject, html, text });
    return { sent: to.length, failed: 0 };
  };
  const pushes: Row[] = [];
  let handler: any;
  loadModule('supabase/functions/notify/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/email.ts': { esc: (s: string) => s, sendEach },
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

test('notify: when a run\'s first urgent email fails to send, the next message in the run sends it (once)', async () => {
  const h = setup([urgent('m1', 0), urgent('m2', 3), urgent('m3', 5), urgent('m4', 11)], false, ['m1']);
  for (const id of ['m1', 'm2', 'm3', 'm4']) await h.send(id);
  assert.deepEqual(h.emails.map((e) => e.text.match(/msg (m\d)/)?.[1]), ['m2', 'm4']);
  assert.equal(h.pushes.length, 4);
});

// Round 69: past the run check's read (1,000 urgent messages that day) the message isn't in it: its own 10-minute slot
// stands in for its run, so a flood still emails once per slot, not once per message.
test('notify: past a day of 1,000 urgent messages, the email still goes at most once per 10-minute slot', async () => {
  const earlier = Array.from({ length: 1000 }, (_, i) => urgent(`e${i}`, -1001 + i));
  const h = setup([...earlier, urgent('m1', 0), urgent('m2', 1), urgent('m3', 2), urgent('m4', 11)]);
  for (const id of ['m1', 'm2', 'm3', 'm4']) await h.send(id);
  assert.deepEqual(h.emails.map((e) => e.text.match(/msg (m\d)/)?.[1]), ['m1', 'm4']);
  assert.equal(h.pushes.length, 4);
});
