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
    // The edge functions' shared body reader (no imports of its own) is the real one unless a test passes its own.
    if (!(name in deps) && /(^|\/)_shared\/body\.ts$/.test(name)) return sharedBody();
    // The medication note's wording and rules are plain functions with no imports: the real ones.
    if (!(name in deps) && /(^|\/)_shared\/mat\.ts$/.test(name)) return loadModule('supabase/functions/_shared/mat.ts', {});
    // square.ts's admin email goes through the real sender, with the test's own Deno and fetch.
    if (!(name in deps) && name === './email.ts' && path.endsWith('_shared/square.ts')) return loadModule('supabase/functions/_shared/email.ts', {}, globals);
    // useCare keeps a purchase's mark on the device; a test that cares passes its own storage.
    if (!(name in deps) && name === '@react-native-async-storage/async-storage' && path === 'src/store/useCare.ts') return { __esModule: true, default: { getItem: async () => null, setItem: async () => {} } };
    // Screens' crisis checks (the real wording is tested in crisis-wording.test.ts).
    const checksCrisis = ['src/components/care/Thread.tsx', 'app/tools/professional/[orgId].tsx', 'app/tools/outreach.tsx', 'app/tools/check-in.tsx'].includes(path);
    if (!(name in deps) && checksCrisis && name === '@/components/safety/CrisisNotice') return { CrisisNotice: 'CrisisNotice' };
    if (!(name in deps) && checksCrisis && name === '@/lib/coach') return { looksLikeCrisis: () => false };
    // Small screens' pieces a test of something else needn't name.
    if (!(name in deps) && (name === '@/lib/recoveryRows' || name === './recoveryRows')) return loadModule('src/lib/recoveryRows.ts', {});
    if (!(name in deps) && name === '@/lib/tabDrafts') return loadModule('src/lib/tabDrafts.ts', { react: deps.react });
    if (!(name in deps) && name === '@/lib/webLink') return loadModule('src/lib/webLink.ts', {});
    if (!(name in deps) && name === '@/lib/links') return { APP_STORE_URL: 'https://apps.apple.com/app/id1' };
    if (!(name in deps) && name === '@/lib/orgName') return loadModule('src/lib/orgName.ts', {});
    if (!(name in deps) && name === '@/lib/demoAge') return loadModule('src/lib/demoAge.ts', {});
    if (!(name in deps) && name === '@/lib/meetingNext') return loadModule('src/lib/meetingNext.ts', {});
    if (!(name in deps) && name === '@/lib/id' && path === 'app/tools/professional/[orgId].tsx') return { uid: () => 'id' };
    if (!(name in deps) && name === '@/lib/messageAudience') return loadModule('src/lib/messageAudience.ts', {});
    if (!(name in deps) && name === '@/lib/newRow') return loadModule('src/lib/newRow.ts', {});
    // The location and document rules are plain functions with nothing to stand in for.
    if (!(name in deps) && name === '@/lib/locationRules') return loadModule('src/lib/locationRules.ts', {});
    if (!(name in deps) && name === '@/lib/documentRules') return loadModule('src/lib/documentRules.ts', { '../types': loadModule('src/types.ts', {}) });
    if (!(name in deps) && name === '@/components/admin/AdminLoading') return { AdminLoading: 'AdminLoading' };
    if (!(name in deps) && name === '@/components/pro/ProNotLoaded') return { ProNotLoaded: 'ProNotLoaded' };
    if (!(name in deps) && name === '@/components/pro/ProDocuments') return { ProDocuments: 'ProDocuments' };
    if (!(name in deps) && name === '@/components/unsavedChanges') return { confirmLeave: async () => true, useUnsavedGuard() {} };
    assert.ok(name in deps, `Missing dependency: ${name}`);
    return deps[name];
  }, exports, ...Object.values(globals));
  return exports;
}
let bodyModule: any;
/** supabase/functions/_shared/body.ts, read from the working tree (it has no dependencies). */
function sharedBody() {
  if (!bodyModule) {
    const code = ts.transpileModule(readFileSync('supabase/functions/_shared/body.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    bodyModule = {};
    new Function('require', 'exports', code)(() => { throw new Error('body.ts has no dependencies'); }, bodyModule);
  }
  return bodyModule;
}
export function deferred<T = any>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
export const tick = () => new Promise<void>(r => setImmediate(r));
