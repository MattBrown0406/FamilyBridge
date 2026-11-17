import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

test('a document offers only actionable meeting goals and cannot apply an invisible goal', () => {
  const { hasWeeklyTarget, applyAftercare } = loadModule('src/lib/aftercare.ts', {
    '@/lib/id': { uid: () => 'fixture' }, '@/lib/dayKeys': { dayKey: () => '2026-11-17' },
  });
  const empty = { appointments: [], medications: [], goals: [], careTeam: [], meetingGoals: { member: 2 } };
  for (const n of [null, 0, -1, 1.5, 15, 1, 14]) {
    const valid = n === 1 || n === 14;
    assert.equal(hasWeeklyTarget(n), valid);
    const plan = { appointments: [], medications: [], goals: [], warningSigns: [], contacts: [], meetingsPerWeek: n };
    assert.equal(applyAftercare(empty, plan, { meet: true }, 'member', {}).meetingGoals.member, valid ? n : 2);
  }
});
