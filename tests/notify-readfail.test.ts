import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failDb } from './helpers/faildb';
import { loadModule } from './helpers/module';
import { sharedPause } from './helpers/shared-pause';

// Round 73: a failed read in notify is answered 503 (and logged), never taken as "nobody to tell" (200, sent 0) or
// "not found"; a failed email-address lookup is logged, and leaves the urgent run's email for the next message, so the
// person it missed still gets it.
type Row = Record<string, any>;
const at = (min: number) => new Date(Date.parse('2026-11-02T10:00:00Z') + min * 60e3).toISOString();

function setup(fail: (t: string, op: string, n: number) => boolean = () => false, lookupFails: string[] = []) {
  const tables: Record<string, Row[]> = {
    care_messages: [
      { id: 'm1', family_id: 'f1', org_id: 'o1', sender_member_id: 'fm1', text: 'msg m1', urgent: true, at: at(0) },
      { id: 'm2', family_id: 'f1', org_id: 'o1', sender_member_id: 'fm1', text: 'msg m2', urgent: true, at: at(2) },
    ],
    family_links: [{ id: 'l1', family_id: 'f1', org_id: 'o1', kind: 'crisis', connected_by: 'fm1' }],
    care_handoffs: [{ id: 'h1', family_id: 'f1', kind: 'handoff', from_org: null, to_org: 'o1', from_org_name: 'A', to_org_name: 'B' }],
    organizations: [{ id: 'o1', name: 'Center' }], families: [{ id: 'f1', name: 'Fam' }],
    org_staff: [{ id: 's1', user_id: 'su1', name: 'S1', org_id: 'o1', status: 'active' }, { id: 's2', user_id: 'su2', name: 'S2', org_id: 'o1', status: 'active' }],
    family_members: [{ id: 'fm1', family_id: 'f1', user_id: 'fu1', name: 'Mom', role: 'parent', status: 'active', left_at: null }],
    push_tokens: [{ user_id: 'su1', token: 'T1', locale: 'en' }, { user_id: 'su2', token: 'T2', locale: 'en' }],
  };
  const d = failDb(tables, fail);
  const getUserById = async (id: string) => (lookupFails.includes(id) ? { data: { user: null }, error: { message: 'timeout' } } : { data: { user: { email: `${id}@example.com` } }, error: null });
  const db = { from: d.from, auth: { admin: { getUserById } } };
  const emails: { to: string[]; text: string; key?: string }[] = [];
  const pushes: Row[] = [];
  const logged: unknown[][] = [];
  let handler: any;
  loadModule('supabase/functions/notify/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/email.ts': { esc: (s: string) => s, sendEach: async (to: string[], _s: string, _h: string, text: string, opts: { idempotencyKey?: string } = {}) => (emails.push({ to, text, key: opts.idempotencyKey }), { sent: to.length, failed: 0 }) },
    '../_shared/pause.ts': sharedPause(),
    '../_shared/push.ts': { sendPush: async (_a: unknown, m: Row[]) => (pushes.push(...m), { sent: m.length, failed: 0, dead: [] }) },
  }, { Deno: { env: { get: (k: string) => (k === 'INTERNAL_HOOK_SECRET' ? 'sec' : 'x') }, serve: (h: any) => { handler = h; } }, console: { ...console, error: (...a: unknown[]) => { logged.push(a); } } });
  const send = async (event: string, id: string) => {
    const r = await handler(new Request('http://x/notify', { method: 'POST', headers: { 'x-internal-secret': 'sec' }, body: JSON.stringify({ event, id }) }));
    return { status: r.status, body: await r.json() };
  };
  return { send, emails, pushes, logged };
}

for (const [event, id] of [['care_message', 'm1'], ['crisis_started', 'l1'], ['handoff_accepted', 'h1']] as const) {
  test(`notify ${event}: a failed org_staff read answers 503 and is logged, not 200 "sent 0"`, async () => {
    const h = setup((t, op) => t === 'org_staff' && op === 'select');
    const r = await h.send(event, id);
    assert.equal(r.status, 503, JSON.stringify(r.body));
    assert.equal(h.pushes.length, 0);
    assert.ok(h.logged.length > 0);
    // Without the failure the same event reaches the practice.
    assert.equal((await setup().send(event, id)).status, 200);
  });
}

for (const t of ['care_messages', 'families', 'family_links', 'care_handoffs']) {
  test(`notify: a failed ${t} read answers 503, not "not found"`, async () => {
    const event = t === 'family_links' ? 'crisis_started' : t === 'care_handoffs' ? 'handoff_accepted' : 'care_message';
    const id = t === 'family_links' ? 'l1' : t === 'care_handoffs' ? 'h1' : 'm1';
    const h = setup((tt, op) => tt === t && op === 'select');
    assert.equal((await h.send(event, id)).status, 503);
  });
}

test('notify: a failed email lookup is logged, and the next urgent message in the run emails everyone, them included', async () => {
  const fails = ['su2'];
  const h = setup(() => false, fails);
  assert.equal((await h.send('care_message', 'm1')).status, 200);
  assert.deepEqual(h.emails.map((e) => [e.to, e.key]), [[['su1@example.com'], 'urgent-email-msg-m1-en']]);
  assert.match(JSON.stringify(h.logged), /email address lookup failed/);
  assert.equal(h.pushes.length, 2, 'the push still goes to both');
  // The lookup works again: the run's own email (its key still unused) goes to both.
  fails.length = 0;
  await h.send('care_message', 'm2');
  assert.equal(h.emails[1].key, 'urgent-email-m1-en');
  assert.deepEqual([...h.emails[1].to].sort(), ['su1@example.com', 'su2@example.com']);
  const ok = setup();
  await ok.send('care_message', 'm1');
  await ok.send('care_message', 'm2');
  assert.deepEqual(ok.emails.map((e) => e.key), ['urgent-email-m1-en', 'urgent-email-m1-en'], 'a run shares its key');
  assert.deepEqual(ok.emails[0].to.sort(), ['su1@example.com', 'su2@example.com']);
});
