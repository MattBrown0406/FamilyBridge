import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failDb } from './helpers/faildb';
import { loadModule } from './helpers/module';
import { sharedPause } from './helpers/shared-pause';

// Round 67: a push shows on the lock screen (Android shows the text by default), so the family-safety, came-home,
// missed-appointment and money-request pushes say who and that something needs them, and keep the health, legal and
// money detail in the app: no situation, no place they came home from, no appointment name, no amount or purpose.
type Row = Record<string, any>;

function setup() {
  const today = new Date().toISOString().slice(0, 10);
  const tables: Record<string, Row[]> = {
    families: [{ id: 'f1', came_home: { from: 'jail', day: today } }],
    family_members: [
      { id: 'me', family_id: 'f1', user_id: 'u1', name: 'Mom', role: 'parent', status: 'active', left_at: null },
      { id: 'dad', family_id: 'f1', user_id: 'u2', name: 'Lee', role: 'parent', status: 'active', left_at: null },
      { id: 'abu', family_id: 'f1', user_id: 'u3', name: 'Abu', role: 'grandparent', status: 'active', left_at: null },
      { id: 'sam', family_id: 'f1', user_id: null, name: 'Sam', role: 'recovery', status: 'active', left_at: null },
    ],
    family_moments: [{ id: 'mo1', family_id: 'f1', member_id: 'me', told_family: true, situation: 'suicide' }],
    appointments: [{ id: 'a1', family_id: 'f1', member_id: 'sam', status: 'missed', kind: 'psychiatry', title: 'Methadone clinic intake' }],
    finance_requests: [{ id: 'r1', family_id: 'f1', requester_id: 'me', amount: 2500, purpose: 'bail bond', status: 'pending' }],
    push_tokens: [{ user_id: 'u2', token: 'T-en', locale: 'en' }, { user_id: 'u3', token: 'T-es', locale: 'es' }],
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
    pushed.length = 0;
    const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ event, id }) }));
    assert.equal(r.status, 200, event);
    const by = (t: string) => pushed.find((p) => p.to === t)!;
    return { en: by('T-en'), es: by('T-es') };
  };
  return { call };
}

const text = (p: Row) => `${p.title}\n${p.body}`;

test('notify moment: says who needs the family now, with no situation text, in each reader\'s language', async () => {
  const { en, es } = await setup().call('moment', 'mo1');
  assert.deepEqual([en.title, es.title], ['Mom needs the family right now', 'Mom necesita a la familia ahora mismo']);
  assert.match(en.body, /^Open FamilyBridge/);
  assert.match(es.body, /^Abre FamilyBridge/);
  for (const p of [en, es]) assert.doesNotMatch(text(p), /suicid|self-harm|daño|overdos|sobredosis|using|consum/i);
});

test('notify came_home: "Sam is home", without the place they came home from', async () => {
  const { en, es } = await setup().call('came_home', 'f1');
  assert.deepEqual([en.title, es.title], ['Sam is home', 'Sam está en casa']);
  for (const p of [en, es]) assert.doesNotMatch(text(p), /jail|cárcel|detox|desintox|treatment|tratamiento|hospital/i);
});

test('notify appointment_missed: "Sam missed an appointment", without the appointment\'s name or type', async () => {
  const { en, es } = await setup().call('appointment_missed', 'a1');
  assert.match(en.body, /^Sam missed an appointment\. /);
  assert.match(es.body, /^Sam faltó a una cita\. /);
  for (const p of [en, es]) assert.doesNotMatch(text(p), /methadone|clinic|psychiatr|psiquiatr/i);
});

test('notify finance_request: asks for a vote with no amount or purpose', async () => {
  const { en, es } = await setup().call('finance_request', 'r1');
  assert.match(en.body, /^Mom made a money request\./);
  assert.match(es.body, /^Mom hizo una solicitud de dinero\./);
  for (const p of [en, es]) assert.doesNotMatch(text(p), /\$|2,?500|bail|fianza/i);
});
