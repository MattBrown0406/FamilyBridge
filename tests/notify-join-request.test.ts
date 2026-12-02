import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// "Someone wants to join" (member_pending) is announced once a day per account and family: the name in it is whatever
// the asker typed, so calling again (or cancelling and asking again, which makes a new member row) must not put it on
// the parents' phones again, and only as much of it as a name needs is shown. And a database that has no claim_push yet (this function deployed before migration 20261128000100) still
// gets its pushes: sent without the once-only claim, never refused.
type Row = Record<string, any>;

function setup(o: { name?: string; claim?: 'ok' | 'missing' | 'missing42883' | 'down' } = {}) {
  const tables: Record<string, Row[]> = {
    family_members: [
      { id: 'm-mom', family_id: 'f1', user_id: 'u-mom', name: 'Mom', role: 'parent', status: 'active', created_at: '2026-01-01' },
      { id: 'm-ray', family_id: 'f1', user_id: 'u-ray', name: 'Ray', role: 'recovery', status: 'active', created_at: '2026-01-02' },
      { id: 'm-new', family_id: 'f1', user_id: 'u-new', name: o.name ?? 'Sam', role: 'sibling', status: 'pending', created_at: '2026-02-01' },
    ],
    wins: [{ id: 'w1', family_id: 'f1', member_id: 'm-mom', text: 'A good day' }],
    push_tokens: [{ token: 'T-mom', user_id: 'u-mom', locale: 'en' }, { token: 'T-ray', user_id: 'u-ray', locale: 'en' }, { token: 'T-new', user_id: 'u-new', locale: 'en' }],
  };
  const claims = new Set<string>();
  const rpcs: string[] = [];
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let one = false;
    const q: any = {
      select: () => q, order: () => q, limit: () => q,
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
      in: (c: string, vs: unknown[]) => (f.push((r) => vs.includes(r[c])), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      then: (res: any) => { const m = (tables[t] ?? []).filter((r) => f.every((fn) => fn(r))); res({ data: one ? m[0] ?? null : m, error: null }); },
    };
    return q;
  };
  let caller = 'u-new';
  const db = {
    from,
    rpc: async (name: string, args: Row) => {
      rpcs.push(name);
      if (name === 'claim_push') {
        if (o.claim === 'missing') return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.claim_push(p_event, p_key) in the schema cache' } };
        if (o.claim === 'missing42883') return { data: null, error: { code: '42883', message: 'function public.claim_push(text, text) does not exist' } };
        if (o.claim === 'down') return { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
        const key = `${args.p_event}:${args.p_key}`;
        if (claims.has(key)) return { data: false, error: null };
        claims.add(key);
        return { data: true, error: null };
      }
      if (name === 'release_push_claim') claims.delete(`${args.p_event}:${args.p_key}`);
      return { data: null, error: null };
    },
    auth: { getUser: async () => ({ data: { user: { id: caller } } }) },
  };
  const pushes: Row[] = [];
  let handler: any;
  const env: Record<string, string> = { SUPABASE_URL: 'http://x', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'a' };
  const mod = loadModule('supabase/functions/notify/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/email.ts': { esc: (s: string) => s, sendEach: async () => ({ sent: 0, failed: 0 }) },
    '../_shared/pause.ts': { pauseText: () => '' },
    '../_shared/push.ts': { sendPush: async (_a: unknown, msgs: Row[]) => (pushes.push(...msgs), { sent: msgs.length, failed: 0, dead: [] }) },
  }, { Deno: { serve: (h: any) => (handler = h), env: { get: (k: string) => env[k] } } });
  const call = async (event = 'member_pending', id = 'm-new', as = 'u-new') => {
    caller = as;
    const e = console.error; console.error = () => {};
    try {
      const r: Response = await handler(new Request('http://x/notify', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ event, id }) }));
      return { status: r.status, body: await r.json() };
    } finally { console.error = e; }
  };
  return { call, pushes, rpcs, claims, mod, tables };
}

const today = () => new Date().toISOString().slice(0, 10);

