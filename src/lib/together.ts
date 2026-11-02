import { addDays, dayKey, daysBetween } from '@/lib/dates';
import { daysInRecovery } from '@/lib/recoveryDays';
import type { AlignmentResponse, AlignmentRound, Ask, FamilyStage, FamilyState, Member, Pact, PactBody, TreatmentPlan, TrustStep } from '@/types';

/* ---------- Alignment Check ---------- */

/**
 * Questions are answered 1–5. "approach" questions measure whether the family agrees on what to do (they make up the
 * alignment score); "feeling" questions show how everyone is doing (family averages, never who).
 * Wording lives in the `together` namespace under check.q.<key>.{text,1..5}.
 */
export interface AlignmentQuestion {
  key: string;
  kind: 'approach' | 'feeling';
}
const ACTIVE_QUESTIONS: AlignmentQuestion[] = [
  { key: 'serious', kind: 'approach' },
  { key: 'money', kind: 'approach' },
  { key: 'home', kind: 'approach' },
  { key: 'rescue', kind: 'approach' },
  { key: 'askNow', kind: 'approach' },
  { key: 'talk', kind: 'approach' },
  { key: 'secrets', kind: 'feeling' },
  { key: 'ready', kind: 'feeling' },
  { key: 'hope', kind: 'feeling' },
  { key: 'holding', kind: 'feeling' },
  { key: 'united', kind: 'feeling' },
];
const RECOVERY_QUESTIONS: AlignmentQuestion[] = [
  { key: 'trust', kind: 'approach' },
  { key: 'money', kind: 'approach' },
  { key: 'monitor', kind: 'approach' },
  { key: 'slip', kind: 'approach' },
  { key: 'past', kind: 'approach' },
  { key: 'talkRecovery', kind: 'approach' },
  { key: 'secrets', kind: 'feeling' },
  { key: 'hope', kind: 'feeling' },
  { key: 'holding', kind: 'feeling' },
  { key: 'united', kind: 'feeling' },
];
export const alignmentQuestions = (stage: FamilyStage): AlignmentQuestion[] => (stage === 'recovery' ? RECOVERY_QUESTIONS : ACTIVE_QUESTIONS);

/** The Alignment Check is monthly: one set of answers per person per calendar month. */
export const currentRound = (now = new Date()) => dayKey(now).slice(0, 7);

/** People who take the check: active family helpers with their own account (or everyone who isn't the loved one, in the demo). */
export const checkTakers = (s: FamilyState, demo = false) =>
  s.members.filter((m) => m.role !== 'recovery' && m.role !== 'professional' && m.status !== 'pending' && !m.left && (demo || !!m.userId));

/** Demo: build the same combined map the server returns (counts only, and nothing until three people answered). */
export function mapFromResponses(responses: AlignmentResponse[], members: Member[]): AlignmentRound[] {
  const live = new Set(members.filter((m) => !m.left && m.status !== 'pending').map((m) => m.id));
  const byRound = new Map<string, AlignmentResponse[]>();
  for (const r of responses) if (live.has(r.memberId)) byRound.set(r.round, [...(byRound.get(r.round) ?? []), r]);
  return [...byRound.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, 12)
    .map(([round, rs]) => {
      const counts: Record<string, number[]> = {};
      if (rs.length >= 3) {
        for (const r of rs) {
          for (const [k, v] of Object.entries(r.answers)) {
            if (!(v >= 1 && v <= 5)) continue;
            counts[k] = counts[k] ?? [0, 0, 0, 0, 0];
            counts[k][v - 1]++;
          }
        }
      }
      return { round, respondents: rs.length, counts, needs: rs.length >= 3 ? rs.filter((r) => r.shareNeed && r.need).map((r) => r.need) : [] };
    });
}

/** The combined map: from the server when synced, computed from everyone's answers in the demo. */
export const familyMap = (s: FamilyState, demo: boolean): AlignmentRound[] => (demo ? mapFromResponses(s.alignment, s.members) : s.alignmentMap ?? []);

export type TopicStatus = 'aligned' | 'split' | 'apart';
export interface TopicResult {
  key: string;
  kind: AlignmentQuestion['kind'];
  n: number;
  /** Lowest and highest answer given. */
  min: number;
  max: number;
  avg: number;
  status: TopicStatus;
  counts: number[];
}
export interface AlignmentResult {
  round: string;
  respondents: number;
  /** 0–100: how closely the family agrees on what to do (approach questions). Null until three people answered. */
  score: number | null;
  topics: TopicResult[];
  needs: string[];
}

