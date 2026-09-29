import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';
import * as days from '../src/lib/dayKeys';

const state: any = { appointments: [], medications: [], goals: [], careTeam: [], meetingGoals: {}, relapsePlan: { warningSigns: [] } };
const plan = (date: string | null) => ({ appointments: [{ kind: 'therapy', title: 'Visit', provider: 'Clinic', date, time: '10:30' }], medications: [], goals: [], warningSigns: [], contacts: [] });
function mod() { return loadModule('src/lib/aftercare.ts', { '@/lib/id': { uid: () => 'test-id' }, '@/lib/dayKeys': days }); }
for (const date of ['2026-13-10', '2026-02-30', 'not-a-date']) {
  test(`second audit dates: invalid extracted ${date} becomes a setup task, never a wrong appointment`, () => {
    const next = mod().applyAftercare(state, plan(date), { a0: true }, 'member', { setup: 'Arrange appointment', setupWhy: 'Confirm date' });
    assert.equal(next.appointments.length, 0);
    assert.equal(next.goals[0].steps[0].text, 'Visit · Clinic');
  });
}
test('second audit dates: valid leap day preserves local clock time', () => {
  const next = mod().applyAftercare(state, plan('2028-02-29'), { a0: true }, 'member', { setup: '', setupWhy: '' });
  const when = new Date(next.appointments[0].at);
  assert.equal(days.dayKey(when), '2028-02-29');
  assert.equal(when.getHours(), 10);
  assert.equal(when.getMinutes(), 30);
});
