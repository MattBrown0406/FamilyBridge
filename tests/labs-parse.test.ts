import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// The generic lab format: what a lab's payload is read as, before anything is saved.
const labs = loadModule('supabase/functions/_shared/labs.ts', {});
const one = (r: Record<string, unknown>) => labs.parseLabPayload('any-lab', r)[0];

test('labs: with no overall result, negative only when every analyte is negative (or a prescribed positive); anything else is pending', () => {
  const neg = { name: 'THC', result: 'negative' };
  for (const other of [{ name: 'Fentanyl', result: 'pending' }, { name: 'Fentanyl', result: 'inconclusive' }, { name: 'Fentanyl' }, { name: 'Fentanyl', result: 'positive_maybe' }]) {
    assert.equal(one({ kit_code: 'k1', status: 'resulted', analytes: [neg, other] }).result, 'pending', JSON.stringify(other));
  }
  assert.equal(one({ kit_code: 'k1', status: 'resulted', analytes: [neg, { name: 'Buprenorphine', result: 'positive', prescribed: true }] }).result, 'negative');
  assert.equal(one({ kit_code: 'k1', status: 'resulted', analytes: [neg, { name: 'Cocaine', result: ' NEGATIVE ' }] }).result, 'negative');
  assert.equal(one({ kit_code: 'k1', status: 'resulted', analytes: [{ name: 'Fentanyl' }, { name: 'Cocaine', result: 'positive' }] }).result, 'positive');
  assert.equal(one({ kit_code: 'k1', status: 'resulted', analytes: [] }).result, 'pending');
  assert.equal(one({ kit_code: 'k1', status: 'resulted' }).result, 'pending');
  // A lab's own overall result still decides (an unknown one is pending).
  assert.equal(one({ kit_code: 'k1', status: 'resulted', result: 'negative', analytes: [{ name: 'Fentanyl' }] }).result, 'negative');
  assert.equal(one({ kit_code: 'k1', status: 'resulted', result: 'inconclusive', analytes: [neg] }).result, 'pending');
});

test('labs: specimen and status are read whatever their case or spacing', () => {
  const r = one({ kit_code: 'k1', status: ' Received ', specimen: 'Urine ' });
  assert.deepEqual([r.status, r.kind], ['received', 'urine']);
  assert.deepEqual([one({ kit_code: 'k1', status: 'REJECTED', specimen: 'HAIR' }).status, one({ kit_code: 'k1', specimen: 'HAIR' }).kind], ['rejected', 'hair']);
  // Unknown values are as before: status resulted, no specimen.
  const u = one({ kit_code: 'k1', status: 'shipped', specimen: 'sweat' });
  assert.deepEqual([u.status, u.kind], ['resulted', undefined]);
});

test('labs: the overall result and each analyte\'s result are read whatever their case or spacing', () => {
  assert.equal(one({ kit_code: 'k1', status: 'resulted', result: ' Negative ' }).result, 'negative');
  assert.equal(one({ kit_code: 'k1', status: 'resulted', result: 'POSITIVE\n' }).result, 'positive');
  const r = one({ kit_code: 'k1', status: 'resulted', analytes: [{ name: 'Cocaine', result: ' Positive ' }, { name: 'THC', result: 'negative' }] });
  assert.deepEqual([r.result, r.substances], ['positive', ['cocaine']]);
});

test('labs: prescribed is read as yes/no; "false" is not prescribed, and an unreadable value makes the entry invalid', () => {
  const fyl = (prescribed: unknown) => one({ kit_code: 'k1', status: 'resulted', analytes: [{ name: 'Fentanyl', result: 'positive', prescribed }] });
  for (const no of [false, 'false', ' FALSE ', 'no', 'No', '0', 0]) {
    const r = fyl(no);
    assert.equal(r.invalid, undefined, JSON.stringify(no));
    assert.deepEqual([r.result, r.substances], ['positive', ['fentanyl']], JSON.stringify(no));
  }
  for (const yes of [true, 'true', ' True', 'YES', '1', 1]) {
    const r = fyl(yes);
    assert.deepEqual([r.result, r.substances], ['negative', []], JSON.stringify(yes));
  }
  // Not sent keeps today's default: not prescribed.
  for (const missing of [undefined, null]) assert.deepEqual([fyl(missing).result, fyl(missing).substances], ['positive', ['fentanyl']]);
  for (const bad of ['maybe', '', 'y', 2, {}, [], 'falsey']) {
    const r = fyl(bad);
    assert.equal(r.invalid, 'invalid entry: prescribed must be true or false', JSON.stringify(bad));
    assert.equal(r.kitCode, 'K1');
  }
});

test('labs: observed is read as yes/no; "false" is not observed, and an unreadable value makes the entry invalid', () => {
  const obs = (observed: unknown) => one({ kit_code: 'k1', status: 'resulted', result: 'negative', ...(observed === 'omit' ? {} : { observed }) });
  for (const no of [false, 'false', 'No', ' 0 ', 0]) assert.equal(obs(no).observed, false, JSON.stringify(no));
  for (const yes of [true, 'TRUE', 'yes', '1', 1]) assert.equal(obs(yes).observed, true, JSON.stringify(yes));
  // Not sent keeps today's default: undefined (a correction leaves it as it was); null reads as not observed.
  assert.equal(obs('omit').observed, undefined);
  assert.equal(obs(null).observed, false);
  for (const bad of ['maybe', '', 2, {}, ['true']]) {
    const r = obs(bad);
    assert.equal(r.invalid, 'invalid entry: observed must be true or false', JSON.stringify(bad));
  }
});