export function analyzeRound(r: AlignmentRound | undefined, stage: FamilyStage): AlignmentResult | null {
  if (!r) return null;
  const topics: TopicResult[] = [];
  for (const q of alignmentQuestions(stage)) {
    const c = r.counts[q.key];
    const n = c ? c.reduce((a, b) => a + b, 0) : 0;
    if (!c || n < 3) continue;
    const given = c.map((x, i) => (x > 0 ? i + 1 : 0)).filter(Boolean);
    const min = Math.min(...given);
    const max = Math.max(...given);
    const spread = max - min;
    topics.push({ key: q.key, kind: q.kind, n, min, max, avg: c.reduce((a, x, i) => a + x * (i + 1), 0) / n, counts: c, status: spread <= 1 ? 'aligned' : spread === 2 ? 'split' : 'apart' });
  }
  const approach = topics.filter((t) => t.kind === 'approach');
  const score = approach.length ? Math.round((approach.reduce((a, t) => a + (1 - (t.max - t.min) / 4), 0) / approach.length) * 100) : null;
  return { round: r.round, respondents: r.respondents, score, topics, needs: r.needs };
}

/** The one thing to talk about at the next family meeting: where the family is furthest apart. */
export function splitTopic(result: AlignmentResult | null): TopicResult | null {
  const open = (result?.topics ?? []).filter((t) => t.kind === 'approach' && t.status !== 'aligned');
  return open.sort((a, b) => b.max - b.min - (a.max - a.min))[0] ?? null;
}

export const myResponse = (s: FamilyState, memberId: string, round = currentRound()) => s.alignment.find((r) => r.memberId === memberId && r.round === round);

/* ---------- Family Pact ---------- */

export const currentPact = (s: FamilyState): Pact | undefined => s.pacts[0];
export const hasSignedLatest = (s: FamilyState, memberId: string) => {
  const p = currentPact(s);
  return !!p && s.signatures.some((x) => x.memberId === memberId && x.version === p.version);
};
/** People who sign: everyone active with an account (including the loved one), or everyone in the demo. */
export const signers = (s: FamilyState, demo = false) =>
  s.members.filter((m) => m.role !== 'professional' && m.status !== 'pending' && !m.left && (demo || !!m.userId));

/* ---------- One voice (asks) ---------- */

export function asksSince(s: FamilyState, days: number, now = new Date()): Ask[] {
  const since = addDays(now, -days).toISOString();
  return s.asks.filter((a) => a.kind !== 'help' && a.createdAt >= since);
}
/** Asks answered the way the family agreed (held, or brought to the family) out of all asks. */
export function oneVoice(asks: Ask[]): { total: number; together: number } {
  return { total: asks.length, together: asks.filter((a) => a.response === 'holding' || a.response === 'family').length };
}
/** The loved one asked for help in the last few days: the window may be open. */
export const helpRequest = (s: FamilyState, now = new Date()) =>
  [...s.asks].filter((a) => a.kind === 'help' && new Date(a.createdAt).getTime() > now.getTime() - 3 * 864e5).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

/* ---------- Family program ---------- */

export type Track = 'active' | 'recovery';
export const trackFor = (stage: FamilyStage): Track => (stage === 'recovery' ? 'recovery' : 'active');
export const LESSONS: Record<Track, string[]> = {
  active: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'a10', 'a11', 'a12'],
  recovery: ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8'],
};
/** Lessons open to every family; the rest come with Family Plus. */
export const FREE_LESSONS = 3;
/** No lesson (none worked out) is never open, so nothing links to a lesson that isn't there. */
export const lessonOpen = (track: Track, key: string | undefined, plus: boolean) => !!key && (plus || LESSONS[track].indexOf(key) < FREE_LESSONS);

/** The family's lesson this week: one per week from when they started, but never past the first one nobody has done. */
export function lessonOfWeek(s: FamilyState, now = new Date()): string {
  const list = LESSONS[trackFor(s.stage)];
  if (!s.programStartedAt) return list[0];
  // Never before week 1: a start stamped by a helper whose clock runs ahead can be a later day than this phone's today.
  const week = Math.max(0, Math.floor(daysBetween(new Date(s.programStartedAt), now) / 7));
  const firstUndone = list.findIndex((k) => !s.progress.some((p) => p.lesson === k));
  const byWeek = Math.min(week, list.length - 1);
  return list[firstUndone === -1 ? byWeek : Math.min(byWeek, firstUndone)];
}
export const doneBy = (s: FamilyState, lesson: string) => s.progress.filter((p) => p.lesson === lesson).map((p) => p.memberId);

/* ---------- Trust Ladder ---------- */

