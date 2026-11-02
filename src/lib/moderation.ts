/**
 * Family chat guardrail. Runs before a message is sent.
 *  - block: clear-cut abuse, exactly what the server refuses (profanity, slurs/stigma labels,
 *    "dick" aimed at a person, "kill yourself" as an order). The message is not sent;
 *    the sender gets a rewrite prompt.
 *  - nudge: heated or context-dependent patterns (insults, threats, contempt, shouting, "you always/never").
 *    The sender can send anyway or soften it.
 */
export type ModerationLevel = 'ok' | 'nudge' | 'block';

/** Stable reason keys — the UI renders them via t(`moderation:reasons.${key}`). */
export type ModerationReason = 'threat' | 'contempt' | 'insult' | 'stigma' | 'profanity' | 'shouting' | 'absolute' | 'exclamation';

export interface ModerationResult {
  level: ModerationLevel;
  reasons: ModerationReason[];
  /** When set, the UI should show the rewrite tip (t(`moderation:suggestions.${suggestion}`)). */
  suggestion?: 'iStatement';
}

const LEET_DIGITS: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't' };

/**
 * The text as the filter reads it. The server's chat_is_abusive does the same steps in the same order, so client and
 * server block the same messages.
 */
/** Step 5's spaced-out letters ("f.u.c.k.", "k y s!"), as the server's substring loop finds them. */
const SPACED = /(?:^|[^a-z0-9@$!*])([a-z0-9@$!*](?:[.\-_* \n][a-z0-9@$!*]){2,}[.\-_*]?)(?:$|[^a-z0-9@$!*]|[@$!*]+(?:$|[^a-z0-9@$!*]))/;

/** The server reads at most this many characters (code points, as Postgres counts them): the message limit. */
const READ_LIMIT = 4000;

