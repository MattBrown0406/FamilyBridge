// families.insights_enabled_by also references family_members, so an unnamed families <-> family_members join is
// ambiguous: PostgREST answers 300 (PGRST201) and the admin Families and Accounts lists showed "Something went wrong"
// (seen on 6.3.1 (5), November 20). Every such join names the membership link.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

test('joins between families and family_members name the membership link', () => {
  const dir = 'supabase/functions';
  for (const fn of readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    let src = '';
    try { src = readFileSync(`${dir}/${fn.name}/index.ts`, 'utf8'); } catch { continue; }
    for (const m of src.matchAll(/from\('(families|family_members)'\)\.select\('([^']*)'/g)) {
      const other = m[1] === 'families' ? 'family_members' : 'families';
      assert.doesNotMatch(m[2], new RegExp(`(^|[ ,])${other}\\(`), `${fn.name}: ${m[0]}`);
    }
  }
  const admin = readFileSync('supabase/functions/admin/index.ts', 'utf8');
  assert.match(admin, /family_members!family_members_family_id_fkey\(id, status, left_at\)/);
  assert.match(admin, /families!family_members_family_id_fkey\(id, name\)/);
});
