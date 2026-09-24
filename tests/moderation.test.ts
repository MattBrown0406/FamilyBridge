import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moderate, normalize } from '../src/lib/moderation';

test('allows ordinary supportive messages', () => {
  for (const m of [
    'Proud of you for going to your meeting tonight',
    'Can someone pick up groceries?',
    'I feel worried when I don\'t hear from you. Can you text me when you get home?',
    'The Scunthorpe assessment is at 3pm',
    'I passed my class, shiitake mushrooms, hope class went well for dinner?',
  ]) {
    assert.notEqual(moderate(m).level, 'block', m);
  }
});

test('blocks profanity including obfuscation', () => {
  for (const m of ['this is fucking ridiculous', 'f.u.c.k this', 'you are a b1tch', 'SHIIIIT', 'stfu']) {
    assert.equal(moderate(m).level, 'block', m);
  }
});

test('blocks insults, stigma labels, threats, contempt', () => {
  for (const m of [
    "you're worthless",
    'you are such a loser',
    'once a junkie always a junkie',
    "I'll kill you",
    "you'll regret this",
    'nobody cares about you',
    'I hate you',
    'shut up',
  ]) {
    assert.equal(moderate(m).level, 'block', m);
  }
});

test('nudges shouting and absolutes without blocking', () => {
  assert.equal(moderate('WHERE WERE YOU LAST NIGHT').level, 'nudge');
  assert.equal(moderate('you never call back').level, 'nudge');
});

test('normalize collapses leetspeak and repeats', () => {
  assert.equal(normalize('Sh1iiit'), 'shit');
});
