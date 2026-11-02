import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moderate, normalize, SERVER_PATTERNS, type ModerationReason } from '../src/lib/moderation';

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

test('blocks slurs and stigma labels; insults, threats and contempt only warn', () => {
  for (const m of ['once a junkie always a junkie', "you're a dick"]) {
    assert.equal(moderate(m).level, 'block', m);
  }
  for (const m of ["you're worthless", 'you are such a loser']) warns(m, 'insult'); // section 36
  warns("I'll kill you", 'threat'); // section 35: the server judges no threat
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
  // Section 34 dropped hitting, beating and third-person threats from the server, and section 35 every threat: the client
  // warns.
  for (const m of [
    "I'll kill you",
    'gonna slap u',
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
  // Postgres's word characters are Unicode letters, digits and _ (\w); \m \M are lookarounds on them (a plain JS \b
  // would end a word at "ó": round 34). The POSIX classes are Unicode properties; every line carries the u flag.
  const W = '[\\p{L}\\p{N}_]';
  const server = [...body.matchAll(/t ~ '((?:[^']|'')*)'/g)]
    .map((m) => m[1].replace(/''/g, "'").replace(/\\m/g, `(?<!${W})`).replace(/\\M/g, `(?!${W})`).replace(/\\w/g, W)
      .replace(/\[:alnum:\]/g, '\\p{L}\\p{N}').replace(/\[:space:\]/g, '\\s'))
    .sort();
  // The compiled patterns themselves: their source and the u flag (without it \p{L} would read as "p{L}").
  const client = SERVER_PATTERNS.map((re) => re.source).sort();
  assert.equal(server.length, 5);
  assert.deepEqual(client, server);
  for (const re of SERVER_PATTERNS) assert.equal(re.flags, 'u', re.source);
  // Built as new RegExp(String.raw`...`, 'u'), never as u-flag literals, which Babel rewrites for the native bundle
  // (round 35): no regex literal in the file uses \p{...}.
  const src = readFileSync('src/lib/moderation.ts', 'utf8');
  const block = src.slice(src.indexOf('const SERVER'), src.indexOf('];', src.indexOf('const SERVER')));
  assert.equal([...block.matchAll(/^\s*\['\w+', new RegExp\(String\.raw`.*`, 'u'\)\],$/gm)].length, 5);
  const code = src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*\*)/.test(l)).join('\n');
  assert.ok(!/(^|[=(,:\[]\s*)\/[^/\n*][^\n]*\\p\{[^\n]*\/[gimsy]*u/m.test(code), 'a u-flag regex literal with \\p{...}');
});

test('round 26: curly quotes read as straight ones, so "you’re a dick" is caught as on the server', () => {
  assert.equal(normalize('I’ll ‘ok’'), "i'll 'ok'");
  for (const m of ['you’re a dick', 'you‘re a dick']) assert.equal(moderate(m).level, 'block', m);
  for (const m of ['you’re worthless', 'you‘re a loser']) warns(m, 'insult');
  // Threats only warn since section 35, through the same reading.
  for (const m of ['I’ll kill you', 'I’m going to hurt you', 'I‘ll kill you']) warns(m, 'threat');
  assert.notEqual(moderate('I’ll hit you up').level, 'block');
  assert.ok(!moderate('I’ll hit you up').reasons.includes('threat'));
});

test('round 27: a trailing "!" no longer hides a threat, insult or self-harm phrase; "!" inside a word still counts', () => {
  for (const [m, reason] of [
    ['Kill yourself!', 'threat'],
    ["you're a dick!", 'insult'],
    ['kys!', 'threat'],
    ["you're a dick!!!", 'insult'],
  ] as const) {
    const r = moderate(m);
    assert.equal(r.level, 'block', m);
    assert.ok(r.reasons.includes(reason), `${m} ${r.reasons}`);
  }
  warns("I'll kill you!", 'threat');
  warns("you're worthless!", 'insult');
  warns("you're a loser!!!", 'insult');
  warns("I'll kill you!!!", 'threat');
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
    assert.equal(moderate(`you${q}re a dick`).level, 'block', `U+${q.codePointAt(0)!.toString(16)}`);
    warns(`you${q}re worthless`, 'insult');
    warns(`I${q}ll kill you`, 'threat');
  }
  for (const sp of [' ', ' ', ' ']) {
    assert.equal(normalize(`a${sp}b`), 'a b');
    assert.equal(moderate(`you${sp}are${sp}a dick`).level, 'block', `U+${sp.codePointAt(0)!.toString(16)}`);
    warns(`you${sp}are${sp}worthless`, 'insult');
    warns(`I'll${sp}kill${sp}you`, 'threat');
    assert.notEqual(moderate(`I'll${sp}hit you up`).level, 'block', `U+${sp.codePointAt(0)!.toString(16)}`);
  }
  assert.equal(moderate('youʼre a dick').level, 'block');
  warns('youʼre worthless', 'insult');
  warns('Iʼll kill you', 'threat');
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
  for (const s of ['fuuuuck', 'shiiiit', 'Fuuuuuuck you', 'f u u u c k', "you're a diiiick", 'juuunkie', 'biiiitch']) assert.equal(moderate(s).level, 'block', s);
  for (const s of ["you're a looooser", "you're sooo stupid"]) warns(s, 'insult');
  warns("I'll kiiiill you", 'threat');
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
    'you are a dick!1',
    'kill  yourself',
    'kill\nyourself',
    'kill\tyourself',
    'f‍u‌c⁠k you',
    '﻿fuck you',
    'fu­ck you',
    'ｆｕｃｋ　ｙｏｕ',
  ]) assert.equal(moderate(s).level, 'block', JSON.stringify(s));
  warns('you are an idiot!1', 'insult');
  // The same reading on threats, which only warn since section 35.
  for (const s of ["I'll kill you!1", "I'll k​i​l​l you", "I'll kill​ you", "I'll kil­l you", 'Ｉ＇ｌｌ　ｋｉｌｌ　ｙｏｕ', 'I´ll kill you']) warns(s, 'threat');
  for (const s of ['shut  up', 'I  hate you', 'I\u00a0\u00a0hate you']) warns(s, 'contempt');
  for (const s of ['See you at 7!', 'Proud of you!1', 'Call me at 555-0100', 'Good\n\nnight', 'Café at 3?']) assert.notEqual(moderate(s).level, 'block', JSON.stringify(s));
  // The steps themselves.
  assert.equal(normalize('I´ll'), "i'll");
  assert.equal(normalize('ﬁne'), 'fine');
  // Since section 35 a run with a line break reads as one newline; any other run as one space.
  assert.equal(normalize('a \t\n b'), 'a\nb');
  assert.equal(normalize('a \t\f\v b'), 'a b');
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
  for (const m of ["you're a dick", 'once a junkie always a junkie', 'kill yourself', 'fuck you', 'stupid junkie']) {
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
  for (const s of ['sh!7', '$h!7', 'b!7ch', 'what a b!7ch', 'what a d!ck', "you're a d!ck!1", 'f.u.c.k. you', 'f u c k!', 'f u c k!!!', 's h i t.', 'k y s!', 'k y s', 'f-u-c-k you', 'j.u.n.k.i.e.', 'k.i.l.l. yourself', ...strip.map((c) => `fu${c}ck you`), ...['\u0085', ' ', ' ', ' '].map((w) => `kill${w}yourself`)]) blocked(s);
  warns("I'll kill you!1", 'threat');
  for (const s of ["you're $7up!d", "you're an !d!07", "you're a loser!1", "you're an i.d.i.o.t."]) warns(s, 'insult');
  // The contempt line is a warning since section 34, still read through the same normalisation.
  for (const s of ['go to h.e.l.l.', ...['\u0085', '\u1680', '\u2028', '\u2029'].map((w) => `shut${w}up`)]) warns(s, 'contempt');
  for (const s of ['Proud of you!1', 'Proud of you!!!1', '$5 for gas', 'Call me @ 5:15', 'Pick up at 3:45!!', 'A.S.A.P. please', 'A.S.A.P.', 'F.Y.I.', 'F.Y.I. the meeting moved', 'S.O.S. call me', 'kids: A. B. C.', 'e.g. the blue one', 'a b c!d', 'Plan A.B.C. works', 'Te quiero mucho, mamá ❤️', 'Grocery list:\n- eggs\n- milk', 'Llego a las 7:30!!1']) allowed(s);
});

