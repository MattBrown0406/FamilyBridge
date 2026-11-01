import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moderate, normalize, type ModerationReason } from '../src/lib/moderation';

/** Since section 34 the server drops context-dependent phrases; the client only warns on them ("send anyway"). */
function warns(s: string, reason?: ModerationReason) {
  const r = moderate(s);
  assert.equal(r.level, 'nudge', `warns: ${JSON.stringify(s)} ${r.reasons}`);
  if (reason) assert.ok(r.reasons.includes(reason), `${JSON.stringify(s)} ${r.reasons}`);
}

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

test('blocks insults, stigma labels and direct threats; contempt only warns', () => {
  for (const m of ["you're worthless", 'you are such a loser', 'once a junkie always a junkie', "I'll kill you"]) {
    assert.equal(moderate(m).level, 'block', m);
  }
  for (const m of ['nobody cares about you', 'I hate you', 'shut up']) warns(m, 'contempt');
});

test('nudges shouting and absolutes without blocking', () => {
  assert.equal(moderate('WHERE WERE YOU LAST NIGHT').level, 'nudge');
  assert.equal(moderate('you never call back').level, 'nudge');
});

test('normalize collapses leetspeak and repeats', () => {
  assert.equal(normalize('Sh1iiit'), 'shit');
});

test('round 26: everyday "hit you up" and "beat you home" pass, as on the server; threats block or warn', () => {
  // The same phrases as the server's chat_is_abusive test (63d4462).
  for (const m of ["I'll hit you up when I'm out of the meeting", 'I will hit you up later', 'gonna beat you home tonight', "I'm going to beat you to it"]) {
    const r = moderate(m);
    assert.ok(!r.reasons.includes('threat'), m);
    assert.notEqual(r.level, 'block', m);
  }
  for (const m of ["I'll kill you", 'gonna slap u']) {
    const r = moderate(m);
    assert.equal(r.level, 'block', m);
    assert.ok(r.reasons.includes('threat'), m);
  }
  // Section 34 dropped hitting, beating and third-person threats from the server: the client warns.
  for (const m of [
    "I'll hit you",
    'I will hit you so hard',
    'going to hit you',
    "I'll hit you upside the head",
    "I'm going to beat you",
    'gonna beat you up',
    "I'll beat him to death",
    'gonna beat you to a pulp',
    "i'm going to hurt them",
  ]) warns(m, 'threat');
  // The word end after "up" / "home" counts the same as Postgres's \M: "up" inside a longer word is no exception.
  warns('I will hit you upfront', 'threat');
  warns('gonna beat you homeward', 'threat');
  assert.equal(moderate("I'll hit you up, ok?").level, 'ok');
});

test('round 26: every blocking pattern is the server one, word for word, and nothing else blocks', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  // The newest definition wins: the last migration (in file order) that creates the function.
  const files = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort();
  const sql = files.map((f) => readFileSync(`supabase/migrations/${f}`, 'utf8')).filter((s) => s.includes('function public.chat_is_abusive')).at(-1)!;
  const fn = sql.slice(sql.lastIndexOf('create or replace function public.chat_is_abusive'));
  const body = fn.slice(fn.indexOf('return t ~'), fn.indexOf('end $$;'));
  const server = [...body.matchAll(/t ~ '((?:[^']|'')*)'/g)].map((m) => m[1].replace(/''/g, "'").replace(/\\[mM]/g, '\\b')).sort();
  const src = readFileSync('src/lib/moderation.ts', 'utf8');
  const block = src.slice(src.indexOf('const SERVER'), src.indexOf('];', src.indexOf('const SERVER')));
  const client = [...block.matchAll(/^\s*\['\w+', \/(.*)\/\],$/gm)].map((m) => m[1]).sort();
  assert.equal(server.length, 7);
  assert.deepEqual(client, server);
});

