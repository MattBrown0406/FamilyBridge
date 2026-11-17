import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { terminalRpc } from './helpers/terminalRpc';
import { loadModule } from './helpers/module';

// Round-5 audit: a lab result saved as a drug test but not linked to its kit (the lab_kits save failed) must not be
// reported as done, and the lab's next update must find and update that result instead of failing on the unique
// (lab_id, external_ref) index forever. The real function runs against an in-memory database.
type Row = Record<string, any>;
const KEY = 'lab-key-0123456789abcdefghij';

function harness(o: { drugTests?: Row[]; memberName?: string; now?: string } = {}) {
  const tables: Record<string, Row[]> = {
    lab_partners: [{ id: 'lab1', name: 'Lab', slug: 'generic', active: true, key_hash: createHash('sha256').update(KEY).digest('hex') }],
    lab_kits: [{ id: 'k1', family_id: 'f1', member_id: 'm1', lab_id: 'lab1', kit_code: 'KIT-1234', status: 'registered', test_id: null }],
    drug_tests: o.drugTests ?? [],
    family_members: [{ id: 'm1', family_id: 'f1', user_id: 'u1', name: o.memberName ?? 'Sam', status: 'active' }],
    push_tokens: [{ user_id: 'u1', token: 'tok', locale: 'en' }],
  };
  let failKitSave = false;
  let n = 0;
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let op = 'select', val: Row = {}, one = false;
    const q: any = {
      select: () => q, single: () => ((one = true), q), maybeSingle: () => ((one = true), q),
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
      in: (c: string, vs: unknown[]) => (f.push((r) => vs.includes(r[c])), q), limit: () => q,
      is: (c: string, v: unknown) => (f.push((r) => (r[c] ?? null) === v), q),
      insert: (v: Row) => ((op = 'insert'), (val = v), q), update: (v: Row) => ((op = 'update'), (val = v), q), delete: () => ((op = 'delete'), q),
      then: (res: any) => {
        const rows = tables[t];
        if (op === 'insert') {
          if (t === 'drug_tests' && rows.some((r) => r.lab_id === val.lab_id && r.external_ref === val.external_ref)) {
            return res({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "drug_tests_lab_ref"' } });
          }
          const row = { id: `t${++n}`, ...val };
          rows.push(row);
          return res({ data: one ? row : [row], error: null });
        }
        if (op === 'update' && t === 'lab_kits' && failKitSave) return res({ data: null, error: { message: 'connection lost' } });
        const m = rows.filter((r) => f.every((fn) => fn(r)));
        if (op === 'update') m.forEach((r) => Object.assign(r, val));
        if (op === 'delete') {
          tables[t] = rows.filter((r) => !m.includes(r));
          // lab_kits.test_id: on delete set null.
          if (t === 'drug_tests') tables.lab_kits.forEach((k) => { if (m.some((x) => x.id === k.test_id)) k.test_id = null; });
        }
        return res({ data: one ? m[0] ?? null : m, error: null });
      },
    };
    return q;
  };
  const pushes: unknown[] = [];
  let handler: any;
  const labs = loadModule('supabase/functions/_shared/labs.ts', {});
  const fetch = async (_u: string, init: { body: string }) => {
    const msgs = JSON.parse(init.body);
    pushes.push(msgs);
    return Response.json({ data: msgs.map(() => ({ status: 'ok' })) });
  };
  const push = loadModule('supabase/functions/_shared/push.ts', {}, { fetch });
  // A fixed clock when the test sets one.
  const RealDate = Date;
  const FixedDate = o.now ? class extends RealDate { constructor(...a: any[]) { super(...((a.length ? a : [o.now]) as [])); } static now() { return new RealDate(o.now!).getTime(); } } : RealDate;
  loadModule('supabase/functions/lab-results/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => ({ from, rpc: terminalRpc(tables, () => failKitSave ? '08006' : undefined) }) },
    '../_shared/labs.ts': labs,
    '../_shared/push.ts': push,
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, fetch, Date: FixedDate });
  const send = async (body: Row) => {
    const r = await handler(new Request('https://x', { method: 'POST', headers: { 'x-lab-key': KEY }, body: JSON.stringify(body) }));
    return { status: r.status, body: await r.json() };
  };
  return { tables, pushes, send, setFailKitSave: (v: boolean) => { failKitSave = v; } };
}

