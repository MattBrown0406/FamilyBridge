import type { CoachMessage, FamilyStage, Role } from '@/types';

/**
 * The tools a Coach answer points to (7.0, "Tell me what happened"): buttons under the answer that open the right
 * screen. Worked out on the phone from the question and the answer, so it works with the coach function as it is
 * (a plain-text reply). A server that sends structured suggestions (`suggested`: route ids) is followed first.
 *
 * Crisis always comes first: the caller passes the regex check's verdict (looksLikeCrisis in src/lib/coach.ts), and a
 * crisis button is never dropped to make room for anything else.
 */

export type CoachRouteId =
  | 'crisis' | 'rightNow' | 'talkPlan' | 'rehearse' | 'replyCheck' | 'debrief' | 'boundaries' | 'money'
  | 'findProfessional' | 'treatmentPlan' | 'meetings' | 'relapsePlan' | 'trust' | 'letters' | 'naloxone'
  | 'support' | 'familyMeeting' | 'checkIn';

export interface CoachRoute {
  id: CoachRouteId;
  href: string;
}

export const COACH_ROUTE_HREF: Record<CoachRouteId, string> = {
  crisis: '/tools/crisis',
  rightNow: '/tools/right-now',
  talkPlan: '/tools/talk-plan',
  rehearse: '/tools/rehearse',
  replyCheck: '/tools/reply-check',
  debrief: '/tools/talk-debrief',
  boundaries: '/tools/boundaries',
  money: '/tools/finances',
  findProfessional: '/tools/find-professional',
  treatmentPlan: '/tools/treatment-plan',
  meetings: '/tools/meeting-finder',
  relapsePlan: '/tools/relapse-plan',
  trust: '/tools/trust',
  letters: '/tools/letters',
  naloxone: '/tools/naloxone',
  support: '/tools/support',
  familyMeeting: '/tools/family-meeting',
  checkIn: '/tools/check-in',
};

/**
 * Tools for the family's helpers only (the Coach screen and Today hide them from the person in recovery too). Find a
 * professional's questionnaire is about a loved one: it points the person in recovery to their own care instead.
 */
const HELPER_ONLY: ReadonlySet<CoachRouteId> = new Set(['findProfessional', 'rightNow', 'talkPlan', 'rehearse', 'replyCheck', 'debrief', 'treatmentPlan', 'letters', 'support', 'familyMeeting']);

/**
 * What each tool answers, in English and Spanish, matched on text without accents and in lower case. Word starts only
 * (a pattern is anchored to the start of a word), so "rent" doesn't match "parent".
 */
