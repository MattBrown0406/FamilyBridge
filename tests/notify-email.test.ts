import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// Resend takes at most 50 recipients per email: notify emails each staff address on its own, so an urgent message
// to a big practice reaches everyone (and nobody sees colleagues' addresses).
type Row = Record<string, any>;
function db(tables: Record<string, Row[]>) {
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let one = false;
    const run = () => { const m = (tables[t] ?? []).filter((r) => f.every((fn) => fn(r))); return { data: one ? m[0] ?? null : m, error: null }; };
    const q: any = {
      select: () => q, order: () => q, limit: () => q, delete: () => q,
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
