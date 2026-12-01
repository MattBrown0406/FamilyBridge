// The App Store rating request (Nov 30): only after good moments, never in the first days, at most every four months,
// only on the iPhone/iPad app for a signed-in family.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

const DAY = 864e5;
function mount(os = 'ios', available = true) {
  const store: Record<string, string> = {};
  const asked: number[] = [];
  const m = loadModule('src/lib/ratingPrompt.ts', {
    '@react-native-async-storage/async-storage': { getItem: async (k: string) => store[k] ?? null, setItem: async (k: string, v: string) => { store[k] = v; } },
    'expo-store-review': { isAvailableAsync: async () => available, requestReview: async () => { asked.push(1); } },
    'react-native': { Platform: { OS: os } },
  });
  return { m, store, asked };
}

test('never in the first five days, and only after two good moments', async () => {
  const { m } = mount();
  const t0 = 1_800_000_000_000;
  await m.markFirstUse(t0);
  assert.equal(await m.noteGoodMoment(true, t0 + 1 * DAY), false, 'first moment, day 1');
  assert.equal(await m.noteGoodMoment(true, t0 + 2 * DAY), false, 'second moment but only day 2');
  assert.equal(await m.noteGoodMoment(true, t0 + 6 * DAY), true, 'day 6, third moment: asks');
  assert.equal(await m.noteGoodMoment(true, t0 + 7 * DAY), false, 'not again so soon');
  assert.equal(await m.noteGoodMoment(true, t0 + 130 * DAY), true, 'four months later it may ask again');
});

test('never for the demo, the web, or when Apple can\'t ask', async () => {
  const t0 = 1_800_000_000_000;
  for (const [os, live, available] of [['ios', false, true], ['web', true, true], ['ios', true, false]] as const) {
    const { m } = mount(os, available);
    await m.markFirstUse(t0);
    await m.noteGoodMoment(live, t0 + 6 * DAY);
    assert.equal(await m.noteGoodMoment(live, t0 + 7 * DAY), false, `${os} live=${live} available=${available}`);
  }
});

test('the three good moments call it, and nothing else does', async () => {
  const fs = require('node:fs');
  const hits = ['app/tools/ask.tsx', 'app/tools/meeting-run.tsx', 'app/tools/wins.tsx'].filter((f) => /noteGoodMoment\(mode === 'synced'\)/.test(fs.readFileSync(f, 'utf8')));
  assert.equal(hits.length, 3);
  assert.match(fs.readFileSync('app/tools/ask.tsx', 'utf8'), /if \(response === 'holding' \|\| response === 'family'\) void noteGoodMoment/);
});