const PATTERNS: [CoachRouteId, RegExp][] = ([
  ['rightNow', [String.raw`right now`, String.raw`happening now`, String.raw`(?:he|she|they)(?:'s| is| are) (?:here|outside|at the door|yelling|screaming)`, String.raw`at (?:the|my|our) door`, String.raw`ahora mismo`, String.raw`esta (?:aqui|afuera|en la puerta|gritando)`]],
  ['talkPlan', [String.raw`talk to (?:him|her|them)`, String.raw`(?:what|how) (?:do|should|can) i (?:say|tell|ask|bring)`, String.raw`bring (?:it|this|that) up`, String.raw`have (?:the|a|that) (?:talk|conversation)`, String.raw`approach (?:him|her|them)`, String.raw`confront`, String.raw`(?:hablar|platicar) con`, String.raw`(?:que|como) (?:le )?(?:digo|decirle|hablo)`, String.raw`la conversacion`]],
  ['rehearse', [String.raw`practi[cs]e`, String.raw`rehears`, String.raw`role ?play`, String.raw`ensaya`, String.raw`practica`]],
  ['replyCheck', [String.raw`(?:texted|messaged|wrote) (?:me|back)`, String.raw`(?:his|her|their|a|the) (?:text|message)`, String.raw`(?:reply|respond|answer) to`, String.raw`me (?:escribio|mando un mensaje)`, String.raw`(?:su|el|un) mensaje`, String.raw`(?:responder|contestar)le`]],
  ['debrief', [String.raw`(?:we|i) (?:talked|had the talk|had the conversation)`, String.raw`(?:the|our) (?:talk|conversation) (?:went|was)`, String.raw`how it went`, String.raw`(?:ya )?hablamos`, String.raw`ya (?:le )?hable`, String.raw`como me fue`]],
  ['boundaries', [String.raw`boundar`, String.raw`limit`, String.raw`ultimatum`, String.raw`consequence`, String.raw`(?:kick|throw) (?:him|her|them) out`, String.raw`move out`, String.raw`house rules`, String.raw`enabl`, String.raw`(?:los |un |poner )?limites?`, String.raw`consecuencia`, String.raw`(?:sacarl|echarl)[oae]s?`, String.raw`reglas de la casa`]],
  ['money', [String.raw`money`, String.raw`cash(?![a-z])`, String.raw`rent(?![a-z])`, String.raw`loans?(?![a-z])`, String.raw`lend(?![a-z])`, String.raw`bail(?![a-z])`, String.raw`bills?(?![a-z])`, String.raw`venmo`, String.raw`(?:pay|paid|paying) (?:for|his|her|their|off)`, String.raw`dinero`, String.raw`plata`, String.raw`renta`, String.raw`prest`, String.raw`fianza`, String.raw`(?:pagar|pague|pagarle)`, String.raw`deuda`]],
  ['findProfessional', [String.raw`interventionist`, String.raw`intervention`, String.raw`therapist`, String.raw`counsel`, String.raw`professional`, String.raw`rehab`, String.raw`detox`, String.raw`treatment (?:center|program|options)`, String.raw`insurance`, String.raw`intervencion`, String.raw`intervencionista`, String.raw`terapeut`, String.raw`consejer`, String.raw`profesional`, String.raw`rehabilitacion`, String.raw`desintoxicacion`, String.raw`centro de tratamiento`, String.raw`seguro medico`]],
  ['treatmentPlan', [String.raw`(?:said|says) yes`, String.raw`agreed to (?:go|get help|treatment)`, String.raw`asked (?:me |us )?for help`, String.raw`wants (?:to get )?help`, String.raw`ready (?:for|to get) help`, String.raw`dijo que si`, String.raw`acepto (?:ir|ayuda|el tratamiento)`, String.raw`(?:pidio|quiere) ayuda`]],
  ['meetings', [String.raw`al-?anon`, String.raw`nar-?anon`, String.raw`support group`, String.raw`(?:a|an|any) meetings?`, String.raw`smart recovery`, String.raw`grupo de apoyo`, String.raw`reuniones? de (?:apoyo|al-?anon|nar-?anon)`]],
  ['relapsePlan', [String.raw`relaps`, String.raw`(?:using|drinking) again`, String.raw`slipp?ed`, String.raw`recaid`, String.raw`volvio a (?:usar|tomar|beber|consumir)`]],
  ['trust', [String.raw`trust`, String.raw`earn (?:it )?back`, String.raw`privilege`, String.raw`car keys`, String.raw`curfew`, String.raw`confianza`, String.raw`privilegio`, String.raw`las llaves`]],
  ['letters', [String.raw`letter`, String.raw`write (?:to )?(?:him|her|them)`, String.raw`carta`, String.raw`escribirle`]],
  ['naloxone', [String.raw`naloxone`, String.raw`narcan`, String.raw`fentanyl`, String.raw`overdose risk`, String.raw`naloxona`, String.raw`fentanilo`]],
  ['support', [String.raw`(?:i'm|i am|i feel) (?:so )?(?:exhausted|overwhelmed|burned out|burnt out|drained|alone)`, String.raw`can't sleep`, String.raw`for myself`, String.raw`self-?care`, String.raw`(?:estoy|me siento) (?:muy )?(?:agotada|agotado|abrumada|abrumado|sola|solo|cansada|cansado)`, String.raw`no (?:puedo )?dormir`, String.raw`cuidarme`]],
  ['familyMeeting', [String.raw`family meeting`, String.raw`same page`, String.raw`(?:my )?(?:husband|wife|ex|partner) (?:and i )?(?:disagree|don't agree)`, String.raw`(?:siblings|brothers|sisters) (?:disagree|don't agree)`, String.raw`reunion familiar`, String.raw`ponernos de acuerdo`, String.raw`(?:no )?estamos de acuerdo`]],
  ['checkIn', [String.raw`craving`, String.raw`urges?(?![a-z])`, String.raw`stressed`, String.raw`antojo`, String.raw`ganas de (?:usar|tomar|beber|consumir)`, String.raw`estresad`]],
] as [CoachRouteId, string[]][]).map(([id, parts]) => [id, new RegExp(String.raw`(?<![a-z0-9])(?:${parts.join('|')})`, 'i')]);

