// Pro family file, Plan tab: a boundary's "agree" pill counts only members who can answer for themselves, so a
// family with a member who has no account can reach 3/3 (as boundaries.tsx and boundaryAlignment count).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const scores = loadModule('src/lib/scores.ts', { '@/lib/dates': { addDays: () => new Date(), dayKey: () => '', isThisMonth: () => true, isThisWeek: () => true }, './recoveryRows': loadModule('src/lib/recoveryRows.ts', { './milestone': {} }), './milestone': { milestone: () => null } });

test('Plan counts agreement among answering members', () => {
  const src = readFileSync('app/pro/family/[id].tsx', 'utf8');
  const plan = src.slice(src.indexOf('function Plan('), src.indexOf('\nfunction ', src.indexOf('function Plan(') + 1));
  assert.match(plan, /const people = answeringMembers\(f\);/);
  assert.match(plan, /const agree = people\.filter\(\(p\) => b\.agreements\[p\.id\] === 'agree'\)\.length;/);
  assert.match(plan, /total: people\.length/);
  const s: any = { members: [{ id: 'a', role: 'parent', userId: 'ua' }, { id: 'b', role: 'partner', userId: 'ub' }, { id: 'c', role: 'recovery' }], boundaries: [{ id: 'x', agreements: { a: 'agree', b: 'agree' }, log: [] }] };
  const people = scores.answeringMembers(s);
  assert.equal(`${people.filter((p: any) => s.boundaries[0].agreements[p.id] === 'agree').length}/${people.length}`, '2/2');
  assert.equal(scores.boundaryAlignment(s), 1, 'the family screens call it agreed');
});