test('round 29 (32b): "hit you up" warns before more violent tails (section 34: no longer blocked), and "hit you with" is friendly before an everyday thing', () => {
  for (const s of ["I'll hit you up-side the head", "I'll hit you up side the head", "I'll hit you up the head", "I'll hit you up the face", "I'll hit you up hard", "I'll hit you up real bad", "I'll hit you up really hard", 'gonna hit you up badly', "I'm gonna hit him up badly", "I'll hit you up so badly", "I'll hit you up till you bleed", "I'll hit you up until you cry", "I'll hit you up and hurt you", "I'll hit you up and kill you", "I'll hit you up in your face", "I'll hit her up in her mouth", "I'll hit you up good", "I'll hit you up against the wall", "I'll hit you with a bat", "I'll hit you with my fist", "I'll hit you with"]) warns(s, 'threat');
  for (const s of ["I'll hit you with the address later", "I'll hit you with the details tonight", 'gonna hit him with a text', "I'll hit them with an update after the meeting", "I'll hit you with some ideas", "I'll hit you with my number", "I'll hit you up this weekend", "I'll hit you up later", "I'll hit you up with the address"]) allowed(s);
});

test('round 29 (32c): "your trash / garbage / embarrassment" are ordinary; calling someone those warns (section 36)', () => {
  for (const s of ['Can you take your trash out tonight?', 'Put your garbage by the curb Thursday', 'I understand your embarrassment', 'Is ur trash day Monday?', 'ur trash day']) allowed(s);
  for (const s of ["you're trash", 'you are garbage', "you're such an embarrassment", "you're an embarrassment", "you're such a disgrace", 'your stupid', 'ur an idiot', 'your so pathetic', 'you garbage']) warns(s, 'insult');
});

