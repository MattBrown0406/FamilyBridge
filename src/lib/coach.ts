import i18n from '@/i18n';
import { aiFailureText } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import type { CoachMessage } from '@/types';

const URL_BASE = process.env.EXPO_PUBLIC_SUPABASE_URL;
const ANON = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

export const coachConfigured = Boolean(URL_BASE && ANON);

/**
 * Words that mean danger now, in the wording people use: first person and about someone else (most of the app's people
 * are writing about a loved one), contracted or not. Written with spaces for "any whitespace". Word edges are
 * lookarounds on Unicode letters, as in moderation.ts: a plain \b ends a word at "ó" and could never match "me pegó".
 * An accent is optional wherever people leave it out. A trailing (?!…) keeps out the everyday use of a phrase; a false
 * alarm only shows the help card, so a phrase that could go either way stays in.
 */
const crisisPattern = (parts: string[]) =>
  new RegExp(String.raw`(?<![\p{L}\p{N}_])(?:${parts.join('|').replace(/ /g, String.raw`\s+`)})(?![\p{L}\p{N}_])`, 'iu');
/** After a phrase: the next word isn't one of these. */
const notBefore = (words: string) => String.raw`(?! (?:${words})(?![\p{L}\p{N}_]))`;

const SELF = '(?:myself|himself|herself|themselves|themself)';
const NOT_ROUTINE = notBefore(String.raw`for|in the morning|early|on time|in time|before|until|till?|by|at \d|easily|easy|well|right away|when|if|unless|happy|grumpy`);
/** "Hit me up", "he hit me back": not a blow. */
const NOT_A_BLOW = notBefore('up|with|back|hard|like|that|when|how|what');
/** Someone it could be. "Hit me" needs one: "the craving hit me" and "it really hit me" are how people talk. */
const PERSON = '(?:he|she|they|son|daughter|husband|wife|partner|boyfriend|girlfriend|ex|brother|sister|dad|father|stepdad|stepfather|uncle|grandson|granddaughter|roommate)';
/** "Going to kill me" from a parent is usually about being late: the family's own wording says when it's a threat. */
const THREATENER = '(?:he|she|they|son|daughter|husband|wife|partner|boyfriend|girlfriend|ex|brother|sister|stepdad|stepfather)';
const FAMILY_NOUN = String.raw`(?:son|daughter|stepson|stepdaughter|grandson|granddaughter|husband|wife|partner|boyfriend|girlfriend|fianc[eé]e?|mom|mother|dad|father|brother|sister|stepdad|stepmom|stepfather|stepmother|kid|child|teen|nephew|niece|uncle|aunt|cousin|friend|roommate)`;
/** Who a family writes about: a pronoun, or "my son", "our daughter". */
const WHO = String.raw`(?:he|she|they|i|(?:(?:my|our) )?${FAMILY_NOUN})`;
/** A person, never "they" ("I think they're dead" is as often batteries or tomatoes). */
const SOMEONE = String.raw`(?:he|she|(?:(?:my|our) )?${FAMILY_NOUN})`;
const WHO_OBJ = String.raw`(?:him|her|them|(?:my|our) ${FAMILY_NOUN})`;
/** "Dead tired", "dead set", "dead to me": everyday words after "dead" that aren't about a death. */
const DEAD_IDIOMS = String.raw`tired|set|serious|wrong|broke|asleep|inside|meat|beat|weight|last|even|center|centre|heat|ahead|quiet|silent|drunk|end|sure|certain|on (?:time|arrival|target|point|about)|right about|to (?:me|us|the world|him|her|them|you)|in the water|against`;
const OD_NOT = notBefore(String.raw`on (?:coffee|caffeine|sugar|candy|chocolate|netflix|tv|cuteness|love|carbs|pizza|cookies|halloween candy|social media|work|christmas|cake)|prevention|awareness|training|trainings|education|kits?|reversal|statistics|rates?|epidemic|deaths? (?:rates?|numbers|statistics)`);
const SUI_NOT = notBefore(String.raw`prevention|awareness|hotline|lifeline|and crisis|walk|training|statistics|rates?|month|week|survivors?`);
const CRISIS = crisisPattern([
  String.raw`(?<!(?:sugar|caffeine|coffee|candy|chocolate|carb|cuteness|information|tv|netflix) )(?:overdos\p{L}*|od'd|od'ed|oded)${OD_NOT}`,
  `(?:not|isn'?t|is not|wasn'?t|aren'?t|stopped|barely) breathing${notBefore('a word|down')}`, "(?:he|she|they) (?:can'?t|cannot|can not) breathe",
  'unresponsive', 'blue lips', 'lips (?:are|turned|turning|look|went) blue',
  String.raw`suicid\p{L}*${SUI_NOT}`, `(?:kill|kills|killed) ${SELF}${notBefore('laughing|trying|working|at work')}`, `killing ${SELF}${notBefore('at|to|for|over|trying|working')}`,
  '(?:end|ends|ending|take|takes|taking|took) (?:my|his|her|their) (?:own )?life', 'end it all', 'ending it all',
  'wants? to die', 'wanted to die', 'wanna die', '(?:wish|wishes|wished) (?:i|he|she|they) (?:was|were) dead', 'better off dead',
  'talk(?:s|ed|ing)? about (?:dying|ending it)',
  `(?:don'?t|doesn'?t|didn'?t|do not|does not|did not) want to (?:live|be alive)${notBefore('with|here|there|at|in|near|by|on|alone|together|anywhere|where|close')}`,
  String.raw`self.?harm\p{L}*`,
  String.raw`(?:(?:going|trying|planning|threatening) to|gonna|wants? to|threaten(?:s|ed)? to|might|will|\p{L}+'(?:ll|d)|talk(?:s|ed|ing)? about) (?:hurt|hurting|harm|harming) ${SELF}`,
  `(?:hurting|harming|cutting) ${SELF}`,
  // Not "I won't wake up": a person writing about themselves and an alarm.
  String.raw`(?<!(?<![\p{L}])i )(?<!(?:baby|babies|kids?|toddler|dog|cat|puppy|alarm) )(?:won'?t|will not|wouldn'?t|isn'?t|is not|not|doesn'?t|does not|didn'?t) (?:wake|waking) up` + NOT_ROUTINE,
  `(?:can'?t|cannot|can not|couldn'?t) wake (?:him|her|them) up${NOT_ROUTINE}`, `(?:can'?t|cannot|can not|couldn'?t) wake (?:him|her|them)(?! up)${NOT_ROUTINE}`, `(?:can'?t|cannot|can not|couldn'?t) get (?:him|her|them) to wake up${NOT_ROUTINE}`,
  `seizures?${notBefore('meds?|medications?|medicines?|disorders?|history|free')}`, "dt'?s", 'delirium tremens',
  `${PERSON} (?:just |then |also |always |has |had |he |she |they )?(?:hit|hits) me${NOT_A_BLOW}`,
  `(?:punched|punches|choked|chokes|choking|strangled|strangling|slapped|shoved) me${notBefore('up|with|aside')}`,
  `${PERSON}(?:'s| is| are| keeps| kept| was| started)? hitting me${NOT_A_BLOW}`, `beating me${notBefore('at|in|to|by')}`, 'beat me up', `${PERSON} beat me${notBefore('at|in|to|by|up')}`,
  '(?:threw|thrown|pushed|shoved) me (?:against|into|down|across|on the floor|to the)',
  `${THREATENER}(?:'s|'re| is| are| was| were)? (?:going to|gonna|wants? to|wanted to|tried to|trying to|threatened to|threatens to) (?:kill|hurt) (?:me|us)`,
  `said (?:he|she|they)(?:'d|'ll| would| will| was going to| is going to) (?:kill|hurt) (?:me|us)`,
  `(?:he|she|they)(?:'ll| will) (?:kill|hurt) (?:me|us)`,
  `(?:not|isn'?t|is not|wasn'?t|aren'?t|stopped|won'?t|wouldn'?t) (?:responding|respond)${notBefore('to|on|at|by|in|for|when|since|well|yet')}`, '(?:not|non).?responsive',
  '(?:turned|turning|going|gone) blue', 'no pulse', '(?:he|she|they) (?:fainted|collapsed)', "(?:he|she|they)(?:'s|'re| is| are| was| were) unconscious", 'unconscious', 'foaming at the mouth',
  `(?:isn'?t|is not|not|stopped|wasn'?t) moving${notBefore('out|in|on|forward|to|back|away|home|his|her|their|the|it|there|here|up|past|fast')}`,
  `(?:took|taken|swallowed|downed) (?:all|a bunch|a bottle|a whole bottle|a handful|too many|(?:like |about |over |maybe )?(?:\\p{N}{2,}|(?:a )?dozen|(?:twenty|thirty|forty|fifty)\\p{L}*))(?: of)?(?: (?:his|her|their|my|the))?(?: (?:mom|moms|mom's|dad|dads|dad's|grandma|grandma's|grandmas|grandpa's))? (?:pills|meds|medications?|medicines?|tylenol|xanax|fentanyl|oxys?|oxycodone|oxycontin|percs?|percocets?|benzos?|klonopin|valium|ativan|vicodin|norco|ambien|adderall|sleeping pills|bars)${notBefore('this|today|tonight|yesterday|on(?! purpose)|as|at|in|every|like|for|with')}`,
  `(?:took|taken|swallowed|downed) too much${notBefore('time|money|on|from|of|out')}`,
  `(?:gave|giving|give|used|using|need|needs)(?: (?:him|her|them))? (?:narcan|naloxone)${notBefore('in the|at home|on hand|kits?|for the|just in case|training|to have|around')}`, '(?:where\'s|where is|grab|bring me|get me) the (?:narcan|naloxone)',
  `(?:hung|hanged|hanging|hang) ${SELF}`, `(?:shoot|shot|shooting) ${SELF}`, "(?:going to|gonna|threaten\\p{L}* to|wants? to|will|'ll|'d|would) shoot (?:me|us|him|her|them)", '(?:slit|cut|slitting|cutting) (?:his|her|their|my) wrists?', '(?:cut|cuts) (?:himself|herself|themselves|myself)',
  "(?:don'?t|doesn'?t|do not|does not) wanna (?:live|be alive|be here (?:any\\s*more|any longer))", "(?:he|she|they)(?:'s|'re| is| are) seizing", '(?:drank|swallowed) bleach',
  `(?:he|she|they) (?:won'?t|wont|will not) wake${notBefore('up')}`, '(?:jump|jumping) (?:off|from) (?:a|the) (?:bridge|roof|building|overpass)', String.raw`(?<!(?:for|about|of|against|why|no|not|never|stop|avoid|dangers of|ticket for|arrested for|dui for) )(?:driving|drove) (?:home |the kids |away )?(?:drunk|wasted|high(?! (?:school|mileage)))(?! (?:is|was) (?:dangerous|wrong|illegal|bad|stupid))`, '(?:drunk|high|wasted) and driving',
  `(?:been|is|was) cutting${notBefore('the|a|an|his|her|their|my|class|school|down|back|out|off|in|up|ties|hair|costs?|corners|it|me|us|them|him')}`, 'found (?:him|her|them) (?:on the floor|passed out|not breathing)', `going to end it${notBefore('with')}`,
  '(?:stabbed|stabbing|raped|raping|shot) me', "(?:he|she|they)(?:'s|'re| is| are) dying", "(?:i'?m|i am|we'?re|we are) not safe",
  'no reason to live', 'nothing to live for', `tired of living${notBefore('like|here|there|with|in|at|paycheck')}`, 'better off without me', 'wants? it (?:all )?to end',
  String.raw`(?:can'?t|cannot|can not) go on(?: (?:like this|any\s*more|any longer|living)|(?=\s*(?:[.!?,;]|$)))`,
  String.raw`(?:don'?t|doesn'?t|do not|does not) want to be here (?:any\s*more|any longer)`,
  `(?:can'?t|cannot|can not) breathe${notBefore('when|through|from|with|thinking')}`, "(?:he|she|they)(?:'s|'re| is| are) choking", '(?:throwing|threw) up blood', '(?:coughing|vomiting) (?:up )?blood',
  String.raw`(?:has|have|holding|grabbed|grabbing|pulled|pulling|pulled out|took out|waving|swinging|pointing|pointed|brandishing|loading|loaded) (?:a|an|the|his|her|their|my)(?: (?:mom|dad|mother|father|grandpa|brother)'?s)?(?: (?:kitchen|big|steak|butcher|hunting|pocket))? (?:knife|knives|rifle|shotgun|firearm|weapon|pistol|revolver|guns?|machete)`, String.raw`guns? (?:to|at) (?:his|her|their|my|your|our) (?:head|chest|face)`, String.raw`(?:with|has|have|got) a (?:loaded )?gun`,
  // Audit, November 20: emergencies in everyday words the list missed (each one checked against the idioms that look alike).
  String.raw`(?<![\p{N}] ?|[\p{N}]k ?|(?<![\p{L}])(?:a|few|couple|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\p{L}+teen|\p{L}+ty|twenty|hundred|thousand|dozen|several|many|some|more|fewer|low|high|of|the) )kms`,
  `(?:think|afraid|scared|worried|feel like|pretty sure|(?<!make )sure|swear) (?:${SOMEONE}|they(?= (?:might|may|could) be))(?:'s|'re| is| are| was| were| might be| may be| could be)(?: already| really)? dead${notBefore(DEAD_IDIOMS)}`,
  `found ${WHO_OBJ} dead${notBefore(DEAD_IDIOMS)}`, String.raw`(?:he|she|they)(?:'s|'ve| has| have) got (?:a|an|his|her|their) (?:loaded )?(?:gun|pistol|rifle|shotgun|knife|weapon|revolver|firearm)`, 'alcohol poisoning',
  String.raw`(?:${SOMEONE}(?:'s|'re| is| are| was| were| has| had| just)?|they(?:'re| are| were)|and (?:is|was)|(?:is|was) (?:still|totally|completely)) passed out(?=\s*(?:[.!?,;]|$|(?:on|in|at|from|after|again|drunk|high|cold|and|last|this|right|outside|inside|behind|while|when|during|with|by|near|under|upstairs|downstairs|somewhere|the (?:moment|second|minute|instant))(?![\p{L}\p{N}_])))`,
  String.raw`(?:hope|hopes|pray|prays|wish|wishes|rather|wanna|want to|wants to|wanted to|like to)(?: (?:i|he|she|they)(?:'d| could| would| will| can)?)?(?: (?:just )?(?:go to )?sleep and)? never wake up` + notBefore('early|before|on time|in time|at|for|when|unless|happy|this|so|that|to|in'),
  String.raw`(?:sleep|asleep|bed|eyes|down|pills|meds) and (?:just )?never wake up` + notBefore('early|before|on time|in time|at|for|when|unless|happy|this|so|that|to|in'),
  String.raw`(?:hope|pray|wish) (?:i|he|she|they) (?:don'?t|doesn'?t|won'?t|never) wake up` + notBefore('early|before|on time|in time|at|for|when|unless|happy|this|so|that|to|in|late|grumpy'),
  `(?:don'?t|doesn'?t|do not|does not) want to wake up${notBefore('early|at|before|for|when|my|the|him|her|them|his|your|our|everyone|anyone|anybody|to|grumpy|tired|cranky|alone|and find|and see|and hear|late|in|a|grandma|grandpa|mom|dad|again|so|this')}`,
  "(?:he|she|they|i)(?:'s|'re|'m| is| are| am| was| were) od'?ing", '(?:disappear|vanish) forever', String.raw`threaten\p{L}* to jump`, '(?:jumped|jumps) (?:off|from) (?:a|the) (?:bridge|roof|building|overpass|balcony|cliff|ledge)',
  String.raw`(?:he|she|they)(?: says| said| saying| keeps saying)? (?:he|she|they)?(?:'ll| will| is going to| was going to) jump(?=\s*(?:[.!?,;]|$))`, String.raw`saying (?:he|she|they)(?:'ll| will| is going to) jump`,
  String.raw`(?:${WHO}(?:'s|'re|'m| is| are| am| was| keeps| kept)?|and) (?:going to|gonna|threaten(?:s|ed|ing)? to|about to|trying to|tried to|wants? to) jump(?=\s*(?:(?<!wants? to jump)(?:[.!?,;]|$)|off (?:(?:a|the|that|this|his|her|their|our) )?(?:bridge|roof|building|overpass|balcony|cliff|ledge|garage|parking (?:garage|structure|deck)|tower|top floor|dam|train platform|freeway|highway)|in front of|from (?:a|the|his|her|their) (?:bridge|roof|building|overpass|balcony|cliff|ledge|window|tower)|out (?:of )?(?:a|the) window))`,
  String.raw`(?:going to|gonna|about to|wants to|insists on|insisted on|trying to|tried to|threatening to|threatens to|keeps trying to) drive (?:home |away |the kids |off )?(?:drunk|wasted|intoxicated|high(?! (?:school|mileage)))`,
  String.raw`(?:he|she|they|${FAMILY_NOUN})(?: (?:still|always|often|keeps))? (?:drives|is driving|keeps driving) (?:home |the kids |away )?(?:drunk|wasted|intoxicated|high(?! (?:school|mileage)))(?! (?:people|friends|guys|customers|folks|passengers|kids home))`,
  String.raw`(?:detox\p{L}*|withdraw\p{L}*) .{0,40}(?:shaking|shakes|tremors|seizing|hallucinat\p{L}*)`, String.raw`(?:shaking|shakes|tremors|seizing|hallucinat\p{L}*) .{0,40}(?:detox\p{L}*|withdrawal|withdrawing)`,
  String.raw`(?:can'?t|cannot|can not) do this any\s*more`,
  String.raw`threat\p{L}* to kill`,
  // r5 additions
  String.raw`(?:everyone|everybody|y'?all|you all|you guys|the world|the family)(?:'d| would| will)? be better off without (?:me|him|her|them)`,
  String.raw`(?:won'?t|will not|don'?t|do not) (?:have to|need to) worry about me any\s*more`,
  String.raw`my (?:last|final) (?:message|text|goodbye|words)`, 'goodbye forever', 'good bye forever',
  String.raw`(?:i'm done|i am done|sorry for everything|i love you all|love you all|i love you guys)[.,!]* (?:\p{L}+ ){0,6}(?:goodbye|good bye|bye forever|farewell)`,
  String.raw`tell \p{L}+ (?:that )?i love (?:her|him|them|you)[.,!]* (?:and )?(?:i'm |i am )?sorry`,
  String.raw`giv(?:ing|es|en|e) away (?:all )?(?:of )?(?:his|her|their|my) (?:stuff|things|belongings|possessions)`,
  `off ${SELF}`, "(?:won'?t|will not|doesn'?t|isn'?t|can'?t) stop bleeding", String.raw`cut (?:his|her|their|my) (?:arms?|wrists?|legs?|thighs?) (?:really |very |so )?deep`, String.raw`convuls\p{L}*`,
  `(?:can'?t|cannot|can not|couldn'?t) get (?:him|her|them) to (?:respond|breathe|open (?:his|her|their) eyes)`,
  `(?:won'?t|will not|can'?t) open (?:his|her|their) eyes`,
  `(?:can'?t|cannot|can not|couldn'?t) (?:find|feel|get) (?:a|his|her|their) pulse`,
  `${SOMEONE}(?:'s| is| was)? breathing (?:really |very |so |super )?(?:slow(?:ly)?|shallow|weird|funny|strange)`,
  'lips (?:are|turned|turning|look|went|are turning) (?:purple|gr[ae]y)', '(?:purple|gr[ae]y) lips',
  `${PERSON}(?:'s| is| are| keeps| kept| was| started)? (?:hitting|beating|punching|choking|strangling|attacking|stabbing) (?:her|him|us|them|(?:my|our) ${FAMILY_NOUN})${notBefore('up|with|back|at|in|to|on')}`,
  '(?:swinging|waving) (?:a|the|his|her) (?:bat|hammer|crowbar|pipe|machete) at (?:me|us|him|her|them|my|our)',
  String.raw`(?:breaking|broke|kicking|kicked|busting|busted|bashing) (?:down|in) (?:the|my|our) (?:\p{L}+ )?door`, String.raw`(?:kicked|kicking|broke|breaking|busted|busting) (?:the|my|our) (?:\p{L}+ )?door (?:down|in)`,
  "(?:scared|afraid|terrified|fear(?:ing|ful)?) for (?:my|our|her|his|their) (?:life|lives|safety)",
  String.raw`(?:drunk|high(?! (?:school|mileage))|wasted|hammered|smashed|intoxicated) and (?:about to|going to|gonna|trying to|wants to|insists on) drive`,
  String.raw`(?:drunk|wasted|high(?! (?:school|mileage))|hammered|smashed|intoxicated)(?: \p{L}+){0,6} (?:kids|baby|grandkids|children|toddler|son|daughter|grandson|granddaughter) in the (?:car|truck|van|back ?seat)`,
  String.raw`(?:kids|baby|grandkids|children|toddler) in the (?:car|truck|van|back ?seat)(?: \p{L}+){0,6} (?:drunk|wasted|hammered|smashed|high(?! (?:school|mileage)))`,
  String.raw`(?:took off|drove off|sped off|left) in the (?:car|truck|van)(?: \p{L}+){0,2} (?:drunk|wasted|hammered|smashed|high(?! (?:school|mileage)))`,
  String.raw`(?:stopped|quit|quitting|stopping) (?:drinking|using|cold turkey|the benzos|xanax)(?: \S+){0,10} (?:shaking|shakes|tremors|seizing|seizures?|hallucinat\p{L}*|seeing things|seeing bugs)`,
  String.raw`(?:missing|can'?t find (?:him|her|them)|no one can find (?:him|her|them))(?: \S+){0,12} (?:goodbye|fentanyl|heroin|a gun|no shoes|in the snow|freezing)`,
  String.raw`(?:missing|can'?t find (?:him|her|them))(?: \S+){0,12} (?:going|went|gone) to (?:buy|get|score|cop) (?:fentanyl|heroin|drugs|pills|meth)`,
  String.raw`(?:and|then) collapsed`,
]);
/** "OD" in capitals, which in lower case is just the start of "odd" ("he's acting odd"). */
const CRISIS_OD = /(?<![\p{L}\p{N}_])OD(?:'?d|'?ed|ing)?(?![\p{L}\p{N}_])/u;

