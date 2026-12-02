import i18n from '@/i18n';
import { friendlyError } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import { PRACTICE_SIDE, type SwitchKey } from '@/lib/featureSwitches';
import { FAMILY_STAGES, type FamilyStage } from '@/types';

/** One row of feature_switches as the admin portal lists it. */
export interface SwitchRow {
  key: string;
  scope: 'global' | 'stage' | 'family';
  stage: FamilyStage | null;
  family: string | null;
  familyName: string | null;
  on: boolean;
  updatedAt: string;
}
export type SwitchTarget = { scope: 'global' } | { scope: 'stage'; stage: FamilyStage } | { scope: 'family'; family: string };

export interface UsageReport {
  weekly: { week: string; name: string; installs: number }[];
  funnel: { step: number; name: string; installs: number; installs30: number }[];
  versions: { version: string; platform: string; installs: number }[];
}

const notReady = () => new Error(i18n.t('auth:errors.network'));
/** A database function the server doesn't have yet (the 7.0 migration isn't applied): PostgREST or Postgres. */
const missingFunction = (e: { code?: string; message?: string }) =>
  e.code === 'PGRST202' || e.code === '42883' || /could not find the function/i.test(e.message ?? '');
/** The admin's error in their language: "not set up on the server yet", or the app's usual wording, never raw text. */
const adminError = (e: { code?: string; message?: string }, notSetUp: string) => new Error(missingFunction(e) ? i18n.t(notSetUp) : friendlyError(e.message));
const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** Every switch row (admins only: admin_feature_switches). */
export async function switchRows(): Promise<SwitchRow[]> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.rpc('admin_feature_switches');
  if (error) throw adminError(error, 'switches:admin.notSetUp');
  return arr<SwitchRow>(data);
}

const targetArgs = (t: SwitchTarget) => ({
  p_scope: t.scope,
  p_stage: t.scope === 'stage' ? t.stage : null,
  p_family: t.scope === 'family' ? t.family : null,
});

/** Turn a switch on or off for a target, or (value null) remove the target's row so the wider setting applies. */
export async function setSwitch(key: string, target: SwitchTarget, value: boolean | null): Promise<void> {
  if (!supabase) throw notReady();
  const { error } =
    value === null
      ? await supabase.rpc('admin_clear_feature_switch', { p_key: key, ...targetArgs(target) })
      : await supabase.rpc('admin_set_feature_switch', { p_key: key, ...targetArgs(target), p_enabled: value });
  if (error) throw adminError(error, 'switches:admin.notSetUp');
}

/** The value a target's own row sets (null: no row). */
export function rowValue(rows: SwitchRow[], key: string, target: SwitchTarget): boolean | null {
  const row = rows.find(
    (r) =>
      r.key === key &&
      r.scope === target.scope &&
      (target.scope !== 'stage' || r.stage === target.stage) &&
      (target.scope !== 'family' || r.family === target.family),
  );
  return row ? row.on : null;
}

/**
 * The stages the admin can set a switch for. A switch only practices read (PRACTICE_SIDE) is set for everyone alone: a
 * stage row would save, show as set and change nothing. A stage that already has such a row stays listed, so it can be
 * put back to the default.
 */
export function stagesFor(key: SwitchKey, rows: SwitchRow[]): FamilyStage[] {
  if (!PRACTICE_SIDE.has(key)) return [...FAMILY_STAGES];
  return FAMILY_STAGES.filter((stage) => rowValue(rows, key, { scope: 'stage', stage }) !== null);
}

/** Whether one family can have its own setting for a switch: never one only practices read, unless a row is already there (to remove it). */
export function familySettable(key: SwitchKey, rows: SwitchRow[], family: string): boolean {
  return !PRACTICE_SIDE.has(key) || rowValue(rows, key, { scope: 'family', family }) !== null;
}

/** Matt's usage numbers (admins only: admin_usage_report). */
export async function usageReport(weeks = 8): Promise<UsageReport> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.rpc('admin_usage_report', { p_weeks: weeks });
  if (error) throw adminError(error, 'usage:admin.notSetUp');
  const d = (data ?? {}) as Partial<UsageReport>;
  return { weekly: arr(d.weekly), funnel: arr(d.funnel), versions: arr(d.versions) };
}
