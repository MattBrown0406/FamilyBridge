// Today reminds someone about a no-account member's things: their doses (whoever looks after their medications),
// their appointment check-ins (a parent or partner), and a naloxone kit whose holder has no account or left (its
// creator if they're a current member with an account, otherwise a parent or partner).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadModule } from './helpers/module';

const source = (p: string) => (process.env.AUDIT_BASELINE ? execFileSync('git', ['show', `${process.env.AUDIT_BASELINE}:${p}`], { encoding: 'utf8' }) : readFileSync(p, 'utf8'));
const scores = loadModule('src/lib/scores.ts', { './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}), '@/lib/dates': loadModule('src/lib/dayKeys.ts', {}), './milestone': loadModule('src/lib/milestone.ts', {}) });
const r = loadModule('src/lib/todayReminders.ts', { './scores': scores });

const members: any[] = [
  { id: 'mom', name: 'Mom', role: 'parent', userId: 'u1' },
  { id: 'sib', name: 'Sib', role: 'sibling', userId: 'u2' },
  { id: 'gran', name: 'Gran', role: 'grandparent' }, // no account, looked after by the family
  { id: 'gone', name: 'Gone', role: 'sibling', left: true },
  { id: 'jo', name: 'Jo', role: 'recovery', userId: 'u3' },
];
const s: any = { members, medications: [], appointments: [], naloxoneKits: [] };
const [mom, sib, , , jo] = members;

test("doses: your own and a no-account member's, not another account holder's or a removed member's", () => {
  const med = (memberId: string) => ({ id: memberId, memberId, name: 'M', dose: '1', times: ['08:00'] });
  assert.equal(r.remindsDoses(s, 'sib', true, med('sib')), true);
  assert.equal(r.remindsDoses(s, 'sib', true, med('gran')), true);
  assert.equal(r.remindsDoses(s, 'sib', true, med('mom')), false);
  assert.equal(r.remindsDoses(s, 'sib', true, med('gone')), false);
  assert.equal(r.remindsDoses(s, 'sib', false, med('gran')), false, 'the offline demo: only your own');
  // Today uses it for the doses to-do.
  assert.match(source('app/(tabs)/index.tsx'), /for \(const med of state\.medications\.filter\(\(m\) => remindsDoses\(state, me\.id, synced, m\)\)\)/);
});

test("appointment check-ins: a no-account member's go to a parent or partner, not to every member", () => {
  const appt = (memberId: string) => ({ id: memberId, memberId, status: 'upcoming', at: '2026-11-01T10:00:00Z' });
  assert.equal(r.remindsApptCheckIn(s, mom, true, false, appt('gran')), true);
  assert.equal(r.remindsApptCheckIn(s, sib, true, false, appt('gran')), false, 'a sibling while a parent has an account');
  assert.equal(r.remindsApptCheckIn(s, jo, true, false, appt('gran')), false);
  assert.equal(r.remindsApptCheckIn(s, mom, true, false, appt('gone')), false, 'a removed member\'s: nobody');
  assert.equal(r.remindsApptCheckIn(s, mom, true, false, appt('sib')), false, 'another account holder checks in themselves');
  assert.equal(r.remindsApptCheckIn(s, sib, true, false, appt('sib')), true);
  assert.match(source('app/(tabs)/index.tsx'), /if \(a\.status === 'upcoming' && when < now && remindsApptCheckIn\(state, me, synced, demo, a\)\)/);
});

test('naloxone kit: the holder, else the creator if current with an account, else a parent or partner', () => {
  const kit = (holderId: string | undefined, createdBy: string | undefined) => ({ id: 'k', holderId, createdBy, location: 'x', kind: 'nasal', createdAt: '' });
  // Unchanged: the holder's, or the creator's when there is no holder.
  assert.equal(r.remindsKit(s, sib, true, false, kit('sib', 'mom')), true);
  assert.equal(r.remindsKit(s, mom, true, false, kit('sib', 'mom')), false);
  assert.equal(r.remindsKit(s, mom, true, false, kit(undefined, 'mom')), true);
  // Held by a member with no account, or one who left: the creator.
  assert.equal(r.remindsKit(s, sib, true, false, kit('gran', 'sib')), true);
  assert.equal(r.remindsKit(s, mom, true, false, kit('gran', 'sib')), false);
  assert.equal(r.remindsKit(s, sib, true, false, kit('gone', 'sib')), true);
  // The creator can't be reminded either (left, no account, unknown): a parent or partner.
  assert.equal(r.remindsKit(s, mom, true, false, kit('gran', 'gone')), true);
  assert.equal(r.remindsKit(s, sib, true, false, kit('gran', 'gone')), false);
  assert.equal(r.remindsKit(s, mom, true, false, kit('gone', 'gone')), true);
  assert.equal(r.remindsKit(s, mom, true, false, kit('gran', undefined)), true);
  assert.match(source('app/(tabs)/index.tsx'), /for \(const k of state\.naloxoneKits\.filter\(\(x\) => remindsKit\(state, me, synced, demo, x\)\)\)/);
});

// Round 67: a shared-spot kit (no holder) whose creator left or whose creator row was deleted reaches a parent or partner.
test('naloxone kit with no holder: the creator if current with an account, else a parent or partner', () => {
  const kit = (createdBy: string | undefined) => ({ id: 'k', createdBy, location: 'x', kind: 'nasal', createdAt: '' });
  assert.equal(r.remindsKit(s, sib, true, false, kit('sib')), true);
  assert.equal(r.remindsKit(s, mom, true, false, kit('sib')), false);
  for (const c of ['gone', 'gran', undefined]) {
    assert.equal(r.remindsKit(s, mom, true, false, kit(c)), true, `creator ${c}: the parent`);
    assert.equal(r.remindsKit(s, sib, true, false, kit(c)), false, `creator ${c}: not a sibling`);
  }
  // A holder whose row was deleted (holder id kept, no row): as no holder.
  assert.equal(r.remindsKit(s, sib, true, false, { ...kit('sib'), holderId: 'deleted' }), true);
  // The offline demo: the creator, as before.
  assert.equal(r.remindsKit(s, sib, false, true, kit('sib')), true);
});
