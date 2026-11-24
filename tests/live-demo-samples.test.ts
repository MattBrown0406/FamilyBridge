// The website's demo shows Live Coaching in person, on a phone call, and for a text message (Nov 24): each has its own
// sample in English and Spanish, and they line up (same steps, same cues, same states).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (lang: string, ns: string) => JSON.parse(readFileSync(`src/locales/${lang}/${ns}.json`, 'utf8'));
const STATES = ['calm', 'tense', 'escalating', 'crisis'];

for (const setting of ['in_person', 'phone']) {
  test(`live coaching sample: ${setting}`, () => {
    const en = read('en', 'live'), es = read('es', 'live');
    const a = en.demoScripts[setting], b = es.demoScripts[setting];
    assert.ok(Array.isArray(a) && a.length >= 5, 'a real conversation');
    assert.equal(a.length, b.length, 'Spanish has the same steps');
    a.forEach((step: { line: string; cue?: string; state?: string }, i: number) => {
      assert.ok(step.line.trim() && b[i].line.trim());
      assert.equal(!!step.cue, !!b[i].cue, `step ${i}: a cue in both languages`);
      assert.equal(step.state, b[i].state, `step ${i}: same state`);
      if (step.cue) assert.ok(STATES.includes(step.state!), `step ${i}: a known state`);
    });
    assert.ok(a.some((s: { cue?: string }) => s.cue), 'at least one cue');
    for (const l of [en, es]) {
      assert.ok(l.sampleDebriefs[setting]?.trim(), 'its own summary');
      assert.ok(l.sampleHelps[setting]?.trim(), 'its own "help me now"');
    }
  });
}

test('the old single sample is gone (nothing reads it)', () => {
  for (const lang of ['en', 'es']) {
    const l = read(lang, 'live');
    assert.equal(l.demoScript, undefined);
    assert.equal(l.sampleDebrief, undefined);
    assert.equal(l.sampleHelp, undefined);
  }
});

test('text message sample for Check my reply, in both languages', () => {
  for (const lang of ['en', 'es']) {
    const r = read(lang, 'talk').reply;
    for (const k of ['sampleTheirs', 'sampleMine', 'sampleTitle', 'sampleTag', 'sampleFeedback']) assert.ok(r[k]?.trim(), `${lang} ${k}`);
  }
});

test('the screens read the sample for the chosen setting', () => {
  const lib = readFileSync('src/lib/liveCoach.ts', 'utf8');
  assert.match(lib, /live:demoScripts\.\$\{setting\}/);
  const screen = readFileSync('app/tools/live-coach.tsx', 'utf8');
  assert.match(screen, /demoScript\(setting\)/);
  assert.match(screen, /sampleDebriefs\.\$\{setting\}/);
  assert.match(screen, /sampleHelps\.\$\{setting\}/);
  assert.match(readFileSync('app/tools/reply-check.tsx', 'utf8'), /if \(demo\) return setSample\(true\)/);
});
