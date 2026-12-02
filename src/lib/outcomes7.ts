import { addDays, dayKey, parseDay } from '@/lib/dayKeys';
import { analyzeRound, familyMap } from '@/lib/together';
import type { Boundary, FamilyStage, FamilyState } from '@/types';

/**
 * Outcomes proof (7.0): three measures a family sees for itself and a practice sees across its families, built only
 * from what the reader can already read (a practice gets a family's alignment map and boundaries only when the family
 * shares its plan: the same data its screens show, so nothing new is shared).
 *   1. Alignment trend — the Alignment Check's agreement score (0–100) month by month (src/lib/together.ts).
 *   2. Lines held — each boundary's follow-through log: held vs. not held, by month.
 *   3. Treatment started — when the family moved from "still using" to "in treatment" or "in recovery"
 *      (family_stage_changes, supabase/migrations/20261201000200_stage_changes.sql).
 */

/** One row of a family's stage history. */
export interface StageChange {
  familyId: string;
  from: FamilyStage | null;
  to: FamilyStage;
  /** When (ISO timestamp). */
  at: string;
  /** Part of where the family started (set at sign-up), not a move it made later. */
  atStart: boolean;
  /** Written for a family from before the history was kept: where it was then, date unknown. */
  beforeRecords: boolean;
}

const STAGES: readonly FamilyStage[] = ['active', 'treatment', 'recovery'];
const asStage = (v: unknown): FamilyStage | null => (STAGES.includes(v as FamilyStage) ? (v as FamilyStage) : null);

/** A family_stage_changes row as the app uses it, or null for one it can't read. */
export function stageChangeFrom(r: Record<string, unknown>): StageChange | null {
  const to = asStage(r.to_stage);
  if (!to || typeof r.family_id !== 'string' || typeof r.changed_at !== 'string') return null;
  return { familyId: r.family_id, from: asStage(r.from_stage), to, at: r.changed_at, atStart: r.at_start === true, beforeRecords: r.before_records === true };
}

/** The stage the history last recorded (the newest row's), or null when there is none to go by. */
export function lastRecordedStage(changes: StageChange[] | null): FamilyStage | null {
  if (!changes?.length) return null;
  return changes.reduce((last, c) => (c.at.localeCompare(last.at) >= 0 ? c : last)).to;
}

/**
 * Whether this read of the history is older than the family's stage on screen. The history row is written with the
 * save of the stage itself, and the screen changes before that save is sent: a read made right then gets the history
 * from before the change, and would show "since before FamilyBridge kept these dates" for a treatment that started a
 * moment ago. Such a read is made again (STAGE_REREAD_MS) rather than shown.
 */
export const stageHistoryBehind = (stage: FamilyStage, changes: StageChange[] | null): boolean => {
  const last = lastRecordedStage(changes);
  return last !== null && last !== stage;
};
/** How long to wait before each new read of a history that is behind (then it is shown as it is). */
export const STAGE_REREAD_MS: readonly number[] = [1500, 3000, 6000];

/** A timestamp's day on this phone (YYYY-MM-DD). */
const localDay = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : dayKey(d);
};
const daysFrom = (a: string, b: string) => Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 864e5);
export const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/* ---------- 1. Alignment trend ---------- */

export interface AlignmentPoint {
  /** YYYY-MM */
  round: string;
  score: number;
}
export interface AlignmentTrend {
  /** Oldest first: every month with a score (three or more people answered). */
  points: AlignmentPoint[];
  latest: AlignmentPoint | null;
  previous: AlignmentPoint | null;
  /** latest − previous, in points (null with fewer than two months). */
  change: number | null;
}

type AlignmentFacts = Pick<FamilyState, 'stage' | 'alignment' | 'alignmentMap' | 'members'>;

export function alignmentTrend(s: AlignmentFacts, demo = false): AlignmentTrend {
  const points = familyMap(s as FamilyState, demo)
    .map((r) => ({ round: r.round, score: analyzeRound(r, s.stage)?.score ?? null }))
    .filter((p): p is AlignmentPoint => p.score !== null)
    .sort((a, b) => a.round.localeCompare(b.round));
  const latest = points[points.length - 1] ?? null;
  const previous = points[points.length - 2] ?? null;
  return { points, latest, previous, change: latest && previous ? latest.score - previous.score : null };
}