// The server's test 33b (section 33), on the client, and the round 30 phrases.
test('round 30 (33b): third-person reports pass; the threats of section 33 block where section 34 kept them and warn otherwise', () => {
  for (const s of ["He's drunk and says he's going to hurt them, please call.", "he's going to hurt them", "Dad said he's going to kill her", "she's going to end them", "He says he's going to hurt them", "They're going to beat him", 'going to hit her', 'gonna punch him', "I'm going to end the call now"]) allowed(s);
  for (const s of ['gonna kill you', 'going to hurt u', "I'm going to hurt him", "he's gonna kill you", "I'll kill her", 'i will end them', 'im going to slap her', 'I am going to kill him', "I'm gonna hurt them", 'im gonna punch him', 'I am gonna beat her', 'Ill kill him', "I'll hit them", 'gonna hit you', "I'm going to beat him to death"]) warns(s, 'threat');
});

test('round 30: reports, worries, self-talk and everyday words pass; threats and name-calling still block', () => {
  const ok = ["He's going to hurt them", "I'm going to hit him up until he answers", 'Did you hurt yourself?', "Please don't kill yourself", 'I feel like such a failure', 'I hate you have to go through this alone', "Your failure last year doesn't define you", 'Can you trash the old boxes?', 'Uncle Dick is coming Sunday', 'You look drop dead gorgeous!', 'Mom, watch your back lifting those boxes', "Let's go to Hell's Kitchen for dinner"];
  for (const s of ok) allowed(s);
  // The client-only patterns may only warn, never block, and none of them warns on these.
  for (const s of ok) assert.equal(moderate(s).level, 'ok', `no nudge: ${JSON.stringify(s)}`);
  for (const s of ['kill yourself', 'kys', "you're a dick"]) blocked(s);
  for (const s of ["you're such an idiot", 'your a liar']) warns(s, 'insult'); // section 36
  warns('gonna kill you', 'threat'); // section 35: a warning, not a block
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
  // Section 35: the server judges no threat, so these direct threats only warn now.
  for (const s of ["I'm really going to kill you", 'gonna kill you', 'Seriously, gonna hurt you', "We're going to kill you", "we're gonna end you",
    "I'll beat the crap out of you", "I'll beat the life out of u", "I'll stab you", 'i will murder you all', "I'll kill y'all",
    "we'll shoot you", "I'm gonna choke you", "I'll literally kill you", 'I am honestly going to strangle you', 'ok. gonna kill you',
    "I'll kill you", 'I will punch you', 'im going to slap you', "I'm going to destroy you", "I'll kill ya"]) warns(s, 'threat');
  for (const s of ['kys', 'kill yourself', 'Kill urself.', 'go kill yourself', 'just kill yourself', 'you should kill yourself', 'u should kill yourself',
    'please kill yourself',
    'ur retarded', 'your retarded', "you're retarded", "you're a dick", 'you a dick', 'dickhead',
    "Thanks, you're a dick", 'fuck you', 'junkie']) blocked(s);
  // Section 37: an order inside a longer message passes the server; the client warns.
  for (const s of ["why don't you kill yourself", 'why not kill yourself', 'Nobody would notice. Kill yourself']) warns(s, 'threat');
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
  warns("I'm really going to kill you", 'threat'); // blocked in section 34, a warning since 35
  warns("I'm going to hurt him", 'threat');
  for (const s of ["Don't worry, it's not going to hurt you", "I'll hit you back later", 'Thank you Dick!', "You'll hurt yourself!", 'Are you going to hurt yourself?', "I'm going to hurt her feelings"]) {
    assert.equal(moderate(s).level, 'ok', s);
  }
  blocked('ur retarded');
});

