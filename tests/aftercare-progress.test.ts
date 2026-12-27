import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  move,
  occurrences,
  reports,
  rateLabel,
  validItem,
  type Tracked,
  type CarePlan,
} from '../src/lib/aftercareProgress';
import { loadModule } from './helpers/module';

const start = '2028-02-25';
const date = (n: number) => move(start, n);
function task(interval = 1, target = 1, offset = 0): Tracked {
  return {
    id: 'a',
    label: 'Call mentor',
    first: date(offset),
    last: date(interval ? 364 : offset),
    interval,
    target,
    entries: {},
    shared: [],
  };
}
function plan(days: number, item = task()): CarePlan {
  return {
    episode: 'abc',
    today: date(days),
    zone: 'America/New_York',
    discharge: start,
    role: 'provider',
    publish: false,
    published: true,
    sharingVersion: null,
    subject: null,
    ai: false,
    ttl: 30,
    tasks: [item],
    people: null,
  };
}
const entry = (done: number, missed: number) => ({ done, missed, revision: 1 });

test('schedules honor one-time, inclusive final deadlines, leap day and calendar days across DST', () => {
  assert.deepEqual(
    occurrences([task(0)]).map((r) => r.due),
    [start],
  );
  assert.deepEqual(
    occurrences([{ ...task(7), last: date(14) }]).map((r) => r.due),
    ['2028-03-10', '2028-03-03', start],
  );
  assert.equal(occurrences([task()]).length, 365);
  assert.equal(date(4), '2028-02-29');
  assert.equal(date(21), '2028-03-17');
  assert.ok(validItem(task(14), start));
  for (const invalid of [
    { first: date(-1) },
    { target: 8 },
    { target: 0 },
    { target: 1.5 },
    { last: date(365) },
    { first: '2028-02-30' },
    { label: '  ' },
    { interval: 0 },
    { interval: 5 },
  ]) {
    assert.equal(validItem({ ...task(), ...invalid }, start), false);
  }
});

test('partial weekly targets track omissions separately and late corrections replace past outcomes', () => {
  const t = task(7, 3, 6);
  t.entries[date(6)] = entry(1, 1);
  const r = reports(plan(7, t));
  const week = r.summarize(r.weeks[0]);
  assert.equal(week.due, 3);
  assert.equal(week.missed, 1);
  assert.equal(week.unknown, 1);
  assert.equal(week.rate, 50);
  assert.equal(week.known, 2);
  assert.equal(r.recent.length, 1);
  t.entries[date(6)] = entry(3, 0);
  const corrected = reports(plan(7, t));
  assert.equal(corrected.current.rate, 100);
  assert.deepEqual(corrected.gaps, []);
  assert.deepEqual(corrected.recent, []);
});

test('silence never creates a miss or a decline, and today is open', () => {
  const r = reports(plan(14));
  assert.equal(r.current.rate, null);
  assert.equal(r.current.unknown, 14);
  assert.equal(r.current.missed, 0);
  assert.equal(r.due.length, 15);
  assert.equal(r.gaps.length, 14);
  assert.deepEqual(r.declines, []);
  assert.equal(reports(plan(-3)).current.due, 0);
  assert.equal(reports(plan(6)).weeks.length, 0);
});

test('two comparable complete weeks can signal a decline, missing data cannot', () => {
  const t = task(7, 3, 6);
  t.entries[date(6)] = entry(3, 0);
  t.entries[date(13)] = entry(2, 0);
  assert.equal(reports(plan(14, t)).declines.length, 0);
  assert.equal(reports(plan(14, t)).lessReporting, true);
  t.entries[date(13)] = entry(2, 1);
  assert.equal(reports(plan(13, t)).declines.length, 0);
  assert.equal(reports(plan(13, t)).recent.length, 1);
  assert.equal(reports(plan(14, t)).declines.length, 1);
  assert.equal(reports(plan(14, t)).lessReporting, false);
  assert.equal(reports(plan(15, t)).current.rate, 83);
});

test('only closed weekly and cumulative report windows appear, with exact cutoffs', () => {
  for (const n of [30, 60, 90]) {
    const before = reports(plan(n - 1));
    assert.equal(
      before.milestones.some((p) => p.days === n),
      false,
    );
    const r = reports(plan(n));
    assert.equal(r.weeks.length, Math.floor(n / 7));
    const milestone = r.milestones.find((p) => p.days === n)!;
    assert.equal(r.summarize(milestone).due, n);
    assert.equal(milestone.end, date(n - 1));
  }
  const family = reports({ ...plan(92), role: 'family' });
  assert.equal(family.weeks.length, 13);
  assert.deepEqual(family.milestones, []);
  assert.equal(reports(plan(1000)).current.due, 365);
});