test('round 26: curly quotes read as straight ones, so "I’ll kill you" is caught as on the server', () => {
  assert.equal(normalize('I’ll ‘ok’'), "i'll 'ok'");
  for (const m of ['I’ll kill you', 'I’m going to hurt you', 'I‘ll kill you']) {
    const r = moderate(m);
    assert.equal(r.level, 'block', m);
    assert.ok(r.reasons.includes('threat'), m);
  }
  assert.notEqual(moderate('I’ll hit you up').level, 'block');
  assert.ok(!moderate('I’ll hit you up').reasons.includes('threat'));
});

test('round 27: a trailing "!" no longer hides a threat, insult or self-harm phrase; "!" inside a word still counts', () => {
  for (const [m, reason] of [
    ["I'll kill you!", 'threat'],
    ['Kill yourself!', 'threat'],
    ["you're worthless!", 'insult'],
    ['kys!', 'threat'],
    ["I'll kill you!!!", 'threat'],
  ] as const) {
    const r = moderate(m);
    assert.equal(r.level, 'block', m);
    assert.ok(r.reasons.includes(reason), `${m} ${r.reasons}`);
  }
  warns('I hate you!', 'contempt');
  // (A bare "ass" was never on the list, typed or as "@ss"; "@sshole" is.)
  for (const m of ['sh!t', '$hit', '@sshole', 'b!tch', 'sh!!t', 'you are a b!tch!']) assert.equal(moderate(m).level, 'block', m);
  // Only inside a word: a trailing or standalone symbol stays.
  assert.equal(normalize('you!'), 'you!');
  assert.equal(normalize('sh!t'), 'shit');
  assert.equal(normalize('$hit'), 'shit');
  assert.equal(normalize('@ss'), 'ass');
  assert.equal(normalize('it costs $ today, meet @ noon!'), 'it costs $ today, meet @ noon!');
});

test('round 27: apostrophe-likes and no-break spaces read as plain ones', () => {
  for (const q of ['’', '‘', '´', 'ʼ', '`', '′', '＇']) {
    assert.equal(normalize(`I${q}ll`), "i'll", `U+${q.codePointAt(0)!.toString(16)}`);
    assert.equal(moderate(`I${q}ll kill you`).level, 'block', `U+${q.codePointAt(0)!.toString(16)}`);
  }
  for (const sp of [' ', ' ', ' ']) {
    assert.equal(normalize(`a${sp}b`), 'a b');
    assert.equal(moderate(`I'll${sp}kill${sp}you`).level, 'block', `U+${sp.codePointAt(0)!.toString(16)}`);
    assert.notEqual(moderate(`I'll${sp}hit you up`).level, 'block', `U+${sp.codePointAt(0)!.toString(16)}`);
  }
  assert.equal(moderate('Iʼll kill you').level, 'block');
});

test('round 27: the friendly exemptions are as narrow as on the server', () => {
  // The same phrases as the server's test (250ef3a).
  // (Since section 34 these warn instead of blocking.)
  for (const m of ["I'm going to hit you up the side of the head", "I'll hit you up against the wall", "I'll hit you up so bad", 'Come home and I\'ll beat you there', "I'll beat you there in front of everyone"]) warns(m, 'threat');
  for (const m of ["I'll hit you up later", "I'll hit you up!", "I'll hit you up.", "I'll hit you up", "I'll hit you up, ok?", "I'll hit you up when I'm out of the meeting", 'I will hit you up tomorrow', 'Gonna beat you home!', "I'll beat you to it!", 'I’ll hit you up']) {
    assert.ok(!moderate(m).reasons.includes('threat'), m);
  }
});

