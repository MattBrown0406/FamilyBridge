import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// December 2 (round 2): a switch only practices read (the practice report's outcomes) is answered from the row for
// everyone (a practice account has no family: my_feature_switches). The admin's screen offered it per stage and per
// family too: those saved, showed as set and changed nothing.
const features = loadModule('src/lib/featureSwitches.ts', {
  '@react-native-async-storage/async-storage': { __esModule: true, default: { getItem: async () => null, setItem: async () => {} } },
  react: { useSyncExternalStore: (_s: unknown, get: () => unknown) => get() },
  '@/lib/supabase': { supabase: null },
});
const admin = loadModule('src/lib/switchesAdmin.ts', {
  '@/i18n': { __esModule: true, default: { t: (k: string) => k } },
  '@/lib/errors': { friendlyError: (m: string) => m },
  '@/lib/supabase': { supabase: null },
  '@/lib/featureSwitches': features,
  '@/types': loadModule('src/types.ts', {}),
});
const row = (key: string, scope: string, extra: Record<string, unknown> = {}) => ({ key, scope, stage: null, family: null, familyName: null, on: false, updatedAt: '', ...extra });

test('feature switches: a practice-side switch is set for everyone only', () => {
  assert.ok(features.PRACTICE_SIDE.has('practice_outcomes'));
  assert.deepEqual(admin.stagesFor('practice_outcomes', []), [], 'no stage pickers');
  assert.equal(admin.familySettable('practice_outcomes', [], 'f1'), false, 'not on a family\'s page');
  // A family-side switch is offered everywhere, as before.
  assert.deepEqual(admin.stagesFor('talk_tab', []), ['active', 'treatment', 'recovery']);
  assert.equal(admin.familySettable('talk_tab', [], 'f1'), true);
});

test('feature switches: a stage or family row saved before for a practice-side switch can still be put back', () => {
  const rows = [row('practice_outcomes', 'stage', { stage: 'recovery' }), row('practice_outcomes', 'family', { family: 'f1' })];
  assert.deepEqual(admin.stagesFor('practice_outcomes', rows), ['recovery'], 'only the stage that has a row');
  assert.equal(admin.familySettable('practice_outcomes', rows, 'f1'), true);
  assert.equal(admin.familySettable('practice_outcomes', rows, 'f2'), false);
});

test('feature switches: every practice-side key is read on a practice screen only, and the note is in both languages', () => {
  // practice_outcomes is read by the practice report alone: were a family screen to read it too, it is no longer
  // practice-side and belongs back with the others.
  const report = readFileSync('app/pro/report.tsx', 'utf8');
  for (const k of features.PRACTICE_SIDE) assert.match(report, new RegExp(`useFeature\\('${k}'\\)`), k);
  for (const l of ['en', 'es']) assert.ok(JSON.parse(readFileSync(`src/locales/${l}/switches.json`, 'utf8')).admin.practiceSide, l);
  assert.match(readFileSync('supabase/migrations/20261201000000_feature_switches.sql', 'utf8'), /an\s+\* account with no family \(a practice, someone setting up\) gets the global rows/);
});
