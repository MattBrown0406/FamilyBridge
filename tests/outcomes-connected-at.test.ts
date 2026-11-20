// A family that reconnects after months counts as new in that month, and its 13-week check and Care Journey start then.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';
import * as careMap from '../src/store/careMap';

const outcomes = loadModule('src/lib/outcomes.ts', {
  '@/lib/dates': { parseDay: (s: string) => new Date(`${s}T12:00:00Z`) }, '@/lib/recoveryDays': { daysInRecovery: () => null }, '@/lib/serverClock': { serverNowMs: () => Date.parse('2026-11-01T12:00:00Z') }, '@/lib/signals': { median: (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : null), medianReplyHours: () => null, replyWaits: () => [] },
});
const family = { checkIns: [], meetings: [], drugTests: [] };
const caseOf = (link: any) => ({ link: { id: 'l', familyId: 'f', kind: 'ongoing', ...link }, family });
const report = (cases: any[], month: string) => outcomes.outcomesReport({ cases, sessions: [], tasks: [], messages: [] }, month, '2026-11-30');

test('a reconnecting family counts as new in the month it reconnected, and not in the month it first joined', () => {
  const back = caseOf({ createdAt: '2026-01-10T12:00:00Z', connectedAt: '2026-10-15T12:00:00Z' });
  assert.equal(report([back], '2026-10').newFamilies, 1);
  assert.equal(report([back], '2026-01').newFamilies, 0);
  assert.equal(report([back], '2026-09').families, 0, 'it wasn\'t connected yet in this stretch');
});

test('an older server (no connectedAt) goes by createdAt', () => {
  const c = caseOf({ createdAt: '2026-10-05T12:00:00Z' });
  assert.equal(report([c], '2026-10').newFamilies, 1);
  assert.equal(outcomes.linkStartedAt(c.link), c.link.createdAt);
});

test('the report\'s 13-week check counts from the connection', () => {
  assert.match(readFileSync('app/pro/report.tsx', 'utf8'), /integrityWeek\(linkStartedAt\(c\.link\)\)/);
  assert.equal(outcomes.integrityWeek(outcomes.linkStartedAt({ createdAt: '2026-01-01T00:00:00Z', connectedAt: '2026-10-20T12:00:00Z' })), 2);
});

test('Care Journey: an ongoing step starts at the connection; ended care an SOS session took over keeps its own start', () => {
  const steps = careMap.journeySteps([
    { id: 'a', orgId: 'o', familyId: 'f', status: 'active', kind: 'ongoing', scopes: {} as any, guidance: '', createdAt: '2026-01-01T00:00:00Z', connectedAt: '2026-10-01T00:00:00Z' },
    { id: 'b', orgId: 'p', familyId: 'f', status: 'active', kind: 'crisis', scopes: {} as any, guidance: '', createdAt: '2026-02-01T00:00:00Z', connectedAt: '2026-10-20T00:00:00Z', careEndedAt: '2026-05-01T00:00:00Z' },
  ]);
  assert.deepEqual(steps.map((s) => [s.id, s.createdAt]), [['b', '2026-02-01T00:00:00Z'], ['a', '2026-10-01T00:00:00Z']]);
});
