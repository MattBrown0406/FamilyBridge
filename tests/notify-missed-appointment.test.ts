// "Missed appointment — a good moment for a calm check-in" is for the helpers: the person who missed it isn't sent it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';
import { sharedPause } from './helpers/shared-pause';

type Row = Record<string, any>;

function setup(caller = 'u-al') {
  const tables: Record<string, Row[]> = {
    appointments: [{ id: 'a1', family_id: 'f1', member_id: 'm-sam', status: 'missed', kind: 'therapy', title: '' }],
    family_members: [
      { id: 'm-al', family_id: 'f1', user_id: 'u-al', name: 'Al', role: 'parent', status: 'active' },
      { id: 'm-mom', family_id: 'f1', user_id: 'u-mom', name: 'Mom', role: 'parent', status: 'active' },
      { id: 'm-sam', family_id: 'f1', user_id: 'u-sam', name: 'Sam', role: 'recovery', status: 'active' },
    ],
    push_tokens: [{ token: 'T-al', user_id: 'u-al', locale: 'en' }, { token: 'T-mom', user_id: 'u-mom', locale: 'en' }, { token: 'T-sam', user_id: 'u-sam', locale: 'es' }],
  };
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
  const db = { from, rpc: async () => ({ data: true, error: null }), auth: { getUser: async () => ({ data: { user: { id: caller } } }) } };
  const pushes: Row[] = [];
  let handler: any;
  const env: Record<string, string> = { SUPABASE_URL: 'http://x', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'a' };
  loadModule('supabase/functions/notify/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/email.ts': { esc: (s: string) => s, sendEach: async () => ({ sent: 0, failed: 0 }) },
    '../_shared/pause.ts': sharedPause(),
    '../_shared/push.ts': { sendPush: async (_a: unknown, msgs: Row[]) => (pushes.push(...msgs), { sent: msgs.length, failed: 0, dead: [] }) },
  }, { Deno: { serve: (h: any) => (handler = h), env: { get: (k: string) => env[k] } } });
  const call = async () => {
    const r: Response = await handler(new Request('http://x/notify', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ event: 'appointment_missed', id: 'a1' }) }));
    return r.status;
  };
  return { call, pushes };
}

test('notify appointment_missed: the helpers get the check-in nudge; the person who missed it does not', async () => {
  const h = setup();
  assert.equal(await h.call(), 200);
  assert.deepEqual(h.pushes.map((p) => p.to).sort(), ['T-mom'], 'not Sam (who missed it), not Al (who marked it)');
  assert.match(h.pushes[0].body, /^Sam missed .*calm check-in/);
});
