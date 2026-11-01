/**
 * Family chat guardrail. Runs before a message is sent.
 *  - block: abusive content (profanity aimed at people, slurs/stigma labels,
 *    threats, contempt). The message is not sent; the sender gets a rewrite prompt.
 *  - nudge: heated-but-allowed patterns (shouting, "you always/never").
 *    The sender can send anyway or soften it.
 */
export type ModerationLevel = 'ok' | 'nudge' | 'block';

/** Stable reason keys — the UI renders them via t(`moderation:reasons.${key}`). */
export type ModerationReason = 'threat' | 'contempt' | 'insult' | 'stigma' | 'profanity' | 'shouting' | 'absolute' | 'exclamation';

export interface ModerationResult {
  level: ModerationLevel;
  reasons: ModerationReason[];
  /** When set, the UI should show the rewrite tip (t('moderation:suggestion')). */
  suggestion?: 'iStatement';
}

const LEET_DIGITS: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't' };

/**
 * The text as the filter reads it. The server's chat_is_abusive does the same steps in the same order, so client and
 * server block the same messages.
 */
/** Step 5's spaced-out letters ("f.u.c.k.", "k y s!"), as the server's substring loop finds them. */
const SPACED = /(?:^|[^a-z0-9@$!*])([a-z0-9@$!*](?:[.\-_* ][a-z0-9@$!*]){2,}[.\-_*]?)(?:$|[^a-z0-9@$!*]|[@$!*]+(?:$|[^a-z0-9@$!*]))/;

