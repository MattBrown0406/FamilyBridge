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
const NOT_ROUTINE = notBefore(String.raw`for|in the morning|early|on time|before|until|by|at \d`);
/** "Hit me up", "it hit me hard", "choked me up": not a blow. */
const NOT_A_BLOW = notBefore('up|with|back|hard|like|that|when|how|what');
/** Someone it could be, for a threat ("my husband said he'd kill me"). */
const PERSON = '(?:he|she|they|son|daughter|husband|wife|partner|boyfriend|girlfriend|ex|brother|sister|dad|father|mom|mother)';
const CRISIS = crisisPattern([
  String.raw`overdos\p{L}*`, "od'd", "od'ed", 'oded',
  `(?:not|isn'?t|is not|wasn'?t|aren'?t|stopped|barely) breathing${notBefore('a word|down')}`, "(?:he|she|they) (?:can'?t|cannot|can not) breathe",
  'unresponsive', 'blue lips', 'lips (?:are|turned|turning|look|went) blue',
  String.raw`suicid\p{L}*`, `(?:kill|kills|killed) ${SELF}`, `killing ${SELF}${notBefore('at|to|for|over|trying|working')}`,
  '(?:end|ends|ending|take|takes|taking|took) (?:my|his|her|their) (?:own )?life', 'end it all', 'ending it all',
  'wants? to die', 'wanted to die', 'wanna die', '(?:wish|wishes|wished) (?:i|he|she|they) (?:was|were) dead', 'better off dead',
  'talk(?:s|ed|ing)? about (?:dying|ending it)',
  `(?:don'?t|doesn'?t|didn'?t|do not|does not|did not) want to (?:live|be alive)${notBefore('with|here|there|at|in|near|by|on|alone|together|anywhere|where|close')}`,
  String.raw`self.?harm\p{L}*`,
  String.raw`(?:(?:going|trying|planning|threatening) to|gonna|wants? to|threaten(?:s|ed)? to|might|will|\p{L}+'(?:ll|d)|talk(?:s|ed|ing)? about) (?:hurt|hurting|harm|harming) ${SELF}`,
  `(?:hurting|harming|cutting) ${SELF}`,
  // Not "I won't wake up": a person writing about themselves and an alarm.
  String.raw`(?<!(?<![\p{L}])i )(?:won'?t|will not|wouldn'?t|isn'?t|is not|not|doesn'?t|does not|didn'?t) (?:wake|waking) up` + NOT_ROUTINE,
  `(?:can'?t|cannot|can not|couldn'?t) wake (?:him|her|them)(?: up)?${NOT_ROUTINE}`,
  'seizures?', "dt'?s", 'delirium tremens',
  String.raw`(?<!(?<![\p{L}\p{N}_])(?:it|that|this|reality|then|suddenly) )(?:hit|hits|punched|punches|choked|chokes|strangled|slapped|shoved) me${NOT_A_BLOW}`,
  `hitting me${NOT_A_BLOW}`, 'beating me', 'beat me up',
  `${PERSON}(?:'s|'re| is| are| was| were)? (?:going to|gonna|wants? to|wanted to|tried to|trying to|threatened to|threatens to|said (?:he|she|they)(?:'d|'ll| would| will| was going to| is going to)) (?:kill|hurt) me`,
  `${PERSON}'ll (?:kill|hurt) me`,
  `(?:not|isn'?t|is not|wasn'?t|aren'?t|stopped) responding${notBefore('to|on|at|by|in|for|when|since|well|yet')}`,
  '(?:turned|turning|going|gone) blue', 'no pulse', '(?:he|she|they) (?:fainted|collapsed)',
  String.raw`(?:took|taken|swallowed|downed) (?:all|a bunch|a bottle|a handful) (?:of )?(?:(?:his|her|their|my|the) )?(?:pills|meds|medication|medicine)`,
  `(?:hung|hanged|hanging) ${SELF}`,
  'no reason to live', 'nothing to live for', 'tired of living', `(?:can'?t|cannot|can not) go on${notBefore('a|an|the|to|with|vacation|that|this|any|our|my|his|her|their|about|tv|tour|trips?|dates?')}`,
  "(?:don'?t|doesn'?t|do not|does not) want to be here (?:any\\s*more|any longer)",
  String.raw`threat\p{L}* to kill`, 'guns?',
]);
/** "OD" in capitals, which in lower case is just the start of "odd" ("he's acting odd"). */
const CRISIS_OD = /(?<![\p{L}\p{N}_])OD(?:'?d|'?ed|ing)?(?![\p{L}\p{N}_])/u;

