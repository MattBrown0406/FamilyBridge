import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';

/** Actual TS module, injected platform/IO boundaries, optional read-only baseline. */
export function loadModule(path: string, deps: Record<string, any>, globals: Record<string, any> = {}) {
  const source = process.env.AUDIT_BASELINE
    ? execFileSync('git', ['show', `${process.env.AUDIT_BASELINE}:${path}`], { encoding: 'utf8' })
    : readFileSync(path, 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText;
  const exports: any = {};
  new Function('require', 'exports', ...Object.keys(globals), code)((name: string) => {
    assert.ok(name in deps, `Missing dependency: ${name}`);
    return deps[name];
  }, exports, ...Object.values(globals));
  return exports;
}
export function deferred<T = any>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
export const tick = () => new Promise<void>(r => setImmediate(r));
