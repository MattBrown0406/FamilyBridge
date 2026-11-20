import i18n from '@/i18n';
import { friendlyError } from '@/lib/errors';
import { supabase } from '@/lib/supabase';

/**
 * The intake package (supabase/migrations/20261124000000_intake_reports.sql): a practice's intake questions, service
 * agreement and cancellation policy; each family helper answers and signs with a typed name once connected.
 */

/** Template questions a practice can pick (labels in the `intake` namespace: intake:library.<key>). */
export const INTAKE_LIBRARY = [
  'who_in_family', 'loved_one_age', 'substances', 'how_long', 'safety', 'prior_treatment', 'current_treatment',
  'mental_health', 'legal', 'insurance', 'goals', 'contact_times',
] as const;
export type IntakeLibraryKey = (typeof INTAKE_LIBRARY)[number];

/** One question: from the library (key) or the practice's own (text). id is stable across edits. */
export interface IntakeQuestion {
  id: string;
  key?: IntakeLibraryKey;
  text?: string;
}
export interface IntakeTemplate {
  orgId: string;
  questions: IntakeQuestion[];
  agreement: string;
  policy: string;
  version: number;
  updatedAt: string;
}
export interface IntakeResponse {
  id: string;
  orgId: string;
  familyId: string;
  memberId: string;
  version: number;
  /** The questions as they were asked, and answers by question id. */
  questions: IntakeQuestion[];
  answers: Record<string, string>;
  agreement: string;
  policy: string;
  signedName: string;
  signedAt: string;
}
export const INTAKE_MAX = { questions: 30, questionText: 300, answer: 2000, agreement: 20000, policy: 5000 } as const;

type Row = Record<string, any>;
const notReady = () => new Error(i18n.t('common:errors.aiNotReady'));
const fail = (m: string) => new Error(friendlyError(m));
const qs = (v: unknown): IntakeQuestion[] => (Array.isArray(v) ? (v as Row[]).filter((q) => q && typeof q.id === 'string').map((q) => ({ id: q.id, ...(q.key ? { key: q.key } : {}), ...(q.text ? { text: q.text } : {}) })) : []);
export const templateFrom = (r: Row): IntakeTemplate => ({ orgId: r.org_id, questions: qs(r.questions), agreement: r.agreement ?? '', policy: r.policy ?? '', version: Number(r.version) || 1, updatedAt: r.updated_at });
export const responseFrom = (r: Row): IntakeResponse => ({
  id: r.id, orgId: r.org_id, familyId: r.family_id, memberId: r.member_id, version: Number(r.version) || 1, questions: qs(r.questions),
  answers: r.answers && typeof r.answers === 'object' ? r.answers : {}, agreement: r.agreement ?? '', policy: r.policy ?? '', signedName: r.signed_name, signedAt: r.signed_at,
});

/** A practice's intake (its staff, and families connected to it, can read it); null when it has none. */
export async function intakeTemplate(orgId: string): Promise<IntakeTemplate | null> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.from('intake_templates').select('*').eq('org_id', orgId).maybeSingle();
  if (error) throw fail(error.message);
  return data ? templateFrom(data as Row) : null;
}

/** Owner only. Returns the new version. */
export async function saveIntakeTemplate(questions: IntakeQuestion[], agreement: string, policy: string): Promise<number> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.rpc('save_intake_template', { p_questions: questions, p_agreement: agreement, p_policy: policy });
  if (error) throw fail(error.message);
  return Number(data) || 1;
}

/** A family helper's own intake for this practice (null: not yet). */
export async function myIntake(familyId: string, orgId: string, memberId: string): Promise<IntakeResponse | null> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.from('intake_responses').select('*').eq('family_id', familyId).eq('org_id', orgId).eq('member_id', memberId).maybeSingle();
  if (error) throw fail(error.message);
  return data ? responseFrom(data as Row) : null;
}

/** version: the template version the helper read (a newer one is refused: they look it over again). */
export async function submitIntake(familyId: string, orgId: string, answers: Record<string, string>, signedName: string, version: number): Promise<void> {
  if (!supabase) throw notReady();
  const { error } = await supabase.rpc('submit_intake', { p_family: familyId, p_org: orgId, p_answers: answers, p_signed_name: signedName, p_version: version });
  if (error) throw fail(error.message);
}

/** The practice's view: every intake this family's helpers gave it. */
export async function familyIntakes(familyId: string, orgId: string): Promise<IntakeResponse[]> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.from('intake_responses').select('*').eq('family_id', familyId).eq('org_id', orgId).order('signed_at', { ascending: false });
  if (error) throw fail(error.message);
  return ((data ?? []) as Row[]).map(responseFrom);
}
