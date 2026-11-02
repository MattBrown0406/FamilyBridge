// Refused removals say why (whole-app-audit sections 44 and 45): the last account in a family is sent to Delete my
// account, a race (the caller's role or the list changed) says so and the list is reloaded, and anything else keeps
// the generic "try again".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'));

test('remove_member errors map to clear messages', () => {
  const { removeMemberErrorKey } = loadModule('src/lib/removeErrors.ts', {});
  assert.equal(removeMemberErrorKey('last_account'), 'remove.lastAccount');
  assert.equal(removeMemberErrorKey('only a parent or partner can remove someone'), 'remove.changed');
  assert.equal(removeMemberErrorKey('no such member'), 'remove.changed');
  assert.equal(removeMemberErrorKey('Failed to fetch'), 'remove.failed');
  assert.equal(removeMemberErrorKey(undefined), 'remove.failed');
  for (const l of ['en', 'es']) for (const k of ['lastAccount', 'changed', 'failed']) assert.ok(json(`src/locales/${l}/family.json`).remove[k], `${l} ${k}`);
});

test('remove_staff errors map to clear messages', () => {
  const { removeStaffErrorKey } = loadModule('src/lib/removeErrors.ts', {});
  assert.equal(removeStaffErrorKey('last_seat'), 'removeStaff.lastSeat');
  assert.equal(removeStaffErrorKey('only the practice owner can remove staff'), 'removeStaff.notOwner');
  assert.equal(removeStaffErrorKey('no such staff member'), 'removeStaff.changed');
  assert.equal(removeStaffErrorKey('you cannot remove yourself'), 'removeStaff.failed');
  for (const l of ['en', 'es']) for (const k of ['lastSeat', 'notOwner', 'changed', 'failed']) assert.ok(json(`src/locales/${l}/pro.json`).removeStaff[k], `${l} ${k}`);
});

test('both screens show the mapped message and reload the list after a refusal', () => {
  const fam = readFileSync('app/tools/family.tsx', 'utf8');
  assert.match(fam, /if \(error\) setRemoveErr\(t\(removeMemberErrorKey\(error\.message\)\)\);\s+await refresh\(\)\.catch/);
  const team = readFileSync('app/pro/(tabs)/practice.tsx', 'utf8');
  assert.match(team, /if \(error\) setStaffErr\(\{ id: s\.id, text: t\(removeStaffErrorKey\(error\.message\)\) \}\);\s+await refresh\(\)\.catch/);
});