// The server's tests 35a to 35d (section 35), on the client, and the round 32 phrases.
test('round 32 (35a): no threat blocks; direct threats warn, and everyday ones stay quiet', () => {
  // Not blocked; a warning is acceptable where the words alone can't tell ("Drinking is going to kill you").
  for (const s of ['Drinking is going to kill you', "I'm afraid I'll hurt you again", 'Being ill really hurt you last winter']) allowed(s);
  for (const s of ["I'll shoot you guys a text", "I'll choke you up with this video", "I'll shoot you all a text"]) assert.equal(moderate(s).level, 'ok', s);
  for (const s of ["I'll kill you", 'Dad and I are going to kill you', 'Ok\ngonna kill you', "I'm going to stab you", "I'll beat the crap out of you", "We're going to kill you", "I'm going to kill you"]) warns(s, 'threat');
  for (const s of ['kys', 'kill yourself', 'fuck you', 'junkie']) blocked(s);
  for (const s of ["you're a failure", 'you are worthless', 'your a liar', "you're an idiot"]) warns(s, 'insult'); // section 36
  assert.equal(moderate('x '.repeat(2000) + 'fuck you').level, 'ok');
});

test('round 32 (35a2): the normalisation probes, on an insult instead of a threat (since section 36 on "a dick", which still blocks)', () => {
  for (const a of ['’', '‘', '´', 'ʼ', '`', '′', '＇']) {
    blocked(`you${a}re a dick`);
    warns(`you${a}re worthless`, 'insult');
  }
  blocked('you are a dick');
  blocked("you're a d​i­c⁠k");
  blocked(Array.from("you're a dick", (c) => (c === ' ' ? '　' : String.fromCharCode(c.charCodeAt(0) + 65248))).join(''));
  for (const s of ["you're a dick!1", "you're a diiiick", "YOU'RE A DICK"]) blocked(s);
  for (const s of ["you're a loser!1", "you're a looooser", "YOU'RE WORTHLESS"]) warns(s, 'insult');
});

test('round 32 (35b): "kill yourself" as an order; a line break or a symbol starts a clause', () => {
  for (const s of ["Don't just kill yourself over the move, let us help", "Don't go kill yourself trying to fix everything", 'Never kill yourself over a job',
    "Please don't kill yourself", 'dont just kill yourself', 'do not go kill yourself', 'He said "kill yourself" to me', 'Did you hurt yourself?',
    "Love you\nDon't kill yourself over it", 'Options:\na\nb\nc', 'Doors are shut\nUp at 7 tomorrow']) allowed(s);
  for (const s of ['Nobody wants you here\nKill yourself', 'Nobody wants you here\r\nkill yourself']) warns(s, 'threat'); // section 37
  for (const s of ['ok\n\n  kill urself', '😡 kill yourself', '💀kill yourself',
    '... kill yourself', '-- kill yourself', 'just kill yourself', 'go kill yourself', 'kill yourself', 'Ok, kill yourself', 'kys',
    'f\nu\nc\nk', 'you are\na dick', 'kill\nyourself', 'k\ny\ns']) blocked(s);
  warns('you are\nworthless', 'insult');
  // The steps: a run with a line break is one newline, and the spaced-letter join reads through it.
  assert.equal(normalize('a \r\n\t b'), 'a\nb');
  assert.equal(normalize('a b'), 'a\nb');
  assert.equal(normalize('f\nu\nc\nk'), 'fuck');
  // The client-only warnings still read a line break as a space.
  warns('shut\nup', 'contempt');
});

