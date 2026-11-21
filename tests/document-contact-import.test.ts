import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

test('apply ignores ineligible keys even when picked and preserves the original contact index', () => {
  const { applyAftercare, addedCount } = loadModule('src/lib/aftercare.ts', {
    '@/lib/id': { uid: () => 'fixture' }, '@/lib/dayKeys': { dayKey: () => '2026-11-17' },
  });
  const state = { appointments: [], medications: [], goals: [], careTeam: [], relapsePlan: { warningSigns: [] }, meetingGoals: {} };
  const contacts = ['', '  ', 'TBD', 'First', '  TbD\t', ' Later '].map((name, i) => ({ name, role: `role ${i}` }));
  const plan = { appointments: [], medications: [], goals: [], warningSigns: [], meetingsPerWeek: null, contacts };
  const next = applyAftercare(state, plan, { c0: true, c1: true, c2: true, c4: true, c5: true }, 'member', {});
  assert.deepEqual(next.careTeam.map((c: { name: string; role: string }) => [c.name, c.role]), [['Later', 'role 5']]);
  assert.equal(addedCount(state, next), 1);
});
