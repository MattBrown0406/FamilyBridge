import { supabase } from '@/lib/supabase';
import type { FamilyStage } from '@/types';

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

const notReady = () => new Error('Not connected.');
const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** Every switch row (admins only: admin_feature_switches). */
export async function switchRows(): Promise<SwitchRow[]> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.rpc('admin_feature_switches');
  if (error) throw new Error(error.message);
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
  if (error) throw new Error(error.message);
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

/** Matt's usage numbers (admins only: admin_usage_report). */
export async function usageReport(weeks = 8): Promise<UsageReport> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.rpc('admin_usage_report', { p_weeks: weeks });
  if (error) throw new Error(error.message);
  const d = (data ?? {}) as Partial<UsageReport>;
  return { weekly: arr(d.weekly), funnel: arr(d.funnel), versions: arr(d.versions) };
}