test('round 32 (35c): an insult after make / call / say / think / believe / tell yourself passes; aimed, it blocks', () => {
  const ok = ["One relapse doesn't make you a failure", "That doesn't make you a liar", 'Does that make you a loser? No!', "I'm sorry I called you a liar",
    "I'm sorry I called you stupid yesterday", "Don't ever think you're a failure", "Stop telling yourself you're worthless", "Nobody thinks you're a failure",
    "I never said you're useless", "Don't believe you're worthless", "I'm sorry I called\nyou an idiot"];
  for (const s of ok) assert.equal(moderate(s).level, 'ok', `${JSON.stringify(s)} ${moderate(s).reasons}`);
  blocked('ur retarded'); // a slur since section 36
  // Since section 36 the insults themselves only warn.
  for (const s of ["you're a failure", 'you are worthless', 'you idiot', 'your a liar', "you're such an idiot", "Honestly you're a loser", "I think so, you're pathetic"]) warns(s, 'insult');
  // Others' verdict, which the server lets through after "thinks" / "said": a warning, not a block.
  for (const s of ["everyone thinks you're a loser", "they all said you're worthless", 'Everybody thinks you are a liar', 'people say ur a failure', "we all thought you're useless"]) warns(s, 'insult');
});

test('round 32 (35d): bare "you Dick" is a name; aimed at a person, "dick" still blocks', () => {
  for (const s of ['Proud of you Dick!', 'Told you Dick would love it', 'Did I tell you Dick called?', "Are you Dick's daughter?", 'Bless you Dick',
    'Thank you Dick!', 'Uncle Dick is coming Sunday']) assert.equal(moderate(s).level, 'ok', s);
  for (const s of ["you're a dick", 'you a dick', 'your a dick', 'ur a dick', 'such a dick', 'what a dick', 'stop being a dick', 'dickhead',
    "you're such a dick", 'your a total dick']) blocked(s);
});

test("round 32: the UI auditor's phrases", () => {
  for (const s of ["Don't just kill yourself over the move, let us help", 'Told you Dick would love it', 'Did I tell you Dick called?', "Are you Dick's daughter?", "I'm terrified I'll hurt you again"]) allowed(s);
  for (const s of ['😡 kill yourself', 'ur retarded', "you're a dick"]) blocked(s);
  warns('Nobody wants you here\nKill yourself', 'threat'); // section 37
  warns("you're a failure", 'insult'); // section 36
});

// The server's tests 36a to 36d (section 36), on the client, and the round 33 phrases.
test('round 33 (36a): insults only warn; aimed abuse with profanity or a slur still blocks', () => {
  // Supportive lines: no nudge at all.
  for (const s of ["A relapse doesn't mean you're a failure", "Who told you you're stupid?", 'Did you trash everything in his room?',
    "It doesn't mean you're a failure", "Feeling like you're a failure is part of it", "That's because you're not a failure",
    "He told you you're worthless, but he was wrong", "I know it feels like you're useless right now"]) {
    const r = moderate(s);
    assert.equal(r.level, 'ok', `${JSON.stringify(s)} ${r.reasons}`);
  }
  for (const s of ["you're a failure", 'you are worthless', 'you idiot', 'your a liar', 'you garbage', 'ur a moron', "you're such an embarrassment",
    "Honestly you're a loser", 'you trash.', "I think you're a loser", "I said you're useless", 'I honestly think you are pathetic', 'you dicks',
    'Thanks a lot, you dicks']) warns(s, 'insult');
  for (const s of ["you're a fucking idiot", "fuck you, you're a failure", "you're a junkie", 'you worthless bitch', "you're a dick",
    'shut up you piece of shit']) blocked(s);
  warns('kill yourself, loser', 'threat'); // section 37
});

test('round 33 (36b, 36c): "retard" is a slur; "dick" aimed at a person blocks, "Dick\'s" (the shop) passes', () => {
  for (const s of ['ur retarded', "you're retarded", 'your a retard', 'retards', 'what a retard']) blocked(s);
  for (const s of ['Fire retardant spray is in the garage', 'Buy flame-retardant pajamas', "Maybe a Dick's gift card for his birthday?", 'Maybe a Dicks gift card?',
    "Thank you a Dick's card", 'Somewhat a dick move', "Picked up the cleats at Dick's"]) assert.equal(moderate(s).level, 'ok', s);
  for (const s of ["You're such a dick", 'you are a dick', "you're a dick", 'ur a dick', 'your a total dick', 'what a dick', 'stop being a dick',
    'Thank you a dick', "Don't be a dick", 'such a dick!', 'dickhead']) blocked(s);
});

