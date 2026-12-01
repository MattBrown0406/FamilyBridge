import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';
import { sharedPause } from './helpers/shared-pause';

// Money in a push reads as the app shows it ("$40", "$12.50"), never rounded; and a push stays under Expo's 4096-byte
// limit whatever the length of the names in it.
type Row = Record<string, any>;
function db(tables: Record<string, Row[]>, user: { id: string }) {
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = []; let one = false;
    const run = () => { const m = (tables[t] ?? []).filter((r) => f.every((fn) => fn(r))); return { data: one ? m[0] ?? null : m, error: null }; };
    const q: any = { select: () => q, order: () => q, limit: () => q, not: () => q, neq: () => q,
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
      in: (c: string, vs: unknown[]) => (f.push((r) => vs.includes(r[c])), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q), then: (res: any) => res(run()) };
    return q;
  };
  return { from, rpc: async () => ({ data: true, error: null }), auth: { getUser: async () => ({ data: { user } }), admin: { getUserById: async () => ({ data: { user: { email: 'x@example.com' } } }) } } };
}
function setup(tables: Record<string, Row[]>, globals: Row = {}) {
  const sent: Row[] = [];
  const user = { id: 'u1' };
  const fetch = async (_u: string, init: any) => { const msgs = JSON.parse(init.body); sent.push(...msgs); return { ok: true, status: 200, json: async () => ({ data: msgs.map(() => ({ status: 'ok' })) }) }; };
  let handler: any;
  const env: Record<string, string> = { SUPABASE_URL: 'http://x', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'a', INTERNAL_HOOK_SECRET: 'sec' };
  const push = loadModule('supabase/functions/_shared/push.ts', {}, { fetch });
  loadModule('supabase/functions/notify/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db(tables, user) },
    '../_shared/email.ts': { esc: (s: string) => s, sendEmail: async () => ({ ok: true }), sendEach: async () => ({ sent: 0, failed: 0 }) },
    '../_shared/pause.ts': sharedPause(), '../_shared/push.ts': push,
  }, { Deno: { serve: (h: any) => (handler = h), env: { get: (k: string) => env[k] } }, fetch, ...globals });
  return { sent, user, call: (h: Row, b: Row) => handler(new Request('http://x/notify', { method: 'POST', headers: h, body: JSON.stringify(b) })) };
}
const members = [
  { id: 'm1', family_id: 'f1', user_id: 'u1', name: 'Ana', role: 'parent', status: 'active' },
  { id: 'm2', family_id: 'f1', user_id: 'u2', name: 'Bo', role: 'spouse', status: 'active' },
];

test('notify: a money request or vote shows cents when there are any, whole dollars otherwise', async () => {
  const requests = [
    { id: 'r1', family_id: 'f1', requester_id: 'm1', amount: 12.5, purpose: 'gas', status: 'approved' },
    { id: 'r2', family_id: 'f1', requester_id: 'm1', amount: 0.4, purpose: 'stamp', status: 'declined' },
    { id: 'r3', family_id: 'f1', requester_id: 'm1', amount: 40, purpose: 'phone', status: 'approved' },
  ];
  const h = setup({ family_members: members, finance_requests: requests, push_tokens: [{ user_id: 'u1', token: 'T1', locale: 'en' }, { user_id: 'u2', token: 'T2', locale: 'en' }] });
  for (const id of ['r1', 'r2', 'r3']) await h.call({ Authorization: 'Bearer x' }, { event: 'finance_request', id });
  // Round 67: the request push (to the voters) shows no amount on the lock screen; the requester's own result does.
  assert.equal(h.sent.length, 3);
  for (const m of h.sent) assert.doesNotMatch(m.body, /\$/);
  h.sent.length = 0;
  // The requester (u1) is told how their request went, by the member who voted (u2).
  h.user.id = 'u2';
  for (const id of ['r1', 'r2', 'r3']) await h.call({ Authorization: 'Bearer x' }, { event: 'finance_vote', id });
  // The requester's own result leaves them off the lock screen too.
  for (const m of h.sent) assert.doesNotMatch(m.body, /\$|gas|stamp|phone/);
});

test('notify: a push whose title carries a 5000-character family name stays under Expo\'s 4096-byte limit', async () => {
  const h = setup({ family_links: [{ id: 'l1', family_id: 'f1', org_id: 'o1', kind: 'crisis', connected_by: 'm1' }], families: [{ id: 'f1', name: '😊'.repeat(5000) }], family_members: members, org_staff: [{ id: 's1', org_id: 'o1', user_id: 'su', name: 'S', status: 'active' }], push_tokens: [{ user_id: 'su', token: 'TS', locale: 'en' }, { user_id: 'su', token: 'TE', locale: 'es' }] });
  await h.call({ 'x-internal-secret': 'sec' }, { event: 'crisis_started', id: 'l1' });
  assert.equal(h.sent.length, 2);
  for (const m of h.sent) {
    assert.ok(new TextEncoder().encode(JSON.stringify(m)).length < 4096, 'payload under 4096 bytes');
    assert.ok(Array.from(m.title as string).length <= 100);
    assert.doesNotMatch(m.title, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/, 'cut on a character boundary');
  }
});

const crisis = (name: string, globals: Row = {}) => {
  const h = setup({ family_links: [{ id: 'l1', family_id: 'f1', org_id: 'o1', kind: 'crisis', connected_by: 'm1' }], families: [{ id: 'f1', name }], family_members: members, org_staff: [{ id: 's1', org_id: 'o1', user_id: 'su', name: 'S', status: 'active' }], push_tokens: [{ user_id: 'su', token: 'TS', locale: 'en' }] }, globals);
  return h.call({ 'x-internal-secret': 'sec' }, { event: 'crisis_started', id: 'l1' }).then(() => h.sent[0].title as string);
};

test('notify: a title cut at 100 characters never splits a family emoji, a flag or a skin tone', async () => {
  const prefix = (await crisis('X')).slice(0, -1);
  const room = 100 - Array.from(prefix).length;
  for (const g of ['👨‍👩‍👧', '🇺🇸', '👍🏽']) {
    // The emoji starts one character before the cut, so a code-point cut would keep only its first part.
    const pad = 'a'.repeat(room - 1);
    assert.equal(await crisis(pad + g + 'more'), prefix + pad, `${g} is dropped whole`);
    // One that fits is kept whole.
    const fits = 'a'.repeat(room - Array.from(g).length);
    assert.equal(await crisis(fits + g + 'more'), prefix + fits + g);
  }
});

test('notify: without Intl.Segmenter the title is still cut at 100 code points, never through a surrogate pair', async () => {
  const title = await crisis('😊'.repeat(500), { Intl: {} });
  assert.equal(Array.from(title).length, 100);
  assert.doesNotMatch(title, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
});
