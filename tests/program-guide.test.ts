import { test } from 'node:test';
import assert from 'node:assert/strict';
import { complete, editAnswer, selectedOption, forms, trends, type Submission } from '../src/lib/programGuide';
import { loadModule } from './helpers/module';

test('boundaries require an agreed example, effectiveness and a change for either kind of harm', () => {
  const base = { agreement: 'No cash', effect: 'mixed', enabled: 'no', harmed: 'no', change: '' };
  assert.ok(complete('boundary', base));
  for (const field of ['enabled', 'harmed']) {
    assert.equal(complete('boundary', { ...base, [field]: 'yes' }), false);
    assert.equal(complete('boundary', { ...base, [field]: 'yes', change: 'Pause before answering' }), true);
  }
  assert.equal(complete('boundary', { ...base, effect: '' }), false);
  assert.equal(complete('assessment', Object.fromEntries(forms.assessment.map((k) => [k, '6']))), false);
});
test('switching agreements clears the other boundary’s answers and proposed change', () => {
  const first = { agreement: 'Rent → No cash', effect: 'mixed', enabled: 'yes', harmed: 'no', change: 'Call first' };
  assert.deepEqual(editAnswer('boundary', first, 'agreement', first.agreement), first);
  const next = editAnswer('boundary', first, 'agreement', 'Sleep → No late calls');
  assert.deepEqual(next, { agreement: 'Sleep → No late calls', effect: '', enabled: '', harmed: '', change: '' });
  assert.equal(complete('boundary', next), false);
  assert.equal(editAnswer('boundary', first, 'enabled', 'no').change, '');
});

test('the selected occurrence survives reordered results until the server withdraws it', () => {
  const a = { id: 'a', name: 'First' },
    b = { id: 'b', name: 'Later' };
  assert.equal(selectedOption([a, b], 'b'), 'b');
  assert.equal(selectedOption([b, a], 'a'), 'a');
  assert.equal(selectedOption([a], 'b'), 'a');
  assert.equal(selectedOption([], 'a'), '');
});

