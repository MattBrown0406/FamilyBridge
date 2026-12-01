// Proof for money requests, in the database (supabase/migrations/20261127000000_money_proof.sql): the lock, who may
// accept or unlock, camera-only receipts, proof for bills, grandfathering and the AI verdict's columns. Runs only
// against a local database given in FAMILYBRIDGE_PG_URL (never a hosted project) that has every earlier migration
// applied and no money_proof yet: tests/sql/money_proof_before.sql, then the money migrations (20261127000000, 20261128000000), then
// tests/sql/money_proof_after.sql (which raises on the first failed check).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const url = process.env.FAMILYBRIDGE_PG_URL ?? '';
const local = /^postgres(ql)?:\/\/[^@]*@(127\.0\.0\.1|localhost)(:\d+)?\//.test(url);

test('money proof: the database rules (local Postgres only)', { skip: !local && 'set FAMILYBRIDGE_PG_URL to a local database' }, () => {
  const run = (file: string) => execFileSync('psql', [url, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-f', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  run('tests/sql/money_proof_before.sql');
  run('supabase/migrations/20261127000000_money_proof.sql');
  run('supabase/migrations/20261128000000_money_final.sql');
  assert.match(run('tests/sql/money_proof_after.sql'), /money proof sql: ok\s*$/);
});
