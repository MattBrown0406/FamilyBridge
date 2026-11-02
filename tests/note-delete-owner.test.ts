// Practice notes (whole-app-audit section 46): you delete your own notes, and an owner can also delete a note whose
// author has been removed (no author), as notes_delete allows. A colleague's note shows no delete.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('the note delete shows for your own notes and, for an owner, notes with no author', () => {
  const src = readFileSync('app/pro/family/[id].tsx', 'utf8');
  assert.match(src, /\{n\.authorStaffId === pro!\.meId \|\| \(me\?\.role === 'owner' && !n\.authorStaffId\) \? \(/);
  assert.match(src, /const \{ pro, me, update, staffName \} = usePro\(\);\s+const \[body, setBody\][\s\S]*?const \[confirmNote/);
  // A note whose author was removed reads back with no author (the cascade empties author_staff_id).
  assert.match(readFileSync('src/store/careMap.ts', 'utf8'), /authorStaffId: opt\(r\.author_staff_id\)/);
});

test('the note delete and its confirm have a touch target bigger than the 16 px icon', () => {
  const src = readFileSync('app/pro/family/[id].tsx', 'utf8');
  assert.match(src, /accessibilityLabel=\{t\('common:actions\.confirmDelete'\)\} hitSlop=\{12\}/);
  assert.match(src, /accessibilityLabel=\{t\('common:actions\.delete'\)\} hitSlop=\{12\} onPress=\{\(\) => setConfirmNote\(n\.id\)\}/);
});