test('personal trends compare submitted weeks for the same person, including gaps', () => {
  const row = (author: string, ref: string, sleep: string): Submission => ({
    id: ref,
    author,
    name: author,
    ref,
    data: { sleep },
    recipient: null,
    ai: false,
    aggregate: false,
    reply: null,
  });
  const results = trends([row('A', '2027-03-01', '2'), row('B', '2027-03-08', '1'), row('A', '2027-03-15', '4')]);
  assert.equal(results[0].last.data.sleep, '4');
  assert.equal(results[0].prev.data.sleep, '2');
  assert.equal(results[1].prev, undefined);
});
type Data = Record<string, any>;
function endpoint(opts: Data = {}) {
  const calls: Data[] = [];
  const gates: string[] = [];
  let handler!: (r: Request) => Promise<Response>;
  let authorizations = 0;
  const sb = {
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: 'test',
            user_metadata: { ai_consent_at: ++authorizations > (opts.limit ?? Infinity) ? null : 'ok' },
          },
        },
      }),
    },
    rpc: async (name: string, { p_action }: Data) => {
      assert.equal(name, 'program_guide');
      gates.push(p_action.op);
      const snapshot = {
        ai: true,
        items: opts.items ?? [{ author: 'secret-id', name: 'Private name', ref: '', data: { goal: 'Listen' } }],
        sources: [{ title: 'Handbook', body: 'Weekday visits.\n\nCall the front desk.' }],
        period: '2026-Q4',
      };
      return { data: opts.deny || (opts.revoked && p_action.op === 'recheck') ? null : snapshot };
    },
  };
  class AI {
    messages = {
      create: async (input: Data) => {
        calls.push(input);
        return {
          stop_reason: opts.stop ?? 'end_turn',
          content: [{ type: 'text', text: JSON.stringify(opts.answer ?? { text: 'Draft' }) }],
        };
      },
    };
  }
  loadModule(
    'supabase/functions/program-guide/index.ts',
    {
      'npm:@supabase/supabase-js@2': { createClient: () => sb },
      'npm:@anthropic-ai/sdk@0.137.0': AI,
    },
    {
      Deno: {
        serve: (fn: typeof handler) => {
          handler = fn;
        },
        env: { get: () => 'test' },
      },
    },
  );
  const invoke = (payload: Data) =>
    handler(
      new Request('https://synthetic.invalid', {
        method: 'POST',
        headers: { Authorization: 'Bearer synthetic' },
        body: JSON.stringify({ org: 'o', link: 'l', staff: false, ...payload }),
      }),
    );
  return { calls, gates, invoke };
}
test('liaison quotes an approved passage exactly, never a generated policy', async () => {
  for (const passage of [1, -1, 13, '1']) {
    const api = endpoint({ answer: { passage, text: 'invented' } });
    const res = await api.invoke({ kind: 'liaison', question: 'Who should I call?' });
    assert.deepEqual(
      await res.json(),
      passage === 1 ? { text: 'Call the front desk.', source: 'Handbook' } : { unanswered: true },
    );
    assert.deepEqual(api.gates, ['ai', 'recheck']);
    assert.doesNotMatch(JSON.stringify(api.calls), /Private name|secret-id|Listen/);
  }
});
test('AI uses the authorized projection only, excluding IDs, names, other sessions and client answers', async () => {
  const api = endpoint({
    items: [
      { author: 'secret-id', name: 'Private name', ref: 'session-1', data: { goal: 'Listen' } },
      { author: 'B', ref: 'session-2', data: { goal: 'Not permitted' } },
    ],
  });
  const res = await api.invoke({ kind: 'session', staff: true, ref: 'session-1', data: 'Fake data', language: 'es' });
  assert.equal(res.status, 200);
  const input = JSON.stringify(api.calls);
  assert.match(input, /Listen/);
  assert.match(input, /Spanish/);
  assert.doesNotMatch(input, /Private name|secret-id|Not permitted|session-1|Fake data|Handbook/);
});
test('no AI release after a stale permission, consent withdrawal, empty scope or incomplete model output', async () => {
  for (const opts of [
    { limit: 0 },
    { limit: 1 },
    { deny: true },
    { revoked: true },
    { items: [] },
    { stop: 'schema_enforcement_failed' },
    { stop: 'max_tokens' },
  ]) {
    const api = endpoint(opts);
    const r = await api.invoke({ kind: 'boundary' });
    assert.ok([403, 422].includes(r.status));
    assert.deepEqual(await r.json(), {});
    if (opts.limit === 0 || opts.deny || opts.items) assert.equal(api.calls.length, 0);
  }
});
test('program document import excludes file names and stays a draft', async () => {
  const api = endpoint();
  const files = [{ media_type: 'application/pdf', data: 'YWJj', name: 'Private name' }];
  const response = await api.invoke({ kind: 'library', staff: true, link: null, files });
  assert.deepEqual(await response.json(), { text: 'Draft' });
  assert.deepEqual(api.gates, ['ai', 'recheck']);
  assert.doesNotMatch(JSON.stringify(api.calls), /Private name/);
  assert.equal((await api.invoke({ kind: 'session', files })).status, 400);
});
test('all guide prompts use the same model and distinguish unknowns and confirmed misses', async () => {
  for (const kind of ['rehearsal', 'barrier', 'assessment', 'boundary', 'report']) {
    const api = endpoint(kind === 'report' ? { items: [{ metric: 'alumni', families: 12, category: '2026-10' }] } : {});
    const r = await api.invoke({ kind, staff: kind === 'report', link: kind === 'report' ? null : 'l' });
    assert.equal(r.status, 200);
    assert.match(api.calls[0].system, /unknowns from confirmed misses/);
    assert.match(api.calls[0].system, /allow time/);
  }
});
