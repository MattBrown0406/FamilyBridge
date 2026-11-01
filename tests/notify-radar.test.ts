import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failDb } from './helpers/faildb';
import { loadModule } from './helpers/module';
import { sharedPause } from './helpers/shared-pause';

// Early-warning radar huddle alert (at most once every 3 days): a failed read, or no push accepted, must not leave
// radar_alert_at stamped, or the family's safety alert is silenced for 3 days.
type Row = Record<string, any>;

function setup(o: { fail?: (t: string, op: string, n: number) => boolean; accepted?: boolean; radarAt?: string | null } = {}) {
  const now = new Date().toISOString();
  const tables: Record<string, Row[]> = {
    families: [{ id: 'f1', radar_alert_at: o.radarAt ?? null }],
    family_members: [
      { id: 'me', family_id: 'f1', user_id: 'u1', name: 'Pat', role: 'parent', status: 'active' },
      { id: 'dad', family_id: 'f1', user_id: 'u2', name: 'Lee', role: 'parent', status: 'active' },
    ],
    warning_observations: [
      { id: 'w1', family_id: 'f1', member_id: 'me', sign: 'Isolating', created_at: now },
      { id: 'w2', family_id: 'f1', member_id: 'me', sign: 'Money missing', created_at: now },
      { id: 'w3', family_id: 'f1', member_id: 'me', sign: 'Sleeping all day', created_at: now },
    ],
    push_tokens: [{ user_id: 'u2', token: 'ExponentPushToken[x]', locale: 'en' }],
  };
  const d = failDb(tables, o.fail ?? (() => false));
  const pushed: Row[] = [];
  let handler: any;
  loadModule('supabase/functions/notify/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => ({ from: d.from, auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }), admin: { getUserById: async () => ({ data: { user: null } }) } } }) },
    '../_shared/email.ts': { esc: (s: string) => s, sendEach: async () => ({ sent: 0, failed: 0 }) },
    '../_shared/pause.ts': sharedPause(),
    '../_shared/push.ts': { sendPush: async (_a: unknown, m: Row[]) => (o.accepted === false ? { sent: 0, failed: m.length, dead: [] } : (pushed.push(...m), { sent: m.length, failed: 0, dead: [] })) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const call = async () => {
    const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ event: 'warning_sign', id: 'w3' }) }));
    return { status: r.status, body: await r.json() };
  };
  return { call, tables, pushed, radarAt: () => tables.families[0].radar_alert_at };
}

test('radar: a failed helpers read answers 5xx and leaves radar_alert_at unset; the next sign alerts', async () => {
  const h = setup({ fail: (t, op, n) => t === 'family_members' && op === 'select' && n === 2 });
  const r = await h.call();
  assert.ok(r.status >= 500, String(r.status));
  assert.equal(h.radarAt(), null);
  const again = await h.call();
  assert.equal(again.body.sent, 1);
  assert.ok(h.radarAt());
});

test('radar: a failed push_tokens read puts radar_alert_at back', async () => {
  const h = setup({ fail: (t, op) => t === 'push_tokens' && op === 'select' });
  const r = await h.call();
  assert.ok(r.status >= 500, String(r.status));
  assert.equal(h.radarAt(), null);
});

test('radar: a push Expo refuses puts radar_alert_at back to its previous value', async () => {
  const old = new Date(Date.now() - 5 * 864e5).toISOString();
  const h = setup({ accepted: false, radarAt: old });
  const r = await h.call();
  assert.equal(r.status, 502);
  assert.equal(h.radarAt(), old);
});

test('radar: an alert sent within 3 days is not sent again; one sent is kept', async () => {
  const h = setup();
  assert.equal((await h.call()).body.sent, 1);
  const stamped = h.radarAt();
  assert.ok(stamped);
  assert.equal((await h.call()).body.sent, 0);
  assert.equal(h.radarAt(), stamped);
  assert.equal(h.pushed.length, 1);
});

test('radar: a failed read of the week\'s signs answers 503 (not "too few signs") and the retry alerts', async () => {
  const h = setup({ fail: (t, op, n) => t === 'warning_observations' && op === 'select' && n === 2 });
  const r = await h.call();
  assert.equal(r.status, 503);
  assert.equal(h.radarAt(), null);
  const again = await h.call();
  assert.equal(again.body.sent, 1);
});