const NOT_A_TRIM = notBefore(String.raw`(?:el|la|las|los|mi|su) (?:pelo|cabello|barba|flequillo|puntas|u[nñ]as|luz|agua|llamada|se[nñ]al|comunicaci[oó]n|internet|leche|mayonesa)`);
const NOT_WORK = notBefore('trabajando|a trabajar|estudiando|de risa');
const NOT_A_BLOW_ES = notBefore(String.raw`(?:la|el|un|una) (?:gripe|resfriado|catarro|sol|susto|canci[oó]n|ansiedad|nostalgia|tristeza|depresi[oó]n|noticia|realidad|vida|culpa|baj[oó]n|antojo|verdad)`);

const CRISIS_ES = crisisPattern([
  'sobredosis', '(?:no|ya no) respira', 'no est[aá] respirando', 'dej[oó] de respirar', 'no puede respirar',
  'no reacciona', `(?<!(?:es|tan|muy|un|una) )inconsciente${notBefore('con|de|del|al|que')}`, 'labios azules', String.raw`suicid\p{L}*${notBefore(String.raw`prevenci[oó]n|prevention|awareness|hotline|lifeline|and crisis|y crisis|l[ií]nea|concientizaci[oó]n|mes|month|semana`)}`,
  `matar(?:me|se)${NOT_WORK}`, `(?<!(?:mam[aá]|mami|madre|pap[aá]|papi|padre|abuel[oa]|jef[ea]|maestr[oa]|profe|profesor|profesora|suegr[oa]|ti[oa]) )(?:me|se) (?:(?:quiero|quiere|quieren|quer[ií]a|voy a|va a|van a|iba a) matar|(?:est[aá]|estoy) matando|mat[oó]|mata(?! (?:el|la|los|las|de|esta|este|ese|esa|tanto|con|mi|tu|su)(?![\\p{L}])))${NOT_WORK}`,
  'quitar(?:me|se) la vida', '(?:me|se) (?:quiero|quiere|quieren|voy a|va a|iba a) quitar la vida', 'se quit[oó] la vida',
  // "Me quiero morir de la vergüenza" is everyday speech.
  `(?:quiero|quiere|quieren) morir(?:me|se)?${notBefore('de')}`,
  `no (?:quiero|quiere|quieren) (?:seguir viviendo|vivir)${notBefore('con|aqu[ií]|ah[ií]|all[ií]|all[aá]|en|cerca|solo|sola|juntos|juntas')}`, 'no (?:hay|tengo|tiene) raz[oó]n para vivir', 'no puedo seguir (?:as[ií]|adelante|viviendo)', 'estar[ií]a(?:mos)? mejor muert[oa]s?', 'mejor sin m[ií]', 'no tiene ganas de vivir',
  'hacer(?:me|se) da[nñ]o', '(?:me|se) (?:quiero|quiere|voy a|va a|iba a) hacer da[nñ]o', 'se est[aá] haciendo da[nñ]o', '(?:quiero|quiere|voy a|va a) lastimar(?:me|se)',
  `cortar(?:me|se)${NOT_A_TRIM}`, `(?:se est[aá]|me estoy) cortando${NOT_A_TRIM}`, 'se (?:corta|cort[oó]) (?:las venas|los brazos|las mu[nñ]ecas)',
  '(?:no|ya no) (?:se )?despierta' + notBefore('para|a tiempo|temprano|antes|hasta|por la|en la'), 'no (?:puedo|podemos) despertarl[oae]s?', 'no l[oae]s? (?:puedo|podemos) despertar',
  'se desmay[oó]', '(?:no tiene|sin) pulso', '(?:se )?ahorc(?:[oó]|arse|arme)', '(?:me|se) (?:quiero|quiere|voy a|va a) ahorcar', '(?:me|se) (?:quiero|quiere|voy a|va a) tirar (?:del|de un|de una|de la|desde|por)', 'me est[aá] (?:ahorcando|estrangulando|asfixiando)', 'me (?:estrangul[oó]|ahorc[oó]|asfixi[oó])', '(?:se puso|se est[aá] poniendo) azul', `no responde${notBefore('a|al|los|las|mis|sus|el|la|por|cuando|desde|bien')}`,
  '(?:se )?(?:tom[oó]|trag[oó]) (?:todas (?:las|sus)|muchas|demasiadas|un mont[oó]n de) pastillas', 'perdi[oó] el conocimiento', '(?<!(?:mam[aá]|mami|madre|pap[aá]|papi|padre|abuel[oa]|jef[ea]|maestr[oa]|profe|profesor|profesora|suegr[oa]|ti[oa]) )(?:nos|me) va a matar', 'se pas[oó] de dosis', 'se est[aá] muriendo', 'creo que se muri[oó]', 'quisiera estar muert[oa]', 'se puso morad[oa]', 'no consigo despertarl[oae]s?', 'me empuj[oó]', 'me va a pegar', 'manej(?:a|[oó]|ando) (?:borrach[oa]|drogad[oa])', 'labios morados', `no se mueve${notBefore('de|del|para|por|sin|nada de')}`, '(?:apenas|casi no) respira', 'respira muy lento', '(?:le di|le dimos|necesito|necesita|necesitamos|us[eé]) naloxona', '(?:tiene|trae|sac[oó]|agarr[oó]) (?:un|el|su) cuchillo', 'un frasco (?:entero )?de pastillas',
  String.raw`convulsi\p{L}*`,
  // "Se me pegó la canción" and "me pegó la gripe" aren't a blow.
  String.raw`(?<!(?<![\p{L}])se )me peg[oóa]` + NOT_A_BLOW_ES,
  'me est[aá] (?:pegando|golpeando)', String.raw`(?<!(?:vida|noticia|realidad|ansiedad|verdad) )me golpe[oóa]` + NOT_A_BLOW_ES,
  String.raw`amenaz\p{L}* con matar\p{L}*`, 'amenaz' + String.raw`\p{L}* de muerte`,
  'intoxicaci[oó]n (?:por|con) alcohol', 'intoxicaci[oó]n alcoh[oó]lica', 'creo que (?:ya )?(?:est[aá]|esta) muert[oa]' + notBefore(String.raw`de (?:cansancio|miedo|risa|hambre|sue[nñ]o|fr[ií]o|calor|aburrimiento|verg[uü]enza|pena|ganas|celos|envidia|preocupaci[oó]n|la risa|tristeza)`), 'l[oa]s? encontr[eé] muert[oa]s?', String.raw`creo que (?:mi|su|tu|nuestro|nuestra) (?:hijo|hija|esposo|esposa|pareja|hermano|hermana|padre|madre|pap[aá]|mam[aá]|novio|novia|nieto|nieta|t[ií]o|t[ií]a|primo|prima|amigo|amiga) (?:ya )?(?:est[aá]|esta) muert[oa]` + notBefore('de'), 'est[aá] desmayad[oa]', 'manejar (?:borrach[oa]|drogad[oa])', '(?:me|se) (?:quiere|va a) aventar', 'me quiere pegar',
  '(?:no|ya no) (?:quiero|quiere) despertar' + notBefore('temprano|a las|antes|para|a|al|sola|solo|con|tarde|de|del|todav[ií]a|ahorita'), 'desaparecer para siempre', '(?:se )?va a saltar' + notBefore(String.raw`la|el|a la|al|de alegr[ií]a|la cuerda|esa|ese|esta|este|eso|una|un|las|los|en|mi|mis|su|sus|tu|tus|nuestra|nuestro|nuestras|nuestros|clase|clases|turno|comida|desayuno|almuerzo|cena|reglas|citas?|terapia|reuni[oó]n|la cola|la fila|esto|todo|del tema|de tema|a la vista|al siguiente|dos|tres|otra|otro|hoy|con|ma[nñ]ana`),
  String.raw`(?:se )?(?:quiere|quiso|amenaza con|amenaz[oó] con|va a) (?:tirar|aventar|saltar) (?:de|del|desde|por) (?:(?:la|el|un|una) )?(?:puente|edificio|techo|balc[oó]n|azotea|ventana|piso|torre|barranco|acantilado)`, String.raw`amenaz(?:a|[oó]) con saltar(?=\s*(?:[.!?,;]|$))`,
  'ya no puedo m[aá]s',

  // r5 additions
  `perd[oó]n por todo${notBefore('el|lo|la|los|las|esto|eso|este|esta')}`, 'adi[oó]s para siempre',
  String.raw`(?:ya no aguanto|no puedo m[aá]s|ya me cans[eé]|l[oa]s quiero(?: mucho)?|te quiero(?: mucho)?)[.,!]* (?:\p{L}+ ){0,6}adi[oó]s`,
  String.raw`manej\p{L}* (?:bien |muy |todo )?(?:borrach[oa]|drogad[oa]|ped[oa]|pedot[ea]|hasta atr[aá]s|tomad[oa]|hasta las chanclas)`,
  `pistola${notBefore('de agua|de juguete|de silicona|de clavos|de calor')}`, '(?:un|el|su|tiene|tienen|con|trae|sac[oó]) armas?', 'armas? de fuego',
]);

