import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

const scores = loadModule('src/lib/scores.ts', {
  './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}),
  '@/lib/dates': { addDays: () => new Date(), dayKey: () => '2026-09-29', isThisMonth: () => false, isThisWeek: () => false },
  './milestone': { milestone: () => ({}) },
});
const m = (id: string, role: string, userId?: string) => ({ id, name: id, role, relation: '', color: '#000', userId });

test('third audit: with no parent/partner account, others manage the family — never the person in recovery', () => {
  const recovery = m('r', 'recovery', 'u-r');
  const sibling = m('s', 'sibling', 'u-s');
  const placeholderMom = m('p', 'parent');
  const members = [recovery, sibling, placeholderMom];
  assert.equal(scores.canManageFamily(recovery, members), false);
  assert.equal(scores.canManageFamily(sibling, members), true);
  const dad = m('d', 'parent', 'u-d');
  assert.equal(scores.canManageFamily(sibling, [...members, dad]), false);
  assert.equal(scores.canManageFamily(dad, [...members, dad]), true);
});

test('fourth audit: a person in recovery who started the family alone can admit people (then hands over)', () => {
  const recovery = m('r', 'recovery', 'u-r');
  assert.equal(scores.canManageFamily(recovery, [recovery]), true);
  // A no-account placeholder can't approve anyone, so it doesn't take over.
  assert.equal(scores.canManageFamily(recovery, [recovery, m('k', 'child')]), true);
  // Once another adult has an account, they decide.
  assert.equal(scores.canManageFamily(recovery, [recovery, m('s', 'sibling', 'u-s')]), false);
});

test('third audit: a month after Jan 31 is the end of February, not early March', () => {
  const square = loadModule('supabase/functions/_shared/square.ts', {}, { Deno: { env: { get: () => undefined } } });
  const realNow = Date.now;
  Date.now = () => Date.UTC(2026, 0, 1);
  try {
    const d = square.addMonths('2027-01-31T15:00:00.000Z', 1);
    assert.equal(d.toISOString(), '2027-02-28T15:00:00.000Z');
    assert.equal(square.addMonths('2027-03-15T15:00:00.000Z', 3).toISOString(), '2027-06-15T15:00:00.000Z');
  } finally {
    Date.now = realNow;
  }
});
