import { addDays, dayKey, daysBetween, parseDay } from '@/lib/dates';
import { savedStartDay } from '@/lib/recoveryDays';
import type {
  BoundaryCategory, ConversationLog, FamilyStage, FamilyState, Member, NaloxoneKit, OutreachMessage, RiskDate, ScriptKind, Situation,
} from '@/types';

/** The family-safety parts of a family with nothing in them yet. */
export const emptySafety = (): Pick<FamilyState, 'moments' | 'outreach' | 'observations' | 'naloxoneKits' | 'training' | 'outreachRotation' | 'radarShared' | 'riskDates'> => ({
  moments: [],
  outreach: [],
  observations: [],
  naloxoneKits: [],
  training: [],
  outreachRotation: {},
  radarShared: false,
  riskDates: [],
});

const DAY = 864e5;
const since = (now: Date, days: number) => now.getTime() - days * DAY;
const lovedOne = (s: FamilyState): Member | undefined => s.members.find((m) => m.role === 'recovery' && !m.left);
const isHelper = (m: Member | undefined) => !!m && m.role !== 'recovery' && m.role !== 'professional' && !m.left && m.status !== 'pending';

/* ---------- 1) What's happening right now ---------- */

export type SituationLink = 'crisis' | 'naloxone' | 'ask' | 'finances' | 'treatment' | 'relapse' | 'radar' | 'care' | 'rehearse';
export interface SituationDef {
  key: Situation;
  /** Someone may be in danger: safety comes before anything else on the card. */
  danger: boolean;
  /** Family Agreement boundaries worth showing (by category). */
  categories: BoundaryCategory[];
  /** The family's own words (Together scripts) worth showing. */
  scriptKinds: ScriptKind[];
  links: SituationLink[];
}

export const SITUATION_DEFS: Record<Situation, SituationDef> = {
  unresponsive: { key: 'unresponsive', danger: true, categories: [], scriptKinds: [], links: ['crisis', 'naloxone'] },
  suicide: { key: 'suicide', danger: true, categories: [], scriptKinds: [], links: ['crisis', 'care'] },
  angry: { key: 'angry', danger: true, categories: ['safety', 'communication'], scriptKinds: [], links: ['crisis'] },
  intoxicated: { key: 'intoxicated', danger: false, categories: ['substances', 'home', 'safety'], scriptKinds: ['use'], links: ['naloxone'] },
  money: { key: 'money', danger: false, categories: ['money'], scriptKinds: ['money', 'bills', 'legal'], links: ['ask', 'finances'] },
  found: { key: 'found', danger: false, categories: ['substances', 'home'], scriptKinds: ['use'], links: ['naloxone'] },
  missing: { key: 'missing', danger: false, categories: ['safety'], scriptKinds: [], links: ['care', 'crisis'] },
  lying: { key: 'lying', danger: false, categories: ['communication', 'money'], scriptKinds: [], links: ['rehearse'] },
  usingAgain: { key: 'usingAgain', danger: false, categories: ['substances', 'treatment'], scriptKinds: ['use'], links: ['relapse', 'naloxone', 'radar'] },
  refusesHelp: { key: 'refusesHelp', danger: false, categories: ['treatment', 'communication'], scriptKinds: ['help'], links: ['treatment', 'rehearse'] },
  wantsHelp: { key: 'wantsHelp', danger: false, categories: ['treatment'], scriptKinds: ['help'], links: ['treatment'] },
  leavingTreatment: { key: 'leavingTreatment', danger: false, categories: ['treatment', 'home'], scriptKinds: ['housing', 'ride'], links: ['care', 'treatment'] },
};

