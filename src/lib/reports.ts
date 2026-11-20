import i18n from '@/i18n';
import { friendlyError } from '@/lib/errors';
import { supabase } from '@/lib/supabase';

/**
 * Progress reports for a court, an employer, an insurer or a referring program
 * (supabase/migrations/20261124000000_intake_reports.sql): only under a signed authorization from the person in
 * recovery naming the recipient, what may be shared and until when. Each report made is logged (log_report) before the
 * PDF is made, and shows in the family's access log ('made_report').
 */

export type ReportSection = 'meetings' | 'tests' | 'appointments' | 'sessions' | 'checkins' | 'plan' | 'summary';
/** 'summary': the professional's own written summary, which the person in recovery authorizes like any other part. */
export const REPORT_SECTIONS: ReportSection[] = ['meetings', 'tests', 'appointments', 'sessions', 'checkins', 'plan', 'summary'];
/** The family's sharing area each section is read from (a practice only reports what it can see). */
export const SECTION_SCOPE: Record<ReportSection, 'meetings' | 'tests' | 'appointments' | 'plan' | 'checkins' | null> = {
  meetings: 'meetings', tests: 'tests', appointments: 'appointments', sessions: null, checkins: 'checkins', plan: 'plan', summary: null,
};

export type AuthorizationStatus = 'requested' | 'signed' | 'declined' | 'revoked';
export interface ReportAuthorization {
  id: string;
  familyId: string;
  orgId: string;
  memberId: string;
  requestedBy: string | null;
  recipient: string;
  purpose: string;
  sections: ReportSection[];
  expiresOn: string;
  status: AuthorizationStatus;
  signedName: string | null;
  signedAt: string | null;
  answeredAt: string | null;
  createdAt: string;
}
export interface ReportLogEntry {
  id: string;
  familyId: string;
  orgId: string;
  authorizationId: string;
  staffId: string | null;
  recipient: string;
  sections: ReportSection[];
  fromDay: string;
  toDay: string;
  createdAt: string;
}

/** Usable for a report today: signed, not revoked, not past its end date (a day key, YYYY-MM-DD). */
export const authorizationLive = (a: ReportAuthorization, today: string) => a.status === 'signed' && a.expiresOn >= today;

type Row = Record<string, any>;
const notReady = () => new Error(i18n.t('common:errors.aiNotReady'));
const fail = (m: string) => new Error(friendlyError(m));
const arr = <T,>(v: unknown) => (Array.isArray(v) ? (v as T[]) : []);
export const authorizationFrom = (r: Row): ReportAuthorization => ({
  id: r.id, familyId: r.family_id, orgId: r.org_id, memberId: r.member_id, requestedBy: r.requested_by ?? null, recipient: r.recipient, purpose: r.purpose ?? '',
  sections: arr(r.sections), expiresOn: r.expires_on, status: r.status, signedName: r.signed_name ?? null, signedAt: r.signed_at ?? null, answeredAt: r.answered_at ?? null, createdAt: r.created_at,
});
const logFrom = (r: Row): ReportLogEntry => ({
  id: r.id, familyId: r.family_id, orgId: r.org_id, authorizationId: r.authorization_id, staffId: r.staff_id ?? null, recipient: r.recipient,
  sections: arr(r.sections), fromDay: r.from_day, toDay: r.to_day, createdAt: r.created_at,
});

/* ---------- Practice ---------- */

export async function requestAuthorization(familyId: string, memberId: string, recipient: string, purpose: string, sections: ReportSection[], expiresOn: string): Promise<string> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.rpc('request_report_authorization', { p_family: familyId, p_member: memberId, p_recipient: recipient, p_purpose: purpose, p_sections: sections, p_expires_on: expiresOn });
  if (error) throw fail(error.message);
  return data as string;
}

/** The practice's authorizations for this family (and, for the person in recovery, their own). */
export async function familyAuthorizations(familyId: string): Promise<ReportAuthorization[]> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.from('report_authorizations').select('*').eq('family_id', familyId).order('created_at', { ascending: false });
  if (error) throw fail(error.message);
  return arr<Row>(data).map(authorizationFrom);
}

/** Logs the report (the server checks the authorization and sections) before the PDF is made; returns the log id. */
export async function logReport(authorizationId: string, sections: ReportSection[], fromDay: string, toDay: string): Promise<string> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.rpc('log_report', { p_authorization: authorizationId, p_sections: sections, p_from: fromDay, p_to: toDay });
  if (error) throw fail(error.message);
  return data as string;
}

export async function familyReports(familyId: string): Promise<ReportLogEntry[]> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.from('report_log').select('*').eq('family_id', familyId).order('created_at', { ascending: false });
  if (error) throw fail(error.message);
  return arr<Row>(data).map(logFrom);
}

/* ---------- Person in recovery ---------- */

export async function answerAuthorization(id: string, sign: boolean, signedName: string): Promise<void> {
  if (!supabase) throw notReady();
  const { error } = await supabase.rpc('answer_report_authorization', { p_id: id, p_sign: sign, p_signed_name: signedName });
  if (error) throw fail(error.message);
}

export async function revokeAuthorization(id: string): Promise<void> {
  if (!supabase) throw notReady();
  const { error } = await supabase.rpc('revoke_report_authorization', { p_id: id });
  if (error) throw fail(error.message);
}