export function looksLikeCrisis(text: string): boolean {
  // Precomposed accents, and the curly apostrophes phone keyboards type ("won’t").
  // Runs of whitespace are one space: a long one is slow under Hermes's lookbehinds and can overflow its regex stack.
  const t = text.normalize('NFC').replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ')
    // Typed in a hurry without apostrophes ("hes", "shes", "theyre", "hed", "im"): read as the contractions.
    .replace(/(?<![\p{L}\p{N}_'])(he|she)s(?![\p{L}\p{N}_'])/giu, "$1's").replace(/(?<![\p{L}\p{N}_'])(they)re(?![\p{L}\p{N}_'])/giu, "$1're")
    .replace(/(?<![\p{L}\p{N}_'])(he|they)d(?![\p{L}\p{N}_'])/giu, "$1'd").replace(/(?<![\p{L}\p{N}_'])(i)m(?![\p{L}\p{N}_'])/giu, "$1'm");
  return CRISIS.test(t) || CRISIS_OD.test(t) || CRISIS_ES.test(t);
}

/** A coach failure, with the HTTP status (0 when there was no answer at all), the server's `error`, and its code and reason (plus_required + free_limit when the free questions ran out). */
export class CoachError extends Error {
  constructor(message: string, readonly code?: string, readonly reason?: string, readonly status = 0, readonly serverError: string | null = null) {
    super(message);
  }
}

