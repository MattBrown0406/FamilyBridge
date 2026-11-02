// A dose time reads as itself on a clock-change day: fmtClock formats on a fixed date, so "02:30" on the US spring-
// forward day (when 02:30 doesn't exist locally) still reads 2:30, not 3:30. And Today takes its time from useNow(),
// so a Today left open rolls over at midnight.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

test('fmtClock on the spring-forward day still shows 2:30 for a 02:30 dose', () => {
  const tz = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
  const RealDate = Date;
  const fixed = new RealDate('2026-03-08T12:00:00-07:00').getTime();
  class FakeDate extends RealDate {
    constructor(...args: any[]) { if (args.length) super(...(args as [])); else super(fixed); }
    static now() { return fixed; }
  }
  (globalThis as any).Date = FakeDate;
  try {
    const { fmtClock } = loadModule('src/lib/dates.ts', { '@/i18n': { default: { language: 'en' }, language: 'en' }, './dayKeys': loadModule('src/lib/dayKeys.ts', {}) });
    assert.match(fmtClock('02:30'), /^2:30\s?AM$/);
    assert.match(fmtClock('14:05'), /^2:05\s?PM$/);
  } finally {
    (globalThis as any).Date = RealDate;
    if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
  }
});

test('Today reads the time from useNow(), so it ticks', () => {
  const src = readFileSync('app/(tabs)/index.tsx', 'utf8');
  const body = src.slice(src.indexOf('export default function Today'));
  assert.match(body, /const now = new Date\(useNow\(\)\);/);
  assert.doesNotMatch(body.slice(0, body.indexOf('const today = ')), /const now = new Date\(\);/);
});