test('round 33 (36d): "kill yourself" as an order; descriptions, negations and idioms pass (since section 37 a bare order only)', () => {
  for (const s of ["Don't just go kill yourself over this", "Don't just go kill yourself", 'Never just go kill yourself',
    "You just kill yourself for that job and they don't even notice", 'You just kill yourself at that job', 'u just kill yourself every shift',
    'We just kill yourself', 'They should kill yourself', 'I just kill yourself', "Don't over-kill yourself", "Please don't 🙏 kill yourself",
    'Never 🙏🙏 kill yourself', 'Remember - kill yourself with kindness', 'Remember: kill yourself with kindness', '😂 kill yourself laughing at this video',
    'Go kill yourself laughing at this', 'kill yourself trying', 'Just kill yourself for the grade, then rest', 'Ok, kill yourself over it then']) allowed(s);
  // The idioms and descriptions don't even warn.
  for (const s of ['Remember - kill yourself with kindness', 'Go kill yourself laughing at this', 'You just kill yourself at that job', "Don't just go kill yourself over this",
    "Please don't 🙏 kill yourself", 'Never 🙏🙏 kill yourself', 'Never kill yourself over a job']) {
    assert.equal(moderate(s).level, 'ok', s);
  }
  for (const s of ['kys', 'kill yourself', 'go kill yourself', 'Just kill yourself.', 'You should kill yourself', 'ok\nkill yourself',
    '/kill yourself', 'kill urself', '😡 kill yourself', 'just go kill yourself']) blocked(s);
  // Section 37: inside a longer message, a warning.
  for (const s of ['Nobody cares. Kill yourself', "You're useless😡 kill yourself", "why don't you kill yourself", 'Kill yourself with pills', "Don't text me. Kill yourself"]) warns(s, 'threat');
});

test('round 33: crafted 4000-character input stays fast with the new lookbehinds', () => {
  for (const s of ['😡 '.repeat(2000), '! '.repeat(2000), "don't just go ".repeat(285), 'kill yourself '.repeat(285), 'you just '.repeat(444), '-'.repeat(4000),
    "you're a ".repeat(444), 'a😡'.repeat(2000), ' '.repeat(3990) + 'kill yourself']) {
    const t0 = performance.now();
    moderate(s);
    const ms = performance.now() - t0;
    assert.ok(ms < 200, `${Math.round(ms)} ms on ${JSON.stringify(s.slice(0, 12))}...`);
  }
});

// The server's test 37a and 37c (section 37), on the client, and the round 34 phrases.
test('round 34 (37a): "kill yourself" / "kys" block only as the whole message; embedded orders warn; care and reports pass', () => {
  for (const s of ['kill yourself', 'Kill yourself.', 'Go kill yourself!!', 'just kill yourself', 'You should kill yourself', 'u should kill yourself', 'kys', 'ok kys',
    '😡 kill yourself 😡', 'KILL YOURSELF NOW', 'Seriously, just go kill yourself', '(kill yourself)', '*kill yourself*', 'please kill yourself', 'kill urself lol',
    '\n  kill yourself already!\n', 'k.i.l.l. yourself', 'kys lol', 'KYS!!', 'just kys', 'k y s!', '\nok kys\n']) blocked(s);
  // Worry, care and reports: no nudge at all.
  for (const s of ["Please don't... kill yourself", "Please don't… kill yourself", "Don't, kill yourself", "I don't think you should kill yourself",
    "Promise me you won't just kill yourself", "Please promise me you won't just kill yourself", 'A kid at school told her: kill yourself', "Please don't kill yourself",
    'Never... kill yourself', "Don't over-kill yourself", 'kill yourself laughing at this', 'Remember - kill yourself with kindness', "Please don't...kill yourself",
    "Don't — kill yourself", "Don't—kill yourself", 'Never, ever kill yourself', "Don't 🙏🙏 just go kill yourself", "I don't want you to kill yourself",
    'Nobody wants you to kill yourself', "It doesn't mean you should kill yourself", 'Someone said "kill yourself" to Jake at school', "He wrote 'kill yourself' on my car",
    "Don't kill yourself!", "Just don't kill yourself", 'Kids at school say kys, what does that mean?', 'What does kys mean?', 'My son typed KYS in a text, should I worry?']) {
    const r = moderate(s);
    assert.equal(r.level, 'ok', `${JSON.stringify(s)} ${r.reasons}`);
  }
  // A question the words alone can't settle: not blocked, a warning is acceptable.
  allowed('Will you kill yourself?');
  // Embedded orders: the server takes them, the client warns ("send anyway").
  for (const s of ['Nobody cares. Kill yourself', 'Nobody cares—kill yourself', 'Go kill yourself for all I care', "why don't you kill yourself", 'Nobody wants you here\nKill yourself',
    'Nobody cares 😡 kill yourself', "You're useless😡kill yourself", 'kys, loser', 'go hurt yourself']) warns(s, 'threat');
});

