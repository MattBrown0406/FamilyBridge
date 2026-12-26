import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

const id = (n: number) => 'af000000-0000-0000-0000-' + String(n).padStart(12, '0');
const ticket = { request: id(1), binding: id(2), revision: id(3), topic: 'appointments' };
const until = new Date(Date.now() + 120000).toISOString();
const source = {
  ...ticket,
  event: id(4),
  reviewer: id(5),
  identityVerified: true,
  approved: true,
  status: 'verified',
  code: 'appointment_scheduled',
  at: until,
  until,
  notes: 'Never forward',
  result: 'private',
};
const notice = '42 CFR part 2 prohibits unauthorized use or disclosure of these records.';
type Row = Record<string, any>;
function setup({
  auth = true,
  start = true,
  finish = true,
  sourceReply = source as Row,
  endpoint = 'https://verified.invalid/check',
  offline = false,
  push = true,
} = {}) {
  const calls: Row[] = [];
  const requests: Row[] = [];
  const notifications: Row[] = [];
  const env: Row = {
    SUPABASE_URL: 'http://test',
    SUPABASE_ANON_KEY: 'anon',
    SUPABASE_SERVICE_ROLE_KEY: 'service',
    CLINICAL_VERIFIER_URL: endpoint,
    CLINICAL_VERIFIER_TOKEN: 'synthetic',
    CLINICAL_PUSH_ENABLED: String(push),
    INTERNAL_HOOK_SECRET: 'internal',
  };
  let handler!: (r: Request) => Promise<Response>;
  const admin = {
    auth: { getUser: async () => ({ data: { user: auth ? { id: id(6) } : null } }) },
    rpc: async (name: string, args: Row) => {
      calls.push({ name, ...args });
      if (name === 'begin_clinical_check') return { data: start ? ticket : null };
      assert.equal(name, 'finish_clinical_check');
      return {
        data:
          finish && args.p_result === 'verified'
            ? {
                mode: calls[0].p_notify ? 'notification_authorized' : 'disclosed',
                end: until,
                notice,
                scope: {
                  topic: ticket.topic,
                  purpose: 'support',
                  signer: 'Test',
                  provider: 'Center',
                  recipient: 'you',
                },
              }
            : null,
      };
    },
    from: (table: string) => ({
      select: () => ({
        eq: async (k: string, user: string) => {
          assert.equal(table, 'push_tokens');
          assert.equal(k, 'user_id');
          assert.equal(user, id(6));
          return { data: [{ token: 'demo', locale: 'en', private_previews: false }] };
        },
      }),
    }),
  };
  loadModule(
    'supabase/functions/clinical-updates/index.ts',
    {
      'npm:@supabase/supabase-js@2': { createClient: () => admin },
      '../_shared/push.ts': {
        sendPush: async (_: unknown, m: Row[]) => {
          notifications.push(...m);
          return { sent: m.length };
        },
      },
    },
    {
      Deno: {
        env: { get: (key: string) => env[key] },
        serve: (h: typeof handler) => {
          handler = h;
        },
      },
      fetch: async (url: URL, options: RequestInit) => {
        requests.push({ url: String(url), body: JSON.parse(String(options.body)), redirect: options.redirect });
        if (offline) throw new Error('private');
        return Response.json(sourceReply);
      },
    },
  );
  const call = async (extra: Row = {}, internal = false) => {
    const response = await handler(
      new Request('https://local.invalid', {
        method: 'POST',
        headers: internal ? { 'x-internal-secret': 'internal' } : { Authorization: 'Bearer test' },
        body: JSON.stringify({ release: id(7), topic: 'appointments', ...extra }),
      }),
    );
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    return await response.json();
  };
  return { call, calls, requests, notifications };
}

test('a verified response uses the signed-in recipient and exposes only the approved event, time and notice', async () => {
  const s = setup();
  const data = await s.call({ user: id(22), notes: 'private' });
  assert.equal(s.calls[0].p_user, id(6));
  assert.deepEqual(s.requests, [{ url: 'https://verified.invalid/check', body: ticket, redirect: 'error' }]);
  assert.equal(s.calls[1].p_event, id(4));
  assert.equal(s.calls[1].p_reviewer, id(5));
  assert.equal(data.available, true);
  assert.equal(data.at, until);
  assert.equal(data.notice, notice);
  assert.ok(data.displayMs > 0 && data.displayMs <= 30000);
  assert.deepEqual(Object.keys(data).sort(), [
    'at',
    'available',
    'code',
    'displayMs',
    'end',
    'notice',
    'scope',
    'topic',
  ]);
});
test('no remote request without user authentication, local authorization and a configured HTTPS verifier', async () => {
  for (const options of [{ auth: false }, { start: false }, { endpoint: '' }, { endpoint: 'http://wrong.invalid' }]) {
    const s = setup(options);
    assert.deepEqual(await s.call(), { available: false });
    assert.equal(s.requests.length, 0);
  }
  const s = setup();
  assert.deepEqual(await s.call({ topic: 'substance_use' }), { available: false });
  assert.equal(s.calls.length, 0);
});
test('wrong consent version, missing approval, stale or malformed data, provider outage and a last-second denial all fail closed', async () => {
  for (const patch of [
    { request: id(55) },
    { binding: id(66) },
    { revision: id(77) },
    { topic: 'progress' },
    { code: 'phase_completed' },
    { at: null },
    { at: '2027-02-31T13:00:00.000Z' },
    { until: new Date(0).toISOString() },
    { identityVerified: false },
    { reviewer: 'unknown' },
    { approved: false },
    { status: 'revoked' },
    { notes: 'x'.repeat(5000) },
  ]) {
    const s = setup({ sourceReply: { ...source, ...patch } });
    assert.deepEqual(await s.call(), { available: false });
    assert.equal(s.calls.length, 2);
    if (patch.status === 'revoked') assert.equal(s.calls[1].p_result, 'revoked');
  }
  for (const opts of [{ offline: true }, { finish: false }]) {
    const s = setup(opts);
    assert.deepEqual(await s.call(), { available: false });
    assert.equal(s.notifications.length, 0);
  }
});
test('server-only push is opt-in, requires a new check and contains no clinical data or routing IDs', async () => {
  const msg = { user: id(6), notify: true };
  for (const [opts, internal] of [
    [{}, false],
    [{ push: false }, true],
    [{ finish: false }, true],
  ] as const) {
    const s = setup(opts);
    assert.deepEqual(await s.call(msg, internal), { available: false });
    assert.equal(s.notifications.length, 0);
  }
  const s = setup();
  assert.deepEqual(await s.call(msg, true), { sent: 1 });
  assert.deepEqual(s.notifications, [
    { to: 'demo', title: 'FamilyBridge', body: 'Open FamilyBridge to see an update.', sound: 'default' },
  ]);
});