type Row = Record<string, any>;
function runEdge(opts: Row = {}) {
  const calls: Row[] = [];
  let handler!: (req: Request) => Promise<Response>;
  const user = { user_metadata: { ai_consent_at: opts.consent ?? true } };
  const fake = {
    auth: { getUser: async () => ({ data: { user: opts.anonymous ? null : user } }) },
    rpc: async (name: string, args: Row) => {
      assert.equal(name, 'aftercare_progress');
      calls.push(args);
      return { data: args.p_action.op === opts.deny ? null : { discharge: start } };
    },
  };
  const result = {
    label: 'Call sponsor',
    first: start,
    last: start,
    interval: 0,
    target: 1,
    source: 'once',
    private: 'strip',
  };
  class AI {
    messages = {
      create: async (input: Row) => {
        calls.push(input);
        return {
          stop_reason: opts.stop ?? 'end_turn',
          content: [{ type: 'text', text: JSON.stringify({ items: opts.items ?? [result] }) }],
        };
      },
    };
  }
  loadModule(
    'supabase/functions/aftercare-extract/index.ts',
    {
      'npm:@supabase/supabase-js@2': { createClient: () => fake },
      'npm:@anthropic-ai/sdk@0.137.0': AI,
    },
    {
      Deno: {
        serve: (fn: typeof handler) => {
          handler = fn;
        },
        env: { get: () => 'synthetic' },
      },
    },
  );
  const run = () =>
    handler(
      new Request('https://synthetic.invalid', {
        method: 'POST',
        headers: { Authorization: 'Bearer synthetic' },
        body: JSON.stringify({
          link: 'l',
          episode: 'e',
          files: opts.files ?? [{ name: 'sensitive.pdf', media_type: 'application/pdf', data: 'YWJj' }],
        }),
      }),
    );
  return { calls, run };
}

test('AI draft is provider-authorized twice, excludes filenames, and never publishes', async () => {
  const { calls, run } = runEdge();
  const response = await run();
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Cache-Control')!, /no-store/);
  assert.deepEqual(
    calls.map((c) => c.p_action?.op),
    ['extract', undefined, 'recheck'],
  );
  assert.equal(JSON.stringify(calls).includes('sensitive.pdf'), false);
  assert.equal((await response.text()).includes('strip'), false);
});
test('AI rejects invalid uploads, unapproved access, revocation during extraction, and incomplete replies', async () => {
  for (const [opts, status, count] of [
    [{ anonymous: true }, 401, 0],
    [{ consent: false }, 403, 0],
    [{ files: [{ media_type: 'video/mp4', data: 'YWJj' }] }, 400, 0],
    [{ deny: 'extract' }, 403, 1],
    [{ deny: 'recheck' }, 403, 3],
    [{ stop: 'max_tokens' }, 422, 2],
    [{ items: [{}] }, 422, 2],
  ] as const) {
    const { run, calls } = runEdge(opts);
    const response = await run();
    assert.equal(response.status, status);
    assert.equal(calls.length, count);
    assert.equal((await response.text()).includes('sponsor'), false);
  }
});

test('long plans with mixed outcomes never show 100% or 0% by rounding', () => {
  const t = task();
  for (let i = 0; i < 365; i++) t.entries[date(i)] = entry(1, 0);
  t.entries[date(12)] = entry(0, 1);
  const almostAll = reports(plan(365, t)).current;
  assert.equal(rateLabel(almostAll.rate!), '>99');
  assert.ok(almostAll.rate! < 100 && almostAll.rate! > 99);
  for (let i = 0; i < 365; i++) t.entries[date(i)] = entry(0, 1);
  t.entries[date(12)] = entry(1, 0);
  const almostNone = reports(plan(365, t)).current;
  assert.equal(rateLabel(almostNone.rate!), '<1');
  assert.ok(almostNone.rate! > 0 && almostNone.rate! < 1);
});

test('a late confirmation surfaces promptly and a correction clears it', () => {
  const t = task(0);
  t.entries[start] = { ...entry(0, 1), missedOn: date(10) };
  assert.equal(reports(plan(10, t)).recent.length, 1);
  assert.equal(reports(plan(17, t)).recent.length, 0);
  t.entries[start] = entry(0, 0);
  assert.equal(reports(plan(10, t)).recent.length, 0);
  assert.equal(reports(plan(10, t)).current.unknown, 1);
});

test('a single deadline can be reviewed when the AI left its redundant end date blank', async () => {
  const item = { label: 'Contact sponsor', first: start, last: '', interval: 0, target: 1, source: 'once' };
  const { run } = runEdge({ items: [item] });
  const result = await (await run()).json();
  assert.equal(result.items[0].last, start);
  assert.equal(validItem(result.items[0], start), true);
  const conflict = runEdge({ items: [{ ...item, last: date(1) }] });
  const needsReview = await (await conflict.run()).json();
  assert.equal(needsReview.items[0].first, '');
  assert.equal(validItem(needsReview.items[0], start), false);
});