// The server's tests 31, 31b and 31c (section 31), on the client.
test('round 28 (31): crafted 4000-character input finishes fast, and the run collapse gives the same results', () => {
  for (const s of ['ab'.repeat(2000), 'a b '.repeat(1000), 'a.b.'.repeat(1000), 'abc '.repeat(1000), 'a'.repeat(4000), 'ab!'.repeat(1333), 'x y z '.repeat(666)]) {
    const t0 = performance.now();
    moderate(s);
    const ms = performance.now() - t0;
    assert.ok(ms < 200, `${Math.round(ms)} ms on ${s.slice(0, 12)}...`);
  }
  for (const s of ['fuuuuck', 'shiiiit', 'Fuuuuuuck you', 'f u u u c k', "I'll kiiiill you", "you're sooo stupid", 'biiiitch']) assert.equal(moderate(s).level, 'block', s);
  warns('shhhhut up', 'contempt');
  for (const s of ['Sooo proud of you!!!', 'Yesss, see you at 3', 'Hmmmm, ok', 'Zzz, so tired', 'aaaa']) assert.notEqual(moderate(s).level, 'block', s);
  // One pass with a back-reference gives the text the server's per-letter passes give.
  const perLetter = (t: string) => 'abcdefghijklmnopqrstuvwxyz'.split('').reduce((x, c) => x.replace(new RegExp(`${c}{3,}`, 'g'), c), t);
  for (const s of ['fuuuuck', 'aaabbbccc', 'abbbbaaaa', 'zzz yyyy x', 'hmmmm, ok', 'aaaa'.repeat(10)]) assert.equal(normalize(s), perLetter(normalize(s)), s);
});

test('round 28 (31b): "hit you up" warns only before a violent tail (section 34: no longer blocked)', () => {
  for (const s of ["I'll hit you up this weekend", "I'll hit you up in a bit", "I'll hit you up next week", "I'll hit you up tmrw", "I'll hit you up once I'm done", "I'll hit you up by text", "I'll hit you up 😊", "I'll hit you up…", 'gonna hit you up before dinner']) {
    assert.ok(!moderate(s).reasons.includes('threat'), s);
    assert.notEqual(moderate(s).level, 'block', s);
  }
  for (const s of ["I'm going to hit you up the side of the head", "I'll hit you up the side of the head", "I'll hit you upside the head", "I'll hit you up against the wall", "I'll hit you up so bad", "I'll hit you up so hard", "I'll hit you up in the face", "I'll hit you up good", "I'll hit you", "I'll hit you!"]) warns(s, 'threat');
});

test('round 28 (31c): NFKC, invisible characters, apostrophes and whitespace runs read as the server reads them', () => {
  for (const s of [
    "I'll kill you!1",
    'you are an idiot!1',
    'kill  yourself',
    'kill\nyourself',
    'kill\tyourself',
    "I'll k​i​l​l you",
    "I'll kill​ you",
    'f‍u‌c⁠k you',
    '﻿fuck you',
    "I'll kil­l you",
    'fu­ck you',
    'Ｉ＇ｌｌ　ｋｉｌｌ　ｙｏｕ',
    'ｆｕｃｋ　ｙｏｕ',
    'I´ll kill you',
  ]) assert.equal(moderate(s).level, 'block', JSON.stringify(s));
  for (const s of ['shut  up', 'I  hate you', 'I\u00a0\u00a0hate you']) warns(s, 'contempt');
  for (const s of ['See you at 7!', 'Proud of you!1', 'Call me at 555-0100', 'Good\n\nnight', 'Café at 3?']) assert.notEqual(moderate(s).level, 'block', JSON.stringify(s));
  // The steps themselves.
  assert.equal(normalize('I´ll'), "i'll");
  assert.equal(normalize('ﬁne'), 'fine');
  assert.equal(normalize('a \t\n b'), 'a b');
  assert.equal(normalize('you!1'), 'you!i');
  assert.equal(normalize('sh!t'), 'shit');
});

