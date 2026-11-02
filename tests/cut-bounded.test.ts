import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import ts from 'typescript';

// Round 67: every edge function's cut()/cutEnd() slices the raw string before spreading it into code points
// (Array.from), so a huge field can't run the worker out of memory; the result is the same as before.
const FILES = [
  'coach', 'crisis-close', 'doc-ai', 'insights', 'lab-results', 'live-coach', 'notify', 'outreach', 'pro-assistant', 'rehearse',
].map((f) => `supabase/functions/${f}/index.ts`).concat(['supabase/functions/_shared/labs.ts', 'supabase/functions/_shared/square.ts']);

const read = (p: string) => (process.env.AUDIT_BASELINE ? execFileSync('git', ['show', `${process.env.AUDIT_BASELINE}:${p}`], { encoding: 'utf8' }) : readFileSync(p, 'utf8'));

/** The file's own cut/cutEnd, run with an Array whose from() records how long a string it was given. */
function helpers(path: string) {
  const src = read(path);
  const defs = [...src.matchAll(/^const (cut|cutEnd) = \(s: string, n: number\) => (?:\{\n[\s\S]*?\n\};|.*;)$/gm)].map((m) => m[0]);
  assert.ok(defs.length, `${path}: no cut`);
  const js = ts.transpileModule(defs.join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const spread: number[] = [];
  const SpyArray = new Proxy(Array, {
    get: (t, k) => (k === 'from' ? (x: any, ...r: any[]) => { if (typeof x === 'string') spread.push(x.length); return (Array.from as any)(x, ...r); } : Reflect.get(t, k)),
  });
  const fns = new Function('Array', `${js}\nreturn { cut: typeof cut === 'function' ? cut : undefined, cutEnd: typeof cutEnd === 'function' ? cutEnd : undefined };`)(SpyArray);
  return { ...fns, spread };
}

test('cut/cutEnd in every function spread at most about 2n of a huge string, and still cut by code points', () => {
  const huge = 'a😀'.repeat(500_000); // 1.5M code units
  for (const path of FILES) {
    const h = helpers(path);
    for (const name of ['cut', 'cutEnd'] as const) {
      const fn = h[name];
      if (!fn) continue;
      h.spread.length = 0;
      const out: string = fn(huge, 101);
      const points = Array.from(huge);
      const want = name === 'cut' ? points.slice(0, 101).join('') : points.slice(-101).join('');
      assert.equal(out, want, `${path} ${name}`);
      assert.ok(Math.max(0, ...h.spread) <= 2 * 101 + 1, `${path} ${name} spread ${Math.max(...h.spread)} code units`);
      // Short text and a lone surrogate at the slice edge stay right.
      assert.equal(fn('hello', 10), 'hello');
      assert.equal(fn('😀'.repeat(10), 3), '😀😀😀', `${path} ${name} pairs`);
      // The grapheme-aware copies still don't split a family emoji that the head cuts short.
      if (name === 'cut' && /Segmenter/.test(read(path))) assert.equal(fn(`ab👨\u200d👩\u200d👧${'x'.repeat(1000)}`, 4), 'ab', `${path} grapheme`);
    }
  }
});
