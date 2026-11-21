import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadModule } from './helpers/module';

test('an implicit shared body dependency comes from the same tree as its handler', () => {
  const cwd = process.cwd(), previous = process.env.AUDIT_BASELINE;
  const dir = mkdtempSync(join(tmpdir(), 'fb-module-'));
  try {
    process.chdir(dir);
    const body = 'supabase/functions/_shared/body.ts';
    mkdirSync('supabase/functions/_shared', { recursive: true });
    writeFileSync('handler.ts', "export { marker } from '../_shared/body.ts';");
    writeFileSync(body, "export const marker = 'baseline';");
    const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
    git('init', '-q', '--template=');
    git('add', '.');
    // A tree ref suffices for git show; no commit, hooks or author configuration needed.
    process.env.AUDIT_BASELINE = git('write-tree');
    writeFileSync(body, "export const marker = 'candidate';");
    assert.equal(loadModule('handler.ts', {}).marker, 'baseline');
    delete process.env.AUDIT_BASELINE;
    assert.equal(loadModule('handler.ts', {}).marker, 'candidate');
  } finally {
    if (previous === undefined) delete process.env.AUDIT_BASELINE;
    else process.env.AUDIT_BASELINE = previous;
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  }
});
