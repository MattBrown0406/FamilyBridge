// The short note that goes before anything the Coach says about medication-assisted treatment (MAT): the app is not
// a replacement for medical advice from a licensed medical professional. Added by the server, not asked of the AI, so
// it is there every time and reads the same. No imports, so the tests load it as it is.

export const MAT_NOTE: Record<'en' | 'es', string> = {
  en: 'This is not intended to replace medical advice from a licensed medical professional.',
  es: 'Esto no pretende reemplazar el consejo médico de un profesional médico con licencia.',
};

// The abbreviations only in capitals ("MAT", never "mat" or "matter"); the Spanish one is TAM.
const ABBREVIATION = /(?<![A-Za-z0-9])(?:MAT|MOUD|TAM)(?![A-Za-z0-9])/g;
// The treatment by its names, and the medications used for it (brand, generic and what families call them, English
// and Spanish). Naloxone (Narcan) is not one of them: it reverses an overdose, and nothing goes in front of that
// instruction.
const WORDS = new RegExp(
  [
    'medica(?:lly|tion)[-\\s]+assisted',
    '(?:medications?|medicines?|meds)\\s+(?:for|to\\s+treat)\\s+(?:[\\w\']+\\s+){0,3}(?:addiction|opioids?|opiates?|alcohol(?:ism)?|heroin|fentanyl)',
    'opioid\\s+(?:agonist|substitution|replacement|treatment\\s+program)',
    'asistid[oa]\\s+(?:con|por)\\s+(?:medicamentos|medicaci[oó]n|f[aá]rmacos)',
    '(?:medicamentos?|medicaci[oó]n|medicinas?)\\s+para\\s+(?:[\\wáéíóúñ]+\\s+){0,5}(?:adicci[oó]n|opioides|opi[aá]ceos|alcohol(?:ismo)?|hero[ií]na|fentanilo)',
    'terapia\\s+de\\s+sustituci[oó]n',
    'buprenor(?:phine|fina)',
    '\\bbupe\\b',
    '(?:on|his|her|their|my|taking|takes|took|prescribed|the)\\s+subs\\b',
    '(?:monthly|mensual)\\s+(?:shot|injection|inyecci[oó]n)',
    'suboxone',
    'subutex',
    'sublocade',
    'zubsolv',
    'brixadi',
    'bunavail',
    'probuphine',
    'methadone',
    'methadose',
    'metadona',
    'naltrexon[ea]',
    'vivitrol',
    '\\brevia\\b',
    'acamprosat[eo]',
    'campral',
    'disulfiram',
    'antabuse?',
  ].join('|'),
  'i',
);

const ALL_CAPS_WORD = /^[A-ZÁÉÍÓÚÑ]{2,}$/;
// In a message typed all in capitals, "MAT" after one of these is a person or a thing ("MY SON MAT", "YOGA MAT").
const NOT_THE_TREATMENT = /^(?:SON|DAUGHTER|HUSBAND|WIFE|BROTHER|SISTER|DAD|FATHER|UNCLE|COUSIN|NEPHEW|GRANDSON|FRIEND|BOYFRIEND|PARTNER|NAMED|CALLED|YOGA|FLOOR|DOOR|BATH|GYM|EXERCISE|WELCOME|HIJO|ESPOSO|HERMANO|AMIGO|NOVIO|T[IÍ]O|PRIMO)$/;

// "Is MAT safe?" and "IS MAT SAFE?" are the treatment; "MY SON MAT IS DRINKING" is a name typed in capitals.
function hasAbbreviation(t: string): boolean {
  for (const m of t.matchAll(ABBREVIATION)) {
    const before = t.slice(0, m.index).match(/([A-Za-zÁÉÍÓÚÑáéíóúñ]+)[^A-Za-zÁÉÍÓÚÑáéíóúñ]*$/)?.[1];
    const after = t.slice(m.index + m[0].length).match(/^[^A-Za-zÁÉÍÓÚÑáéíóúñ]*([A-Za-zÁÉÍÓÚÑáéíóúñ]+)/)?.[1];
    const shouting = !!before && ALL_CAPS_WORD.test(before) && (!after || ALL_CAPS_WORD.test(after));
    if (!(shouting && NOT_THE_TREATMENT.test(before))) return true;
  }
  return false;
}