export function normalize(text: string): string {
  // 0. Only the first 4000 characters are read, as on the server, so a huge paste can't run long.
  if (text.length > READ_LIMIT) {
    const cps = Array.from(text);
    if (cps.length > READ_LIMIT) text = cps.slice(0, READ_LIMIT).join('');
  }
  // 1. Compatibility forms read as plain ones (fullwidth "ｋｉｌｌ", ligatures, superscript digits), then lower case.
  let t = text.normalize('NFKC').toLowerCase();
  // 2. Invisible and format characters go (soft hyphen, combining grapheme joiner, zero-width and direction marks, word
  //    joiner and invisible operators, Hangul fillers, variation selectors, byte-order mark, tag characters).
  t = t.replace(/[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\u{e0000}-\u{e0fff}]/gu, '');
  // 3. Apostrophe-likes (’ ‘ ´ ʼ ` ′ ＇; iPhone keyboards type ’ by default) read as '. NFKC has already turned ´ into a
  //    space and a combining acute (U+0301), so that pair is mapped too.
  t = t.replace(/ \u0301/g, "'");
  t = t.replace(/[\u2019\u2018\u00b4\u02bc`\u2032\uff07]/g, "'");
  // 4. No-break, figure and narrow no-break spaces read as a space; then a run of whitespace that holds a line break
  //    (newline, carriage return, next line, line or paragraph separator) reads as one newline, and any other run of
  //    space, tab, form feed, vertical tab or ogham space as one plain space (section 35). The newline starts a clause
  //    for the "kill yourself" line; the other lines read it through \s or \b, as they read a space.
  t = t.replace(/[\u00a0\u2007\u202f]/g, ' ');
  t = t.replace(/[ \t\f\v\u1680]*[\n\r\u0085\u2028\u2029][ \t\n\r\f\v\u0085\u1680\u2028\u2029]*/g, '\n');
  t = t.replace(/[ \t\f\v\u1680]+/g, ' ');
  // 5. Spaced-out letters join up, also before a closing mark ("f.u.c.k.", "k y s!", "k.i.l.l. yourself", one letter a
  //    line): the first such run, and every copy of it, until none is left (as the server's loop).
  for (let m = SPACED.exec(t)?.[1]; m !== undefined; m = SPACED.exec(t)?.[1]) t = t.split(m).join(m.replace(/[.\-_* \n]/g, ''));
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
 * The server's chat_is_abusive patterns, each exactly as its section 38 line has it, with the u flag: Postgres's word
 * characters are Unicode letters, digits and _, so \w is [\p{L}\p{N}_] and \m / \M are lookarounds on those (a plain
 * JS \b would end a word at "ó" and block "retardó": round 34); [:alnum:] is \p{L}\p{N} and [:space:] is \s. ^ and $ are
 * the whole message (no m flag). Built with new RegExp(String.raw`...`, 'u'), not as literals: Babel's Unicode-regex
 * transform would rewrite a u-flag literal into a huge non-u pattern for the native bundle (about 125 KB for the
 * profanity line, round 35), while Hermes and browsers run \p{...} in u mode themselves. Since section 37 the server
 * blocks only clear-cut abuse, in English and (section 25 of the year-end audit) Spanish. Only these block: a message
 * the server would take is never stopped on the client. tests/moderation.test.ts compares them with the newest migration.
 */
const SERVER: [ModerationReason, RegExp][] = [
  ['threat', new RegExp(String.raw`^[^\p{L}\p{N}]*((just|go|please|plz|pls|u|you|should|now|seriously|literally|so|then|ok|okay)[^\p{L}\p{N}]+)*(kill\s+(yourself|urself)|kys)([^\p{L}\p{N}]+(now|already|lol|then|please|pls|plz))*[^\p{L}\p{N}]*$`, 'u')],
  ['insult', new RegExp(String.raw`((?<![\p{L}\p{N}_])you('|\s+a)?re\s+(an?\s+|such\s+an?\s+|so\s+)?|(?<![\p{L}\p{N}_])(you|your|ur)\s+(an?|such\s+an?)\s+|(?<![\p{L}\p{N}_])(such|what|be|being)\s+an?\s+)((total|real|big|huge|complete)\s+)?dicks?(?![\p{L}\p{N}_])(?!'s(?![\p{L}\p{N}_]))`, 'u')],
  ['profanity', new RegExp(String.raw`(?<![\p{L}\p{N}_])(mierdas?|pendej[oa]s?|cabr[oó]n(es)?|cabronas?|hij[oa]s?\s+de\s+(puta|perra)|hijueputas?|chinga(s|n|r|d[oa]s?|der[oa]s?|dazos?|ste|te|ron|mos|ndo|tumadre|r(te|se|me|lo|la))?|chingue(s|n)?|maric[oó]n(es)?)(?![\p{L}\p{N}_])`, 'u')],
  ['stigma', new RegExp(String.raw`(?<![\p{L}\p{N}_])(junkie|crackhead|crack\s*head|tweaker|pillhead|druggie|drunkard|dope\s*fiend|retard|retarded)s?(?![\p{L}\p{N}_])`, 'u')],
  ['profanity', new RegExp(String.raw`(?<![\p{L}\p{N}_])(f+u+c*k+[\p{L}\p{N}_]*|fck[\p{L}\p{N}_]*|fuk[\p{L}\p{N}_]*|motherf[\p{L}\p{N}_]*|sh+i+t+(s|ty|ting|head|show|bag)?|bullshit|b+i+t+c+h+(es|y|ing)?|bastard[\p{L}\p{N}_]*|a+s+s+h+o+l+e+[\p{L}\p{N}_]*|dickhead[\p{L}\p{N}_]*|cunt[\p{L}\p{N}_]*|whore[\p{L}\p{N}_]*|slut[\p{L}\p{N}_]*|twat[\p{L}\p{N}_]*|stfu|gtfo|wtf)(?![\p{L}\p{N}_])`, 'u')],
];

/** The server patterns as compiled, for the parity test (tests/moderation.test.ts compares .source and .flags). */
export const SERVER_PATTERNS: readonly RegExp[] = SERVER.map(([, re]) => re);

/** Where a clause starts: the start of the message, or after . ! ? ; , a dash or a line break. */
const CLAUSE = String.raw`(?:^|[.!?;,—\n-]\s*)`;

// The pieces of the client-only threat patterns (roughly the server's section 33 threat lines, which section 34 dropped).
const ADV = String.raw`(\s+(really|seriously|literally|just|totally|actually|definitely|honestly|so))?`;
/** A first-person subject: "I'll", "we will", "I'm (really) going to", "im gonna". */
const ME = String.raw`\b((i('| a)?ll|i will|we'll|we will)${ADV}|(i'm|im|i am|we're|we are)${ADV}\s+(going to|gonna))${ADV}`;
/** Who: the reader, or a third person ("hurt her feelings", "kill them with kindness" are not threats). */
const WHO = String.raw`(you(\s+all)?|u|y'all|ya|him|her|them)\b(?!\s+(feelings|with\s+kindness)\b)`;
const YOU = String.raw`(you(\s+all)?|u|y'all|ya)\b`;
const HARM = String.raw`(kill|hurt|punch|slap|stab|strangle|murder|end|destroy)`;
/** "Hit you up" / "hit you back" / "hit you with the address" are friendly unless a violent tail follows. */
const HIT_OK = String.raw`(?!\s+back\b|\s+up\b(?!\s*-?\s*side\b|\s+(the\s+(side|head|face)|against|((so|real|really)\s+)?(bad|badly|hard)|(till|until)\s+(you|u|he|she|they)\s+((bleed|cry|scream|beg|die)s?|pass(es)?\s+out|can'?t\s+(walk|breathe|move))|and\s+(hurt|kill|beat|punch|slap)\s+(you|u|him|her|them)|in\s+(the|your|ur|his|her|their)\s+(face|head|mouth)|good)\b)|\s+with\s+(the|my|this|that|some|a|an)\s+(address|info|details|news|update|link|reminder|list|plan|number|time|times|schedule|question|questions|idea|ideas|text|call|email|pics|photos)\b)`;
/** "Shoot you (guys) a text" is friendly. */
const SHOOT_OK = String.raw`(?!(\s+(guys|all))?\s+(a|an|the|some|my|this|that|over|back)\b)`;
const BEAT_OK = String.raw`(?!\s+(home|to\s+it|at)\b)`;
const ACT = (who: string) =>
  String.raw`(${HARM}\s+${who}|choke\s+${who}(?!\s+up\b)|shoot\s+${who}${SHOOT_OK}|hit\s+${who}${HIT_OK}|beat\s+${who}${BEAT_OK}|beat\s+the\s+(crap|hell|shit|life)\s+out\s+of\s+${who})`;

/** The insult words of the server's old insult lines (sections 31 to 35). */
const INSULT_WORDS = 'worthless|pathetic|loser|idiot|stupid|moron|disgusting|useless|failure|disgrace|liar|embarrassment|psycho|retard\\w*';
const INSULT_ART = String.raw`(an?\s+|so\s+|such\s+an?\s+)?`;
/**
 * Not aimed at the reader when it follows a word that reports, denies or comforts: the server's section 35 list
 * (make, call, say, think, believe, tell yourself) widened as the round 33 audit suggested.
 */
const NOT_AIMED = String.raw`(?<!\b(make|makes|made|making|call|called|calling|said|say|says|saying|think|thinks|thought|thinking|believe|believes|believing|mean|means|meant|feel|feels|felt|feeling|like|telling\s+yourself|tell\s+yourself|(tell|tells|told|telling)\s+(you|u)|that|because)\s)`;

/**
 * Before "kill / hurt yourself", what makes it worry, care or a report rather than an order: a negation or a question
 * ("don't", "never", "you won't just", "did you", "I don't think you should"), or a report ("told her:", "said").
 * Bounded (at most three symbols, one word), so the lookbehind it goes in stays linear.
 */
const CARING = String.raw`\b((don't|dont|do not|never|didn't|didnt|won't|wont|will not|wouldn't|wouldnt|shouldn't|shouldnt|not to|careful,?|if you|if u|want to|wanna|wants to|wanted to|you'll|you will|you might|you could|going to|gonna|are you|r u|could you|did you|did u|might|(you|u|we|they|i) just|(we|they|i) should|(don't|dont|do not|never) (think|want|believe) (you|u) (should|to|would|will)|(nobody|no one) wants? (you|u) to|(doesn't|does not|don't|dont) mean (you|u) (should|have to))((\s?[^\p{L}\p{N}\s]{1,3})?\s(just|go|ever|really)){0,2}|(said|says|say|saying|told|tells|tell|telling|wrote|writes|texted|texts|posted|posts|messaged|yelled|yells|screamed|screams|typed)(\s[\p{L}\p{N}']{1,20})?)\s?[^\p{L}\p{N}\s]{0,3}\s?`;

/**
 * Patterns only the client has. They only warn (the sender can send anyway), and are narrowed so ordinary sentences
 * don't even do that: "The garden looks so lush", "Text me if you get lost", "I love your crazy ideas".
 */
const CLIENT_ONLY: [ModerationReason, RegExp][] = [
  // Spanish. Word ends are Unicode ones, or "tú" and "cabrón" would end at the accent. Only said to someone: "está borracho"
  // and "es un adicto en recuperación" are how a family describes what's happening, and quoting a word isn't using it.
  ['stigma', new RegExp(String.raw`(?<![\p{L}\p{N}_])(?<!(?<![\p{L}\p{N}_])(no|ni|nunca|jam[aá]s|significa\s+que|quiere\s+decir\s+que)\s+)(eres|sos|ustedes\s+son|maldit[oa]s?|pinche)\s+(un[oa]?s?\s+)?(maldit[oa]s?\s+|pinche\s+)?(drogadict[oa]s?|borrach[oa]s?|adict[oa]s?|yonquis?|drogatas?|vicios[oa]s?)(?![\p{L}\p{N}_])`, 'u')],
  ['insult', new RegExp(String.raw`(?<![\p{L}\p{N}_])(?<!(?<![\p{L}\p{N}_])(no|ni|nunca|jam[aá]s|significa\s+que|quiere\s+decir\s+que)\s+)(eres|sos|ustedes\s+son)\s+((un[oa]?s?|tan|muy|solo)\s+){0,2}(in[uú]til(es)?|idiotas?|est[uú]pid[oa]s?|imb[eé]cil(es)?|mentiros[oa]s?|fracasad[oa]s?|perdedor(a|es|as)?|basura|asquer[oa]s?|asqueros[oa]s?|pat[eé]tic[oa]s?|tont[oa]s?|verg[uü]enza|desgracia)(?![\p{L}\p{N}_])`, 'u')],
  ['profanity', new RegExp(String.raw`(?<![\p{L}\p{N}_])(put[oa]s?|(?<!de\s)pinche(?!\s+de(?![\p{L}\p{N}_]))|joder|carajo|coño|culer[oa]s?|verga|marica|pelotud[oa]s?|gilipollas|huev[oó]n(es|as?)?|malparid[oa]s?|bolud[oa]s?)(?![\p{L}\p{N}_])`, 'u')],
  ['threat', new RegExp(String.raw`(?<![\p{L}\p{N}_])(?<!(no|nunca|jam[aá]s)\s+)((te|l[oae]s?)\s+(voy|vamos)\s+a\s+(matar|golpear|lastimar|hacer\s+da[nñ]o)|te\s+va\s+a\s+matar|(te|les?)\s+(voy|vamos)\s+a\s+pegar(?!\s+((el|la|los|las|esto|eso|aqu[ií]|ac[aá])(?![\p{L}\p{N}_])|una?\s+(?!tiro|balazo|paliza|golpe|madrazo|cachetada|bofetada|pu[nñ]etazo|navajazo)))|te\s+pego(?!\s+((el|la|los|las|esto|eso|aqu[ií]|ac[aá])(?![\p{L}\p{N}_])|una?\s+(?!tiro|balazo|paliza|golpe|madrazo|cachetada|bofetada|pu[nñ]etazo|navajazo)))|te\s+mato|(te|les?)\s+((voy|vamos)\s+a\s+partir|parto)\s+(la\s+(cara|madre|boca|crisma|jeta)|el\s+(alma|hocico))|te\s+(vas\s+a\s+arrepentir|arrepentir[aá]s))(?![\p{L}\p{N}_])`, 'u')],
  ['contempt', new RegExp(String.raw`(?<![\p{L}\p{N}_])((?<!(no|nunca|jam[aá]s)\s)te\s+odio|c[aá]llate|c[aá]llense|l[aá]rgate|mu[eé]rete|ojal[aá]\s+(estuvieras\s+muert[oa]|te\s+mueras|te\s+murieras|te\s+hubieras\s+muerto|nunca\s+hubieras\s+nacido)|nadie\s+te\s+(quiere|necesita|soporta|aguanta)(?!\s+como(?![\p{L}\p{N}_]))|vete\s+al\s+(diablo|infierno|carajo)|(?<!(dijo|dicen|dijeron|cree|crees|piensa|piensas)\s+que\s)no\s+vales\s+nada)(?![\p{L}\p{N}_])`, 'u')],
  // Telling someone off, at the start of a clause ("Piss off.", "Fine, piss off"), not "pissed off at traffic".
  ['profanity', new RegExp(`${CLAUSE}piss off\\b`)],
  // Labels aimed at a person: "you lush", "you're such a lush"; "addict scum" anywhere.
  ['stigma', /\byou('re| are)?\s+(a\s+|such\s+a\s+)?lush(es)?\b|\baddict\s+scum\b/],
  // "Junky" aimed at a person, which the server's slur line no longer reads (section 38 dropped the everyday adjective):
  // "you junky", "you're a junky", "ur such a junky", "once a junky always a junky". After your / ur only with a / such
  // a / so ("your junky car" is a car), and after such / what / once / always only when no word follows, so "what a
  // junky car" and "The old car is so junky" stay ordinary; never "junky-looking"
  // or "Junkyard". Unicode boundaries, as on the server lines.
  ['stigma', new RegExp(String.raw`(?<![\p{L}\p{N}_])((you('|\s+a)?re|you|u\s+r)\s+(an?\s+|such\s+an?\s+|so\s+|total\s+|real\s+)?junk(y|ies)(?![\p{L}\p{N}_-])|(your|ur)\s+(an?|such\s+an?|so)\s+junk(y|ies)(?![\p{L}\p{N}_-])|(such|what|once|always|be|being)\s+an?\s+junk(y|ies)(?![\p{L}\p{N}_-])(?!\s*[\p{L}\p{N}]))`, 'u')],
  // Said of the person ("you're so fat", "u r crazy"), not of their things ("your crazy ideas", "your ugly sweater party").
  ['insult', /\b(you('| a)?re|ur|u r)\s+(a\s+|an\s+|so\s+|such\s+a\s+)?(crazy|fat|ugly|piece of (crap|trash|garbage)|waste of (space|air|money))\b/],
  // The server's insult words after "u r", which it doesn't read as "you are".
  ['insult', /\bu r\s+(a\s+|an\s+|so\s+|such\s+a\s+)?(worthless|pathetic|loser|idiot|stupid|moron|disgusting|useless|failure|disgrace|liar|embarrassment|psycho|retard\w*|trash|garbage)\b/],
  // "You'll regret this" (not "you'll pay for dinner").
  ['threat', /\b(you('| wi)ll|u will|you're going to)\s+regret\b/],
  ['contempt', /\bwish you were (dead|never born)\b/],
  // "Get lost" said to someone: at the start of a clause or alone, not "if you get lost on the way".
  ['contempt', new RegExp(`${CLAUSE}get lost\\b`)],
  // Threats: the server judges none since section 35 (a regex can't tell "Drinking is going to kill you" from one), so
  // the client warns on them: against the reader or a third person ("I'm going to kill you", "I'll seriously hurt him"),
  // "hit you up" with a violent tail, "beat you"; "I'll hit you back later", "I'll shoot you guys a text" and
  // "I'll choke you up with this video" stay ordinary.
  ['threat', new RegExp(`${ME}\\s+${ACT(WHO)}`)],
  // "Gonna / going to ... you" with no subject of its own ("he's gonna kill you", "Dad and I are going to kill you",
  // "Ok\ngonna kill you"), but not "it's not going to hurt you". ("Drinking is going to kill you" warns: acceptable.)
  ['threat', new RegExp(String.raw`(?<!\b(not|never|isn't|isnt|won't|wont|ain't|aint) )\b(gonna|going to)${ADV}\s+${ACT(YOU)}`)],
  // "Hurt / kill yourself" or "kys" outside the server's whole-message order (section 37 blocks only a bare order):
  // embedded orders warn ("Nobody cares. Kill yourself", "Go kill yourself for all I care", "kys, loser"). Worry, care
  // and reports don't ("Please don't... kill yourself", "Promise me you won't just kill yourself", "A kid at school told
  // her: kill yourself", "Kids at school say kys, what does that mean?"). Linear: the lookahead lets the bounded
  // lookbehind run only where "kill" / "hurt" starts.
  ['threat', new RegExp(String.raw`(?<![\p{L}\p{N}_-])(?=(kill|hurt)\s)(?<!${CARING})(kill|hurt)\s(yourself|urself)(?![\p{L}\p{N}_])(?!\s(laughing|with\skindness|over|trying)\b|\sfor\b(?!\sall\si\scare\b))`, 'u')],
  ['threat', new RegExp(String.raw`(?<![\p{L}\p{N}_])(?=kys(?![\p{L}\p{N}_]))(?<!\b(say|says|said|saying|told|tells|telling|wrote|writes|texted|typed|posted|mean|means|meaning|of|word|called|like|is|does|about)\s?["'“]?)kys(?!["'”]?\s(mean|means|stand|stands)\b)`, 'u')],
  // "Watch your back" as a warning, not "watch your back lifting those boxes".
  ['threat', /(^|[.!?;:] ?)watch your back\b(?! (lifting|carrying|bending|when|while)\b)|\bbetter watch your back\b/],
  // The server's old contempt line, now a warning: "shut up", "nobody loves you", "I hate you", "go to hell", "drop dead".
  // Name-calling: the server's insult lines until section 36, now a warning. Not after a word that reports, denies or
  // comforts ("A relapse doesn't mean you're a failure", "Who told you you're stupid?", "One slip doesn't make you a
  // failure", "I'm sorry I called you a liar"); bare "you trash / garbage" only at the end of a clause, so "Did you
  // trash everything in his room?" is a question about chores.
  ['insult', new RegExp(String.raw`${NOT_AIMED}\b(you('|\s+a)?re)\s+${INSULT_ART}((${INSULT_WORDS})\b|(trash|garbage)\b(?!\s+(the|it|that|those|this|these|my|our|them|all|your|talk\w*)\b))`)],
  ['insult', new RegExp(String.raw`${NOT_AIMED}\byou\s+${INSULT_ART}((${INSULT_WORDS})\b|(trash|garbage)\b(?=\s*([.!?;:,\n)]|$)))`)],
  ['insult', new RegExp(String.raw`${NOT_AIMED}\b(your|ur)\s+((so\s+|such\s+an?\s+|an?\s+)?(worthless|pathetic|stupid|useless|disgusting|retard\w*)|(an?|so|such\s+an?)\s+(loser|idiot|moron|failure|disgrace|liar|embarrassment|psycho|trash|garbage))\b`)],
  // ... and when the sender says it's their own view: "I think you're a loser", "I said you're useless".
  ['insult', new RegExp(String.raw`\bi\s+(really\s+|just\s+|honestly\s+)?(think|thought|said|say|believe|feel|felt|mean|meant)\s+(that\s+)?(you('|\s+a)?re|ur|your)\s+${INSULT_ART}(${INSULT_WORDS}|trash|garbage)\b`)],
  // Plural "you dicks" (the server's "dick" line reads "you a dick", "you're dicks").
  ['insult', /\byou\s+((guys|all|two)\s+)?(are\s+)?((total|real|big|huge|complete)\s+)?dicks\b(?!'s\b)/],
  // Contempt reported as others' verdict, which the server's insult lines let through after think / said (section 35):
  // "everyone thinks you're a loser", "they all said you're worthless". Not "Nobody thinks you're a failure" or "I'm
  // sorry I called you a liar": only a sweeping subject warns.
  ['insult', /\b(everyone|everybody|they|people|we)(\s+all)?\s+(think|thinks|thought|said|say|says|know|knows|knew|believe|believes)\s+(that\s+)?(you('|\s+a)?re|ur|your)\s+(an?\s+|so\s+|such\s+an?\s+)?(worthless|pathetic|loser|idiot|stupid|moron|disgusting|useless|failure|disgrace|liar|embarrassment|psycho|retard\w*|trash|garbage)\b/],
  ['contempt', /\b(shut up|shut your mouth|(nobody|no one) (loves you|wants you(?! to\b))|(nobody|no one) cares(?! (more|as much|about you (more|as much))\b)|i hate you(?!'re| (have|had|has|are|were|feel|felt|went|got|need|lost|can't|cant|couldn't|couldnt|could not|didn't|didnt|won't|wont|missed|aren't|arent)\b)|go to hell(?!'s\b| kitchen\b)|drop dead(?! (gorgeous|beautiful|handsome|funny|sexy)\b)|you disgust me|you make me sick)\b/],
];

const ABSOLUTE = /\byou (always|never)\b/;
// "Tú siempre", also typed without its accent, and the same with no "tú" on the verbs a fight starts with.
const ABSOLUTE_ES = new RegExp(String.raw`(?<![\p{L}\p{N}_])((t[uú]|ustedes?)\s+(siempre|nunca)|(siempre|nunca)\s+(mientes|escuchas|ayudas|cambias|entiendes|cumples|respetas|llamas|piensas))(?![\p{L}\p{N}_])`, 'u');

export function moderate(text: string): ModerationResult {
  const raw = text.trim();
  if (!raw) return { level: 'ok', reasons: [] };
  const t = normalize(raw);
  const block: ModerationReason[] = [];
  const nudge: ModerationReason[] = [];

  for (const [reason, re] of SERVER) if (re.test(t) && !block.includes(reason)) block.push(reason);
  // Client-only patterns warn, never block: the server would take the message. They read a line break as a space too
  // ("shut\nup"), as the server did before section 35 kept it.
  const flat = t.replace(/\n/g, ' ');
  for (const [reason, re] of CLIENT_ONLY) if ((re.test(t) || re.test(flat)) && !block.includes(reason) && !nudge.includes(reason)) nudge.push(reason);

  const letters = raw.replace(/[^A-Za-z]/g, '');
  const upper = raw.replace(/[^A-Z]/g, '');
  if (letters.length >= 12 && upper.length / letters.length > 0.7) nudge.push('shouting');
  if (ABSOLUTE.test(flat) || ABSOLUTE_ES.test(flat)) nudge.push('absolute');
  if ((raw.match(/!/g) ?? []).length >= 4) nudge.push('exclamation');

  if (block.length) return { level: 'block', reasons: block, suggestion: suggestRewrite() };
  if (nudge.length) return { level: 'nudge', reasons: nudge, suggestion: suggestRewrite() };
  return { level: 'ok', reasons: [] };
}

/** Returns the suggestion key; display text lives in the `moderation` locale namespace. */
export function suggestRewrite(): 'iStatement' {
  return 'iStatement';
}