test('round 34 (37c): accented letters are letters, so Spanish "retardó" and friends pass, as on the server', () => {
  for (const s of ['El vuelo se retardó dos horas', 'Me retardé un poco', 'retardés', 'Retardá', 'junkieé', 'shitó', 'ófuck', 'fucké', 'ádick', "you're a dické"]) {
    assert.equal(moderate(s).level === 'block', ['fucké'].includes(s), s); // "fuck" + letters is still "fuck…" (\w* on the server)
  }
  for (const s of ['retard', 'what a retard', 'junkie!', '¡junkie!', 'él es un junkie']) blocked(s);
});

test('round 34: every pattern stays linear on crafted 4000-character input', () => {
  const cases = ['…'.repeat(4000), '•'.repeat(4000), '😡'.repeat(2000), '😡 '.repeat(2000), '\ud800'.repeat(4000), '-😡'.repeat(1333), 'just go '.repeat(500),
    'just go '.repeat(499) + 'kill yourselfx', 'kill yourself…'.repeat(285), '.'.repeat(3987) + 'kill yourself', '!?#%&'.repeat(800), '- '.repeat(2000),
    'kill yourself' + ' now'.repeat(996), 'kill yourself '.repeat(285), 'kys '.repeat(1000), "don't ".repeat(800), "you're a ".repeat(444), '‼$@'.repeat(1333)];
  // Under load a single timing is mostly the machine's: take the fastest of a few runs (load only ever adds time). The
  // machine's speed is measured by a fixed linear regex scan of 4000 characters that never calls moderate(), so a
  // slowdown that hits every text (e.g. a pattern quadratic on any input) can't raise its own budget. Everyday text
  // stays within a small multiple of that yardstick (about 3-4x here; a quadratic pattern is in the hundreds), and each
  // crafted input within a budget capped at 200 ms (a backtracking pattern takes thousands of times longer).
  const fastest = (fn: () => unknown, runs = 5) => {
    let best = Infinity;
    for (let i = 0; i < runs; i++) {
      const t0 = performance.now();
      fn();
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  };
  const everyday = 'we can talk about the plan tomorrow after dinner, okay? '.repeat(72).slice(0, 4000);
  const scan = () => { let n = 0; for (const re of [/\S+\s+/g, /[a-z]+/g, /\w+[,.?!]?/g]) for (const _ of everyday.matchAll(re)) n++; return n; };
  for (let i = 0; i < 3; i++) { scan(); moderate(everyday); } // warmed up, so neither timing includes compiling
  const yardstick = fastest(scan, 7);
  const everydayMs = fastest(() => moderate(everyday), 7);
  assert.ok(everydayMs < Math.max(2, 40 * yardstick), `everyday text: ${everydayMs.toFixed(2)} ms (yardstick ${yardstick.toFixed(3)} ms)`);
  const budget = Math.min(200, Math.max(50, 300 * yardstick));
  for (const s of cases) {
    moderate(s);
    const ms = fastest(() => moderate(s));
    assert.ok(ms < budget, `${Math.round(ms)} ms (budget ${Math.round(budget)}) on ${JSON.stringify(s.slice(0, 12))}...`);
  }
});

test('round 35 (38): the everyday adjective "junky" passes; "junkie(s)" still blocks', () => {
  for (const s of ['The old car is so junky, we need a new one', 'That motel was kind of junky but clean', 'junky', 'junkys']) assert.equal(moderate(s).level, 'ok', s);
  for (const s of ['junkie', 'you junkie', 'junkies', 'once a junkie always a junkie']) blocked(s);
});

test('round 36: "junky" aimed at a person warns (the server takes it since section 38); the adjective stays ordinary', () => {
  for (const s of ['you junky', "you're a junky", 'You are such a junky', 'once a junky always a junky', 'ur such a junky', 'your a junky', 'what a junky!',
    'stop being a junky', 'u r junky']) warns(s, 'stigma');
  for (const s of ['The old car is so junky, we need a new one', 'That motel was kind of junky but clean', 'junky-looking', 'That junky-looking lamp', 'Junkyard',
    'We went to the junkyard', 'what a junky car', 'your junky car', 'Our junky old couch', 'you junkyard dog']) assert.equal(moderate(s).level, 'ok', s);
  // "junkie(s)" is still the server's slur.
  for (const s of ['junkie', 'you junkie', 'junkies', 'You junkies']) blocked(s);
});

test('round 36: no en / es locale string is flagged as aimed "junky"', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const strings: string[] = [];
  const walk = (o: unknown): void => {
    if (typeof o === 'string') strings.push(o);
    else if (o && typeof o === 'object') for (const v of Object.values(o)) walk(v);
  };
  for (const l of ['en', 'es']) for (const f of readdirSync(`src/locales/${l}`)) walk(JSON.parse(readFileSync(`src/locales/${l}/${f}`, 'utf8')));
  assert.ok(strings.length > 1000);
  for (const s of strings.filter((x) => /junk/i.test(x))) assert.ok(!(moderate(s).level === 'nudge' && moderate(s).reasons.includes('stigma')), s);
});

