import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  applyDemo, consensus, demoSnapshot, emptyDemo, impact, loadLevel, monthKey,
  priorities, roundKey, suggestedTrack, tracks, type Shift,
} from '../src/lib/familyPrograms';
import type { FamilyState, Member, Pact } from '../src/types';

const day = '2027-01-14';
const members = ['a','b','c'].map(id => ({ id, role: 'parent' } as Member));

test('the simulator hides early returns, keeps the first choice and requires separate agreement', () => {
  const key = roundKey(day, 'money');
  const pact = { version: 2, body: { answers: { money: 'call' } } } as Pact;
  assert.notEqual(key, roundKey(day, 'money', pact));
  assert.notEqual(roundKey(day, 'money', pact), roundKey(day, 'money', { ...pact, version: 3 }));
  assert.equal(roundKey(day, 'ride', pact), '2027-01:ride');
  let demo = emptyDemo();
  const view = (who: string) => demoSnapshot(demo, who, members, day);
  demo = applyDemo(demo, 'a', { op: 'answer', key, value: 1 });
  assert.deepEqual(view('b').votes, {});
  demo = applyDemo(demo, 'b', { op: 'answer', key, value: 2 });
  demo = applyDemo(demo, 'b', { op: 'answer', key, value: 1 });
  assert.deepEqual(view('a').votes[key].counts, [0,1,1]);
  demo = applyDemo(demo, 'b', { op: 'endorse', key, value: 0 });
  assert.equal(consensus(view('a').votes[key]).agreed, -1);
  demo = applyDemo(demo, 'a', { op: 'endorse', key, value: 0 });
  assert.equal(consensus(view('a').votes[key]).agreed, 0);
  assert.deepEqual(demoSnapshot(demo, 'a', members, '2027-02-01').votes, {});
  assert.equal(consensus(demoSnapshot(demo, 'a', members.slice(0,1), day).votes[key]).agreed, -1);
});

test('a private score is optional and independent of voluntary, dated coverage', () => {
  const key = 'load:' + day;
  let demo = applyDemo(emptyDemo(), 'a', { op: 'set', key, value: '9' });
  const shift: Shift = { day, slot: 'evening', task: 'calls', owner: 'a' };
  demo = applyDemo(demo, 'a', { op: 'request', ...shift });
  assert.deepEqual(demoSnapshot(demo, 'b', members, day).steps, {});
  assert.equal(applyDemo(demo, 'a', { op: 'take', ...shift }), demo);
  demo = applyDemo(demo, 'b', { op: 'take', ...shift });
  assert.equal(demo.shifts[0].volunteer, 'b');
  assert.equal(applyDemo(demo, 'b', { op: 'request', ...shift, owner: 'b' }), demo);
  for (const op of ['release','take','cancel'] as const) assert.equal(applyDemo(demo, 'c', { op, ...shift }), demo);
  demo = applyDemo(demo, 'c', { op: 'request', ...shift, owner: 'c' });
  assert.equal(applyDemo(demo, 'b', { op: 'take', ...shift, owner: 'c' }), demo);
  demo = applyDemo(demo, 'b', { op: 'release', ...shift });
  assert.equal(demo.shifts[0].volunteer, null);
  demo = applyDemo(demo, 'a', { op: 'clear', key });
  assert.deepEqual(demo.steps.a, {});
  assert.deepEqual(demoSnapshot(demo, 'a', members, '2027-01-15').shifts, []);
  assert.deepEqual([0,2,3,5,6,9].map(loadLevel), ['low','low','medium','medium','high','high']);
});

test('report uses local calendar months, distinguishes no data from zero, and excludes future records', () => {
  assert.equal(monthKey('2027-01-31', -1), '2026-12');
  assert.equal(monthKey('2028-03-31', -1), '2028-02');
  const now = new Date(2027, 0, 14, 9);
  const state = {
    boundaries: [{ log: [{ day, held: false }, { day: '2027-01-18', held: true }] }],
    goals: [{ steps: [{ done: true }], dueDay: day }, { steps: [], dueDay: day }, { steps: [{ done: true }] }],
    familyMeetings: [{ heldAt: new Date(2027,0,1,0,15).toISOString() }, { heldAt: new Date(2027,0,14,11).toISOString() }],
  } as FamilyState;
  const steps = { ['load:' + day]: '8', 'load:2027-01-01': '7', 'load:2027-01-15': '1', reset1: 'money' };
  const result = impact(state, steps, '2027-01', now, 63);
  assert.deepEqual(result, { meetings: 1, held: 0, logs: 1, alignment: 63, load: 7.5, entries: 2, goals: 1, due: 1 });
  assert.deepEqual(priorities(result), ['load', 'held', 'alignment']);
  const empty = impact(state, steps, '2026-12', now, null);
  assert.equal(empty.load, null);
  assert.equal(empty.held, null);
  assert.equal(empty.goals, null);
  assert.equal(new Set(priorities(empty)).size, 3);
});

test('stage recommendations honor a cleared start day and calendar anniversaries', () => {
  const state = { stage: 'recovery', recoveryStartDay: '2026-08-31' } as const;
  assert.equal(suggestedTrack(state, '2027-02-27'), 'month');
  assert.equal(suggestedTrack(state, '2027-02-28'), 'six');
  assert.equal(suggestedTrack(state, '2027-08-31'), 'year');
  assert.equal(suggestedTrack({ ...state, recoveryStartSaved: null }, '2027-08-31'), 'month');
  assert.equal(suggestedTrack({ ...state, stage: 'active', focus: 'relapse' }, day), 'return');
  assert.equal(suggestedTrack({ ...state, stage: 'treatment' }, day), 'home');
});

test('both languages contain the complete reset, scenarios, transitions and report', () => {
  const read = (lang: string) => JSON.parse(readFileSync('src/locales/' + lang + '/journey.json','utf8'));
  const keys = (obj: object): string[] => Object.entries(obj).flatMap(([k,v]) => typeof v === 'string' ? [k] : keys(v).map(x => k + '.' + x));
  assert.deepEqual(keys(read('es')).sort(), keys(read('en')).sort());
  for (const lang of ['en','es']) {
    const copy = read(lang);
    for (const track of tracks) for (const key of ['title','talk',1,2,3,4]) assert.ok(copy.transitions[track][key]);
    for (let n = 1; n <= 7; n++) assert.ok(copy.reset.days[n].prompt);
  }
});