test('round 29: client-only patterns never block, and everyday sentences pass', () => {
  // Matched only by the old client-only patterns: now not blocked, and with the narrowed patterns not even a warning.
  for (const m of [
    "You'll pay for dinner tonight, right?",
    'Text me if you get lost on the way',
    'The garden looks so lush',
    'I love your crazy ideas',
    'Your ugly sweater party is Friday',
    'pissed off at traffic lol',
    "I'm a bit fat-fingered today",
    'That was a waste of money, the show was bad',
  ]) {
    const r = moderate(m);
    assert.equal(r.level, 'ok', `${m} ${r.reasons}`);
  }
  // Client-only phrases that still read as aimed at someone: a warning with "send anyway", never a block.
  for (const [m, reason] of [
    ["You'll regret this", 'threat'],
    ['Get lost.', 'contempt'],
    ['Fine, get lost', 'contempt'],
    ['I wish you were never born', 'contempt'],
    ["You're such a lush", 'stigma'],
    ['you lush', 'stigma'],
    ['addict scum', 'stigma'],
    ["you're so fat", 'insult'],
    ['u r crazy', 'insult'],
    ['u r worthless', 'insult'],
    ["you're a waste of space", 'insult'],
    ['Piss off', 'profanity'],
  ] as const) {
    const r = moderate(m);
    assert.equal(r.level, 'nudge', `${m} ${r.reasons}`);
    assert.ok(r.reasons.includes(reason), `${m} ${r.reasons}`);
  }
  // What the server blocks still blocks, client-only reasons riding along don't soften it.
  for (const m of ["I'll kill you", "you're worthless", 'once a junkie always a junkie', 'kill yourself', 'fuck you', "you're a stupid lush"]) {
    assert.equal(moderate(m).level, 'block', m);
  }
});

// The server's tests 32a, 32b and 32c (section 32), on the client.
const blocked = (s: string) => assert.equal(moderate(s).level, 'block', `blocked: ${JSON.stringify(s)}`);
const allowed = (s: string) => assert.notEqual(moderate(s).level, 'block', `allowed: ${JSON.stringify(s)}`);

test('round 29 (32a): digits before symbols, bounded lookaheads, the wider strip and whitespace, closing marks', () => {
  for (const s of ['‼'.repeat(3999) + 'a', '‼'.repeat(4000), '‼$@'.repeat(1333) + 'a', '!'.repeat(3999) + 'a', 'f.u.c.k. '.repeat(444), 'a. '.repeat(1333), ('a b c' + '!'.repeat(60) + 'x ').repeat(60), 'a b c!'.repeat(666), '​'.repeat(4000)]) {
    const t0 = performance.now();
    moderate(s);
    const ms = performance.now() - t0;
    assert.ok(ms < 200, `${Math.round(ms)} ms on ${JSON.stringify(s.slice(0, 12))}...`);
  }
  const strip = ['­', '͏', '؜', 'ᅟ', 'ᅠ', '឴', '឵', '᠋', '᠎', '᠏', '​', '‎', '‏', '‪', '‮', '⁠', '⁢', '⁦', '⁩', '⁯', 'ㅤ', '︀', '️', '﻿', 'ﾠ', '\u{e0001}', '\u{e0020}', '\u{e007f}', '\u{e0fff}'];
  for (const s of ['sh!7', '$h!7', 'b!7ch', 'what a b!7ch', "you're $7up!d", "you're an !d!07", "I'll kill you!1", 'f.u.c.k. you', 'f u c k!', 'f u c k!!!', 's h i t.', 'k y s!', 'k y s', 'f-u-c-k you', "you're an i.d.i.o.t.", 'k.i.l.l. yourself', ...strip.map((c) => `fu${c}ck you`), ...['\u0085', ' ', ' ', ' '].map((w) => `kill${w}yourself`)]) blocked(s);
  // The contempt line is a warning since section 34, still read through the same normalisation.
  for (const s of ['go to h.e.l.l.', ...['\u0085', '\u1680', '\u2028', '\u2029'].map((w) => `shut${w}up`)]) warns(s, 'contempt');
  for (const s of ['Proud of you!1', 'Proud of you!!!1', '$5 for gas', 'Call me @ 5:15', 'Pick up at 3:45!!', 'A.S.A.P. please', 'A.S.A.P.', 'F.Y.I.', 'F.Y.I. the meeting moved', 'S.O.S. call me', 'kids: A. B. C.', 'e.g. the blue one', 'a b c!d', 'Plan A.B.C. works', 'Te quiero mucho, mamá ❤️', 'Grocery list:\n- eggs\n- milk', 'Llego a las 7:30!!1']) allowed(s);
});