const ORDER: Record<FamilyStage, Situation[]> = {
  active: ['intoxicated', 'money', 'found', 'refusesHelp', 'wantsHelp', 'lying', 'missing', 'leavingTreatment', 'usingAgain'],
  treatment: ['leavingTreatment', 'money', 'lying', 'wantsHelp', 'missing', 'intoxicated', 'found', 'usingAgain', 'refusesHelp'],
  recovery: ['usingAgain', 'money', 'lying', 'intoxicated', 'found', 'missing', 'wantsHelp', 'leavingTreatment', 'refusesHelp'],
};
/** Danger first (always), then what's most likely where the family is. */
export const situationsFor = (stage: FamilyStage): Situation[] => ['unresponsive', 'suicide', 'angry', ...ORDER[stage]];

export const boundariesFor = (s: FamilyState, situation: Situation) =>
  s.boundaries.filter((b) => SITUATION_DEFS[situation].categories.includes(b.category));
export const scriptsFor = (s: FamilyState, situation: Situation) =>
  s.scripts.filter((x) => SITUATION_DEFS[situation].scriptKinds.includes(x.kind));

export const recentMoments = (s: FamilyState, days: number, now = new Date()) =>
  s.moments.filter((m) => new Date(m.createdAt).getTime() > since(now, days)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/* ---------- 2) One voice outside the app ---------- */

/** Weekday (0 = Sunday) → the helper who reaches out that day (removed or not-helper members drop out). */
export function onDuty(s: FamilyState, date = new Date()): Member | undefined {
  const id = s.outreachRotation[String(date.getDay())];
  const m = id ? s.members.find((x) => x.id === id) : undefined;
  return isHelper(m) ? m : undefined;
}
export const myDays = (s: FamilyState, memberId: string): number[] =>
  Object.entries(s.outreachRotation).filter(([, id]) => id === memberId).map(([d]) => Number(d)).filter((d) => d >= 0 && d <= 6).sort();

export interface Contact {
  id: string;
  memberId: string;
  at: string;
  channel: OutreachMessage['channel'] | ConversationLog['channel'];
  /** What was sent (outreach) or what happened (a logged conversation). */
  text: string;
  kind: 'outreach' | 'conversation';
}
/** Everyone's contact with the loved one in the last `hours`, newest first. */
export function contactsSince(s: FamilyState, hours: number, now = new Date()): Contact[] {
  const from = now.getTime() - hours * 3600e3;
  const sent: Contact[] = s.outreach.map((o) => ({ id: o.id, memberId: o.memberId, at: o.sentAt, channel: o.channel, text: o.body, kind: 'outreach' as const }));
  // Logged conversations only have a day: count them at noon that day.
  const talked: Contact[] = s.conversations.map((c) => ({ id: c.id, memberId: c.memberId, at: new Date(parseDay(c.day).getTime() + 12 * 3600e3).toISOString(), channel: c.channel, text: c.summary, kind: 'conversation' as const }));
  return [...sent, ...talked].filter((c) => new Date(c.at).getTime() > from && new Date(c.at).getTime() <= now.getTime() + 60e3).sort((a, b) => b.at.localeCompare(a.at));
}
/** Several people reaching out in one day reads as pressure, not love: suggest giving them some space. */
export function contactLoad(s: FamilyState, now = new Date()) {
  const day = contactsSince(s, 24, now).filter((c) => c.kind === 'outreach');
  const people = new Set(day.map((c) => c.memberId));
  return { last: contactsSince(s, 24 * 14, now)[0], today: day.length, people: people.size, busy: day.length >= 3 && people.size >= 2 };
}

export type TextTip = 'long' | 'alwaysNever' | 'why' | 'shouting' | 'past' | 'should' | 'ultimatum';
const TIP_PATTERNS: [TextTip, RegExp][] = [
  ['alwaysNever', /\b(always|never|every single time|siempre|nunca|cada vez)\b/i],
  ['why', /\b(why (did|do|would|can'?t|won'?t) you|por qu[eé] (no )?(me |lo |la )?(hiciste|haces|puedes))/i],
  ['past', /\b(last time|again\b|like (you )?(always|before)|la última vez|otra vez|de nuevo)/i],
  ['should', /\b(you (should|need to|have to|better)|deber[ií]as|tienes que|necesitas)\b/i],
  ['ultimatum', /\b(or else|if you don'?t .{0,40}(i'?ll|i will|we'?ll)|last chance|si no .{0,40}(voy a|vamos a)|[uú]ltima oportunidad)/i],
];
/** Quick, private checks on a draft text (no AI): what might make it land as a lecture or a fight. */
export function textTips(text: string): TextTip[] {
  const t = text.trim();
  if (!t) return [];
  const tips: TextTip[] = [];
  if (t.length > 320) tips.push('long');
  for (const [key, re] of TIP_PATTERNS) if (re.test(t)) tips.push(key);
  const caps = (t.match(/\b[A-ZÁÉÍÓÚÑ]{3,}\b/g) ?? []).filter((w) => !['SOS', 'AA', 'NA', 'IOP', 'SAMHSA', 'OK'].includes(w));
  if (caps.length >= 2 || /!{2,}/.test(t)) tips.push('shouting');
  return tips;
}

/* ---------- 3) Early-warning radar ---------- */

export type RadarLevel = 'calm' | 'watch' | 'huddle';
export interface RadarSign {
  sign: string;
  count: number;
  last: string;
  observers: string[];
  selfReported: boolean;
}
export type RadarReason =
  | { key: 'signs'; count: number }
  | { key: 'craving'; recent: number; prior?: number }
  | { key: 'missedAppointments'; count: number }
  | { key: 'selfReport'; count: number };
export interface Radar {
  level: RadarLevel;
  signs: RadarSign[];
  reasons: RadarReason[];
}
export const RADAR_DAYS = 7;
/** Distinct warning signs in a week that call for a family huddle (the notify function uses the same number). */
export const HUDDLE_SIGNS = 3;

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);

/**
 * Relapse rarely starts with using: it starts with drift (skipped meetings, old friends, isolating). Each family
 * member sees one piece; the radar puts them together. Signs, a rising "obsessive thinking" score and missed
 * appointments each count; three or more in a week means it's time for a calm family huddle.
 */
export function radar(s: FamilyState, now = new Date()): Radar {
  const from = since(now, RADAR_DAYS);
  const groups = new Map<string, RadarSign>();
  for (const o of s.observations) {
    const at = new Date(o.createdAt).getTime();
    if (at <= from || at > now.getTime() + 60e3) continue;
    const key = o.sign.trim().toLowerCase();
    const g = groups.get(key) ?? { sign: o.sign.trim(), count: 0, last: o.createdAt, observers: [], selfReported: false };
    g.count += 1;
    if (o.createdAt > g.last) g.last = o.createdAt;
    if (!g.observers.includes(o.memberId)) g.observers.push(o.memberId);
    if (o.selfReport) g.selfReported = true;
    groups.set(key, g);
  }
  const signs = [...groups.values()].sort((a, b) => b.count - a.count || b.last.localeCompare(a.last));
  const reasons: RadarReason[] = [];
  if (signs.length) reasons.push({ key: 'signs', count: signs.length });

  const loved = lovedOne(s);
  let score = signs.length;
  if (loved) {
    const today = dayKey(now);
    const weekAgo = dayKey(addDays(now, -RADAR_DAYS));
    const twoWeeks = dayKey(addDays(now, -2 * RADAR_DAYS));
    const mine = s.checkIns.filter((c) => c.memberId === loved.id && c.craving != null);
    const recent = avg(mine.filter((c) => c.day > weekAgo && c.day <= today).map((c) => c.craving!));
    const prior = avg(mine.filter((c) => c.day > twoWeeks && c.day <= weekAgo).map((c) => c.craving!));
    if (recent !== undefined && recent >= 6 && (prior === undefined || recent - prior >= 2)) {
      reasons.push({ key: 'craving', recent: Math.round(recent * 10) / 10, prior: prior === undefined ? undefined : Math.round(prior * 10) / 10 });
      score += 1;
    }
    const missed = s.appointments.filter((a) => a.memberId === loved.id && a.status === 'missed' && new Date(a.at).getTime() > from).length;
    if (missed) {
      reasons.push({ key: 'missedAppointments', count: missed });
      score += Math.min(missed, 2);
    }
  }
  const self = s.observations.filter((o) => o.selfReport && new Date(o.createdAt).getTime() > from).length;
  if (self) reasons.push({ key: 'selfReport', count: self });
  return { level: score >= HUDDLE_SIGNS ? 'huddle' : score >= 1 ? 'watch' : 'calm', signs, reasons };
}

/* ---------- High-risk times ---------- */

export type HolidayKey = 'newYearsEve' | 'stPatricks' | 'july4' | 'thanksgiving' | 'christmas';
/** Days that are hard for many people in early recovery (U.S.). */
export function holidays(year: number): { key: HolidayKey; day: string }[] {
  const nov1 = new Date(year, 10, 1);
  const firstThu = 1 + ((4 - nov1.getDay() + 7) % 7);
  return [
    { key: 'stPatricks', day: dayKey(new Date(year, 2, 17)) },
    { key: 'july4', day: dayKey(new Date(year, 6, 4)) },
    { key: 'thanksgiving', day: dayKey(new Date(year, 10, firstThu + 21)) },
    { key: 'christmas', day: dayKey(new Date(year, 11, 25)) },
    { key: 'newYearsEve', day: dayKey(new Date(year, 11, 31)) },
  ];
}

/** After a stretch without using (treatment, detox, jail, hospital), tolerance drops: the first weeks home carry the highest overdose risk. */
export const TOLERANCE_DAYS = 30;
export const EARLY_RECOVERY_DAYS = 90;

export type RiskWindow =
  | { kind: 'cameHome'; from: NonNullable<FamilyState['cameHome']>['from']; day: string; daysIn: number; active: true }
  | { kind: 'relapse'; day: string; active: true }
  | { kind: 'early'; daysIn: number; active: true }
  | { kind: 'holiday'; key: HolidayKey; day: string; daysAway: number; active: false }
  | { kind: 'custom'; id: string; label: string; day: string; daysAway: number; active: false };

/** The loved one is in a window where an overdose is more likely (just home, or using again after a stretch). */
export function lowerTolerance(s: FamilyState, now = new Date()): { since: string; reason: 'cameHome' | 'relapse' } | null {
  const today = parseDay(dayKey(now));
  if (s.cameHome) {
    const d = daysBetween(parseDay(s.cameHome.day), today);
    if (d >= 0 && d <= TOLERANCE_DAYS) return { since: s.cameHome.day, reason: 'cameHome' };
  }
  const relapse = s.moments.filter((m) => m.situation === 'usingAgain' && new Date(m.createdAt).getTime() > since(now, 14)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return relapse ? { since: dayKey(new Date(relapse.createdAt)), reason: 'relapse' } : null;
}

/** The most hard dates a family can save (the database's limit). */
export const MAX_RISK_DATES = 30;
/** A one-time date that has passed: it no longer shows anywhere and is dropped when the dates are next saved. */
export const riskDatePassed = (r: RiskDate, today = dayKey()) => !r.yearly && r.day < today;
/** A yearly date's day in a given year: Feb 29 falls on Feb 28 in a year without one (never rolling into March). */
function yearlyDay(md: string, year: number): string {
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return md === '02-29' && !leap ? `${year}-02-28` : `${year}-${md}`;
}
/**
 * The day a hard date next falls on (today or later for a yearly one; its own day for a one-time one). The list of
 * dates and the risk windows both use it, so they always agree on when a yearly date comes round.
 */
export function nextRiskDay(r: RiskDate, today = dayKey()): string {
  if (!r.yearly) return r.day;
  const y = Number(today.slice(0, 4));
  const md = r.day.slice(5);
  const thisYear = yearlyDay(md, y);
  return thisYear >= today ? thisYear : yearlyDay(md, y + 1);
}
/** The saved dates in the order they next come round, for the list where each can be removed. */
export const riskDateList = (dates: RiskDate[], today = dayKey()) => [...dates].sort((a, b) => nextRiskDay(a, today).localeCompare(nextRiskDay(b, today)));

/** What's risky now and in the next `horizon` days, the active windows first. */
export function riskWindows(s: FamilyState, now = new Date(), horizon = 14): RiskWindow[] {
  const today = parseDay(dayKey(now));
  const out: RiskWindow[] = [];
  const low = lowerTolerance(s, now);
  if (low?.reason === 'cameHome' && s.cameHome) out.push({ kind: 'cameHome', from: s.cameHome.from, day: s.cameHome.day, daysIn: daysBetween(parseDay(s.cameHome.day), today), active: true });
  if (low?.reason === 'relapse') out.push({ kind: 'relapse', day: low.since, active: true });
  if (s.stage === 'recovery') {
    // Only from a start day the family saved: an unsaved start day is just the day the app loaded.
    const start = savedStartDay(s);
    const daysIn = start ? daysBetween(parseDay(start), today) : -1;
    if (daysIn >= 0 && daysIn < EARLY_RECOVERY_DAYS) out.push({ kind: 'early', daysIn, active: true });
  }
  const upcoming: RiskWindow[] = [];
  for (const year of [today.getFullYear(), today.getFullYear() + 1]) {
    for (const h of holidays(year)) {
      const away = daysBetween(today, parseDay(h.day));
      if (away >= 0 && away <= horizon) upcoming.push({ kind: 'holiday', key: h.key, day: h.day, daysAway: away, active: false });
    }
  }
  for (const r of s.riskDates) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.day)) continue;
    const day = nextRiskDay(r, dayKey(today));
    const away = daysBetween(today, parseDay(day));
    if (away >= 0 && away <= horizon) upcoming.push({ kind: 'custom', id: r.id, label: r.label, day, daysAway: away, active: false });
  }
  return [...out, ...upcoming.sort((a, b) => (a as { daysAway: number }).daysAway - (b as { daysAway: number }).daysAway)];
}

