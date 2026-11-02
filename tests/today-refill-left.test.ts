// Today: a refill to-do isn't shown for a medication whose owner has left the family (nobody can refill or clear it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('the refill loop skips medications of a member who left', () => {
  const home = readFileSync('app/(tabs)/index.tsx', 'utf8');
  const loop = home.slice(home.indexOf("for (const med of visibleMeds(state, me.id, mode === 'synced')) {"));
  assert.ok(loop.length < home.length, 'the refill loop');
  const skip = loop.indexOf('if (state.members.find((m) => m.id === med.memberId)?.left) continue;');
  const refill = loop.indexOf('refill-${med.id}');
  assert.ok(skip > 0 && skip < refill, 'skipped before the refill to-do is added');
});
