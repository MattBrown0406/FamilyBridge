// The intake package's plain rules (no React): who fills it in, who edits it, the editor's draft, and the signed copy.
import { INTAKE_LIBRARY, INTAKE_MAX, type IntakeLibraryKey, type IntakeQuestion, type IntakeResponse, type IntakeTemplate } from '@/lib/intake';
import { serverNowMs } from '@/lib/serverClock';
import type { FamilyCare, Member, Staff } from '@/types';

type T = (key: string, opts?: Record<string, unknown>) => string;

/**
 * A family helper who fills in a practice's intake: a member with their own account in a live (synced) family, not the
 * person in recovery and not a professional added as a family member (submit_intake refuses both).
 */
export const isIntakeHelper = (me: Member | undefined | null, mode: string): boolean =>
  mode === 'synced' && !!me && !!me.userId && !me.left && me.status !== 'pending' && me.role !== 'recovery' && me.role !== 'professional';

/** The practices this family has a live ongoing connection with (an SOS session has no intake). */
export function ongoingOrgIds(care: FamilyCare | undefined, now = Date.now()): string[] {
  const ids = (care?.links ?? [])
    .filter((l) => l.status === 'active' && (l.kind ?? 'ongoing') === 'ongoing' && (!l.expiresAt || Date.parse(l.expiresAt) > serverNowMs(now)))
    .map((l) => l.orgId);
  return [...new Set(ids)];
}

/** A template the owner saved with nothing in it asks nothing of families. */
export const hasIntake = (t: IntakeTemplate | null | undefined): t is IntakeTemplate =>
  !!t && (t.questions.length > 0 || !!t.agreement.trim() || !!t.policy.trim());

/** The practice's owner (active) is the one who sets up the intake (save_intake_template). */
export const isIntakeOwner = (pro: { meId: string; staff: Staff[] } | null | undefined): boolean =>
  !!pro && pro.staff.some((s) => s.id === pro.meId && s.role === 'owner' && s.status === 'active');

const isLibraryKey = (k: unknown): k is IntakeLibraryKey => typeof k === 'string' && (INTAKE_LIBRARY as readonly string[]).includes(k);

/** How a question reads: a library one in the reader's language, the practice's own as written. */
export const questionLabel = (q: IntakeQuestion, t: T): string => (q.key && isLibraryKey(q.key) ? t(`intake:library.${q.key}`) : (q.text ?? ''));

/* ---------- The owner's editor ---------- */
export interface IntakeDraft {
  questions: IntakeQuestion[];
  agreement: string;
  policy: string;
}
export const draftFrom = (t: IntakeTemplate | null): IntakeDraft => ({
  questions: (t?.questions ?? []).map((q) => ({ ...q })),
  agreement: t?.agreement ?? '',
  policy: t?.policy ?? '',
});
/** What is sent: own questions trimmed (a library one carries only its key). */
export const cleanDraft = (d: IntakeDraft): IntakeDraft => ({
  questions: d.questions.map((q) => (q.key ? { id: q.id, key: q.key } : { id: q.id, text: (q.text ?? '').trim() })),
  agreement: d.agreement.trim(),
  policy: d.policy.trim(),
});
export const sameDraft = (a: IntakeDraft, b: IntakeDraft): boolean => JSON.stringify(cleanDraft(a)) === JSON.stringify(cleanDraft(b));
export const isFull = (d: IntakeDraft): boolean => d.questions.length >= INTAKE_MAX.questions;

/** A library question on or off. Its id is the key itself unless the template already had it under another id. */
export function toggleLibrary(d: IntakeDraft, key: IntakeLibraryKey): IntakeDraft {
  if (d.questions.some((q) => q.key === key)) return { ...d, questions: d.questions.filter((q) => q.key !== key) };
  if (isFull(d) || d.questions.some((q) => q.id === key)) return d;
  return { ...d, questions: [...d.questions, { id: key, key }] };
}
/** The practice's own question, with an id that stays the same through edits. */
export function addOwn(d: IntakeDraft, id: string): IntakeDraft {
  if (isFull(d) || d.questions.some((q) => q.id === id)) return d;
  return { ...d, questions: [...d.questions, { id, text: '' }] };
}
export const editOwn = (d: IntakeDraft, id: string, text: string): IntakeDraft => ({ ...d, questions: d.questions.map((q) => (q.id === id && !q.key ? { ...q, text } : q)) });
export const removeQuestion = (d: IntakeDraft, id: string): IntakeDraft => ({ ...d, questions: d.questions.filter((q) => q.id !== id) });

