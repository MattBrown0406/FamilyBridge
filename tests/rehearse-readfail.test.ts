import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failDb } from './helpers/faildb';
import { loadModule } from './helpers/module';

// rehearse start: a failed read must not be saved into the session as "your loved one" with no boundaries, and a
// failed count must not be read as 0 (the daily limit unchecked).
type Row = Record<string, any>;

function setup(fail: (t: string, op: string, n: number) => boolean, premiumFails = false) {
  const tables: Record<string, Row[]> = {
    family_members: [
      { id: 'me', family_id: 'f1', user_id: 'u1', name: 'Pat Lee', role: 'parent', relation: 'Mom', status: 'active' },
      { id: 'lo', family_id: 'f1', user_id: null, name: 'Jordan Lee', role: 'recovery', relation: 'son', status: 'active', left_at: null },
    ],
    boundaries: [
      { family_id: 'f1', if_text: 'you ask for cash', then_text: 'I will buy groceries instead', agreements: { me: 'agree' } },
      { family_id: 'f1', if_text: 'you come home high', then_text: 'you sleep elsewhere', agreements: { me: 'disagree' } },
    ],
    rehearsal_sessions: [],
  };
  const d = failDb(tables, fail);
  const client = {
    from: d.from,
    rpc: async (name: string) => (premiumFails && name === 'family_is_premium' ? { data: null, error: { message: 'timeout' } } : { data: true, error: null }),
    auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) },
  };
  class Anthropic { static RateLimitError = class extends Error {}; messages = { create: async () => { throw new Error('no AI in start'); } }; }
  let handler: any;
  loadModule('supabase/functions/rehearse/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true },
    'npm:@supabase/supabase-js@2': { createClient: () => client },
    '../_shared/plus.ts': { plusRequired: () => new Response('plus', { status: 403 }) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const call = async () => {
    const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ action: 'start', familyId: 'f1', temperament: 'defensive', topic: 'money' }) }));
    return r.status;
  };
  return { call, tables };
}

const cases: [string, (t: string, op: string, n: number) => boolean][] = [
  ['the recovery-member read', (t, op, n) => t === 'family_members' && op === 'select' && n === 2],
  ['the boundaries read', (t, op) => t === 'boundaries' && op === 'select'],
  ['the family members read (for agreements)', (t, op, n) => t === 'family_members' && op === 'select' && n === 3],
  ['the daily count', (t, op, n) => t === 'rehearsal_sessions' && op === 'select' && n === 1],
  ['the re-count after saving', (t, op, n) => t === 'rehearsal_sessions' && op === 'select' && n === 2],
];
for (const [what, fail] of cases) {
  test(`rehearse start: when ${what} fails, it answers 502 and leaves no session`, async () => {
    const h = setup(fail);
    assert.equal(await h.call(), 502);
    assert.equal(h.tables.rehearsal_sessions.length, 0);
  });
}

test('rehearse start: with reads working, the session keeps the loved one and the boundaries', async () => {
  const h = setup(() => false);
  assert.equal(await h.call(), 200);
  const ctx = h.tables.rehearsal_sessions[0].context;
  assert.equal(ctx.lovedName, 'Jordan');
  assert.equal(ctx.boundaries.length, 1);
});

test('rehearse start: only boundaries every answering member agreed to count as agreed; the rest are proposed', async () => {
  const h = setup(() => false);
  // A second member with an account who hasn't answered: nothing is agreed by everyone yet.
  h.tables.family_members.push({ id: 'dad', family_id: 'f1', user_id: 'u2', name: 'Sam', role: 'parent', status: 'active', left_at: null });
  assert.equal(await h.call(), 200);
  const ctx = h.tables.rehearsal_sessions[0].context;
  assert.deepEqual(ctx.boundaries, []);
  assert.equal(ctx.proposed.length, 2);
  // Once they agree too (a removed member and someone without an account don't count), the first is agreed.
  const k = setup(() => false);
  k.tables.family_members.push({ id: 'dad', family_id: 'f1', user_id: 'u2', name: 'Sam', role: 'parent', status: 'active', left_at: null },
    { id: 'gone', family_id: 'f1', user_id: 'u3', name: 'Al', role: 'parent', status: 'active', left_at: '2026-10-01' });
  k.tables.boundaries[0].agreements.dad = 'agree';
  assert.equal(await k.call(), 200);
  const c2 = k.tables.rehearsal_sessions[0].context;
  assert.deepEqual(c2.boundaries, ['If you ask for cash, then I will buy groceries instead.']);
  assert.deepEqual(c2.proposed, ['If you come home high, then you sleep elsewhere.']);
});

test('rehearse start: a failed Plus check answers 502 (like the other failed reads), not the upgrade answer', async () => {
  const h = setup(() => false, true);
  assert.equal(await h.call(), 502);
  assert.equal(h.tables.rehearsal_sessions.length, 0);
});

test('conversation practice recognizes Spanish family relationships ending in an accent', () => {
  const practice = loadModule('src/lib/rehearse.ts', { '@/i18n': {}, '@/lib/supabase': {}, '@/lib/responseLike': {} });
  for (const [relation, gender] of [['Mi papá', 'male'], ['Mi mamá', 'female'], ['PAPA\u0301', 'male']]) {
    assert.equal(practice.guessGender(relation), gender);
    assert.equal(practice.guessAge(relation), 'older');
  }
  assert.equal(practice.guessGender('stepmotherhood'), null);
});
