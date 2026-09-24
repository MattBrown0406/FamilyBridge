/**
 * Family chat guardrail. Runs before a message is sent.
 *  - block: abusive content (profanity aimed at people, slurs/stigma labels,
 *    threats, contempt). The message is not sent; the sender gets a rewrite prompt.
 *  - nudge: heated-but-allowed patterns (shouting, "you always/never").
 *    The sender can send anyway or soften it.
 */
export type ModerationLevel = 'ok' | 'nudge' | 'block';

export interface ModerationResult {
  level: ModerationLevel;
  reasons: string[];
  suggestion?: string;
}

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };

export function normalize(text: string): string {
  let t = text.toLowerCase();
  // Join letters split by dots/dashes/spaces/asterisks: "f.u.c.k", "s h i t"
  t = t.replace(/\b(?:[a-z0-9@$!*][.\-_* ]){2,}[a-z0-9@$!*]\b/g, (m) => m.replace(/[.\-_* ]/g, ''));
  t = t.replace(/[013457@$!]/g, (ch) => LEET[ch] ?? ch);
  t = t.replace(/\*/g, '');
  // Collapse 3+ repeated letters: "shiiiit" -> "shit"
  t = t.replace(/([a-z])\1{2,}/g, '$1');
  return t;
}

const PROFANITY = /\b(f+u+c*k+\w*|fck\w*|fuk\w*|motherf\w*|sh+i+t+(s|ty|ting|head|show|bag)?|bullshit|b+i+t+c+h+(es|y|ing)?|bastard\w*|a+s+s+h+o+l+e+\w*|dick(head)?s?|cunt\w*|whore\w*|slut\w*|twat\w*|piss(ed)?\s+off|stfu|gtfo|wtf)\b/;

const STIGMA = /\b(junkie|junky|crackhead|crack\s*head|tweaker|pillhead|druggie|drunkard|lush|addict\s+scum|dope\s*fiend)s?\b/;

const INSULT =
  /\b(you('| a)?re|your|ur|u r|you|such an?)\s+(a\s+|an\s+|so\s+|such\s+a\s+)?(worthless|pathetic|loser|idiot|stupid|moron|disgusting|useless|failure|disgrace|liar|piece of (crap|trash|garbage)|waste of (space|air|money)|embarrassment|psycho|crazy|retard\w*|fat|ugly|trash|garbage)\b/;

const THREAT =
  /\b(i('| a)?ll|i will|i'm going to|im going to|gonna|going to)\s+(kill|hurt|beat|hit|punch|slap|destroy|end)\s+(you|u|him|her|them)\b|\b(you('| wi)ll|u will|you're going to)\s+(regret|pay for)\b|\bwatch your back\b|\b(kill|hurt) (yourself|urself)\b|\bkys\b/;

const CONTEMPT = /\b(shut up|shut your mouth|nobody (cares|loves you|wants you)|no one (cares|loves you|wants you)|i hate you|go to hell|drop dead|you disgust me|you make me sick|wish you were (dead|never born)|get lost)\b/;

const ABSOLUTE = /\byou (always|never)\b/;

export function moderate(text: string): ModerationResult {
  const raw = text.trim();
  if (!raw) return { level: 'ok', reasons: [] };
  const t = normalize(raw);
  const block: string[] = [];
  const nudge: string[] = [];

  if (THREAT.test(t)) block.push('Sounds like a threat or talk of harm');
  if (CONTEMPT.test(t)) block.push('Contempt or rejection');
  if (INSULT.test(t)) block.push('Name-calling or a personal attack');
  if (STIGMA.test(t)) block.push('Stigmatizing label ("junkie", "drunk", etc.)');
  if (PROFANITY.test(t)) block.push('Profanity');

  const letters = raw.replace(/[^A-Za-z]/g, '');
  const upper = raw.replace(/[^A-Z]/g, '');
  if (letters.length >= 12 && upper.length / letters.length > 0.7) nudge.push('ALL CAPS reads as shouting');
  if (ABSOLUTE.test(t)) nudge.push('"You always / you never" tends to start a fight');
  if ((raw.match(/!/g) ?? []).length >= 4) nudge.push('Lots of exclamation points can feel like yelling');

  if (block.length) return { level: 'block', reasons: block, suggestion: suggestRewrite() };
  if (nudge.length) return { level: 'nudge', reasons: nudge, suggestion: suggestRewrite() };
  return { level: 'ok', reasons: [] };
}

export function suggestRewrite(): string {
  return 'Try an I-statement: "I feel ___ when ___. What I need is ___."';
}