test('lab-results: a failed kit save is reported so the lab retries, and the retry links the saved result', async () => {
  const h = harness();
  h.setFailKitSave(true);
  const r = await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative' });
  assert.equal(r.status, 207);
  assert.equal(r.body.results[0].ok, false);
  assert.equal(h.tables.drug_tests.length, 0, 'failed transition does not save a partial result');
  assert.equal(h.pushes.length, 0, 'the family is told once the result is linked');

  // The lab sends it again (here with a correction): the same result is linked and updated, not duplicated or refused.
  h.setFailKitSave(false);
  const again = await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'positive', analytes: [{ name: 'THC', result: 'positive' }] });
  assert.deepEqual([again.status, again.body.results[0].ok], [200, true]);
  assert.equal(h.tables.drug_tests.length, 1);
  assert.equal(h.tables.drug_tests[0].result, 'positive');
  assert.equal(h.tables.lab_kits[0].test_id, h.tables.drug_tests[0].id);
  assert.equal(h.tables.lab_kits[0].status, 'resulted');
  assert.equal(h.pushes.length, 1, 'the family is told once');
});

test("lab-results: a saved result under the same kit code for another family is never linked", async () => {
  const h = harness({ drugTests: [{ id: 'old', lab_id: 'lab1', external_ref: 'KIT-1234', family_id: 'f-other', member_id: 'm-other', result: 'negative' }] });
  const r = await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'positive' });
  assert.equal(r.body.results[0].ok, false);
  assert.equal(h.tables.lab_kits[0].test_id, null);
  assert.equal(h.tables.drug_tests[0].result, 'negative');
  assert.equal(h.pushes.length, 0);
});

test('lab-results: a corrected result takes the new report link, and an update without one keeps the old', async () => {
  const h = harness();
  await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative', report_url: 'https://lab.test/r/1' });
  assert.equal(h.tables.drug_tests[0].report_url, 'https://lab.test/r/1');
  await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'positive', report_url: 'https://lab.test/r/2' });
  assert.deepEqual([h.tables.drug_tests.length, h.tables.drug_tests[0].result, h.tables.drug_tests[0].report_url], [1, 'positive', 'https://lab.test/r/2']);
  await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'positive' });
  assert.equal(h.tables.drug_tests[0].report_url, 'https://lab.test/r/2');
});

test('lab-results: a correction keeps collection day, specimen and observed unless the lab sends them', async () => {
  const h = harness();
  await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative', specimen: 'urine', collected_at: '2026-09-22T15:00:00Z', observed: true, note: 'screen' });
  await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'positive', analytes: [{ name: 'Fentanyl', result: 'positive' }] });
  const t = h.tables.drug_tests[0];
  assert.deepEqual([t.day, t.kind, t.observed, t.result, t.substances], ['2026-09-22', 'urine', true, 'positive', ['fentanyl']]);
  // Sent: they change.
  await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'positive', specimen: 'hair', collected_at: '2026-09-23T10:00:00Z', observed: false });
  assert.deepEqual([h.tables.drug_tests[0].day, h.tables.drug_tests[0].kind, h.tables.drug_tests[0].observed], ['2026-09-23', 'hair', false]);
});

test('lab-results: a later update without analytes or a note keeps the saved substances and note', async () => {
  const h = harness();
  await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'positive', analytes: [{ name: 'Fentanyl', result: 'positive' }], note: 'Confirmed by LC-MS/MS' });
  await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'positive', report_url: 'https://lab.test/r/9' });
  const t = h.tables.drug_tests[0];
  assert.deepEqual([t.substances, t.note, t.report_url], [['fentanyl'], 'Confirmed by LC-MS/MS', 'https://lab.test/r/9']);
  // Sent: they change; a negative result clears the substances.
  await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'positive', analytes: [{ name: 'THC', result: 'positive' }], note: 'Re-tested' });
  assert.deepEqual([h.tables.drug_tests[0].substances, h.tables.drug_tests[0].note], [['marijuana'], 'Re-tested']);
  await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative' });
  assert.deepEqual([h.tables.drug_tests[0].result, h.tables.drug_tests[0].substances], ['negative', []]);
  // A new result without analytes or a note still saves the defaults.
  const fresh = harness();
  await fresh.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative' });
  assert.deepEqual([fresh.tables.drug_tests[0].substances, fresh.tables.drug_tests[0].note], [[], null]);
});