/** The score for one month (YYYY-MM), and the one before it, from a trend. */
export function alignmentIn(trend: AlignmentTrend, month: string): { score: number | null; before: number | null } {
  const at = trend.points.find((p) => p.round === month);
  const before = [...trend.points].reverse().find((p) => p.round < month);
  return { score: at?.score ?? null, before: before?.score ?? null };
}

/* ---------- 2. Lines held ---------- */

export interface HeldCount {
  held: number;
  broken: number;
  /** held / (held + broken), or null with nothing logged. */
  rate: number | null;
}
export interface LinesHeld {
  total: HeldCount;
  /** The last 30 days (today included) and the 30 before them. */
  recent: HeldCount;
  earlier: HeldCount;
  /** Oldest first: the last `months` months (YYYY-MM), empty months included. */
  byMonth: (HeldCount & { month: string })[];
  /** Lines with anything logged. */
  lines: number;
}

const count = (entries: { held: boolean }[]): HeldCount => {
  const held = entries.filter((e) => e.held).length;
  const broken = entries.length - held;
  return { held, broken, rate: entries.length ? held / entries.length : null };
};
const entriesOf = (boundaries: Pick<Boundary, 'log'>[]) =>
  boundaries.flatMap((b) => (Array.isArray(b.log) ? b.log : [])).filter((e) => e && typeof e.day === 'string' && typeof e.held === 'boolean');

/** Held vs. not held across the family's lines. `today`: YYYY-MM-DD on this phone (future entries don't count). */
export function linesHeld(boundaries: Pick<Boundary, 'log'>[], today: string = dayKey(), months = 6): LinesHeld {
  const entries = entriesOf(boundaries).filter((e) => e.day <= today);
  const t = parseDay(today);
  const recentFrom = dayKey(addDays(t, -29));
  const earlierFrom = dayKey(addDays(t, -59));
  const byMonth: LinesHeld['byMonth'] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(t.getFullYear(), t.getMonth() - i, 1);
    const month = dayKey(d).slice(0, 7);
    byMonth.push({ month, ...count(entries.filter((e) => e.day.slice(0, 7) === month)) });
  }
  return {
    total: count(entries),
    recent: count(entries.filter((e) => e.day >= recentFrom)),
    earlier: count(entries.filter((e) => e.day >= earlierFrom && e.day < recentFrom)),
    byMonth,
    lines: boundaries.filter((b) => entriesOf([b]).length > 0).length,
  };
}

/** Held vs. not held in one month (YYYY-MM). */
export function linesHeldIn(boundaries: Pick<Boundary, 'log'>[], month: string): HeldCount {
  return count(entriesOf(boundaries).filter((e) => e.day.slice(0, 7) === month));
}

/* ---------- 3. Treatment started ---------- */

/**
 * started: moved from "still using" into treatment or recovery while using FamilyBridge (startedOn says when).
 * atStart: was already in treatment or recovery when the family joined.
 * before: in treatment or recovery since before FamilyBridge kept these dates.
 * notYet: still using, and hasn't started.
 * unknown: in treatment or recovery, but the history couldn't be read (offline, or an older server).
 */
export type TreatmentStatus = 'started' | 'atStart' | 'before' | 'notYet' | 'unknown';
export interface TreatmentStarted {
  status: TreatmentStatus;
  stage: FamilyStage;
  /** YYYY-MM-DD the family first moved into treatment or recovery (status 'started'). */
  startedOn: string | null;
  /** YYYY-MM-DD the family joined, when known. */
  joinedOn: string | null;
  /** Days from joining to starting treatment, when both are known. */
  daysToStart: number | null;
}

const inCare = (s: FamilyStage | null) => s === 'treatment' || s === 'recovery';

/** `changes`: this family's history (any order), or null when it couldn't be read. */
export function treatmentStarted(stage: FamilyStage, changes: StageChange[] | null): TreatmentStarted {
  const none = { startedOn: null, joinedOn: null, daysToStart: null };
  if (!changes) return { status: inCare(stage) ? 'unknown' : 'notYet', stage, ...none };
  const sorted = [...changes].sort((a, b) => a.at.localeCompare(b.at));
  const joined = sorted.find((c) => c.atStart && c.from === null);
  const joinedOn = joined ? localDay(joined.at) : null;
  const start = sorted.find((c) => !c.atStart && !c.beforeRecords && c.from === 'active' && inCare(c.to));
  if (start) {
    const startedOn = localDay(start.at);
    return { status: 'started', stage, startedOn, joinedOn, daysToStart: joinedOn ? Math.max(0, daysFrom(joinedOn, startedOn)) : null };
  }
  if (!inCare(stage)) return { status: 'notYet', stage, startedOn: null, joinedOn, daysToStart: null };
  // Where the family started: the last stage saved at sign-up.
  const startStage = [...sorted].reverse().find((c) => c.atStart)?.to ?? null;
  if (inCare(startStage)) return { status: 'atStart', stage, startedOn: null, joinedOn, daysToStart: null };
  if (sorted.some((c) => c.beforeRecords)) return { status: 'before', stage, startedOn: null, joinedOn, daysToStart: null };
  return { status: 'unknown', stage, startedOn: null, joinedOn, daysToStart: null };
}

