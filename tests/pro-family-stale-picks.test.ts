// Practice family file: a Tasks assignee removed from the family falls back to the whole family (so Assign isn't
// refused for good), and a session recap opens without an old "not saved" line, closes only when the text sent is
// still in the box, and is kept with a "removed on another device" note when its session is gone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync('app/pro/family/[id].tsx', 'utf8');
const section = (from: string) => { const i = src.indexOf(from); return src.slice(i, src.indexOf('\nfunction ', i + 1)); };

test('Tasks: the assignee is worked out at render, from the people still in the family', () => {
  const tasks = section('function Tasks(');
  assert.match(tasks, /const \[picked, setWho\] = useState<string>\('family'\);/);
  assert.match(tasks, /const who = picked === 'family' \|\| ppl\.some\(\(p\) => p\.id === picked\) \? picked : 'family';/);
  assert.match(tasks, /assignedMemberId: who === 'family' \? undefined : who/);
  assert.match(tasks, /value=\{who\}/);
});

test('Sessions: a recap opens clean, closes only on the sent text, and survives its session being removed', () => {
  const sessions = section('function Sessions(');
  assert.match(sessions, /const openRecap = \(sid: string\) => \{ setRecapFor\(sid\); setRecap\(''\); recapWrite\.clear\(\); \};/);
  assert.ok(!/setRecapFor\(s\.id\); setRecap\(''\); \}/.test(sessions), 'every opener goes through openRecap');
  assert.match(sessions, /found = st\.sessions\.some\(\(x\) => x\.id === sid\);/);
  assert.match(sessions, /if \(ok && found\) \{\s+setRecapFor\(\(cur\) => \(cur === sid && recapNow\.current === sent \? null : cur\)\);/);
  assert.match(sessions, /const recapGone = recapFor !== null && !sessions\.some\(\(x\) => x\.id === recapFor\);/);
  assert.match(sessions, /\{recapGone \? \([\s\S]*?t\('common:errors\.changedElsewhere'\)/);
  for (const l of ['en', 'es']) assert.ok(JSON.parse(readFileSync(`src/locales/${l}/common.json`, 'utf8')).errors.changedElsewhere, l);
});
