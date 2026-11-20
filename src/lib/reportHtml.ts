import { addDays, dayKey, parseDay } from '@/lib/dayKeys';
import { apptName } from '@/lib/labels';
import { REPORT_SECTIONS, SECTION_SCOPE, type ReportAuthorization, type ReportSection } from '@/lib/reports';
import type { CareSession, FamilyState } from '@/types';

/**
 * Progress reports' rules and the report itself, as plain functions (no React, no i18n instance): what a practice may
 * put in a report, the numbers for each section within the chosen days, and the self-contained, printable HTML.
 * Every word comes in through `t`, and everything written into the HTML is escaped.
 */

export type Translate = (key: string, vars?: Record<string, unknown>) => string;
export type AuthorizationState = 'requested' | 'signed' | 'declined' | 'revoked' | 'ended';

/** As the screens show it: a signed authorization past its end date has ended. */
export function authorizationState(a: Pick<ReportAuthorization, 'status' | 'expiresOn'>, today: string): AuthorizationState {
  return a.status === 'signed' && a.expiresOn < today ? 'ended' : a.status;
}

/**
 * The sections a report may include: what the authorization allows AND what the practice can see (its plan covers the
 * family, or the family shares that area). Sessions are the practice's own, so always visible. In the standard order.
 */
export function sectionsOffered(allowed: readonly ReportSection[], link: { licensed?: boolean; scopes?: Partial<Record<string, boolean>> | null }): ReportSection[] {
  return REPORT_SECTIONS.filter((s) => {
    if (!allowed.includes(s)) return false;
    const scope = SECTION_SCOPE[s];
    return scope === null || !!link.licensed || !!link.scopes?.[scope];
  });
}

export type RangePreset = 'd30' | 'd60' | 'd90' | 'since';
export const RANGE_PRESETS: RangePreset[] = ['d30', 'd60', 'd90', 'since'];
const PRESET_DAYS: Record<Exclude<RangePreset, 'since'>, number> = { d30: 30, d60: 60, d90: 90 };

/** The days a report covers, ending today (never in the future); null when a "since" day is missing or after today. */
export function reportRange(preset: RangePreset, today: string, since?: string | null): { from: string; to: string } | null {
  if (preset === 'since') {
    if (!since || !/^\d{4}-\d{2}-\d{2}$/.test(since) || since > today) return null;
    return { from: since, to: today };
  }
  return { from: dayKey(addDays(parseDay(today), -(PRESET_DAYS[preset] - 1))), to: today };
}