export function normalize(text: string): string {
  // 1. Compatibility forms read as plain ones (fullwidth "ｋｉｌｌ", ligatures, superscript digits), then lower case.
  let t = text.normalize('NFKC').toLowerCase();
  // 2. Invisible and format characters go (soft hyphen, combining grapheme joiner, zero-width and direction marks, word
  //    joiner and invisible operators, Hangul fillers, variation selectors, byte-order mark, tag characters).
  t = t.replace(/[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\u{e0000}-\u{e0fff}]/gu, '');
  // 3. Apostrophe-likes (’ ‘ ´ ʼ ` ′ ＇; iPhone keyboards type ’ by default) read as '. NFKC has already turned ´ into a
  //    space and a combining acute (U+0301), so that pair is mapped too.
  t = t.replace(/ \u0301/g, "'");
  t = t.replace(/[\u2019\u2018\u00b4\u02bc`\u2032\uff07]/g, "'");
  // 4. No-break, figure and narrow no-break spaces read as a space; then every run of space, tab, newline, carriage
  //    return, form feed, vertical tab, next line, ogham space, line or paragraph separator reads as one plain space.
  t = t.replace(/[\u00a0\u2007\u202f]/g, ' ');
  t = t.replace(/[ \t\n\r\f\v\u0085\u1680\u2028\u2029]+/g, ' ');
  // 5. Spaced-out letters join up, also before a closing mark ("f.u.c.k.", "k y s!", "k.i.l.l. yourself"): the first
  //    such run, and every copy of it, until none is left (as the server's loop).
  for (let m = SPACED.exec(t)?.[1]; m !== undefined; m = SPACED.exec(t)?.[1]) t = t.split(m).join(m.replace(/[.\-_* ]/g, ''));
  // 6. Digits other than 1 read as letters first, so a symbol before one still sits inside a word ("sh!7", "b!7ch").
  t = t.replace(/[03457]/g, (ch) => LEET_DIGITS[ch]);
  // 7. @ $ ! as letters only inside a word (a letter follows within the next 8 symbols). 1 reads as i only after this,
  //    so "I'll kill you!1" keeps its "!", which still ends the word, and "Proud of you!1" stays ordinary.
  t = t.replace(/@(?=[@$!]{0,8}[a-z])/g, 'a');
  t = t.replace(/\$(?=[@$!]{0,8}[a-z])/g, 's');
  t = t.replace(/!(?=[@$!]{0,8}[a-z])/g, 'i');
  t = t.replace(/1/g, 'i');
  // 8. "*" goes; then a run of three or more of one letter reads as one ("shiiiit"). (The server does one linear pass
  //    per letter; this one pass gives the same text and stays linear in JS engines.)
  t = t.replace(/\*/g, '');
  t = t.replace(/([a-z])\1{2,}/g, '$1');
  return t;
}

/**
 * The server's chat_is_abusive patterns, each exactly as its section 31 line has it (\m and \M there are \b here). Only
 * these block: a message the server would take is never stopped on the client. tests/moderation.test.ts compares them
 * with the newest migration.
 */
const SERVER: [ModerationReason, RegExp][] = [
  ['threat', /\b(i('| a)?ll|i will|i'm going to|im going to|i am going to|i'm gonna|im gonna|i am gonna)\s+((kill|hurt|punch|slap|destroy|end)\s+(you|u|him|her|them)\b|hit\s+(you|u|him|her|them)\b(?!\s+up\b(?!\s*-?\s*side\b|\s+(the\s+(side|head|face)|against|((so|real|really)\s+)?(bad|badly|hard)|(till|until)\s+(you|u|he|she|they)\s+((bleed|cry|scream|beg|die)s?|pass(es)?\s+out|can'?t\s+(walk|breathe|move))|and\s+(hurt|kill|beat|punch|slap)\s+(you|u|him|her|them)|in\s+(the|your|ur|his|her|their)\s+(face|head|mouth)|good)\b)|\s+with\s+(the|my|this|that|some|a|an)\s+(address|info|details|news|update|link|reminder|list|plan|number|time|times|schedule|question|questions|idea|ideas|text|call|email|pics|photos)\b)|beat\s+(you|u|him|her|them)\b(?!\s+(home|to\s+it)\b))|\b(gonna|going to)\s+((kill|hurt|punch|slap|destroy|end)\s+(you|u)\b|hit\s+(you|u)\b(?!\s+up\b(?!\s*-?\s*side\b|\s+(the\s+(side|head|face)|against|((so|real|really)\s+)?(bad|badly|hard)|(till|until)\s+(you|u|he|she|they)\s+((bleed|cry|scream|beg|die)s?|pass(es)?\s+out|can'?t\s+(walk|breathe|move))|and\s+(hurt|kill|beat|punch|slap)\s+(you|u|him|her|them)|in\s+(the|your|ur|his|her|their)\s+(face|head|mouth)|good)\b)|\s+with\s+(the|my|this|that|some|a|an)\s+(address|info|details|news|update|link|reminder|list|plan|number|time|times|schedule|question|questions|idea|ideas|text|call|email|pics|photos)\b)|beat\s+(you|u)\b(?!\s+(home|to\s+it)\b))/],
  ['threat', /(?<!\b(don't|dont|do not|didn't|didnt|did you|did u|not to|careful,?|if you|if u|want to|wanna|wants to|wanted to) )\b(kill|hurt) (yourself|urself)\b|\bkys\b|(^|[.!?;:] ?)watch your back\b(?! (lifting|carrying|bending|when|while)\b)|\bbetter watch your back\b/],
  ['contempt', /\b(shut up|shut your mouth|(nobody|no one) (loves you|wants you)|(nobody|no one) cares(?! (more|as much|about you (more|as much))\b)|i hate you(?!'re| (have|had|has|are|were|feel|felt|went|got|need|lost|can't|cant)\b)|go to hell(?!'s\b| kitchen\b)|drop dead(?! (gorgeous|beautiful|handsome|funny|sexy)\b)|you disgust me|you make me sick)\b/],
  ['insult', /\b((you('| a)?re|you|your|ur)\s+(an?\s+|such\s+an?\s+|so\s+)?|(such|what|be|being)\s+an?\s+)((total|real|big|huge|complete)\s+)?dicks?\b/],
  ['insult', /\b(you('| a)?re|you)\s+(an?\s+|so\s+|such\s+an?\s+)?((worthless|pathetic|loser|idiot|stupid|moron|disgusting|useless|failure|disgrace|liar|embarrassment|psycho|retard\w*)\b|(trash|garbage)\b(?!\s+(the|it|that|those|this|these|my|our|them|all|your|talk\w*)\b))/],
  ['insult', /\b(your|ur)\s+((so\s+|such\s+an?\s+|an?\s+)?(worthless|pathetic|stupid|useless|disgusting)|(an?|so|such\s+an?)\s+(loser|idiot|moron|failure|disgrace|liar|embarrassment|psycho|retard\w*|trash|garbage))\b/],
  ['stigma', /\b(junkie|junky|crackhead|crack\s*head|tweaker|pillhead|druggie|drunkard|dope\s*fiend)s?\b/],
  ['profanity', /\b(f+u+c*k+\w*|fck\w*|fuk\w*|motherf\w*|sh+i+t+(s|ty|ting|head|show|bag)?|bullshit|b+i+t+c+h+(es|y|ing)?|bastard\w*|a+s+s+h+o+l+e+\w*|dickhead\w*|cunt\w*|whore\w*|slut\w*|twat\w*|stfu|gtfo|wtf)\b/],
];

/** Where a clause starts: the start of the message, or after . ! ? ; , or a dash. */
const CLAUSE = String.raw`(?:^|[.!?;,—-]\s*)`;

/**
 * Patterns only the client has. They only warn (the sender can send anyway), and are narrowed so ordinary sentences
 * don't even do that: "The garden looks so lush", "Text me if you get lost", "I love your crazy ideas".
 */
const CLIENT_ONLY: [ModerationReason, RegExp][] = [
  // Telling someone off, at the start of a clause ("Piss off.", "Fine, piss off"), not "pissed off at traffic".
  ['profanity', new RegExp(`${CLAUSE}piss off\\b`)],
  // Labels aimed at a person: "you lush", "you're such a lush"; "addict scum" anywhere.
  ['stigma', /\byou('re| are)?\s+(a\s+|such\s+a\s+)?lush(es)?\b|\baddict\s+scum\b/],
  // Said of the person ("you're so fat", "u r crazy"), not of their things ("your crazy ideas", "your ugly sweater party").
  ['insult', /\b(you('| a)?re|ur|u r)\s+(a\s+|an\s+|so\s+|such\s+a\s+)?(crazy|fat|ugly|piece of (crap|trash|garbage)|waste of (space|air|money))\b/],
  // The server's insult words after "u r", which it doesn't read as "you are".
  ['insult', /\bu r\s+(a\s+|an\s+|so\s+|such\s+a\s+)?(worthless|pathetic|loser|idiot|stupid|moron|disgusting|useless|failure|disgrace|liar|embarrassment|psycho|retard\w*|trash|garbage)\b/],
  // "You'll regret this" (not "you'll pay for dinner").
  ['threat', /\b(you('| wi)ll|u will|you're going to)\s+regret\b/],
  ['contempt', /\bwish you were (dead|never born)\b/],
  // "Get lost" said to someone: at the start of a clause or alone, not "if you get lost on the way".
  ['contempt', new RegExp(`${CLAUSE}get lost\\b`)],
];

const ABSOLUTE = /\byou (always|never)\b/;

export function moderate(text: string): ModerationResult {
  const raw = text.trim();
  if (!raw) return { level: 'ok', reasons: [] };
  const t = normalize(raw);
  const block: ModerationReason[] = [];
  const nudge: ModerationReason[] = [];

  for (const [reason, re] of SERVER) if (re.test(t) && !block.includes(reason)) block.push(reason);
  // Client-only patterns warn, never block: the server would take the message.
  for (const [reason, re] of CLIENT_ONLY) if (re.test(t) && !block.includes(reason) && !nudge.includes(reason)) nudge.push(reason);

  const letters = raw.replace(/[^A-Za-z]/g, '');
  const upper = raw.replace(/[^A-Z]/g, '');
  if (letters.length >= 12 && upper.length / letters.length > 0.7) nudge.push('shouting');
  if (ABSOLUTE.test(t)) nudge.push('absolute');
  if ((raw.match(/!/g) ?? []).length >= 4) nudge.push('exclamation');

  if (block.length) return { level: 'block', reasons: block, suggestion: suggestRewrite() };
  if (nudge.length) return { level: 'nudge', reasons: nudge, suggestion: suggestRewrite() };
  return { level: 'ok', reasons: [] };
}

/** Returns the suggestion key; display text lives in the `moderation` locale namespace. */
export function suggestRewrite(): 'iStatement' {
  return 'iStatement';
}