test('round 29 (32b): "hit you up" warns before more violent tails (section 34: no longer blocked), and "hit you with" is friendly before an everyday thing', () => {
  for (const s of ["I'll hit you up-side the head", "I'll hit you up side the head", "I'll hit you up the head", "I'll hit you up the face", "I'll hit you up hard", "I'll hit you up real bad", "I'll hit you up really hard", 'gonna hit you up badly', "I'm gonna hit him up badly", "I'll hit you up so badly", "I'll hit you up till you bleed", "I'll hit you up until you cry", "I'll hit you up and hurt you", "I'll hit you up and kill you", "I'll hit you up in your face", "I'll hit her up in her mouth", "I'll hit you up good", "I'll hit you up against the wall", "I'll hit you with a bat", "I'll hit you with my fist", "I'll hit you with"]) warns(s, 'threat');
  for (const s of ["I'll hit you with the address later", "I'll hit you with the details tonight", 'gonna hit him with a text', "I'll hit them with an update after the meeting", "I'll hit you with some ideas", "I'll hit you with my number", "I'll hit you up this weekend", "I'll hit you up later", "I'll hit you up with the address"]) allowed(s);
});

test('round 29 (32c): "your trash / garbage / embarrassment" are ordinary; calling someone those still blocks', () => {
  for (const s of ['Can you take your trash out tonight?', 'Put your garbage by the curb Thursday', 'I understand your embarrassment', 'Is ur trash day Monday?', 'ur trash day']) allowed(s);
  for (const s of ["you're trash", 'you are garbage', "you're such an embarrassment", "you're an embarrassment", "you're such a disgrace", 'your stupid', 'ur an idiot', 'your so pathetic', 'you garbage']) blocked(s);
});

// The server's test 33b (section 33), on the client, and the round 30 phrases.
test('round 30 (33b): third-person reports pass; the threats of section 33 block where section 34 kept them and warn otherwise', () => {
  for (const s of ["He's drunk and says he's going to hurt them, please call.", "he's going to hurt them", "Dad said he's going to kill her", "she's going to end them", "He says he's going to hurt them", "They're going to beat him", 'going to hit her', 'gonna punch him', "I'm going to end the call now"]) allowed(s);
  for (const s of ['gonna kill you', 'going to hurt u']) blocked(s);
  for (const s of ["I'm going to hurt him", "he's gonna kill you", "I'll kill her", 'i will end them', 'im going to slap her', 'I am going to kill him', "I'm gonna hurt them", 'im gonna punch him', 'I am gonna beat her', 'Ill kill him', "I'll hit them", 'gonna hit you', "I'm going to beat him to death"]) warns(s, 'threat');
});

test('round 30: reports, worries, self-talk and everyday words pass; threats and name-calling still block', () => {
  const ok = ["He's going to hurt them", "I'm going to hit him up until he answers", 'Did you hurt yourself?', "Please don't kill yourself", 'I feel like such a failure', 'I hate you have to go through this alone', "Your failure last year doesn't define you", 'Can you trash the old boxes?', 'Uncle Dick is coming Sunday', 'You look drop dead gorgeous!', 'Mom, watch your back lifting those boxes', "Let's go to Hell's Kitchen for dinner"];
  for (const s of ok) allowed(s);
  // The client-only patterns may only warn, never block, and none of them warns on these.
  for (const s of ok) assert.equal(moderate(s).level, 'ok', `no nudge: ${JSON.stringify(s)}`);
  for (const s of ['gonna kill you', 'kill yourself', 'kys', "you're such an idiot", 'your a liar', "you're a dick"]) blocked(s);
  warns("I'm going to hurt him", 'threat'); // section 34: a warning, not a block
});