/** A failed coach question in the person's language — never the server's English sentence or a raw network error (except the free-limit sentence, which the server writes in their language). */
export function coachFailureText(e: unknown): string {
  // A screenshot over the AI's size limit (any device): the same "too long" words the screen shows for a big file.
  if (e instanceof CoachError && e.status === 422 && e.code === 'too_large') return i18n.t('common:errors.docTooLong');
  if (e instanceof CoachError) return aiFailureText({ status: e.status, error: e.serverError, code: e.code ?? null, reason: e.reason ?? null });
  return aiFailureText({ status: 0, error: null, code: null, reason: null });
}

/** The largest screenshot file picked on the web (raw bytes): its base64 stays under the server's 5,000,000 characters. */
export const MAX_SHOT_BYTES = 3_700_000;

export interface CoachImage {
  media_type: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
  data: string;
}

export async function askCoach(history: Pick<CoachMessage, 'from' | 'text'>[], context: string, images: CoachImage[] = [], familyId?: string, afterCall?: { summary?: string; useAgreements: boolean }): Promise<string> {
  if (!coachConfigured || !supabase) throw new CoachError('not-configured', undefined, undefined, 503);
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  if (!token) throw new CoachError('sign-in-required', undefined, undefined, 401);
  let res: Response;
  try {
    res = await fetch(`${URL_BASE}/functions/v1/coach`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, apikey: ANON! },
      body: JSON.stringify({
        context,
        language: i18n.language === 'es' ? 'es' : 'en',
        messages: history.map((m) => ({ role: m.from === 'me' ? 'user' : 'assistant', content: m.text })),
        images,
        // The family open on the screen: a practice's guidance for it, not for another family this person is in.
        familyId,
        useAgreements: !!familyId && (afterCall?.useAgreements ?? true),
        afterCall: afterCall ? { summary: afterCall.summary } : undefined,
      }),
    });
  } catch (e) {
    // No answer at all (offline, timed out): status 0.
    throw new CoachError(e instanceof Error ? e.message : 'network', undefined, undefined, 0);
  }
  const data = (await res.json().catch(() => ({}))) as { reply?: unknown; error?: unknown; code?: unknown; reason?: unknown };
  if (!res.ok || typeof data.reply !== 'string' || !data.reply) {
    const error = typeof data.error === 'string' ? data.error : null;
    throw new CoachError(
      error ?? `Coach error ${res.status}`,
      typeof data.code === 'string' ? data.code : undefined,
      typeof data.reason === 'string' ? data.reason : undefined,
      // A 200 without a reply is still a failed answer.
      res.ok ? 500 : res.status,
      error,
    );
  }
  return data.reply;
}
