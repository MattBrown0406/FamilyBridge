// The practice owner's per-staff median reply time uses the same median as the outcomes report: with an even number
// of families it is the mean of the two middle values, not the higher one (2 h and 30 h is 16 h, under the 24 h pill).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as signals from '../src/lib/signals';
import { loadModule } from './helpers/module';

const m = loadModule('src/store/useCaseload.ts', {
  react: { useMemo: (f: any) => f() }, '@/lib/dates': { dayKey: () => '2026-11-02' }, '@/lib/recoveryDays': { daysInRecovery: () => null },
  '@/lib/serverClock': { serverNowMs: (x: number) => x }, '@/lib/signals': loadModule('src/lib/signals.ts', { './serverClock': { serverNowMs: (x: number) => x }, './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}), './dayKeys': loadModule('src/lib/dayKeys.ts', {}) }),
  '@/store/ProStore': { usePro: () => ({ pro: null }) },
});
const msgs = (fid: string, h: number) => [
  { id: `${fid}a`, familyId: fid, orgId: 'o', senderMemberId: 'm', text: 'x', at: '2026-11-01T00:00:00.000Z' },
  { id: `${fid}b`, familyId: fid, orgId: 'o', senderStaffId: 's', text: 'y', at: new Date(Date.parse('2026-11-01T00:00:00.000Z') + h * 3600e3).toISOString() },
];
const row = (fid: string, h: number, lead = 's') => ({ c: { link: { leadStaffId: lead } }, messages: msgs(fid, h), awaitingSince: null, overdue: 0 });

test('staffStats: an even count of families gives the mean of the two middle reply times', () => {
  assert.equal(m.staffStats([row('f1', 30), row('f2', 2)], 's').medianReply, 16);
  assert.equal(m.staffStats([row('f1', 8), row('f2', 1), row('f3', 4), row('f4', 30)], 's').medianReply, 6);
});

test('staffStats: an odd count gives the middle one, whatever the order; none gives null', () => {
  assert.equal(m.staffStats([row('f1', 30), row('f2', 2), row('f3', 5)], 's').medianReply, 5);
  assert.equal(m.staffStats([row('f1', 3, 'other')], 's').medianReply, null);
});

test('the shared median matches the one the outcomes report uses', () => {
  assert.equal(signals.median([]), null);
  assert.equal(signals.median([3, 1, 2]), 2);
  assert.equal(signals.median([30, 2]), 16);
});