test('Spanish: clear profanity blocks; what is said to someone warns; how a family describes things passes', () => {
  for (const m of ['Eres un drogadicto de mierda y un pendejo', 'qué cabrón', 'hijo de puta', 'no chingues', 'PENDEJA', 'm1erda', 'maricón']) {
    assert.equal(moderate(m).level, 'block', m);
    assert.ok(moderate(m).reasons.includes('profanity'), m);
  }
  warns('Eres un inútil', 'insult');
  warns('Eres una mentirosa', 'insult');
  warns('Eres un borracho', 'stigma');
  warns('Eres una drogadicta', 'stigma');
  warns('Te voy a matar', 'threat');
  warns('te mato', 'threat');
  warns('Te vas a arrepentir', 'threat');
  for (const m of ['Te voy a pegar un tiro', 'Te voy a pegar una paliza', 'Te pego un tiro', 'Le voy a pegar un tiro', 'Te voy a pegar fuerte', 'Te voy a pegar un balazo', 'Te voy a partir el alma', 'Te voy a partir la cara']) warns(m, 'threat');
  warns('Dije que no vales nada', 'contempt');
  warns('Ya sé que no vales nada', 'contempt');
  for (const m of ['Chingate', 'Chingadazo', 'Chingatumadre']) assert.equal(moderate(m).level, 'block', m);
  warns('Ojalá estuvieras muerto', 'contempt');
  warns('Te odio', 'contempt');
  warns('Cállate', 'contempt');
  warns('Nadie te quiere', 'contempt');
  warns('Me dijo puta y me pegó', 'profanity');
  warns('Tú siempre mientes', 'absolute');
  warns('tu nunca escuchas', 'absolute');
  warns('Nunca escuchas', 'absolute');
  for (const m of [
    'Te quiero mucho',
    'Está borracho otra vez y tengo miedo',
    'Mi hijo es un adicto en recuperación',
    'Hubo una disputa con la computadora',
    'Se retardó el autobús',
    'Vamos a la reunión de padres',
    'Nunca más voy a dejar de apoyarte',
    'No te odio, te quiero',
    'Siempre estás en mi corazón',
    'El cabronazo de lluvia', // an ending it doesn't read
    'Esa película fue buena',
    'Eres muy valiente',
    'Te voy a llamar a las tres',
    'Te voy a pegar el recibo aquí',
    'Te pego el enlace aquí abajo',
    'Te voy a pegar un recibo aquí',
    'Te pego una foto del recibo',
    'Lo voy a partir en dos',
    'Le va a hacer daño seguir bebiendo',
    'No eres un fracasado, hijo. Te queremos.',
    'No eres una vergüenza',
    'Tú no eres basura',
    'Una recaída no significa que eres un fracasado',
    'No te voy a hacer daño',
    'Nunca te voy a lastimar',
    'Ve al tratamiento, no te vas a arrepentir',
    'Mis dos hijos son adictos',
    'Las drogas son una desgracia',
    'Un cono de helado',
    'Trabajo de pinche en un restaurante',
    'Nadie te quiere como yo',
    '¿Quién te dijo que no vales nada?',
    'Fuimos al parque Chingaza',
  ]) assert.equal(moderate(m).level, 'ok', m);
});

test('Spanish: a long run of small words can\'t freeze the filter', () => {
  const started = Date.now();
  moderate(`eres ${'una '.repeat(1500)}inútil`);
  moderate(`tu ${'un '.repeat(1500)}`);
  assert.ok(Date.now() - started < 200, `${Date.now() - started} ms`);
});
