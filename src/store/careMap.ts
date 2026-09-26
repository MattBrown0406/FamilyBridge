/* eslint-disable @typescript-eslint/no-explicit-any */
import type { AccessEntry, CareHandoff, CareMessage, HistoryGrant, CareSession, CareTask, FamilyLink, Organization, ProNote, Scopes, Staff } from '@/types';

type Row = Record<string, any>;
const ts = (v: string | null | undefined) => (v ? new Date(v).toISOString() : undefined);
const opt = <T,>(v: T | null | undefined): T | undefined => (v === null ? undefined : v);

export const DEFAULT_SCOPES: Scopes = { money: true, meetings: true, appointments: true, meds: true, tests: true, plan: true, checkins: true, chat: false };

export const orgFrom = (r: Row): Organization => ({
  id: r.id, name: r.name, kind: r.kind, connectCode: opt(r.connect_code), staffCode: opt(r.staff_code), isCrisisLine: !!r.is_crisis_line,
  brandName: opt(r.brand_name), brandLogoPath: opt(r.brand_logo_path), brandPrimary: opt(r.brand_primary), brandAccent: opt(r.brand_accent), whiteLabelUntil: ts(r.white_label_until),
  plan: r.plan ?? undefined, planUntil: ts(r.plan_until), billingPeriod: r.billing_period ?? undefined,
});
export const handoffFrom = (r: Row): CareHandoff => ({
  id: r.id, familyId: r.family_id, fromOrgId: opt(r.from_org), toOrgId: r.to_org, fromOrgName: r.from_org_name, toOrgName: r.to_org_name, toOrgKind: r.to_org_kind,
  note: r.note ?? '', includeHistory: r.include_history, includeNotes: r.include_notes, endMyCare: r.end_my_care, status: r.status, decidedAt: ts(r.decided_at), createdAt: ts(r.created_at)!, kind: r.kind ?? 'handoff',
});
export const grantFrom = (r: Row): HistoryGrant => ({ familyId: r.family_id, orgId: r.org_id, sourceOrgId: r.source_org, sourceOrgName: r.source_org_name, includeNotes: r.include_notes, grantedAt: ts(r.granted_at)! });
export const staffFrom = (r: Row): Staff => ({ id: r.id, orgId: r.org_id, name: r.name, title: r.title ?? '', role: r.role, status: r.status, userId: opt(r.user_id) });
export const linkFrom = (r: Row): FamilyLink => ({
  id: r.id, familyId: r.family_id, orgId: r.org_id, status: r.status, scopes: { ...DEFAULT_SCOPES, ...(r.scopes ?? {}) },
  leadStaffId: opt(r.lead_staff_id), guidance: r.guidance ?? '', createdAt: ts(r.created_at)!, kind: r.kind ?? 'ongoing', expiresAt: ts(r.expires_at),
  revokedAt: ts(r.revoked_at), endedBy: opt(r.ended_by), endNote: opt(r.end_note),
});

/** Active, and (for 24-hour crisis sessions) not yet expired. */
export const isLinkLive = (l: FamilyLink, now = Date.now()) => l.status === 'active' && (!l.expiresAt || new Date(l.expiresAt).getTime() > now);

export const taskFrom = (r: Row): CareTask => ({
  id: r.id, familyId: r.family_id, orgId: r.org_id, assignedMemberId: opt(r.assigned_member_id), title: r.title, detail: opt(r.detail),
  dueDay: opt(r.due_day), createdByStaffId: opt(r.created_by_staff_id), createdAt: ts(r.created_at)!, doneAt: ts(r.done_at), doneByMemberId: opt(r.done_by_member_id),
});
export const taskTo = (x: CareTask): Row => ({
  id: x.id, family_id: x.familyId, org_id: x.orgId, assigned_member_id: x.assignedMemberId ?? null, title: x.title, detail: x.detail ?? null,
  due_day: x.dueDay ?? null, created_by_staff_id: x.createdByStaffId ?? null, done_at: x.doneAt ?? null,
});

export const messageFrom = (r: Row): CareMessage => ({
  id: r.id, familyId: r.family_id, orgId: r.org_id, senderMemberId: opt(r.sender_member_id), senderStaffId: opt(r.sender_staff_id), text: r.text, at: ts(r.at)!, urgent: !!r.urgent,
});
export const messageTo = (x: CareMessage): Row => ({
  id: x.id, family_id: x.familyId, org_id: x.orgId, sender_member_id: x.senderMemberId ?? null, sender_staff_id: x.senderStaffId ?? null, text: x.text, urgent: !!x.urgent,
});

export const sessionFrom = (r: Row): CareSession => ({
  id: r.id, familyId: r.family_id, orgId: r.org_id, staffId: opt(r.staff_id), at: ts(r.at)!, kind: r.kind, status: r.status, summary: opt(r.summary),
});
export const sessionTo = (x: CareSession): Row => ({
  id: x.id, family_id: x.familyId, org_id: x.orgId, staff_id: x.staffId ?? null, at: x.at, kind: x.kind, status: x.status, summary: x.summary ?? null,
});

export const noteFrom = (r: Row): ProNote => ({ id: r.id, familyId: r.family_id, orgId: r.org_id, authorStaffId: opt(r.author_staff_id), body: r.body, createdAt: ts(r.created_at)! });
export const noteTo = (x: ProNote): Row => ({ id: x.id, family_id: x.familyId, org_id: x.orgId, author_staff_id: x.authorStaffId ?? null, body: x.body });

export const accessFrom = (r: Row): AccessEntry => ({ id: r.id, familyId: r.family_id, orgId: r.org_id, staffId: opt(r.staff_id), action: r.action, at: ts(r.at)! });
