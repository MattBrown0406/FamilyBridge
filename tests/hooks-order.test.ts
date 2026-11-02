// A hook after an early return changes the number of hooks between renders: React throws, and with nothing to catch it the
// page goes blank. (A billing screen did this, and only on a fresh load, when `pro` starts out null.) Checked across the app.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';

const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
});

/** A use*() call in this node, not counting functions defined inside it. */
function callsHook(node: ts.Node): string | null {
  let found: string | null = null;
  const walk = (n: ts.Node) => {
    if (found || ts.isFunctionLike(n)) return;
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && /^use[A-Z]/.test(n.expression.text)) found = n.expression.text;
    ts.forEachChild(n, walk);
  };
  walk(node);
  return found;
}
function returnsEarly(node: ts.Node): boolean {
  let found = false;
  const walk = (n: ts.Node) => {
    if (found || ts.isFunctionLike(n)) return;
    if (ts.isReturnStatement(n)) found = true;
    ts.forEachChild(n, walk);
  };
  walk(node);
  return found;
}

function problems(path: string): string[] {
  const src = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.ES2022, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const check = (name: string, body: ts.Block) => {
    let returned = false;
    for (const st of body.statements) {
      if (returned) {
        const hook = callsHook(st);
        if (hook) out.push(`${path}: ${name} calls ${hook} after an early return`);
      }
      if (returnsEarly(st)) returned = true;
    }
  };
  const visit = (n: ts.Node) => {
    if (ts.isFunctionDeclaration(n) && n.name && n.body && /^(use)?[A-Z]/.test(n.name.text)) check(n.name.text, n.body);
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && /^(use[A-Z]|[A-Z])/.test(n.name.text) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer)) && ts.isBlock(n.initializer.body)) check(n.name.text, n.initializer.body);
    if (ts.isFunctionDeclaration(n) && !n.name && n.body) check('default', n.body);
    ts.forEachChild(n, visit);
  };
  visit(src);
  return out;
}

test('no component or hook calls a hook after an early return', () => {
  assert.deepEqual([...files('app'), ...files('src')].flatMap(problems), []);
});