test('lab-results: a retried earlier status never moves a kit back; corrections and later statuses still apply', async () => {
  const h = harness();
  await h.send({ kit_code: 'KIT-1234', status: 'collected' });
  // "received" isn't saved: the lab is asked to retry.
  h.setFailKitSave(true);
  assert.equal((await h.send({ kit_code: 'KIT-1234', status: 'received' })).status, 207);
  h.setFailKitSave(false);
  assert.equal((await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative' })).status, 200);
  const at = h.tables.lab_kits[0].status_at;
  // The retried "received" arrives after the result: answered OK, the kit stays resulted.
  const late = await h.send({ kit_code: 'KIT-1234', status: 'received' });
  assert.deepEqual([late.status, late.body.results[0].ok], [200, true]);
  assert.deepEqual([h.tables.lab_kits[0].status, h.tables.lab_kits[0].status_at], ['resulted', at]);
  assert.equal(h.tables.lab_kits[0].test_id, h.tables.drug_tests[0].id);
  // A correction to the resulted kit still updates the result.
  await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'positive', analytes: [{ name: 'THC', result: 'positive' }] });
  assert.deepEqual([h.tables.lab_kits[0].status, h.tables.drug_tests[0].result], ['resulted', 'positive']);
  // A resulted kit can still be rejected (and the other way round).
  await h.send({ kit_code: 'KIT-1234', status: 'rejected' });
  assert.equal(h.tables.lab_kits[0].status, 'rejected');
});

const pushed = (h: { pushes: unknown[] }) => (h.pushes.flat() as Row[]).map((m) => m.title);

test('lab-results: a rejected kit takes its lab-verified result with it, and the family is told once', async () => {
  const h = harness();
  await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative' });
  assert.equal(h.tables.drug_tests.length, 1);
  assert.deepEqual(pushed(h), ['Lab result ready']);
  const r = await h.send({ kit_code: 'KIT-1234', status: 'rejected' });
  assert.deepEqual([r.status, r.body.results[0].ok], [200, true]);
  assert.equal(h.tables.drug_tests.length, 0, 'the result the lab took back no longer shows as verified');
  assert.deepEqual([h.tables.lab_kits[0].status, h.tables.lab_kits[0].test_id], ['rejected', null]);
  assert.deepEqual(pushed(h), ['Lab result ready', 'Lab sample rejected']);
  // A resend tells nobody again; a later result is a new one, and new to the family.
  await h.send({ kit_code: 'KIT-1234', status: 'rejected' });
  assert.equal(pushed(h).length, 2);
  await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'positive' });
  assert.deepEqual([h.tables.lab_kits[0].status, h.tables.drug_tests[0].result], ['resulted', 'positive']);
  assert.deepEqual(pushed(h).slice(2), ['Lab result ready']);
});

test('lab-results: a rejected kit that never had a result is still told, once; a failed kit save tells on the resend', async () => {
  const h = harness();
  h.setFailKitSave(true);
  assert.equal((await h.send({ kit_code: 'KIT-1234', status: 'rejected' })).status, 207);
  assert.deepEqual(pushed(h), [], 'not told until the kit says so');
  h.setFailKitSave(false);
  await h.send({ kit_code: 'KIT-1234', status: 'rejected' });
  assert.deepEqual(pushed(h), ['Lab sample rejected']);
});

test('lab-results: a correction that changes the result tells the family without saying it; the same result tells nobody', async () => {
  const h = harness();
  await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative' });
  await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative', note: 'same result' });
  assert.deepEqual(pushed(h), ['Lab result ready']);
  await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'positive', analytes: [{ name: 'THC', result: 'positive' }] });
  assert.equal(h.tables.drug_tests[0].result, 'positive');
  assert.deepEqual(pushed(h), ['Lab result ready', 'Lab result corrected']);
  assert.doesNotMatch(JSON.stringify(h.pushes), /positive|THC/);
  // Failed correction: nobody is told until the retry commits.
  h.setFailKitSave(true);
  assert.equal((await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'dilute' })).status, 207);
  h.setFailKitSave(false);
  assert.equal(pushed(h).length, 2);
  await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'dilute' });
  assert.equal(pushed(h).length, 3);
});