/** End-date choices for an authorization, in days from today (the server allows tomorrow up to a year). */
export const END_CHOICES = [30, 90, 180, 365] as const;
export const endDayIn = (today: string, days: number) => dayKey(addDays(parseDay(today), days));
/** An end day the server takes: after today and no more than a year away. */
export const endDayOk = (day: string, today: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && day > today && day <= endDayIn(today, 365);

export interface ReportModel {
  meetings?: { count: number; rows: { day: string; type: string; name: string }[] };
  tests?: { rows: { day: string; kind: string; source: string; result: string; substances: string[] }[] };
  appointments?: { kept: number; missed: number; rows: { day: string; name: string; status: string }[] };
  sessions?: { attended: number; missed: number; cancelled: number; rows: { day: string; status: string }[] };
  checkins?: { count: number; weeks: { week: string; count: number; mood: number | null; craving: number | null }[] };
  plan?: { boundaries: { ifText: string; thenText: string; held: number; notHeld: number }[]; goals: { title: string; done: number; total: number }[] };
}

const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
const weekOf = (day: string) => {
  const d = parseDay(day);
  d.setDate(d.getDate() - d.getDay());
  return dayKey(d);
};
const dayOf = (iso: string) => dayKey(new Date(iso));

/**
 * The numbers for each section asked for, about the person in recovery (memberId), from `from` to `to` inclusive.
 * Nothing outside those days or sections. A goal has no dates, so the plan shows its steps as of today.
 */
export function reportModel(input: {
  family: Pick<FamilyState, 'meetings' | 'drugTests' | 'appointments' | 'checkIns' | 'boundaries' | 'goals'>;
  sessions: CareSession[];
  memberId: string;
  sections: readonly ReportSection[];
  from: string;
  to: string;
  t: Translate;
}): ReportModel {
  const { family: f, memberId, from, to, t } = input;
  const inRange = (day: string) => day >= from && day <= to;
  const want = new Set(input.sections);
  const out: ReportModel = {};
  if (want.has('meetings')) {
    const rows = (f.meetings ?? []).filter((m) => m.memberId === memberId && inRange(m.date)).sort((a, b) => a.date.localeCompare(b.date))
      .map((m) => ({ day: m.date, type: m.type, name: m.name ?? '' }));
    out.meetings = { count: rows.length, rows };
  }
  if (want.has('tests')) {
    const rows = (f.drugTests ?? []).filter((x) => x.memberId === memberId && inRange(x.day)).sort((a, b) => a.day.localeCompare(b.day))
      .map((x) => ({ day: x.day, kind: x.kind, source: x.labId || x.externalRef ? 'lab' : x.source, result: x.result, substances: x.substances ?? [] }));
    out.tests = { rows };
  }
  if (want.has('appointments')) {
    // What happened: kept, missed or moved (one still marked upcoming wasn't checked in, so it says nothing).
    const rows = (f.appointments ?? []).filter((a) => a.memberId === memberId && a.status !== 'upcoming' && inRange(dayOf(a.at))).sort((a, b) => a.at.localeCompare(b.at))
      .map((a) => ({ day: dayOf(a.at), name: apptName(a, t), status: a.status }));
    out.appointments = { kept: rows.filter((r) => r.status === 'attended').length, missed: rows.filter((r) => r.status === 'missed').length, rows };
  }
  if (want.has('sessions')) {
    const rows = input.sessions.filter((s) => s.status !== 'upcoming' && inRange(dayOf(s.at))).sort((a, b) => a.at.localeCompare(b.at))
      .map((s) => ({ day: dayOf(s.at), status: s.status }));
    out.sessions = { attended: rows.filter((r) => r.status === 'attended').length, missed: rows.filter((r) => r.status === 'missed').length, cancelled: rows.filter((r) => r.status === 'cancelled').length, rows };
  }
  if (want.has('checkins')) {
    const mine = (f.checkIns ?? []).filter((c) => c.memberId === memberId && inRange(c.day));
    const weeks = new Map<string, { mood: number[]; craving: number[] }>();
    for (const c of mine) {
      const w = weeks.get(weekOf(c.day)) ?? { mood: [], craving: [] };
      if (typeof c.mood === 'number') w.mood.push(c.mood);
      if (typeof c.craving === 'number') w.craving.push(c.craving);
      weeks.set(weekOf(c.day), w);
    }
    out.checkins = {
      count: mine.length,
      weeks: [...weeks.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([week, w]) => ({ week, count: Math.max(w.mood.length, w.craving.length), mood: avg(w.mood), craving: avg(w.craving) })),
    };
  }
  if (want.has('plan')) {
    out.plan = {
      boundaries: (f.boundaries ?? []).map((b) => {
        const log = (b.log ?? []).filter((l) => inRange(l.day));
        return { ifText: b.ifText, thenText: b.thenText, held: log.filter((l) => l.held).length, notHeld: log.filter((l) => !l.held).length };
      }),
      goals: (f.goals ?? []).filter((g) => g.ownerId === memberId || g.ownerId === 'family')
        .map((g) => ({ title: g.title, done: (g.steps ?? []).filter((s) => s.done).length, total: (g.steps ?? []).length })),
    };
  }
  return out;
}

export interface ReportMeta {
  practice: string;
  person: string;
  familyName: string;
  from: string;
  to: string;
  recipient: string;
  madeOn: string;
  madeBy: string;
  signedName: string;
  /** Day keys (YYYY-MM-DD), like from, to, madeOn and validUntil. */
  signedOn: string;
  validUntil: string;
  summary?: string;
}

/** Escapes text for HTML (element content and attribute values). */
export function esc(s: unknown): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const CSS = `
*{box-sizing:border-box}
body{font-family:-apple-system,"Helvetica Neue",Helvetica,Arial,sans-serif;color:#1f2933;margin:0;padding:32px;font-size:12.5px;line-height:1.45}
header{border-bottom:2px solid #2f6f8f;padding-bottom:12px;margin-bottom:18px}
.practice{font-size:13px;font-weight:700;color:#2f6f8f;text-transform:uppercase;letter-spacing:.06em}
h1{font-size:24px;margin:4px 0 8px}
.meta{margin:0;color:#3e4c59}
.meta div{margin:1px 0}
h2{font-size:15px;margin:22px 0 6px;color:#1f2933;border-bottom:1px solid #d9e2ec;padding-bottom:4px}
p{margin:4px 0}
table{width:100%;border-collapse:collapse;margin-top:6px}
th,td{text-align:left;padding:5px 6px;border-bottom:1px solid #e4e7eb;vertical-align:top}
th{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#52606d;background:#f5f7fa}
.none{color:#7b8794;font-style:italic}
.summary{white-space:normal;background:#f5f7fa;border-radius:6px;padding:10px 12px}
footer{margin-top:28px;border-top:1px solid #d9e2ec;padding-top:10px;color:#52606d;font-size:11px}
section{page-break-inside:auto}
tr{page-break-inside:avoid}
`;

function table(heads: string[], rows: string[][]): string {
  return `<table><thead><tr>${heads.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;
}

/** The report as one self-contained HTML page (inline CSS, nothing loaded from anywhere), in the order of the sections. */
export function reportHtml(model: ReportModel, meta: ReportMeta, t: Translate, fmtDay: (day: string) => string): string {
  const p = (s: string) => `<p>${esc(s)}</p>`;
  const none = (s: string) => `<p class="none">${esc(s)}</p>`;
  const parts: string[] = [];
  const sec = (key: ReportSection, body: string) => parts.push(`<section><h2>${esc(t(`sections.${key}`))}</h2>${body}</section>`);
  for (const key of REPORT_SECTIONS) {
    if (key === 'meetings' && model.meetings) {
      const m = model.meetings;
      sec(key, p(t('pdf.meetingsCount', { count: m.count })) + (m.rows.length
        ? table([t('pdf.date'), t('pdf.type'), t('pdf.meeting')], m.rows.map((r) => [fmtDay(r.day), t(`meetings:types.${r.type}`, { defaultValue: r.type }), r.name]))
        : none(t('pdf.noneInRange'))));
    }
    if (key === 'tests' && model.tests) {
      const rows = model.tests.rows;
      sec(key, rows.length
        ? table([t('pdf.date'), t('pdf.kind'), t('pdf.where'), t('pdf.result'), t('pdf.substances')], rows.map((r) => [
            fmtDay(r.day), t(`tests:kinds.${r.kind}`, { defaultValue: r.kind }), t(`tests:sources.${r.source}`, { defaultValue: r.source }),
            t(`tests:results.${r.result}`, { defaultValue: r.result }), r.substances.map((s) => t(`tests:substances.${s}`, { defaultValue: s })).join(', ') || t('pdf.dash'),
          ]))
        : none(t('pdf.noneInRange')));
    }
    if (key === 'appointments' && model.appointments) {
      const a = model.appointments;
      sec(key, p(t('pdf.apptCounts', { kept: a.kept, missed: a.missed })) + (a.rows.length
        ? table([t('pdf.date'), t('pdf.appointment'), t('pdf.status')], a.rows.map((r) => [fmtDay(r.day), r.name, t(`pdf.apptStatus.${r.status}`, { defaultValue: r.status })]))
        : none(t('pdf.noneInRange'))));
    }
    if (key === 'sessions' && model.sessions) {
      const s = model.sessions;
      sec(key, p(t('pdf.sessionCounts', { attended: s.attended, missed: s.missed, cancelled: s.cancelled })) + (s.rows.length
        ? table([t('pdf.date'), t('pdf.status')], s.rows.map((r) => [fmtDay(r.day), t(`pdf.sessionStatus.${r.status}`, { defaultValue: r.status })]))
        : none(t('pdf.noneInRange'))));
    }
    if (key === 'checkins' && model.checkins) {
      const c = model.checkins;
      sec(key, p(t('pdf.checkinsCount', { count: c.count })) + (c.weeks.length
        ? table([t('pdf.week'), t('pdf.checkins'), t('pdf.mood'), t('pdf.craving')], c.weeks.map((w) => [
            t('pdf.weekOf', { date: fmtDay(w.week) }), String(w.count), w.mood === null ? t('pdf.dash') : String(w.mood), w.craving === null ? t('pdf.dash') : String(w.craving),
          ])) + p(t('pdf.scales'))
        : none(t('pdf.noneInRange'))));
    }
    if (key === 'plan' && model.plan) {
      const pl = model.plan;
      const boundaries = pl.boundaries.length
        ? table([t('pdf.boundary'), t('pdf.held'), t('pdf.notHeld')], pl.boundaries.map((b) => [t('pdf.ifThen', { if: b.ifText, then: b.thenText }), String(b.held), String(b.notHeld)]))
        : none(t('pdf.noBoundaries'));
      const goals = pl.goals.length
        ? table([t('pdf.goal'), t('pdf.steps')], pl.goals.map((g) => [g.title, t('pdf.stepsDone', { done: g.done, total: g.total })]))
        : none(t('pdf.noGoals'));
      sec(key, `<p><strong>${esc(t('pdf.boundaries'))}</strong></p>${boundaries}<p><strong>${esc(t('pdf.goals', { date: fmtDay(meta.to) }))}</strong></p>${goals}`);
    }
  }
  const summary = (meta.summary ?? '').trim();
  const summaryHtml = summary
    ? `<section><h2>${esc(t('pdf.summary'))}</h2><div class="summary">${esc(summary).replace(/\r?\n/g, '<br>')}</div><p class="none">${esc(t('pdf.summaryBy', { name: meta.madeBy }))}</p></section>`
    : '';
  const lang = esc(t('pdf.lang'));
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(t('pdf.docTitle', { name: meta.person }))}</title><style>${CSS}</style></head><body>
<header><div class="practice">${esc(meta.practice)}</div><h1>${esc(t('pdf.title'))}</h1><div class="meta">
<div>${esc(t('pdf.about', { name: meta.person, family: meta.familyName }))}</div>
<div>${esc(t('pdf.range', { from: fmtDay(meta.from), to: fmtDay(meta.to) }))}</div>
<div>${esc(t('pdf.preparedFor', { recipient: meta.recipient }))}</div>
<div>${esc(t('pdf.madeOn', { date: fmtDay(meta.madeOn), name: meta.madeBy }))}</div>
</div></header>
${parts.join('\n')}
${summaryHtml}
<footer><p>${esc(t('pdf.authorized', { name: meta.signedName, date: fmtDay(meta.signedOn), recipient: meta.recipient, until: fmtDay(meta.validUntil) }))}</p><p>${esc(t('pdf.madeWith'))}</p></footer>
</body></html>`;
}