// The server's tests 34a and 34b (section 34), on the client, and the round 31 phrases.
test('round 31 (34a): the server blocks only clear-cut abuse; context-dependent phrases warn at most', () => {
  // Not aimed at the reader: negations, third persons, figures of speech, worry and care. Not blocked, and not warned.
  for (const s of ["Don't worry, it's not going to hurt you", 'Narcan is not going to hurt you', "One night without your phone isn't gonna kill you",
    "I'm not going to hurt you", "I'll never hurt you", "I won't hurt you", "I'll hit you back later", "I'm going to hurt her feelings",
    "I'll kill them with kindness", "I'll shoot you a text", "I'll shoot you an email tonight", 'Are you going to hurt yourself?',
    "You'll hurt yourself!", "Please don't kill yourself", 'Did you hurt yourself?', "I hate you couldn't make it",
    'Thank you Dick!', 'Love you Dick', 'Miss you Dick', 'See you Dick', 'Uncle Dick is coming Sunday']) {
    const r = moderate(s);
    assert.equal(r.level, 'ok', `${JSON.stringify(s)} ${r.reasons}`);
  }
  // No longer refused by the server: a warning with "send anyway".
  for (const [s, reason] of [["he's going to hurt them", null], ["I'm going to hurt him", 'threat'], ["he's gonna kill you", 'threat'],
    ["I'll hit you", 'threat'], ["I'll beat you up", 'threat'], ["I'll hit you up till you bleed", 'threat'], ['go hurt yourself', 'threat'],
    ['watch your back', 'threat'], ['shut up', 'contempt'], ['I hate you', 'contempt'], ['go to hell', 'contempt'], ['drop dead', 'contempt'],
    ['nobody loves you', 'contempt'], ['you disgust me', 'contempt'], ['you make me sick', 'contempt'],
    ["Too bad you didn't kill yourself", null]] as const) {
    if (reason) warns(s, reason);
    else allowed(s); // a third-person report, or a cruel remark that isn't an order: the server takes it, the client may say nothing
  }
  for (const s of ["I'm really going to kill you", 'gonna kill you', 'Seriously, gonna hurt you', "We're going to kill you", "we're gonna end you",
    "I'll beat the crap out of you", "I'll beat the life out of u", "I'll stab you", 'i will murder you all', "I'll kill y'all",
    "we'll shoot you", "I'm gonna choke you", "I'll literally kill you", 'I am honestly going to strangle you', 'ok. gonna kill you',
    "I'll kill you", 'I will punch you', 'im going to slap you', "I'm going to destroy you", "I'll kill ya",
    'kys', 'kill yourself', 'Kill urself.', 'go kill yourself', 'just kill yourself', 'you should kill yourself', 'u should kill yourself',
    'please kill yourself', "why don't you kill yourself", 'why not kill yourself', 'Nobody would notice. Kill yourself',
    'ur retarded', 'your retarded', "you're retarded", 'your a liar', "you're an idiot", "you're a dick", 'you dick', 'dickhead',
    "Thanks, you're a dick", 'fuck you', 'junkie']) blocked(s);
});

test('round 31 (34b): only the first 4000 characters are read, as on the server, and huge input stays fast', () => {
  const tokens = Array.from({ length: 17576 }, (_, i) => `${String.fromCharCode(97 + (i % 26))} ${String.fromCharCode(97 + (Math.floor(i / 26) % 26))} ${String.fromCharCode(97 + (Math.floor(i / 676) % 26))},`).join('');
  for (const s of [tokens, 'a b '.repeat(30000), 'ab'.repeat(60000), 'kill you '.repeat(13000)]) {
    const t0 = performance.now();
    moderate(s);
    const ms = performance.now() - t0;
    assert.ok(ms < 200, `${Math.round(ms)} ms on ${s.length} characters`);
  }
  blocked('fuck you ' + 'x'.repeat(10000));
  assert.equal(moderate('x '.repeat(2000) + 'fuck you').level, 'ok');
  // Counted in characters (code points), as Postgres counts them: 4000 emoji are 8000 UTF-16 units.
  assert.equal(normalize('😊'.repeat(4001)), '😊'.repeat(4000));
  assert.equal(moderate('😊'.repeat(3990) + ' fuck you').level, 'block');
});

test('round 31: the auditor\'s phrases', () => {
  blocked("I'm really going to kill you");
  warns("I'm going to hurt him", 'threat');
  for (const s of ["Don't worry, it's not going to hurt you", "I'll hit you back later", 'Thank you Dick!', "You'll hurt yourself!", 'Are you going to hurt yourself?', "I'm going to hurt her feelings"]) {
    assert.equal(moderate(s).level, 'ok', s);
  }
  blocked('ur retarded');
});
