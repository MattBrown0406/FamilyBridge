// The final security audit's server fixes, in the database (supabase/migrations/20261128000100_server_final.sql): lab
// kit limits and one refusal, the AI attempt ceilings, once-per-row push claims and live-link reads. Runs only against
// a local database given in FAMILYBRIDGE_PG_URL (never a hosted project) that has every earlier migration applied:
// tests/sql/server_final_before.sql, then the migration, then tests/sql/server_final_after.sql (which raises on the
// first failed check). The migration is safe to run again, so the database may already have it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const url = process.env.FAMILYBRIDGE_PG_URL ?? '';
const local = /^postgres(ql)?:\/\/[^@]*@(127\.0\.0\.1|localhost)(:\d+)?\//.test(url);

test('server final: the database rules (local Postgres only)', { skip: !local && 'set FAMILYBRIDGE_PG_URL to a local database' }, () => {
  const run = (file: string) => execFileSync('psql', [url, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-f', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  run('tests/sql/server_final_before.sql');
  run('supabase/migrations/20261128000100_server_final.sql');
  assert.match(run('tests/sql/server_final_after.sql'), /server final sql: ok\s*$/);
});
