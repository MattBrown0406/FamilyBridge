import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';
import { sharedPause } from './helpers/shared-pause';

// Resend takes at most 50 recipients per email: notify emails each staff address on its own, so an urgent message
// to a big practice reaches everyone (and nobody sees colleagues' addresses).
type Row = Record<string, any>;
function db(tables: Record<string, Row[]>) {
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let one = false;
    const sorts: [string, boolean][] = [];
    const run = () => {
      const m = (tables[t] ?? []).filter((r) => f.every((fn) => fn(r)));
      for (const [c, asc] of sorts) m.sort((x, y) => (x[c] < y[c] ? -1 : x[c] > y[c] ? 1 : 0) * (asc ? 1 : -1));
      return { data: one ? m[0] ?? null : m, error: null };
    };
    const q: any = {
      select: () => q, limit: () => q, delete: () => q, update: () => q, is: () => q,
      order: (c: string, o?: { ascending?: boolean }) => (sorts.push([c, o?.ascending !== false]), q),
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
      in: (c: string, vs: unknown[]) => (f.push((r) => vs.includes(r[c])), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      then: (res: any) => res(run()),
    };
    return q;
  };
  return { from, auth: { admin: { getUserById: async (id: string) => ({ data: { user: { email: `${id}@example.com` } } }) } } };
}

test('notify: an urgent message to a 60-person practice is emailed to each address on its own', async () => {
  const staff = Array.from({ length: 60 }, (_, i) => ({ id: `s${i}`, user_id: `u${i}`, name: `S${i}`, org_id: 'o1', status: 'active' }));
  const tables: Record<string, Row[]> = {
    care_messages: [{ id: 'm1', family_id: 'f1', org_id: 'o1', sender_member_id: 'fm1', text: 'help', urgent: true }],
    organizations: [{ id: 'o1', name: 'Big Center' }], families: [{ id: 'f1', name: 'Fam' }], org_staff: staff,
    family_members: [{ id: 'fm1', family_id: 'f1', user_id: 'fu1', name: 'Mom', role: 'parent', status: 'active' }], push_tokens: [],
  };
  const calls: string[][] = [];
  let requests = 0;
  const fetch = async (_url: string, init: { body: string }) => {
    requests++;
    const body = JSON.parse(init.body);
    const emails: { to: string[] }[] = Array.isArray(body) ? body : [body]; // one email, or a batch
    if (emails.length > 100 || emails.some((m) => m.to.length > 50)) return new Response('too many', { status: 422 });
    for (const m of emails) calls.push(m.to);
    return Response.json(Array.isArray(body) ? { data: emails.map(() => ({ id: 'e' })) } : { id: 'e' });
  };
  const env: Record<string, string> = { SUPABASE_URL: 'http://x', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'a', INTERNAL_HOOK_SECRET: 'sec', RESEND_API_KEY: 're' };
  const deno = { serve: (h: any) => (handler = h), env: { get: (k: string) => env[k] } };
  let handler: any;
  const email = loadModule('supabase/functions/_shared/email.ts', {}, { Deno: deno, fetch });
  let push: Row = { sendPush: async () => ({ sent: 0, failed: 0, dead: [] }) };
  if (process.env.AUDIT_BASELINE) try { push = loadModule('supabase/functions/_shared/push.ts', {}, { fetch: async () => Response.json({ data: [] }) }); } catch { /* older baseline */ }
  loadModule('supabase/functions/notify/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db(tables) },
    '../_shared/email.ts': email,
    '../_shared/pause.ts': sharedPause(),
    '../_shared/push.ts': push,
  }, { Deno: deno, fetch });
  const e = console.error;
  console.error = () => {};
  try {
    const res: Response = await handler(new Request('http://x/notify', { method: 'POST', headers: { 'x-internal-secret': 'sec' }, body: JSON.stringify({ event: 'care_message', id: 'm1' }) }));
    assert.equal(res.status, 200);
  } finally {
    console.error = e;
  }
  assert.equal(calls.length, 60);
  assert.ok(calls.every((c) => c.length === 1), 'one recipient per email');
  assert.equal(new Set(calls.map((c) => c[0])).size, 60);
  assert.ok(requests <= 10, `${requests} requests stay within Resend's 10 a second`);
});

