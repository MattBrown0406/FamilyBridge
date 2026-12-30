// Offline consistency check for a manually transcribed, public product inventory.
// Deliberately no SDK, API, account, payment, receipt, environment or entitlement writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const required = new Map([
  ['family-monthly', 'P1M'], ['family-annual', 'P1Y'], ['sos', null],
  ['solo-monthly', 'P1M'], ['solo-quarterly', 'P3M'], ['practice-monthly', 'P1M'],
]);
const known = (value, name) => assert.ok(typeof value === 'string' &&
  /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value) && !/^(example|placeholder|unknown|todo)$/i.test(value), name + ' missing or invalid');
function fields(row, names) {
  assert.ok(row && typeof row === 'object' && !Array.isArray(row) &&
    Object.keys(row).sort().join(' ') === names.split(' ').sort().join(' '), 'Unexpected or missing fields');
}
function verify(catalog) {
  fields(catalog, 'package play offerings');
  assert.ok(catalog.package === 'com.familybridgeapp.app', 'Wrong Play app');
  assert.ok(Array.isArray(catalog.play) && Array.isArray(catalog.offerings), 'Missing product arrays');
  const actual = new Map();
  const kinds = new Map();
  const mapping = new Set();
  const slots = new Set();
  const offeringOwners = new Map();
  const id = p => JSON.stringify([p.product, p.basePlan]);
  const product = p => {
    known(p.product, 'Product');
    if (p.basePlan !== null) known(p.basePlan, 'Base plan');
  };
  for (const p of catalog.play) {
    fields(p, 'product basePlan type period active');
    product(p);
    assert.ok(p.active === true, 'Inactive Play product or base plan');
    assert.ok(!actual.has(id(p)), 'Duplicate Play product and base plan');
    assert.ok(!kinds.has(p.product) || kinds.get(p.product) === p.type, 'Conflicting product types');
    kinds.set(p.product, p.type);
    actual.set(id(p), p);
  }
  for (const entry of catalog.offerings) {
    fields(entry, 'slot product basePlan offering packageId familyPlus');
    product(entry);
    known(entry.offering, 'Offering');
    known(entry.packageId.replace(/^\$rc_/, 'rc_'), 'Package');
    assert.ok(required.has(entry.slot) && !slots.has(entry.slot), 'Unexpected or duplicate slot');
    slots.add(entry.slot);
    const family = entry.slot.startsWith('family-');
    const sos = entry.slot === 'sos';
    const group = family ? 'family' : sos ? 'sos' : 'practice';
    assert.ok(!offeringOwners.has(entry.offering) || offeringOwners.get(entry.offering) === group, 'Mixed offering audiences');
    offeringOwners.set(entry.offering, group);
    const key = JSON.stringify([entry.offering, entry.packageId]);
    assert.ok(!mapping.has(key), 'Repeated package in an offering');
    mapping.add(key);
    const row = actual.get(id(entry));
    assert.ok(row, 'Missing or reused Play product and base plan');
    actual.delete(id(entry));
    assert.ok(row.type === (sos ? 'consumable' : 'subscription') &&
      row.period === required.get(entry.slot) && (sos === (row.basePlan === null)), 'Wrong product type, period or base plan');
    assert.ok(entry.familyPlus === family, 'Incorrect direct Family Plus entitlement');
  }
  assert.ok(slots.size === required.size && actual.size === 0, 'Incomplete parity or unused inventory');
  return slots.size;
}
module.exports = { verify };
if (require.main === module) {
  try {
    const count = verify(JSON.parse(fs.readFileSync(0, 'utf8')));
    console.log(count + ' mappings consistent on paper. No live verification. Android billing remains disabled.');
  } catch (error) {
    console.error(error instanceof assert.AssertionError ? error.message : 'Invalid catalog input');
    process.exitCode = 1;
  }
}