const NOT_A_TRIM = notBefore(String.raw`(?:el|la|las|los|mi|su) (?:pelo|cabello|barba|flequillo|puntas|u[nñ]as|luz|agua|llamada|se[nñ]al|comunicaci[oó]n|internet|leche|mayonesa)`);
const NOT_WORK = notBefore('trabajando|a trabajar|estudiando|de risa');
const CRISIS_ES = crisisPattern([
  'sobredosis', '(?:no|ya no) respira', 'no est[aá] respirando', 'dej[oó] de respirar', 'no puede respirar',
  'no reacciona', 'inconsciente', 'labios azules', String.raw`suicid\p{L}*`,
  `matar(?:me|se)${NOT_WORK}`, `(?:me|se) (?:(?:quiero|quiere|quieren|quer[ií]a|voy a|va a|van a|iba a) matar|(?:est[aá]|estoy) matando|mat[oó]|mata)${NOT_WORK}`,
  'quitar(?:me|se) la vida', '(?:me|se) (?:quiero|quiere|quieren|voy a|va a|iba a) quitar la vida', 'se quit[oó] la vida',
  // "Me quiero morir de la vergüenza" is everyday speech.
  `(?:quiero|quiere|quieren) morir(?:me|se)?${notBefore('de')}`,
  `no (?:quiero|quiere|quieren) (?:seguir viviendo|vivir)${notBefore('con|aqu[ií]|ah[ií]|all[ií]|all[aá]|en|cerca|solo|sola|juntos|juntas')}`, 'no (?:hay|tengo|tiene) raz[oó]n para vivir', 'no puedo seguir (?:as[ií]|adelante|viviendo)', 'no tiene ganas de vivir',
  'hacer(?:me|se) da[nñ]o', '(?:me|se) (?:quiero|quiere|voy a|va a|iba a) hacer da[nñ]o', 'se est[aá] haciendo da[nñ]o', '(?:quiero|quiere|voy a|va a) lastimar(?:me|se)',
  `cortar(?:me|se)${NOT_A_TRIM}`, `(?:se est[aá]|me estoy) cortando${NOT_A_TRIM}`, 'se (?:corta|cort[oó]) (?:las venas|los brazos|las mu[nñ]ecas)',
  '(?:no|ya no) (?:se )?despierta' + notBefore('para|a tiempo|temprano|antes|hasta|por la|en la'), 'no (?:puedo|podemos) despertarl[oae]s?', 'no l[oae]s? (?:puedo|podemos) despertar',
  'se desmay[oó]', '(?:no tiene|sin) pulso', '(?:se )?ahorc(?:[oó]|arse|arme)', '(?:se puso|se est[aá] poniendo) azul', `no responde${notBefore('a|al|los|las|mis|sus|el|la|por|cuando|desde|bien')}`,
  '(?:se )?(?:tom[oó]|trag[oó]) todas (?:las|sus) pastillas', 'un frasco (?:entero )?de pastillas',
  String.raw`convulsi\p{L}*`,
  // "Se me pegó la canción" and "me pegó la gripe" aren't a blow.
  String.raw`(?<!(?<![\p{L}])se )me peg[oóa]` + notBefore('(?:la|el|un|una) (?:gripe|resfriado|catarro|sol|susto|canci[oó]n)'),
  'me est[aá] (?:pegando|golpeando)', 'me golpe[oóa]',
  String.raw`amenaz\p{L}* con matar\p{L}*`, 'amenaz' + String.raw`\p{L}* de muerte`,
  'pistola', '(?:un|el|su|tiene|tienen|con|trae|sac[oó]) armas?', 'armas? de fuego',
]);

export function looksLikeCrisis(text: string): boolean {
  // Precomposed accents, and the curly apostrophes phone keyboards type ("won’t").
  // Runs of whitespace are one space: a long one is slow under Hermes's lookbehinds and can overflow its regex stack.
  const t = text.normalize('NFC').replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ');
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

export async function askCoach(history: CoachMessage[], context: string, images: CoachImage[] = []): Promise<string> {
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
