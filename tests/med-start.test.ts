import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as serverClock from '../src/lib/serverClock';
import { loadModule } from './helpers/module';

// Round 53: a medication's first day counted doses from before it was added as missed. A morning (08:00) medication
// added Monday at 21:00 and taken every morning since read 0%, 50%, 67%… and flagged medsLow, then medsSlipping, on
// the practice caseload for about six days.
const dk = loadModule('src/lib/dayKeys.ts', {});
const recoveryRows = loadModule('src/lib/recoveryRows.ts', {});
const scores = loadModule('src/lib/scores.ts', { '@/lib/dates': { ...dk, isThisMonth: () => false, isThisWeek: () => false }, './milestone': loadModule('src/lib/milestone.ts', {}), './recoveryRows': recoveryRows });
const signals = loadModule('src/lib/signals.ts', { './serverClock': serverClock, './recoveryRows': recoveryRows, './dayKeys': dk });

const added = new Date(2026, 10, 2, 21, 0); // Monday 2 Nov 2026, 21:00 local
const med = { id: 'm', memberId: 'r', name: 'X', dose: '', purpose: '', times: ['08:00'], shareWithFamily: true, startDay: dk.dayKey(added), startedAt: added.toISOString() };
const family = (today: string, m: object = med) => {
  const doseLogs: any[] = [];
  for (let d = dk.addDays(added, 1); dk.dayKey(d) <= today; d = dk.addDays(d, 1)) doseLogs.push({ medId: 'm', day: dk.dayKey(d), time: '08:00', takenAt: d.toISOString() });
  return { members: [{ id: 'r', name: 'R', role: 'recovery', relation: '', color: '#000' }], medications: [m], doseLogs, checkIns: [], appointments: [], meetings: [], financeRequests: [], boundaries: [], wins: [], chat: [], drugTests: [], meetingGoals: {}, insights: [] } as any;
};
const noon = (day: string) => new Date(dk.parseDay(day).getTime() + 12 * 3600e3);

test('round 53: a morning medication added in the evening has missed nothing, and the caseload flags nothing', () => {
  for (const today of ['2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-09']) {
    const s = family(today);
    // The day after it was added nothing has been due yet (today isn't counted): no rate, not 0%.
    assert.equal(scores.medAdherence(s, 'r', 7, noon(today)), today === '2026-11-03' ? null : 1, today);
    const keys = signals.computeSignals({ family: s, scopes: { meds: true }, tasks: [], messages: [], orgId: 'o', now: noon(today) }).map((x: any) => x.key);
    assert.ok(!keys.includes('medsLow') && !keys.includes('medsSlipping'), `${today}: ${keys.join(',')}`);
  }
});

test('round 53: a dose time after it was added still counts on the first day, and old data keeps its whole start day', () => {
  // Added Monday 07:00: Monday's 08:00 was due, and not taking it is a miss.
  const early = { ...med, startedAt: new Date(2026, 10, 2, 7, 0).toISOString() };
  assert.equal(scores.medAdherence(family('2026-11-03', early), 'r', 7, noon('2026-11-03')), 0);
  // Taken anyway at 21:30 on the day it was added: it counts as taken.
  const s = family('2026-11-03');
  s.doseLogs.push({ medId: 'm', day: '2026-11-02', time: '08:00', takenAt: new Date(2026, 10, 2, 21, 30).toISOString() });
  assert.equal(scores.medAdherence(s, 'r', 7, noon('2026-11-03')), 1);
  // No stored time (a medication read before this change): the start day counts as before.
  const { startedAt: _, ...old } = med;
  assert.equal(scores.medAdherence(family('2026-11-03', old), 'r', 7, noon('2026-11-03')), 0);
  assert.equal(scores.beforeMedStart(old, '2026-11-02', '08:00'), false);
  assert.equal(scores.beforeMedStart(med, '2026-11-02', '08:00'), true);
  assert.equal(scores.beforeMedStart(med, '2026-11-02', '22:00'), false);
});

test('round 53: a medication read from the server keeps the time it was added', async () => {
  const careMap = loadModule('src/store/careMap.ts', { '@/lib/serverClock': serverClock });
  const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: dk.dayKey }, '@/store/careMap': careMap });
  const rows: Record<string, any[]> = {
    families: [{ id: 'f', name: 'F' }], family_members: [{ id: 'r', name: 'R', role: 'recovery', status: 'active', user_id: 'u' }],
    medications: [{ id: 'm', member_id: 'r', name: 'X', dose: '', purpose: '', times: ['08:00'], share_with_family: true, created_at: added.toISOString() }],
  };
  const sb: any = {
    rpc: async () => ({ data: null, error: null }),
    from(t: string) {
      const q: any = new Proxy({}, { get: (_o, k) => {
        if (k === 'then') return (ok: any, bad: any) => Promise.resolve({ data: rows[t] ?? [], error: null }).then(ok, bad);
        if (k === 'single' || k === 'maybeSingle') return async () => ({ data: (rows[t] ?? [])[0] ?? null, error: null });
        return () => q;
      } });
      return q;
    },
  };
  const loaded = await sync.loadFamily(sb, 'f', 'u', { coach: [], chatBlockedCount: 0 }, { care: false });
  const m = loaded.medications.find((x: any) => x.id === 'm');
  assert.equal(m.startDay, '2026-11-02');
  assert.equal(Date.parse(m.startedAt), added.getTime());
});

// Round 54: Today's to-do counted the doses from before a medication was added today as left to take.
test('round 54: Today\'s dose to-do leaves out dose times from before the medication was added', () => {
  const today = dk.dayKey(added);
  // Added at 21:00 with an 08:00 dose: nothing left today; with an 08:00 and a 22:00 dose, one.
  assert.deepEqual(med.times.filter((tm) => !scores.beforeMedStart(med, today, tm)), []);
  assert.deepEqual(['08:00', '22:00'].filter((tm) => !scores.beforeMedStart(med, today, tm)), ['22:00']);
  const home = require('node:fs').readFileSync('app/(tabs)/index.tsx', 'utf8');
  assert.match(home, /const missing = med\.times\.filter\(\(tm\) => !beforeMedStart\(med, today, tm\) && !state\.doseLogs\.some\(/);
});