test('lab-results: a result saved before its reply was lost tells the family on the resend, and only once', async () => {
  // The first insert committed but its reply was lost: the result exists, no kit links it, nobody was told.
  const h = harness({ drugTests: [{ id: 'saved', lab_id: 'lab1', external_ref: 'KIT-1234', family_id: 'f1', member_id: 'm1', result: 'negative' }] });
  const r = await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative' });
  assert.deepEqual([r.status, r.body.results[0].ok], [200, true]);
  assert.equal(h.tables.lab_kits[0].test_id, 'saved');
  assert.equal(h.pushes.length, 1, 'the family is told');
  // A plain resend of the linked result tells nobody again.
  const again = await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative' });
  assert.equal(again.status, 200);
  assert.equal(h.pushes.length, 1);
  assert.equal(h.tables.drug_tests.length, 1);
});

test('lab-results: a result already linked to a kit is not announced again when relinked', async () => {
  const h = harness({ drugTests: [{ id: 'saved', lab_id: 'lab1', external_ref: 'KIT-1234', family_id: 'f1', member_id: 'm1', result: 'negative' }] });
  h.tables.lab_kits.push({ id: 'k0', family_id: 'f1', member_id: 'm1', lab_id: 'lab1', kit_code: 'KIT-OLD', status: 'resulted', test_id: 'saved' });
  const r = await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative' });
  assert.equal(r.status, 200);
  assert.equal(h.pushes.length, 0);
});

test('lab-results: entries past 200 in one call come back as errors to resend, not dropped', async () => {
  const h = harness();
  h.tables.lab_kits.splice(0, h.tables.lab_kits.length, ...Array.from({ length: 201 }, (_, i) => ({ id: `k${i + 1}`, family_id: 'f1', member_id: 'm1', lab_id: 'lab1', kit_code: `KIT-${i + 1}`, status: 'registered', test_id: null })));
  const r = await h.send({ results: Array.from({ length: 201 }, (_, i) => ({ kit_code: `KIT-${i + 1}`, status: 'collected' })) });
  assert.equal(r.status, 207);
  assert.equal(r.body.results.length, 201);
  assert.ok(r.body.results.slice(0, 200).every((x: Row) => x.ok), 'the first 200 are processed');
  assert.deepEqual(r.body.results[200], { kit_code: 'KIT-201', ok: false, error: 'too many results in one call, please resend' });
  assert.ok(h.tables.lab_kits.slice(0, 200).every((k) => k.status === 'collected'));
  assert.equal(h.tables.lab_kits[200].status, 'registered', 'kit 201 is untouched');
});

test('lab-results: a resulted kit with no result to save is left as it was and comes back for the lab to resend', async () => {
  const h = harness();
  h.tables.lab_kits.push({ id: 'k2', family_id: 'f1', member_id: 'm1', lab_id: 'lab1', kit_code: 'KIT-5678', status: 'received', test_id: null });
  const r = await h.send({ results: [
    { kit_code: 'KIT-1234', status: 'resulted', analytes: [{ name: 'THC', result: 'negative' }, { name: 'Fentanyl', result: 'pending' }] },
    { kit_code: 'KIT-5678', status: 'resulted', result: 'negative' },
  ] });
  assert.equal(r.status, 207);
  assert.deepEqual(r.body.results.map((x: Row) => [x.kit_code, x.ok]), [['KIT-1234', false], ['KIT-5678', true]], 'per entry, in the order sent');
  assert.match(r.body.results[0].error, /no overall result/);
  assert.deepEqual([h.tables.lab_kits[0].status, h.tables.lab_kits[0].test_id], ['registered', null]);
  assert.equal(h.tables.lab_kits[1].status, 'resulted');
  assert.equal(h.tables.drug_tests.length, 1);
  // An earlier status with nothing to save still moves the kit on.
  assert.equal((await h.send({ kit_code: 'KIT-1234', status: 'received' })).status, 200);
  assert.equal(h.tables.lab_kits[0].status, 'received');
});

test('lab-results: the result push with a 5000-character member name stays under Expo\'s 4096-byte limit', async () => {
  const h = harness({ memberName: '😊'.repeat(5000) });
  const r = await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative' });
  assert.equal(r.status, 200);
  const msgs = h.pushes.flat() as Row[];
  assert.equal(msgs.length, 1);
  assert.ok(new TextEncoder().encode(JSON.stringify(msgs[0])).length < 4096, 'payload under 4096 bytes');
  // Who it's about stays off the lock screen.
  assert.doesNotMatch(msgs[0].body, /😊/);
});

