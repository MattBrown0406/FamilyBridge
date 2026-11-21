// Run with: node --experimental-strip-types --test supabase/tests/audit-backend/lab-integrity.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLabPayload } from '../../functions/_shared/labs.ts';

const parse = (entry) => parseLabPayload('synthetic', { kit_code: 'KIT-A', ...entry })[0];
const positive = (prescribed) => ({ name: 'THC', result: 'positive', prescribed });

test('explicit false is not a prescription or an observation', () => {
  const r = parse({ analytes: [positive('false')], observed: 'false' });
  assert.equal(r.result, 'positive');
  assert.deepEqual(r.substances, ['marijuana']);
  assert.equal(r.observed, false);
});

test('unknown flag values invalidate only their kit', () => {
  for (const entry of [{ analytes: [positive('unknown')] }, { observed: 'unknown' }]) {
    const [bad, good] = parseLabPayload('synthetic', [entry, { result: 'negative' }]);
    assert.ok(bad.invalid);
    assert.equal(good.result, 'negative');
  }
});

test('explicit negative never carries positive substances', () => {
  assert.deepEqual(parse({ result: 'negative', analytes: [positive(false)] }).substances, []);
});

test('unsupported status cannot become a final result', () => {
  assert.ok(parse({ status: 'in transit', result: 'negative' }).invalid);
  assert.equal(parse({ result: 'negative' }).status, 'resulted');
});

test('a malformed analyte collection is not treated as missing', () => {
  assert.ok(parse({ result: 'negative', analytes: { result: 'positive' } }).invalid);
});

test('dilute results follow the database non-positive substance rule', () => {
  assert.deepEqual(parse({ result: 'dilute', analytes: [positive(false)] }).substances, []);
});

test('prescription and observation controls', () => {
  for (const flag of [true, ' TRUE ']) {
    const r = parse({ analytes: [positive(flag)], observed: flag });
    assert.equal(r.result, 'negative');
    assert.deepEqual(r.substances, []);
    assert.equal(r.observed, true);
  }
  assert.equal(parse({ analytes: [positive(false)] }).observed, undefined);
  assert.equal(parse({ analytes: [{ result: 'pending' }] }).result, 'pending');
});
