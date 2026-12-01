import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failDb } from './helpers/faildb';
import { loadModule } from './helpers/module';
import { sharedPause } from './helpers/shared-pause';

// The loved one often has no account of their own: pushes that name them find them among every current member (a
// removed row, kept for its history, isn't them any more).
type Row = Record<string, any>;

function setup() {
  const today = new Date().toISOString().slice(0, 10);
  const tables: Record<string, Row[]> = {
    families: [{ id: 'f1', came_home: { from: 'detox', day: today } }],
    family_members: [
      { id: 'me', family_id: 'f1', user_id: 'u1', name: 'Pat', role: 'parent', status: 'active', left_at: null },
      { id: 'dad', family_id: 'f1', user_id: 'u2', name: 'Lee', role: 'parent', status: 'active', left_at: null },
      { id: 'old', family_id: 'f1', user_id: null, name: 'Old Row', role: 'recovery', status: 'active', left_at: '2026-01-01' },
      { id: 'sam', family_id: 'f1', user_id: null, name: 'Sam', role: 'recovery', status: 'active', left_at: null },
    ],
    trust_steps: [{ id: 't1', family_id: 'f1', status: 'earned', title: 'The car on weekends' }],
    push_tokens: [{ user_id: 'u2', token: 'T-dad', locale: 'en' }],
  };
  const d = failDb(tables);
  const pushed: Row[] = [];
  let handler: any;
  loadModule('supabase/functions/notify/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => ({ from: d.from, rpc: async () => ({ data: true, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } }) },
    '../_shared/email.ts': { esc: (s: string) => s, sendEach: async () => ({ sent: 0, failed: 0 }) },
    '../_shared/pause.ts': sharedPause(),
    '../_shared/push.ts': { sendPush: async (_a: unknown, m: Row[]) => (pushed.push(...m), { sent: m.length, failed: 0, dead: [] }) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const call = async (event: string, id: string) => {
    const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ event, id }) }));
    return r.status;
  };
  return { call, pushed };
}

test('notify: "is home" and "earned something back" name a loved one who has no account', async () => {
  const h = setup();
  assert.equal(await h.call('came_home', 'f1'), 200);
  // Round 67: without the place (detox here), which stays in the app.
  assert.equal(h.pushed[0]?.title, 'Sam is home');
  assert.equal(await h.call('trust_earned', 't1'), 200);
  assert.equal(h.pushed[1]?.title, 'Sam earned something back 🎉');
});