/** Lower case, no accents, curly apostrophes made straight: the patterns above are written that way. */
export const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[‘’ʼ]/g, "'").toLowerCase();

/** The one tool for the stage when nothing in the words points anywhere. */
export function fallbackRoute(role: Role, stage: FamilyStage | undefined): CoachRouteId {
  if (role === 'recovery') return 'checkIn';
  if (stage === 'recovery') return 'relapsePlan';
  if (stage === 'treatment') return 'letters';
  return 'talkPlan';
}

export interface CoachRouteInput {
  question: string;
  answer: string;
  role: Role;
  stage?: FamilyStage;
  /** The regex check said this looks like an emergency. */
  crisis: boolean;
  /** Route ids from the server, when it sends them (followed first, unknown ones ignored). */
  suggested?: readonly string[];
  /** How many buttons (crisis included). Default 3. */
  max?: number;
}

/**
 * The buttons under a Coach answer, best first: crisis (when the words look like one), the server's suggestions, then
 * tools the question points to (counted double), then ones the answer points to, else one tool for the stage. Tools
 * for helpers only are left out for the person in recovery.
 */
export function coachRoutes(input: CoachRouteInput): CoachRoute[] {
  const max = input.max ?? 3;
  const allowed = (id: CoachRouteId) => !(input.role === 'recovery' && HELPER_ONLY.has(id));
  const q = plain(input.question);
  const a = plain(input.answer);
  const score = new Map<CoachRouteId, number>();
  PATTERNS.forEach(([id, re]) => {
    const s = (re.test(q) ? 2 : 0) + (re.test(a) ? 1 : 0);
    if (s && allowed(id)) score.set(id, s);
  });
  const order = PATTERNS.map(([id]) => id);
  const picked: CoachRouteId[] = [];
  const add = (id: CoachRouteId) => {
    if (!picked.includes(id) && allowed(id)) picked.push(id);
  };
  if (input.crisis) add('crisis');
  for (const id of input.suggested ?? []) if (id in COACH_ROUTE_HREF) add(id as CoachRouteId);
  [...score.entries()].sort((x, y) => y[1] - x[1] || order.indexOf(x[0]) - order.indexOf(y[0])).forEach(([id]) => add(id));
  if (!picked.length) add(fallbackRoute(input.role, input.stage));
  return picked.slice(0, Math.max(1, max)).map((id) => ({ id, href: COACH_ROUTE_HREF[id] }));
}

/**
 * Marks the person's latest Coach question with these words as one the AI crisis check called an emergency (its text
 * may start with a note about screenshots). Today's safety step and the buttons under the answer read the mark, as they
 * read the word check's verdict from the text.
 */
export function flagCrisis(coach: readonly CoachMessage[], body: string): CoachMessage[] {
  for (let i = coach.length - 1; i >= 0; i--) {
    const m = coach[i];
    if (m.from === 'me' && (m.text === body || m.text.endsWith(`\n${body}`))) {
      if (m.crisis) return [...coach];
      const out = [...coach];
      out[i] = { ...m, crisis: true };
      return out;
    }
  }
  return [...coach];
}
