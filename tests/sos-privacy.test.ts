import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule } from './helpers/module';
import { sharedPause } from './helpers/shared-pause';
type Row = Record<string, any>;
const tables: Record<string, Row[]> = {
  care_messages: [{ id: 'msg1', family_id: 'f1', org_id: 'o1', sender_staff_id: 's1', sender_member_id: null, urgent: false, text: 'If he is threatening you, leave the house now and call 911.' }],
  organizations: [{ id: 'o1', name: 'Crisis Line', is_crisis_line: true }],
  families: [{ id: 'f1', name: 'Fam' }],
  org_staff: [{ id: 's1', org_id: 'o1', user_id: 'u-pro', name: 'Pro', status: 'active' }],
  family_members: [
    { id: 'm-mom', family_id: 'f1', user_id: 'u-mom', name: 'Mom', role: 'parent', status: 'active' },
    { id: 'm-sam', family_id: 'f1', user_id: 'u-sam', name: 'Sam', role: 'recovery', status: 'active' },
  ],
  push_tokens: [{ token: 'T-mom', user_id: 'u-mom', locale: 'en' }, { token: 'T-sam', user_id: 'u-sam', locale: 'en' }, { token: 'T-pro', user_id: 'u-pro', locale: 'en' }],
};
const from = (t: string) => {
  const f: ((r: Row) => boolean)[] = []; let one = false;
  const q: any = { select: () => q, order: () => q, limit: () => q,
    eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q), in: (c: string, vs: unknown[]) => (f.push((r) => vs.includes(r[c])), q),
    maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
    then: (res: any) => { const m = (tables[t] ?? []).filter((r) => f.every((fn) => fn(r))); res({ data: one ? m[0] ?? null : m, error: null }); } };
  return q;
};
const makeDb = (rpc: any) => ({ rpc, from, auth: { getUser: async () => ({ data: { user: null } }), admin: { getUserById: async () => ({ data: null }) } } });
async function replyPushes(rpc: any) {
  const pushes: Row[] = []; let handler: any;
  const env: Record<string, string> = { SUPABASE_URL: 'http://x', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'a', INTERNAL_HOOK_SECRET: 'sec' };
  loadModule('supabase/functions/notify/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => makeDb(rpc) },
    '../_shared/email.ts': { esc: (s: string) => s, sendEach: async () => ({ sent: 0, failed: 0 }) },
    '../_shared/pause.ts': sharedPause(),
    '../_shared/push.ts': { sendPush: async (_a: unknown, msgs: Row[]) => (pushes.push(...msgs), { sent: msgs.length, failed: 0, dead: [] }) },
  }, { Deno: { serve: (h: any) => (handler = h), env: { get: (k: string) => env[k] } } });
  await handler(new Request('http://x/notify', { method: 'POST', headers: { 'x-internal-secret': 'sec' }, body: JSON.stringify({ event: 'care_message', id: 'msg1', internal: true }) }));
  return pushes.map((p) => p.to).flat();
}

// A reply like "leave the house now" must not land on the phone of the person it may be about.
test('a practice reply kept from the person in recovery isn\'t pushed to them', async () => {
  tables.care_messages[0].hidden_from_recovery = true;
  tables.care_messages[0].answers_member = null;
  const to = await replyPushes(async () => ({ data: null, error: null }));
  assert.ok(to.includes('T-mom'), String(to));
  assert.ok(!to.includes('T-sam'), String(to));
});

test('a reply that answers them is pushed to them', async () => {
  tables.care_messages[0].hidden_from_recovery = true;
  tables.care_messages[0].answers_member = 'm-sam';
  const to = await replyPushes(async () => ({ data: null, error: null }));
  assert.ok(to.includes('T-sam'), String(to));
});

test('an ordinary reply is pushed to the whole family', async () => {
  tables.care_messages[0].hidden_from_recovery = false;
  tables.care_messages[0].answers_member = null;
  const to = await replyPushes(async () => ({ data: null, error: null }));
  assert.ok(to.includes('T-mom') && to.includes('T-sam'), String(to));
});