export type DraftProblem = 'tooMany' | 'blank' | 'tooLong' | 'empty';
const len = (s: string) => Array.from(s).length;
/** What save_intake_template would refuse (and an intake with nothing in it). */
export function draftProblems(d: IntakeDraft): DraftProblem[] {
  const x = cleanDraft(d);
  const out: DraftProblem[] = [];
  if (x.questions.length > INTAKE_MAX.questions) out.push('tooMany');
  if (x.questions.some((q) => !q.key && !q.text)) out.push('blank');
  if (x.questions.some((q) => len(q.text ?? '') > INTAKE_MAX.questionText) || len(x.agreement) > INTAKE_MAX.agreement || len(x.policy) > INTAKE_MAX.policy) out.push('tooLong');
  if (!x.questions.length && !x.agreement && !x.policy) out.push('empty');
  return out;
}

/* ---------- The helper's answers ---------- */
/** Only the current questions' answers, trimmed, blank ones left out. */
export function answersFor(questions: IntakeQuestion[], answers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const q of questions) {
    const a = (answers[q.id] ?? '').trim();
    if (a) out[q.id] = a;
  }
  return out;
}
/** A full name to sign with: at least two characters (submit_intake's rule). */
export const nameOk = (name: string): boolean => len(name.trim()) >= 2;

/** The helpers' pending intakes: practices with an intake this helper hasn't submitted. */
export const pendingOrgs = (reads: { orgId: string; template: IntakeTemplate | null; mine: IntakeResponse | null }[]): string[] =>
  reads.filter((r) => hasIntake(r.template) && !r.mine).map((r) => r.orgId);

/* ---------- The signed copy (printed as a PDF) ---------- */
export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const para = (s: string) => `<div class="text">${escapeHtml(s)}</div>`;

export function intakeHtml(x: { practice: string; family: string; member: string; response: IntakeResponse; signedAt: string; t: T }): string {
  const { t, response: r } = x;
  const row = (k: string, v: string) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`;
  const answers = r.questions
    .map((q) => `<div class="q"><div class="ql">${escapeHtml(questionLabel(q, t))}</div>${r.answers[q.id] ? para(r.answers[q.id]) : `<div class="none">${escapeHtml(t('intake:print.noAnswer'))}</div>`}</div>`)
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(t('intake:print.heading'))}</title><style>
body{font-family:-apple-system,Helvetica,Arial,sans-serif;color:#1f2933;margin:32px;font-size:12pt;line-height:1.45}
h1{font-size:18pt;margin:0 0 12px}h2{font-size:13pt;margin:24px 0 8px;border-bottom:1px solid #ccc;padding-bottom:4px}
table{border-collapse:collapse;margin-bottom:8px}th{text-align:left;padding:2px 16px 2px 0;color:#52606d;font-weight:600}td{padding:2px 0}
.text{white-space:pre-wrap}.q{margin:0 0 12px;page-break-inside:avoid}.ql{font-weight:600}.none{color:#7b8794;font-style:italic}
.sig{margin-top:24px;padding:12px;border:1px solid #ccc;page-break-inside:avoid}.small{color:#52606d;font-size:10pt}
</style></head><body>
<h1>${escapeHtml(t('intake:print.heading'))}</h1>
<table>${row(t('intake:print.practice'), x.practice)}${row(t('intake:print.family'), x.family)}${row(t('intake:print.member'), x.member)}${row(t('intake:print.version'), String(r.version))}</table>
<h2>${escapeHtml(t('intake:print.answers'))}</h2>${answers || `<div class="none">${escapeHtml(t('intake:print.noQuestions'))}</div>`}
${r.agreement.trim() ? `<h2>${escapeHtml(t('intake:print.agreement'))}</h2>${para(r.agreement)}` : ''}
${r.policy.trim() ? `<h2>${escapeHtml(t('intake:print.policy'))}</h2>${para(r.policy)}` : ''}
<div class="sig"><table>${row(t('intake:print.signedName'), r.signedName)}${row(t('intake:print.signedAt'), x.signedAt)}</table>
<div class="small">${escapeHtml(t('intake:print.typed', { practice: x.practice }))}</div></div>
</body></html>`;
}