/* ---------- 4) Overdose readiness ---------- */

export type KitStatus = 'ok' | 'expiring' | 'expired' | 'noDate';
/** Replace naloxone in the two months before it expires. */
export const EXPIRING_DAYS = 60;
export function kitStatus(kit: NaloxoneKit, now = new Date()): KitStatus {
  if (!kit.expiresOn || !/^\d{4}-\d{2}-\d{2}$/.test(kit.expiresOn)) return 'noDate';
  const left = daysBetween(parseDay(dayKey(now)), parseDay(kit.expiresOn));
  return left < 0 ? 'expired' : left <= EXPIRING_DAYS ? 'expiring' : 'ok';
}

export function naloxoneReadiness(s: FamilyState, now = new Date()) {
  const statuses = s.naloxoneKits.map((k) => ({ kit: k, status: kitStatus(k, now) }));
  const people = s.members.filter((m) => !m.left && m.status !== 'pending' && m.role !== 'professional');
  const trained = new Set(s.training.filter((x) => x.kind === 'naloxone').map((x) => x.memberId));
  return {
    kits: s.naloxoneKits.length,
    usable: statuses.filter((x) => x.status !== 'expired').length,
    attention: statuses.filter((x) => x.status === 'expired' || x.status === 'expiring').map((x) => x.kit),
    trained: people.filter((m) => trained.has(m.id)),
    people,
  };
}

/** Kits whose expiry this person is reminded about: theirs, or ones they added without a holder. */
export const kitsToRemind = (s: FamilyState, memberId: string) =>
  s.naloxoneKits.filter((k) => k.expiresOn && (k.holderId === memberId || (!k.holderId && k.createdBy === memberId)));
