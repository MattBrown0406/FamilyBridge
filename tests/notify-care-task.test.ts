import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';
import { sharedPause } from './helpers/shared-pause';
type Row = Record<string, any>;
function setup(task: Row, extra: Row[] = []) {
  const tables: Record<string, Row[]> = {
    care_tasks: [task],
    organizations: [{ id: 'o1', name: 'Practice' }],
    families: [{ id: 'f1', name: 'Fam' }],
    org_staff: [{ id: 's1', org_id: 'o1', user_id: 'u-pro', name: 'Pro', status: 'active' }],
    family_members: [
      { id: 'm-mom', family_id: 'f1', user_id: 'u-mom', name: 'Mom', role: 'parent', status: 'active' },
      { id: 'm-gran', family_id: 'f1', user_id: null, name: 'Gran', role: 'grandparent', status: 'active' },
      ...extra,
    ],
    push_tokens: [{ token: 'T-mom', user_id: 'u-mom', locale: 'en' }, { token: 'T-pro', user_id: 'u-pro', locale: 'en' }, { token: 'T-dad', user_id: 'u-dad', locale: 'es' }, { token: 'T-sam', user_id: 'u-sam', locale: 'en' }],
  };
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = []; let one = false;
    const q: any = { select: () => q, order: () => q, limit: () => q,
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q), in: (c: string, vs: unknown[]) => (f.push((r) => vs.includes(r[c])), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      then: (res: any) => { const m = (tables[t] ?? []).filter((r) => f.every((fn) => fn(r))); res({ data: one ? m[0] ?? null : m, error: null }); } };
    return q;
  };
  const db = { from, auth: { getUser: async () => ({ data: { user: null } }), admin: { getUserById: async () => ({ data: null }) } } };
  const pushes: Row[] = []; let handler: any;
  const env: Record<string, string> = { SUPABASE_URL: 'http://x', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'a', INTERNAL_HOOK_SECRET: 'sec' };
  loadModule('supabase/functions/notify/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/email.ts': { esc: (s: string) => s, sendEach: async () => ({ sent: 0, failed: 0 }) },
    '../_shared/pause.ts': sharedPause(),
    '../_shared/push.ts': { sendPush: async (_a: unknown, msgs: Row[]) => (pushes.push(...msgs), { sent: msgs.length, failed: 0, dead: [] }) },
  }, { Deno: { serve: (h: any) => (handler = h), env: { get: (k: string) => env[k] } } });
  const call = async () => { const r: Response = await handler(new Request('http://x/notify', { method: 'POST', headers: { 'x-internal-secret': 'sec' }, body: JSON.stringify({ event: 'care_task', id: 't1' }) })); return { status: r.status, body: await r.json() }; };
  return { call, pushes };
}

// Round 62: a care task for a member with no account of their own (who hasn't left) reaches the members who can act
// for them (can_act_for: the family's current members with an account), naming them. A member who has left is not
// one of those, nor is the practice.
const TASK = { id: 't1', family_id: 'f1', org_id: 'o1', title: 'Call the clinic', created_by_staff_id: 's1' };
const others = [
  { id: 'm-dad', family_id: 'f1', user_id: 'u-dad', name: 'Dad', role: 'parent', status: 'active' },
  { id: 'm-sam', family_id: 'f1', user_id: 'u-sam', name: 'Sam', role: 'sibling', status: 'active', left_at: '2026-10-01T00:00:00Z' },
];

test('care_task: a task for a member with no account goes to those who can act for them, naming them', async () => {
  const h = setup({ ...TASK, assigned_member_id: 'm-gran' }, others);
  assert.equal((await h.call()).status, 200);
  assert.deepEqual(h.pushes.map((p) => p.to).sort(), ['T-dad', 'T-mom']);
  const mom = h.pushes.find((p) => p.to === 'T-mom')!, dad = h.pushes.find((p) => p.to === 'T-dad')!;
  assert.equal(mom.body, 'For Gran: Call the clinic');
  assert.equal(dad.body, 'Para Gran: Call the clinic');
});

test('care_task: a task for a member with an account still goes to them alone; a whole-family task to everyone current', async () => {
  const mine = setup({ ...TASK, assigned_member_id: 'm-mom' }, others);
  await mine.call();
  assert.deepEqual(mine.pushes.map((p) => [p.to, p.body]), [['T-mom', 'Call the clinic']]);
  const all = setup({ ...TASK, assigned_member_id: null }, others);
  await all.call();
  assert.ok(all.pushes.some((p) => p.to === 'T-mom') && all.pushes.some((p) => p.to === 'T-dad'));
});

test('care_task: a task for a no-account member who has left reaches nobody', async () => {
  const h = setup({ ...TASK, assigned_member_id: 'm-old' }, [...others, { id: 'm-old', family_id: 'f1', user_id: null, name: 'Old', role: 'grandparent', status: 'active', left_at: '2026-10-01T00:00:00Z' }]);
  await h.call();
  assert.deepEqual(h.pushes, []);
});

// Round 62: a member who has left (still with an account on the row) is not pushed a whole-family task.
test('care_task: a member who has left is not pushed a whole-family task', async () => {
  const task = setup({ ...TASK, assigned_member_id: null }, others);
  await task.call();
  assert.ok(!task.pushes.some((p) => p.to === 'T-sam'));
  assert.deepEqual(task.pushes.map((p) => p.to).sort(), ['T-dad', 'T-mom']);
});