/** 0–1 toward the step's day count (null when it isn't counted in days). */
export function trustProgress(step: TrustStep, s: FamilyState, now = new Date()): number | null {
  if (!step.days) return null;
  // Same rule as the days counter: nothing counted without a saved start day.
  const sober = Math.max(0, daysInRecovery(s, now) ?? 0);
  return Math.min(1, sober / step.days);
}
export const everyoneAgrees = (step: TrustStep, people: Member[]) => people.length > 0 && people.every((p) => step.agreements[p.id] === 'agree');

/* ---------- Taking care of you ---------- */

/** Stress 4–5 on at least three of your last five check-ins. */
export function carryingALot(s: FamilyState, memberId: string): boolean {
  const recent = s.checkIns.filter((c) => c.memberId === memberId).sort((a, b) => b.day.localeCompare(a.day)).slice(0, 5);
  return recent.filter((c) => c.stress >= 4).length >= 3;
}

/** Empty Together data (for states built before these features, and for tests). */
export const emptyTogether = (): Pick<FamilyState, 'stage' | 'alignment' | 'asks' | 'pacts' | 'signatures' | 'scripts' | 'treatmentPlans' | 'trustSteps' | 'progress' | 'familyMeetings'> => ({
  stage: 'active',
  alignment: [],
  asks: [],
  pacts: [],
  signatures: [],
  scripts: [],
  treatmentPlans: [],
  trustSteps: [],
  progress: [],
  familyMeetings: [],
});

/* ---------- The weekly family meeting ---------- */

export interface WeekSummary {
  asks: { total: number; together: number };
  held: number;
  slipped: number;
  wins: number;
  unsigned: number;
  split: TopicResult | null;
  lesson: string;
}
/** What happened this week, for the family meeting agenda. */
export function weekSummary(s: FamilyState, current: AlignmentResult | null, demo: boolean, now = new Date()): WeekSummary {
  const since = addDays(now, -7);
  const sinceDay = dayKey(since);
  const logs = s.boundaries.flatMap((b) => b.log).filter((l) => l.day >= sinceDay);
  const pact = currentPact(s);
  return {
    asks: oneVoice(asksSince(s, 7, now)),
    held: logs.filter((l) => l.held).length,
    slipped: logs.filter((l) => !l.held).length,
    wins: s.wins.filter((w) => new Date(w.at) >= since).length,
    unsigned: pact ? signers(s, demo).filter((m) => !hasSignedLatest(s, m.id)).length : 0,
    split: splitTopic(current),
    lesson: lessonOfWeek(s, now),
  };
}

/**
 * The most lines a pact list (will / won't) takes: the editor stops offering "Add a line" and a meeting stops
 * offering "Add to our pact" there. Never used to cut lines: a pact already over it keeps them all.
 */
export const PACT_LINES = 20;

/** A pact list as saved: lines trimmed, empty ones dropped, and every other line kept. */
export const cleanPactLines = (lines: string[]) => lines.map((x) => x.trim()).filter(Boolean);

/** The same value with every object's keys in order, so two copies that differ only in key order compare equal. */
function sortedKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortedKeys);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sortedKeys((v as Record<string, unknown>)[k])]));
  return v;
}
/** Whether two pact bodies say the same thing (key order aside): saving one over the other changes nothing. */
export const samePactBody = (a: unknown, b: unknown): boolean => JSON.stringify(sortedKeys(a)) === JSON.stringify(sortedKeys(b));

/** The pact an edit sheet was opened from: its version and body then, or null when there was none (Start). */
export type PactBase = { version: number; body: PactBody } | null;
/**
 * What saving `body` from a sheet opened on `base` does, now that the pact is `cur`. 'stale': the pact changed since
 * (another helper saved, or created one, and a reload brought it here), so saving would erase their change; nothing is
 * saved. 'unchanged': the same as the sheet started from, so no new version to sign. Otherwise 'save'.
 * The body is compared as well as the version: a sheet opened on this device's own version while its save was on its
 * way has the same number as another helper's real one if that save was refused, and saving would erase theirs.
 */
export function pactSaveOutcome(cur: Pact | undefined, base: PactBase, body: PactBody): 'stale' | 'unchanged' | 'save' {
  if (base === null ? !!cur : !cur || cur.version !== base.version || !samePactBody(cur.body, base.body)) return 'stale';
  return base && samePactBody(base.body, body) ? 'unchanged' : 'save';
}
/** Whether the treatment plan changed since a draft was taken from it (`base`: its updatedAt then, or null: none). */
export const planChangedSince = (cur: TreatmentPlan | undefined, base: string | null): boolean => (cur?.updatedAt ?? null) !== base;