test('lab-results: with no collection time the test is dated by resulted_at, else today in US Pacific time (not UTC)', async () => {
  // 7 pm in California on Oct 30 is already Oct 31 in UTC.
  const evening = '2026-10-31T02:00:00Z';
  const a = harness({ now: evening });
  await a.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative' });
  assert.equal(a.tables.drug_tests[0].day, '2026-10-30');
  const b = harness({ now: evening });
  await b.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative', resulted_at: '2026-10-29T16:00:00Z' });
  assert.equal(b.tables.drug_tests[0].day, '2026-10-29');
  const c = harness({ now: evening });
  await c.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative', collected_at: '2026-10-28T16:00:00Z', resulted_at: '2026-10-29T16:00:00Z' });
  assert.equal(c.tables.drug_tests[0].day, '2026-10-28', 'the collection day comes first');
});

test('lab-results: a bare JSON array of results is read as the results, not as one invalid entry', async () => {
  const h = harness();
  h.tables.lab_kits.push({ id: 'k2', family_id: 'f1', member_id: 'm1', lab_id: 'lab1', kit_code: 'KIT-5678', status: 'registered', test_id: null });
  const r = await h.send([{ kit_code: 'KIT-1234', status: 'resulted', result: 'negative' }, { kit_code: 'KIT-5678', status: 'received' }] as unknown as Row);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.results.map((x: Row) => [x.kit_code, x.ok]), [['KIT-1234', true], ['KIT-5678', true]]);
  assert.equal(h.tables.drug_tests.length, 1);
  assert.equal(h.tables.lab_kits.find((k) => k.id === 'k2')!.status, 'received');
});

test('lab-results: the member name in the push is cut at 60 characters without splitting a flag', async () => {
  const h = harness({ memberName: 'a'.repeat(59) + '🇺🇸 Smith' });
  await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative' });
  const msg = (h.pushes.flat() as Row[])[0];
  assert.doesNotMatch(msg.body, /aaa/);
});

test('lab-results: a resulted_at that isn\'t a real YYYY-MM-DD date is ignored and the day is today in US Pacific time', async () => {
  for (const resulted_at of ['Sep 22, 2026 8:00 AM', 1761876000, '2026-02-30T10:00:00Z', '20261029']) {
    const h = harness({ now: '2026-10-31T02:00:00Z' });
    const r = await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative', resulted_at });
    assert.equal(r.status, 200, `${resulted_at}: ${JSON.stringify(r.body)}`);
    assert.equal(h.tables.drug_tests[0].day, '2026-10-30', String(resulted_at));
  }
});

test('lab-results: a collected_at that isn\'t a real YYYY-MM-DD date gives way to resulted_at, then today in US Pacific time', async () => {
  for (const collected_at of ['Sep 22, 2026 8:00 AM', 1761876000, '2026-02-30T10:00:00Z']) {
    const a = harness({ now: '2026-10-31T02:00:00Z' });
    const r = await a.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative', collected_at, resulted_at: '2026-09-22T08:00:00-07:00' });
    assert.equal(r.status, 200, `${collected_at}: ${JSON.stringify(r.body)}`);
    assert.equal(a.tables.drug_tests[0].day, '2026-09-22', `${collected_at}: resulted_at's day`);
    const b = harness({ now: '2026-10-31T02:00:00Z' });
    await b.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative', collected_at });
    assert.equal(b.tables.drug_tests[0].day, '2026-10-30', `${collected_at}: today in US Pacific time`);
  }
});

