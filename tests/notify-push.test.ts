import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';
import { sharedPause } from './helpers/shared-pause';

// Expo's push API takes at most 100 messages per request and refuses a bigger one whole. notify (and the other
// functions that push) send in chunks of 100, check each chunk's answer, and drop the dead tokens of each chunk.
type Row = Record<string, any>;
function db(tables: Record<string, Row[]>, deleted: string[]) {
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let one = false, del = false, ids: unknown[] = [];
    const run = () => {
      const m = (tables[t] ?? []).filter((r) => f.every((fn) => fn(r)));
      if (del) { deleted.push(...(ids as string[])); tables[t] = (tables[t] ?? []).filter((r) => !m.includes(r)); return { data: null, error: null }; }
      return { data: one ? m[0] ?? null : m, error: null };
    };
    const q: any = {
      select: () => q, order: () => q, limit: () => q,
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
      in: (c: string, vs: unknown[]) => ((ids = vs), f.push((r) => vs.includes(r[c])), q),
      delete: () => ((del = true), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      then: (res: any) => res(run()),
    };
    return q;
  };
  return { from, auth: { admin: { getUserById: async () => ({ data: { user: { email: 'x@example.com' } } }) } } };
}

function setup(answer: (msgs: Row[], n: number) => { ok: boolean; status: number; body: Row }) {
  const staff = Array.from({ length: 60 }, (_, i) => ({ id: `s${i}`, user_id: `u${i}`, name: `S${i}`, org_id: 'o1', status: 'active' }));
  const tables: Record<string, Row[]> = {
    care_messages: [{ id: 'm1', family_id: 'f1', org_id: 'o1', sender_member_id: 'fm1', text: 'hello', urgent: false }],
    organizations: [{ id: 'o1', name: 'Big Center' }],
    families: [{ id: 'f1', name: 'Fam' }],
    org_staff: staff,
    family_members: [{ id: 'fm1', family_id: 'f1', user_id: 'fu1', name: 'Mom', role: 'parent', status: 'active' }],
    push_tokens: staff.flatMap((s) => [{ token: `T-${s.user_id}-a`, user_id: s.user_id, locale: 'en' }, { token: `T-${s.user_id}-b`, user_id: s.user_id, locale: 'en' }]),
  };
  const bodies: Row[][] = [];
  const deleted: string[] = [];
  const fetch = async (_url: string, init: any) => {
    const msgs = JSON.parse(init.body);
    bodies.push(msgs);
    const a = answer(msgs, bodies.length);
    return { ok: a.ok, status: a.status, json: async () => a.body };
  };
  let handler: any;
  const env: Record<string, string> = { SUPABASE_URL: 'http://x', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'a', INTERNAL_HOOK_SECRET: 'sec' };
  // (Absent before the shared helper existed, e.g. when run against an older baseline.)
  let push: Row = {};
  try { push = loadModule('supabase/functions/_shared/push.ts', {}, { fetch }); } catch { /* older baseline */ }
  loadModule('supabase/functions/notify/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db(tables, deleted) },
    '../_shared/email.ts': { esc: (s: string) => s, sendEmail: async () => ({ ok: true }), sendEach: async () => ({ sent: 0, failed: 0 }) },
    '../_shared/pause.ts': sharedPause(),
    '../_shared/push.ts': push,
  }, { Deno: { serve: (h: any) => (handler = h), env: { get: (k: string) => env[k] } }, fetch });
  const call = async () => {
    const e = console.error;
    console.error = () => {};
    try {
      const res: Response = await handler(new Request('http://x/notify', { method: 'POST', headers: { 'x-internal-secret': 'sec' }, body: JSON.stringify({ event: 'care_message', id: 'm1' }) }));
      return { status: res.status, body: await res.json() };
    } finally {
      console.error = e;
    }
  };
  return { call, bodies, deleted };
}

const ok = (msgs: Row[]) => ({ ok: true, status: 200, body: { data: msgs.map(() => ({ status: 'ok' })) } });

test('notify: more than 100 devices go out in chunks of 100, and only what Expo accepted counts as sent', async () => {
  const h = setup((msgs, n) => {
    if (msgs.length > 100) return { ok: false, status: 400, body: { errors: [{ code: 'PUSH_TOO_MANY_NOTIFICATIONS' }] } };
    // The second chunk: its 6th token is dead.
    if (n === 2) return { ok: true, status: 200, body: { data: msgs.map((_, i) => (i === 5 ? { status: 'error', details: { error: 'DeviceNotRegistered' } } : { status: 'ok' })) } };
    return ok(msgs);
  });
  const r = await h.call();
  assert.deepEqual(h.bodies.map((b) => b.length), [100, 20]);
  assert.deepEqual([r.status, r.body.sent, r.body.failed], [200, 119, 0]);
  assert.deepEqual(h.deleted, [h.bodies[1][5].to], "the dead token is the second chunk's own");
});

test('notify: a chunk Expo refuses is reported, not counted as sent', async () => {
  const h = setup((msgs, n) => (n === 1 ? { ok: false, status: 500, body: { errors: [{ code: 'INTERNAL' }] } } : ok(msgs)));
  const r = await h.call();
  assert.deepEqual([r.status, r.body.sent, r.body.failed], [200, 20, 100]);
  assert.deepEqual(h.deleted, []);
  const none = setup(() => ({ ok: false, status: 429, body: { errors: [{ code: 'TOO_MANY_REQUESTS' }] } }));
  const all = await none.call();
  assert.deepEqual([all.status, all.body.sent, all.body.failed], [502, 0, 120]);
});