test('notify: each staff email is in that person\'s language (newest push token), English by default', async () => {
  const staff = ['u0', 'u1', 'u2'].map((u, i) => ({ id: `s${i}`, user_id: u, name: `S${i}`, org_id: 'o1', status: 'active' }));
  const tables: Record<string, Row[]> = {
    care_messages: [{ id: 'm1', family_id: 'f1', org_id: 'o1', sender_member_id: 'fm1', text: 'help', urgent: true }],
    organizations: [{ id: 'o1', name: 'Big Center' }], families: [{ id: 'f1', name: 'Fam' }], org_staff: staff,
    family_members: [{ id: 'fm1', family_id: 'f1', user_id: 'fu1', name: 'Mom', role: 'parent', status: 'active' }],
    push_tokens: [
      { user_id: 'u0', token: 'a', locale: 'en', updated_at: '2026-01-01' },
      { user_id: 'u0', token: 'b', locale: 'es', updated_at: '2026-10-01' }, // newest: Spanish
      { user_id: 'u1', token: 'c', locale: 'en', updated_at: '2026-10-01' },
    ],
  };
  const emails: { to: string; subject: string; html: string; text: string }[] = [];
  const fetch = async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    if (!String(url).includes('resend')) return Response.json({ data: [] });
    const list: Row[] = Array.isArray(body) ? body : [body];
    for (const m of list) emails.push({ to: m.to[0], subject: m.subject, html: m.html, text: m.text });
    return Response.json(Array.isArray(body) ? { data: list.map(() => ({ id: 'e' })) } : { id: 'e' });
  };
  const env: Record<string, string> = { SUPABASE_URL: 'http://x', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'a', INTERNAL_HOOK_SECRET: 'sec', RESEND_API_KEY: 're' };
  let handler: any;
  const deno = { serve: (h: any) => (handler = h), env: { get: (k: string) => env[k] } };
  const email = loadModule('supabase/functions/_shared/email.ts', {}, { Deno: deno, fetch });
  loadModule('supabase/functions/notify/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db(tables) },
    '../_shared/email.ts': email,
    '../_shared/pause.ts': sharedPause(),
    '../_shared/push.ts': { sendPush: async () => ({ sent: 1, failed: 0, dead: [] }) },
  }, { Deno: deno, fetch });
  const e = console.error;
  console.error = () => {};
  try {
    const res: Response = await handler(new Request('http://x/notify', { method: 'POST', headers: { 'x-internal-secret': 'sec' }, body: JSON.stringify({ event: 'care_message', id: 'm1' }) }));
    assert.equal(res.status, 200);
  } finally {
    console.error = e;
  }
  const by = Object.fromEntries(emails.map((m) => [m.to, m]));
  assert.deepEqual(Object.keys(by).sort(), ['u0@example.com', 'u1@example.com', 'u2@example.com']);
  assert.match(by['u0@example.com'].subject, /URGENTE/);
  assert.match(by['u0@example.com'].text, /Abre FamilyBridge para responder\./);
  for (const u of ['u1', 'u2']) {
    assert.match(by[`${u}@example.com`].subject, /URGENT —/);
    assert.match(by[`${u}@example.com`].text, /Open FamilyBridge to reply\./);
  }
});

