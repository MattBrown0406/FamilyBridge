// A yearly hard date on Feb 29: the list of dates and the risk windows use one rule, so in a year without Feb 29 they
// agree (it falls on Feb 28), instead of the windows rolling it into March 1 while the list jumped to the next leap year.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

const dayKeys = loadModule('src/lib/dayKeys.ts', {});
const safety = loadModule('src/lib/safety.ts', { '@/lib/dates': dayKeys, '@/lib/recoveryDays': { savedStartDay: () => null } });
const r = { id: 'c', label: 'Anniversary', day: '2024-02-29', yearly: true };
const state = () => ({ members: [], observations: [], checkIns: [], appointments: [], moments: [], riskDates: [r], stage: 'family' });
const windowFor = (today: string) => safety.riskWindows(state(), dayKeys.parseDay(today)).find((w: any) => w.kind === 'custom');

test('Feb 29 in a year without one falls on Feb 28 in the list and the windows alike', () => {
  assert.equal(safety.nextRiskDay(r, '2027-02-28'), '2027-02-28');
  assert.deepEqual(windowFor('2027-02-28') && { day: windowFor('2027-02-28').day, away: windowFor('2027-02-28').daysAway }, { day: '2027-02-28', away: 0 });
  assert.equal(safety.nextRiskDay(r, '2027-03-01'), '2028-02-29');
  assert.equal(windowFor('2027-03-01'), undefined, 'not "today" on March 1 while the list says next year');
  assert.equal(safety.nextRiskDay(r, '2027-02-20'), '2027-02-28');
  assert.equal(windowFor('2027-02-20')?.daysAway, 8);
});

test('a leap year keeps Feb 29', () => {
  assert.equal(safety.nextRiskDay(r, '2028-02-28'), '2028-02-29');
  assert.equal(windowFor('2028-02-28')?.day, '2028-02-29');
  assert.equal(safety.nextRiskDay(r, '2028-02-29'), '2028-02-29');
  assert.equal(windowFor('2028-02-29')?.daysAway, 0);
  assert.equal(safety.nextRiskDay({ ...r, day: '2024-03-01' }, '2027-03-01'), '2027-03-01');
});
