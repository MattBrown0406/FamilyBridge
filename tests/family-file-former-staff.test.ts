// The family file names notes and sessions of a team member removed since as a former team member, not a blank.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('notes and sessions by a removed team member fall back to common:formerStaff', () => {
  const src = readFileSync('app/pro/family/[id].tsx', 'utf8');
  assert.match(src, /staffName\(n\.authorStaffId\) \|\| t\('common:formerStaff'\)/, 'a note');
  assert.match(src, /staffName\(s\.staffId\) \|\| t\('common:formerStaff'\)/, 'a session');
  // staffName answers '' for an id it doesn't know, which is what makes the fallback show.
  const store = readFileSync('src/store/ProStore.tsx', 'utf8');
  assert.match(store, /staffName: \(id\) => \(id \? byStaff\.get\(id\)\?\.name \?\? '' : ''\)/);
  for (const l of ['en', 'es']) assert.ok(JSON.parse(readFileSync(`src/locales/${l}/common.json`, 'utf8')).formerStaff, l);
});