test('lab-results: a correction with an unreadable collected_at keeps the saved day', async () => {
  const h = harness();
  await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative', collected_at: '2026-10-20T09:00:00Z' });
  const r = await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'positive', collected_at: 'Sep 22, 2026 8:00 AM', analytes: [{ name: 'THC', result: 'positive' }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(h.tables.drug_tests.length, 1);
  assert.equal(h.tables.drug_tests[0].day, '2026-10-20');
  assert.equal(h.tables.drug_tests[0].result, 'positive');
});

test('lab-results: several first-time results are pushed together at the end, in one Expo request, after every kit is saved', async () => {
  const h = harness();
  h.tables.lab_kits.push(
    { id: 'k2', family_id: 'f1', member_id: 'm1', lab_id: 'lab1', kit_code: 'KIT-2', status: 'received', test_id: null },
    { id: 'k3', family_id: 'f1', member_id: 'm1', lab_id: 'lab1', kit_code: 'KIT-3', status: 'received', test_id: null },
  );
  const r = await h.send({ results: ['KIT-1234', 'KIT-2', 'KIT-3'].map((kit_code) => ({ kit_code, status: 'resulted', result: 'negative' })) });
  assert.equal(r.status, 200);
  assert.equal(h.pushes.length, 1, 'one request to Expo, not one per kit');
  assert.equal((h.pushes[0] as Row[]).length, 3);
  assert.deepEqual((h.pushes[0] as Row[]).map((m) => m.data.id), h.tables.drug_tests.map((t) => t.id));
});

// Round 62: a kit whose tested person has since left the family is refused for good: no result saved in the family
// they left, no kit change, and nobody pushed.
test('lab-results: a result for a tested person who has left the family is refused, unsaved and untold', async () => {
  const h = harness();
  h.tables.family_members[0] = { id: 'm1', family_id: 'f1', user_id: null, name: 'Sam', role: 'recovery', status: 'active', left_at: '2026-10-01T00:00:00Z' };
  h.tables.family_members.push({ id: 'm2', family_id: 'f1', user_id: 'u2', name: 'Mom', role: 'parent', status: 'active', left_at: null });
  h.tables.push_tokens = [{ user_id: 'u2', token: 'tok-mom', locale: 'en' }];
  const r = await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'positive', collected_at: '2026-10-20', analytes: [{ name: 'FYL', result: 'positive' }] });
  assert.equal(r.status, 207);
  assert.deepEqual(r.body.results, [{ kit_code: 'KIT-1234', ok: false, error: 'tested person is no longer in this family' }]);
  assert.deepEqual(h.tables.drug_tests, []);
  assert.equal(h.tables.lab_kits[0].status, 'registered');
  assert.equal(h.tables.lab_kits[0].test_id, null);
  assert.deepEqual(h.pushes, []);
  // A tested person still in the family: saved and told, as before.
  const ok = harness();
  assert.equal((await ok.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative' })).status, 200);
  assert.equal(ok.tables.drug_tests.length, 1);
  assert.equal(ok.pushes.length, 1);
});

// Round 62: "a result is ready" goes to those still in the family, not to a member (with an account) who has left.
test('lab-results: a member who has left the family is not told of a result', async () => {
  const h = harness();
  h.tables.family_members.push({ id: 'm3', family_id: 'f1', user_id: 'u3', name: 'Ex', role: 'parent', status: 'active', left_at: '2026-10-01T00:00:00Z' });
  h.tables.push_tokens.push({ user_id: 'u3', token: 'tok-ex', locale: 'en' });
  assert.equal((await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative' })).status, 200);
  const to = (h.pushes as { to: string }[][]).flat().map((p) => p.to);
  assert.deepEqual(to, ['tok']);
});

// Round 63: a result saved before the tested person left can still be corrected (a wrong positive mustn't stay), in
// place and telling no one; only a new result for them is refused.
test('lab-results: a correction of a result saved before the tested person left is applied, with no push', async () => {
  const h = harness();
  assert.equal((await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'positive' })).status, 200);
  assert.equal(h.pushes.length, 1);
  Object.assign(h.tables.family_members[0], { left_at: '2026-11-01T00:00:00Z', user_id: null });
  const r = await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative' });
  assert.deepEqual([r.status, r.body.results], [200, [{ kit_code: 'KIT-1234', ok: true }]]);
  assert.equal(h.tables.drug_tests.length, 1);
  assert.equal(h.tables.drug_tests[0].result, 'negative');
  assert.equal(h.pushes.length, 1, 'nobody is told again');
});

test('lab-results: a resend of a result saved (but not linked) before the tested person left links it, with no push', async () => {
  const h = harness({ drugTests: [{ id: 'legacy', family_id: 'f1', member_id: 'm1', lab_id: 'lab1', external_ref: 'KIT-1234', result: 'positive' }] });
  Object.assign(h.tables.family_members[0], { left_at: '2026-11-01T00:00:00Z', user_id: null });
  const r = await h.send({ kit_code: 'KIT-1234', status: 'resulted', result: 'negative' });
  assert.deepEqual([r.status, r.body.results], [200, [{ kit_code: 'KIT-1234', ok: true }]]);
  assert.equal(h.tables.drug_tests.length, 1);
  assert.equal(h.tables.drug_tests[0].result, 'negative');
  assert.equal(h.tables.lab_kits[0].test_id, h.tables.drug_tests[0].id);
  assert.deepEqual(h.pushes, []);
});