/**
 * The family's stage at the end of a day (YYYY-MM-DD), from its history: the last change by then; before its first
 * change, the stage that change moved from (or, for the row written when the family was made, where it started);
 * with no dated change at all, the stage recorded when the history began (before_records); `fallback` (the stage now)
 * only when the history says nothing. A practice reads only the changes since it connected, so the first one it sees
 * tells it where the family was before.
 */
export function stageOn(changes: StageChange[], day: string, fallback: FamilyStage): FamilyStage {
  const dated = changes.filter((c) => !c.beforeRecords).sort((a, b) => a.at.localeCompare(b.at));
  const upTo = dated.filter((c) => localDay(c.at) <= day);
  if (upTo.length) return upTo[upTo.length - 1].to;
  if (dated.length) return dated[0].from ?? dated[0].to;
  return changes.find((c) => c.beforeRecords)?.to ?? fallback;
}

/* ---------- The family's own view ---------- */

export interface FamilyOutcomes {
  alignment: AlignmentTrend;
  lines: LinesHeld;
  treatment: TreatmentStarted;
}

export function familyOutcomes(s: FamilyState, changes: StageChange[] | null, opts: { demo?: boolean; today?: string } = {}): FamilyOutcomes {
  return {
    alignment: alignmentTrend(s, !!opts.demo),
    lines: linesHeld(s.boundaries ?? [], opts.today),
    treatment: treatmentStarted(s.stage, changes ? changes.filter((c) => !s.familyId || c.familyId === s.familyId) : null),
  };
}

/* ---------- A practice's month ---------- */

export interface PracticeProof {
  alignment: {
    /** Families with a score this month. */
    families: number;
    medianScore: number | null;
    /** Of those with a score the month before too: how many moved up, and down. */
    improved: number;
    worse: number;
  };
  lines: HeldCount & { families: number };
  treatment: {
    /** Families that moved from "still using" into treatment or recovery this month (null: history not read). */
    started: number | null;
    /** Families in treatment or recovery at the month's end. */
    inCare: number;
    families: number;
  };
}

/**
 * The three measures across a practice's ongoing families for one month (YYYY-MM). `changes`: the history of these
 * families (all mixed), or null when it couldn't be read. `asOf`: the last day counted (today, in the current month).
 */
export function practiceProof(
  families: Pick<FamilyState, 'familyId' | 'stage' | 'alignment' | 'alignmentMap' | 'members' | 'boundaries'>[],
  month: string,
  changes: StageChange[] | null,
  asOf: string,
): PracticeProof {
  const scores: number[] = [];
  let improved = 0;
  let worse = 0;
  let held = 0;
  let broken = 0;
  let lineFamilies = 0;
  let started = 0;
  let inCareNow = 0;
  for (const f of families) {
    const a = alignmentIn(alignmentTrend(f), month);
    if (a.score !== null) {
      scores.push(a.score);
      if (a.before !== null && a.score > a.before) improved++;
      if (a.before !== null && a.score < a.before) worse++;
    }
    const l = linesHeldIn(f.boundaries ?? [], month);
    held += l.held;
    broken += l.broken;
    if (l.held + l.broken) lineFamilies++;
    const mine = (changes ?? []).filter((c) => c.familyId === f.familyId);
    const t = treatmentStarted(f.stage, changes ? mine : null);
    if (t.status === 'started' && t.startedOn?.slice(0, 7) === month) started++;
    if (inCare(changes ? stageOn(mine, asOf, f.stage) : f.stage)) inCareNow++;
  }
  return {
    alignment: { families: scores.length, medianScore: median(scores), improved, worse },
    lines: { held, broken, rate: held + broken ? held / (held + broken) : null, families: lineFamilies },
    treatment: { started: changes ? started : null, inCare: inCareNow, families: families.length },
  };
}