/** Whether the text touches on medication-assisted treatment. */
export function aboutMat(text: string): boolean {
  // One kind of hyphen and of space, however it was typed or pasted ("medication‑assisted").
  const t = text.normalize('NFC').replace(/[‐-―−]/g, '-').replace(/ /g, ' ');
  return hasAbbreviation(t) || WORDS.test(t);
}

const lang = (language: unknown): 'en' | 'es' => (language === 'es' ? 'es' : 'en');

/** Whether the text carries the note (either language): an earlier answer that was about MAT. */
export function hasMatNote(text: string): boolean {
  return Object.values(MAT_NOTE).some((note) => text.includes(note));
}

/** The text without the note (either language), so an earlier answer goes back to the AI as the AI wrote it. */
export function withoutMatNote(text: string): string {
  let out = text;
  for (const note of Object.values(MAT_NOTE)) out = out.split(note).join('');
  // The blank lines the note sat between.
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

// A follow-up in a conversation that was just about MAT ("how long should he stay on it?", "what if he wants to come
// off it sooner?") is still about it when the question or the answer talks about the medication, though neither
// names one.
const FOLLOW_UP = new RegExp(
  [
    'medicat', 'medicamento', 'medicina', 'medicaci[oó]n', '\\bmeds\\b', '\\bdos(?:e|es|age|is)\\b', 'prescri', 'recet', 'taper', 'wean',
    '\\b(?:on|off)\\s+it\\b', 'stay(?:s|ing)?\\s+on', 'com(?:e|es|ing)\\s+off', 'stop(?:s|ped|ping)?\\s+taking',
    'dej(?:ar|a|e|ó)\\s+de\\s+tomar', 'side\\s+effects?', 'efectos?\\s+secundarios', 'withdrawal', 'abstinencia', '\\bshots?\\b',
    'injection', 'inyecci[oó]n', '\\bpills?\\b', 'pastillas?',
  ].join('|'),
  'i',
);

// 911 and 988, also written 9-1-1 / 9 1 1 / 9-8-8 (any dash), as the number itself: not inside a longer number, a
// phone number, a price ($1,988) or a range ("ages 9-11").
const SEP = '[-\\s\\u2010-\\u2015\\u2212\\ufe63\\uff0d]';
const EMERGENCY = new RegExp(`(?<![\\d$.,])(?<!\\d${SEP})(?:911|988|9${SEP}1${SEP}1|9${SEP}8${SEP}8)(?!${SEP}?\\d)(?!,\\d)(?![A-Za-z])`);

/**
 * The reply with the note, when the question or the reply touches on MAT, or follows on from a turn that did
 * (`earlier`: the turns just before the question; `carried`: the answer just before it had the note).
 * It goes first, as the owner asked, except in a reply that gives an emergency number (911 or 988) anywhere: there
 * it goes at the end, so it never stands above an emergency instruction, however the reply is worded. The Coach gives
 * those numbers only when someone may be in danger.
 */
export function withMatNote(reply: string, question: string, language?: unknown, earlier: string[] = [], carried = false): string {
  const followsOn = (carried || earlier.some(aboutMat)) && FOLLOW_UP.test(`${question}\n${reply}`);
  if (!aboutMat(question) && !aboutMat(reply) && !followsOn) return reply;
  const note = MAT_NOTE[lang(language)];
  const clean = withoutMatNote(reply);
  if (!clean) return reply;
  return EMERGENCY.test(clean) ? `${clean}\n\n${note}` : `${note}\n\n${clean}`;
}