test('notify: the handoff-accepted email has a neutral note, not the crisis one; the crisis email keeps 911/988', async () => {
  const run = async (event: string, id: string, tables: Record<string, Row[]>) => {
    const emails: Row[] = [];
    const fetch = async (url: string, init: { body: string }) => {
      const body = JSON.parse(init.body);
      if (!String(url).includes('resend')) return Response.json({ data: [] });
      const list: Row[] = Array.isArray(body) ? body : [body];
      emails.push(...list);
      return Response.json(Array.isArray(body) ? { data: list.map(() => ({ id: 'e' })) } : { id: 'e' });
    };
    const env: Record<string, string> = { SUPABASE_URL: 'http://x', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'a', INTERNAL_HOOK_SECRET: 'sec', RESEND_API_KEY: 're' };
    let handler: any;
    const deno = { serve: (h: any) => (handler = h), env: { get: (k: string) => env[k] } };
    const email = loadModule('supabase/functions/_shared/email.ts', {}, { Deno: deno, fetch });
    loadModule('supabase/functions/notify/index.ts', {
      'npm:@supabase/supabase-js@2': { createClient: () => db(tables) },
      '../_shared/email.ts': email,
      '../_shared/pause.ts': sharedPause(),
      '../_shared/push.ts': { sendPush: async () => ({ sent: 1, failed: 0, dead: [] }) },
    }, { Deno: deno, fetch });
    const e = console.error;
    console.error = () => {};
    try {
      const res: Response = await handler(new Request('http://x/notify', { method: 'POST', headers: { 'x-internal-secret': 'sec' }, body: JSON.stringify({ event, id }) }));
      assert.equal(res.status, 200);
    } finally {
      console.error = e;
    }
    return emails;
  };
  const base = (): Record<string, Row[]> => ({
    families: [{ id: 'f1', name: 'Fam' }],
    org_staff: [{ id: 's1', user_id: 'u1', name: 'S1', org_id: 'o2', status: 'active' }, { id: 's2', user_id: 'u2', name: 'S2', org_id: 'o2', status: 'active' }],
    push_tokens: [{ user_id: 'u2', token: 't', locale: 'es', updated_at: '2026-10-01' }],
    family_members: [{ id: 'fm1', family_id: 'f1', user_id: 'fu1', name: 'Mom', role: 'parent', status: 'active' }],
  });
  const handoff = await run('handoff_accepted', 'h1', { ...base(), care_handoffs: [{ id: 'h1', family_id: 'f1', kind: 'handoff', from_org: null, to_org: 'o2', from_org_name: 'A', to_org_name: 'B' }] });
  assert.equal(handoff.length, 2);
  const en = handoff.find((m) => m.to[0] === 'u1@example.com')!;
  const es = handoff.find((m) => m.to[0] === 'u2@example.com')!;
  assert.match(en.text, /Open FamilyBridge to see their family file\.$/);
  assert.match(es.text, /Abre FamilyBridge para ver su expediente\.$/);
  assert.ok(!handoff.some((m) => /911|988/.test(m.text)), 'no crisis wording');
  const crisis = await run('crisis_started', 'l1', { ...base(), family_links: [{ id: 'l1', family_id: 'f1', org_id: 'o2', kind: 'crisis', connected_by: 'fm1' }] });
  assert.equal(crisis.length, 2);
  assert.ok(crisis.every((m) => /911/.test(m.text) && /988/.test(m.text)));
});

test('notify: the email keeps the message\'s line breaks (escaped first), so an urgent SOS doesn\'t run together', async () => {
  const tables: Record<string, Row[]> = {
    care_messages: [{ id: 'm1', family_id: 'f1', org_id: 'o1', sender_member_id: 'fm1', text: 'He took pills\nHe is not waking up\n<b>call me</b>', urgent: true }],
    organizations: [{ id: 'o1', name: 'Center' }], families: [{ id: 'f1', name: 'Fam' }],
    org_staff: [{ id: 's0', user_id: 'u0', name: 'S0', org_id: 'o1', status: 'active' }],
    family_members: [{ id: 'fm1', family_id: 'f1', user_id: 'fu1', name: 'Mom', role: 'parent', status: 'active' }],
    push_tokens: [],
  };
  const emails: Row[] = [];
  const fetch = async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    if (!String(url).includes('resend')) return Response.json({ data: [] });
    const list: Row[] = Array.isArray(body) ? body : [body];
    emails.push(...list);
    return Response.json(Array.isArray(body) ? { data: list.map(() => ({ id: 'e' })) } : { id: 'e' });
  };
  const env: Record<string, string> = { SUPABASE_URL: 'http://x', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'a', INTERNAL_HOOK_SECRET: 'sec', RESEND_API_KEY: 're' };
  let handler: any;
  const deno = { serve: (h: any) => (handler = h), env: { get: (k: string) => env[k] } };
  const email = loadModule('supabase/functions/_shared/email.ts', {}, { Deno: deno, fetch });
  loadModule('supabase/functions/notify/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db(tables) },
    '../_shared/email.ts': email,
    '../_shared/pause.ts': sharedPause(),
    '../_shared/push.ts': { sendPush: async () => ({ sent: 0, failed: 0, dead: [] }) },
  }, { Deno: deno, fetch });
  const e = console.error;
  console.error = () => {};
  try {
    await handler(new Request('http://x/notify', { method: 'POST', headers: { 'x-internal-secret': 'sec' }, body: JSON.stringify({ event: 'care_message', id: 'm1' }) }));
  } finally {
    console.error = e;
  }
  assert.equal(emails.length, 1);
  assert.match(emails[0].html, /He took pills<br>He is not waking up<br>&lt;b&gt;call me&lt;\/b&gt;/);
  assert.match(emails[0].text, /He took pills\nHe is not waking up/);
});