test('crisis checks cover the check-in note and messages to a practice; a family sharing nothing isn\'t "on track"', async () => {
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync('app/tools/check-in.tsx', 'utf8'), /setCrisis\(looksLikeCrisis\(note\)\)/);
  assert.match(readFileSync('src/components/care/Thread.tsx', 'utf8'), /mineIs === 'family' && looksLikeCrisis\(body\)/);
  const { caseStatus } = loadModule('src/lib/signals.ts', new Proxy({}, { has: () => true, get: () => ({}) }) as any);
  assert.equal(caseStatus([], { chat: false, plan: false }), 'unknown');
  assert.equal(caseStatus([], { chat: true, plan: false }), 'green');
  assert.equal(caseStatus([{ key: 'crisisSession', level: 'medium' }], { chat: false }), 'yellow');
});

test('the practice\'s composer offers who a reply reaches, with the server\'s rule as the default', () => {
  const { replyAudience } = loadModule('src/lib/messageAudience.ts', {});
  const now = Date.parse('2026-11-10T12:00:00Z');
  const members = [{ id: 'mom', role: 'parent' }, { id: 'sam', role: 'recovery' }] as any[];
  const ago = (h: number) => new Date(now - h * 3600e3).toISOString();
  const link = { kind: 'ongoing' } as any;
  // Nothing private: no choice comes up.
  assert.deepEqual(replyAudience([{ senderMemberId: 'mom', at: ago(1) }], members, link, now).options, []);
  // An urgent message from a helper, unanswered 30 hours on: still helpers only, and the practice can choose.
  const urgent = { senderMemberId: 'mom', hiddenFromRecovery: true, at: ago(30) };
  let r = replyAudience([urgent], members, link, now);
  assert.equal(r.auto, 'helpers');
  assert.deepEqual(r.options, ['everyone', 'helpers']);
  // Answered, a day on: routine again, with the choice still there for a while.
  r = replyAudience([urgent, { senderStaffId: 's', at: ago(29) }], members, link, now);
  assert.equal(r.auto, 'everyone');
  assert.deepEqual(r.options, ['everyone', 'helpers']);
  // A session Sam joined: the last writer is the default, either of them can be chosen, and not "everyone".
  const session = { kind: 'crisis', connectedBy: 'mom', expiresAt: new Date(now + 20 * 3600e3).toISOString() } as any;
  r = replyAudience([{ senderMemberId: 'mom', hiddenFromRecovery: true, at: ago(3) }, { senderMemberId: 'sam', hiddenFromRecovery: true, at: ago(1) }], members, session, now);
  assert.equal(r.auto, 'sam');
  assert.deepEqual(r.options, ['helpers', 'sam']);
  // Sam's own session: a helper writing doesn't cut him off, unless her message is urgent.
  const own = { ...session, connectedBy: 'sam' };
  assert.equal(replyAudience([{ senderMemberId: 'mom', hiddenFromRecovery: true, at: ago(1) }], members, own, now).auto, 'sam');
  assert.equal(replyAudience([{ senderMemberId: 'mom', hiddenFromRecovery: true, urgent: true, at: ago(1) }], members, own, now).auto, 'helpers');
  // Sam's own session before anyone has written: to him.
  r = replyAudience([], members, { ...session, connectedBy: 'sam' }, now);
  assert.equal(r.auto, 'sam');
});

test('a loved one added without a phone who later joined: the row with the account is who the family reads', () => {
  const { currentRecovery, recoveryHistoryIds } = loadModule('src/lib/recoveryRows.ts', {});
  const members = [{ id: 'old', name: 'Jordan', role: 'recovery' }, { id: 'real', name: 'jordan ', role: 'recovery', userId: 'u1' }, { id: 'mom', name: 'Ann', role: 'parent', userId: 'u2' }] as any[];
  assert.equal(currentRecovery(members).id, 'real');
  assert.deepEqual(recoveryHistoryIds(members), ['real', 'old']);
  // Someone else in recovery with an account stays someone else.
  assert.deepEqual(recoveryHistoryIds([...members, { id: 'other', name: 'Jordan', role: 'recovery', userId: 'u3' }]), ['real', 'old']);
});

test('the radar reads the row with the account, and anyone else in recovery', () => {
  const src = readFileSync('src/lib/safety.ts', 'utf8');
  assert.match(src, /currentRecovery\(s\.members\)/);
  assert.match(src, /recoveryWatchIds\(s\.members\)/);
  const { recoveryWatchIds } = loadModule('src/lib/recoveryRows.ts', {});
  assert.deepEqual(recoveryWatchIds([{ id: 'a', name: 'Alex', role: 'recovery' }, { id: 's', name: 'Sam', role: 'recovery', userId: 'u' }, { id: 'm', role: 'parent', userId: 'v' }]).sort(), ['a', 's']);
});
