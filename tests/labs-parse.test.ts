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
