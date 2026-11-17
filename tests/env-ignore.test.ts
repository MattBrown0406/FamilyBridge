import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('Git excludes local and mode-specific dotenv files but allows the public template', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'fb-ignore-'));
  try {
    const env = { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' };
    execFileSync('git', ['init', '-q', '--template=', '.'], { cwd, env });
    copyFileSync('.gitignore', join(cwd, '.gitignore'));
    const privateFiles = ['.env', '.env.local', '.env.production', '.env.production.local', '.env.development.local', '.env.test'];
    const ignored = execFileSync('git', ['check-ignore', '--stdin'], {
      cwd, env, input: [...privateFiles, '.env.example'].join('\n') + '\n', encoding: 'utf8',
    }).trim().split('\n');
    assert.deepEqual(ignored, privateFiles);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
