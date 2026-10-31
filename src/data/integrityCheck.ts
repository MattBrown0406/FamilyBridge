/**
 * Blueprint 13-week Integrity Check: SCAFFOLD ONLY.
 *
 * The Blueprint content (what each week checks, and its questions) is not in this repository, so every week below is
 * a placeholder. Fill in `focus` and `questions` for each week and set INTEGRITY_CHECK_READY to true; the practice
 * report then shows each family's check for the week they're in instead of the "content coming" note.
 */
export interface IntegrityWeek {
  week: number;
  /** What this week checks, in a few words. */
  focus: string | null;
  questions: string[];
}

export const INTEGRITY_CHECK_READY = false;

export const INTEGRITY_CHECK: IntegrityWeek[] = Array.from({ length: 13 }, (_, i) => ({ week: i + 1, focus: null, questions: [] }));
