import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';
import { sharedPause } from './helpers/shared-pause';

// The receiving practice's "handoff accepted" push and email say the family's history is in their file only when it
// was shared: the referral included it and the referring practice still exists.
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
      select: () => q, limit: () => q, delete: () => q,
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

async function accepted(handoff: Row, more: Record<string, Row[]> = {}) {
  const emails: Row[] = [];
  const pushes: Row[] = [];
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
  const tables: Record<string, Row[]> = {
    families: [{ id: 'f1', name: 'Fam' }],
    org_staff: [{ id: 's1', user_id: 'u1', name: 'S1', org_id: 'o2', status: 'active' }, { id: 's2', user_id: 'u2', name: 'S2', org_id: 'o2', status: 'active' }],
    push_tokens: [{ user_id: 'u2', token: 't', locale: 'es', updated_at: '2026-10-01' }],
    family_members: [],
    care_handoffs: [{ id: 'h1', family_id: 'f1', kind: 'handoff', to_org: 'o2', from_org_name: 'A', to_org_name: 'B', ...handoff }],
  };
  for (const [t, rows] of Object.entries(more)) tables[t] = [...(tables[t] ?? []), ...rows];
  loadModule('supabase/functions/notify/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db(tables) },
    '../_shared/email.ts': email,
    '../_shared/pause.ts': sharedPause(),
    '../_shared/push.ts': { sendPush: async (_admin: unknown, msgs: Row[]) => (pushes.push(...msgs), { sent: msgs.length, failed: 0, dead: [] }) },
  }, { Deno: deno, fetch });
  const e = console.error;
  console.error = () => {};
  try {
    const res: Response = await handler(new Request('http://x/notify', { method: 'POST', headers: { 'x-internal-secret': 'sec' }, body: JSON.stringify({ event: 'handoff_accepted', id: 'h1' }) }));
    assert.equal(res.status, 200);
  } finally {
    console.error = e;
  }
  const texts = [...emails.map((m) => `${m.subject}\n${m.text}`), ...pushes.map((p) => JSON.stringify(p))];
  return Object.assign(texts, { pushes });
}

test('handoff accepted: "their history is in their family file" only when history was shared by a practice that still exists', async () => {
  const says = (texts: string[]) => texts.some((x) => /Their history is in their family file|Su historial está en su expediente/.test(x));
  const shared = await accepted({ from_org: 'o1', include_history: true });
  assert.ok(shared.length >= 2);
  assert.ok(shared.some((x) => /Their history is in their family file\./.test(x)), 'English');
  assert.ok(shared.some((x) => /Su historial está en su expediente\./.test(x)), 'Spanish');
  assert.ok(!says(await accepted({ from_org: 'o1', include_history: false })), 'sent without history');
  const gone = await accepted({ from_org: null, include_history: true });
  assert.ok(gone.length >= 2);
  assert.ok(!says(gone), 'from a deleted practice');
  assert.ok(gone.some((x) => /accepted the handoff from A to B\./.test(x)));
});

// Round 67: the referring practice gets its own copy ("Fam moved to B"), not the receiving practice's "New family".
test('handoff accepted: the referring practice is told the family moved; the receiving practice keeps its "New family"', async () => {
  const more = {
    org_staff: [{ id: 's3', user_id: 'u3', name: 'S3', org_id: 'o1', status: 'active' }, { id: 's4', user_id: 'u4', name: 'S4', org_id: 'o1', status: 'active' }],
    push_tokens: [{ user_id: 'u3', token: 't-from', locale: 'en', updated_at: '2026-10-01' }, { user_id: 'u4', token: 't-from-es', locale: 'es', updated_at: '2026-10-01' }],
  };
  const { pushes } = await accepted({ from_org: 'o1', include_history: true }, more);
  const to = (t: string) => pushes.find((p) => p.to === t)!;
  assert.equal(to('t').title, 'Nueva familia: Fam');
  assert.deepEqual([to('t-from').title, to('t-from').body], ['Fam moved to B', 'Fam accepted your referral to B.']);
  assert.deepEqual([to('t-from-es').title, to('t-from-es').body], ['Fam pasó a B', 'Fam aceptó tu derivación a B.']);
  assert.equal(pushes.length, 3);
  // An invitation's "from" practice is the inviting (receiving) practice itself: it gets "New client" once.
  const invite = await accepted({ kind: 'invite', from_org: 'o2', include_history: false });
  assert.deepEqual(invite.pushes.map((p) => p.title), ['Nuevo cliente: Fam']);
});