test('notify join request: the parents hear once per request, however often it is asked for', async () => {
  const h = setup();
  const first = await h.call();
  assert.equal(first.status, 200);
  assert.equal(first.body.sent, 1);
  assert.deepEqual(h.pushes.map((p) => p.to), ['T-mom'], 'the approver, never the person asking');
  assert.equal(h.pushes[0].body, 'Sam asked to join your family. Open FamilyBridge to approve.');
  for (let i = 0; i < 3; i++) {
    const again = await h.call();
    assert.equal(again.status, 200);
    assert.equal(again.body.sent, 0);
  }
  assert.equal(h.pushes.length, 1, 'no second push for the same request');
  assert.ok(h.claims.has(`member_pending:f1:u-new:${today()}`), 'claimed by family, account and day');
});

test('notify join request: cancelling and asking again the same day is not a new push; another day is', async () => {
  const h = setup();
  assert.equal((await h.call()).body.sent, 1);
  // cancel_pending_request deletes the row and join_family makes a new one, with a new id and any name they like.
  for (let i = 2; i < 6; i++) {
    const row = h.tables.family_members.find((m) => m.user_id === 'u-new')!;
    row.id = `m-new-${i}`;
    row.name = `Message number ${i}`;
    const again = await h.call('member_pending', row.id);
    assert.equal(again.status, 200);
    assert.equal(again.body.sent, 0, 'the same account asking the same family again today');
  }
  assert.equal(h.pushes.length, 1);
  // Yesterday's claim doesn't hold today: a real second ask the next day is told.
  const { pendingOnceKey } = h.mod;
  assert.equal(pendingOnceKey('f1', 'u-new', new Date('2026-12-02T23:59:59Z')), 'f1:u-new:2026-12-02');
  assert.equal(pendingOnceKey('f1', 'u-new', new Date('2026-12-03T00:00:00Z')), 'f1:u-new:2026-12-03');
  h.claims.clear();
  h.claims.add(`member_pending:${pendingOnceKey('f1', 'u-new', new Date(Date.now() - 864e5))}`);
  assert.equal((await h.call('member_pending', 'm-new-5')).body.sent, 1, 'asked again another day');
  assert.equal(h.pushes.length, 2);
  // Another family, or another account, has its own claim.
  assert.notEqual(pendingOnceKey('f2', 'u-new', new Date()), pendingOnceKey('f1', 'u-new', new Date()));
  assert.notEqual(pendingOnceKey('f1', 'u-other', new Date()), pendingOnceKey('f1', 'u-new', new Date()));
});

test('notify join request: a long name is cut to a name\'s length and kept on one line', async () => {
  const h = setup({ name: `Call  this\nnumber now ${'x'.repeat(300)}` });
  assert.equal((await h.call()).status, 200);
  const body: string = h.pushes[0].body;
  assert.ok(body.startsWith('Call this number now x'), body.slice(0, 40));
  assert.ok(body.endsWith(' asked to join your family. Open FamilyBridge to approve.'));
  assert.equal(Array.from(body).length, 60 + ' asked to join your family. Open FamilyBridge to approve.'.length);
});

for (const claim of ['missing', 'missing42883'] as const) {
  test(`notify: a database without claim_push (${claim}) still gets the push, sent without the claim`, async () => {
    const h = setup({ claim });
    const r = await h.call('win', 'w1', 'u-mom');
    assert.equal(r.status, 200);
    assert.equal(r.body.sent, 1);
    assert.deepEqual(h.pushes.map((p) => p.to), ['T-ray']);
    assert.ok(!h.rpcs.includes('release_push_claim'), 'nothing to give back');
    const join = await h.call();
    assert.equal(join.status, 200);
    assert.equal(join.body.sent, 1);
    assert.deepEqual(h.pushes.map((p) => p.to), ['T-ray', 'T-mom']);
  });
}

test('notify: any other failure of the claim is still an error the app can try again', async () => {
  const h = setup({ claim: 'down' });
  const r = await h.call();
  assert.equal(r.status, 503);
  assert.equal(h.pushes.length, 0);
});

test('notify: missingFunction names only a function that is not there', () => {
  const { missingFunction } = setup().mod;
  assert.equal(missingFunction({ code: 'PGRST202', message: 'x' }), true);
  assert.equal(missingFunction({ code: '42883', message: 'x' }), true);
  assert.equal(missingFunction({ code: null, message: 'Could not find the function public.claim_push in the schema cache' }), true);
  assert.equal(missingFunction({ code: '42501', message: 'permission denied for function claim_push' }), false);
  assert.equal(missingFunction({ code: '57014', message: 'timeout' }), false);
  assert.equal(missingFunction(null), false);
});
