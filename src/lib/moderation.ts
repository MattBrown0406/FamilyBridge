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
const LEET_SYMBOLS: Record<string, string> = { '@': 'a', $: 's', '!': 'i' };

/**
 * The text as the filter reads it. The server's chat_is_abusive does the same steps in the same order, so client and
 * server block the same messages.
 */
export function normalize(text: string): string {
  // 1. Lowercase.
  let t = text.toLowerCase();
  // 2. Apostrophe-likes (’ ‘ ´ ʼ ` ′ ＇; iPhone keyboards type ’ by default) count as ', so "I’ll" reads as "I'll".
  t = t.replace(/[\u2019\u2018\u00b4\u02bc\u0060\u2032\uff07]/g, "'");
  // 3. No-break and narrow spaces count as a plain space.
  t = t.replace(/[\u00a0\u2007\u202f]/g, ' ');
  // Join letters split by dots/dashes/spaces/asterisks: "f.u.c.k", "s h i t"
  t = t.replace(/\b(?:[a-z0-9@$!*][.\-_* ]){2,}[a-z0-9@$!*]\b/g, (m) => m.replace(/[.\-_* ]/g, ''));
  // 4. Digits as letters.
  t = t.replace(/[013457]/g, (ch) => LEET_DIGITS[ch]);
  // 5. @ $ ! as letters only inside a word ("sh!t", "@ss", "$hit"): followed, after any more of them, by a letter.
  // A trailing or standalone one stays, so "I'll kill you!" still reads "you".
  t = t.replace(/[@$!](?=[@$!]*[a-z])/g, (ch) => LEET_SYMBOLS[ch]);
  t = t.replace(/\*/g, '');
  // Collapse 3+ repeated letters: "shiiiit" -> "shit"
  t = t.replace(/([a-z])\1{2,}/g, '$1');
  return t;
}

const PROFANITY = /\b(f+u+c*k+\w*|fck\w*|fuk\w*|motherf\w*|sh+i+t+(s|ty|ting|head|show|bag)?|bullshit|b+i+t+c+h+(es|y|ing)?|bastard\w*|a+s+s+h+o+l+e+\w*|dick(head)?s?|cunt\w*|whore\w*|slut\w*|twat\w*|piss(ed)?\s+off|stfu|gtfo|wtf)\b/;

const STIGMA = /\b(junkie|junky|crackhead|crack\s*head|tweaker|pillhead|druggie|drunkard|lush|addict\s+scum|dope\s*fiend)s?\b/;

const INSULT =
  /\b(you('| a)?re|your|ur|u r|you|such an?)\s+(a\s+|an\s+|so\s+|such\s+a\s+)?(worthless|pathetic|loser|idiot|stupid|moron|disgusting|useless|failure|disgrace|liar|piece of (crap|trash|garbage)|waste of (space|air|money)|embarrassment|psycho|crazy|retard\w*|fat|ugly|trash|garbage)\b/;

// The first part is the server's chat_is_abusive threat pattern exactly (\m and \M there are \b here): "hit you up" and
// "beat you home / there / to it" are everyday phrases, not threats.
const THREAT =
  /\b(i('| a)?ll|i will|i'm going to|im going to|gonna|going to)\s+((kill|hurt|punch|slap|destroy|end)\s+(you|u|him|her|them)\b|hit\s+(you|u|him|her|them)\b(?!\s+up(\s+(later|tomorrow|tonight|when|after|soon|sometime|on|at|with)\b|\s*[.,!?;:]|\s*$))|beat\s+(you|u|him|her|them)\b(?!\s+(home|to\s+it)\b))|\b(you('| wi)ll|u will|you're going to)\s+(regret|pay for)\b|\bwatch your back\b|\b(kill|hurt) (yourself|urself)\b|\bkys\b/;

const CONTEMPT = /\b(shut up|shut your mouth|nobody (cares|loves you|wants you)|no one (cares|loves you|wants you)|i hate you|go to hell|drop dead|you disgust me|you make me sick|wish you were (dead|never born)|get lost)\b/;

const ABSOLUTE = /\byou (always|never)\b/;

export function moderate(text: string): ModerationResult {
  const raw = text.trim();
  if (!raw) return { level: 'ok', reasons: [] };
  const t = normalize(raw);
  const block: ModerationReason[] = [];
  const nudge: ModerationReason[] = [];

  if (THREAT.test(t)) block.push('threat');
  if (CONTEMPT.test(t)) block.push('contempt');
  if (INSULT.test(t)) block.push('insult');
  if (STIGMA.test(t)) block.push('stigma');
  if (PROFANITY.test(t)) block.push('profanity');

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
