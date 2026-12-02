/* eslint-disable @typescript-eslint/no-explicit-any */
import { serverNowMs } from '@/lib/serverClock';
import type { AccessEntry, CareHandoff, CareMessage, HistoryGrant, CareSession, CareTask, FamilyLink, Organization, ProNote, Scopes, Staff } from '@/types';

type Row = Record<string, any>;
const ts = (v: string | null | undefined) => (v ? new Date(v).toISOString() : undefined);
const opt = <T,>(v: T | null | undefined): T | undefined => (v === null ? undefined : v);

export const DEFAULT_SCOPES: Scopes = { money: true, meetings: true, appointments: true, meds: true, tests: true, plan: true, checkins: true, chat: false };

/**
 * Whether the server lets a practice see an area: its scope_on (20261101000000_whole_app_audit.sql), read the same way.
 * Only a key that is there and true-like ('true', 'yes', 'on', '1' and their starts, or JSON true) is on; a missing key
 * is off. The link's switches show exactly that (December 2: a missing key showed "on" from the new-link defaults while
 * the practice couldn't see the area).
 */
export function scopeOn(scopes: unknown, key: string): boolean {
  const v = scopes && typeof scopes === 'object' && !Array.isArray(scopes) ? (scopes as Row)[key] : undefined;
  if (v === null || v === undefined || typeof v === 'object') return false;
  return ['t', 'tr', 'tru', 'true', 'y', 'ye', 'yes', 'on', '1'].includes(String(v).replace(/^[ \t\n\r\v\f]+|[ \t\n\r\v\f]+$/g, '').toLowerCase());
}
const scopesFrom = (raw: unknown): Scopes => Object.fromEntries(Object.keys(DEFAULT_SCOPES).map((k) => [k, scopeOn(raw, k)])) as Scopes;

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
export const staffFrom = (r: Row): Staff => ({ id: r.id, orgId: r.org_id, name: r.name, title: r.title ?? '', role: r.role, status: r.status, userId: opt(r.user_id), digest: r.digest !== false });
export const linkFrom = (r: Row): FamilyLink => ({
  id: r.id, familyId: r.family_id, orgId: r.org_id, status: r.status, scopes: scopesFrom(r.scopes),
  leadStaffId: opt(r.lead_staff_id), guidance: r.guidance ?? '', createdAt: ts(r.created_at)!, kind: r.kind ?? 'ongoing', expiresAt: ts(r.expires_at),
  revokedAt: ts(r.revoked_at), endedBy: opt(r.ended_by), endNote: opt(r.end_note), aiAllowed: !!r.ai_allowed, connectedAt: ts(r.connected_at), connectedBy: r.connected_by ?? undefined,
  careEndedAt: ts(r.care_ended_at), careEndedBy: opt(r.care_ended_by), careEndNote: opt(r.care_end_note),
});

/** One practice on the family's care journey: when it started, and when and how it ended (none while current). */
export interface JourneyStep {
  id: string;
  orgId: string;
  createdAt: string;
  current: boolean;
  endedAt?: string;
  endedBy?: FamilyLink['endedBy'];
  endNote?: string;
}

/**
 * The family's ongoing care, oldest first. A crisis row that took over a practice's ended ongoing care (an SOS with that
 * practice afterwards) still shows that care as a past step, from its own care_ended_* columns.
 */
export function journeySteps(links: FamilyLink[]): JourneyStep[] {
  const steps: JourneyStep[] = [];
  for (const l of links) {
    if ((l.kind ?? 'ongoing') === 'ongoing') {
      // Reconnecting starts a new stretch of care: it runs from then, not from the first connection.
      steps.push({ id: l.id, orgId: l.orgId, createdAt: l.connectedAt ?? l.createdAt, current: l.status === 'active', endedAt: l.revokedAt, endedBy: l.endedBy, endNote: l.endNote });
    } else if (l.kind === 'crisis' && l.careEndedAt) {
      steps.push({ id: l.id, orgId: l.orgId, createdAt: l.createdAt, current: false, endedAt: l.careEndedAt, endedBy: l.careEndedBy, endNote: l.careEndNote });
    }
  }
  return steps.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Whether the family has a care journey to show (an ongoing practice, or ended care an SOS session took over). */
export const hasCareJourney = (links: FamilyLink[]) => journeySteps(links).length > 0;

/**
 * Active, and (for 24-hour crisis sessions) not yet expired. `now` is this device's time (Date.now(), useNow());
 * the expiry is the server's, so it is compared with the server's clock (serverClock.ts): a phone whose clock runs
 * ahead doesn't end a fresh session early.
 */
export const isLinkLive = (l: FamilyLink, now = Date.now()) => l.status === 'active' && (!l.expiresAt || new Date(l.expiresAt).getTime() > serverNowMs(now));
// The server clock for the stores, which read it with every load (sync.ts, proSync.ts).
export { serverNowMs, syncServerClock } from '@/lib/serverClock';

export const taskFrom = (r: Row): CareTask => ({
  id: r.id, familyId: r.family_id, orgId: r.org_id, assignedMemberId: opt(r.assigned_member_id), title: r.title, detail: opt(r.detail),
  dueDay: opt(r.due_day), createdByStaffId: opt(r.created_by_staff_id), createdAt: ts(r.created_at)!, doneAt: ts(r.done_at), doneByMemberId: opt(r.done_by_member_id),
});
export const taskTo = (x: CareTask): Row => ({
  id: x.id, family_id: x.familyId, org_id: x.orgId, assigned_member_id: x.assignedMemberId ?? null, title: x.title, detail: x.detail ?? null,
  due_day: x.dueDay ?? null, created_by_staff_id: x.createdByStaffId ?? null, done_at: x.doneAt ?? null,
});

/**
 * The sender of a practice's message whose staff member has been removed since (remove_staff, account deletion, a
 * deleted practice): sender_staff_id is set null on delete. A family member's own messages leave with them
 * (delete_account_membership, the admin's member.remove) and removing a member keeps their row, so a message with no
 * sender is taken as the practice's. It stays on the practice's side: answered, counted as a reply, never "the family".
 *
 * Known limit: the admin's member.remove released before this deleted only the member's row, so a family member
 * removed that way left care messages with no sender behind (sender_member_id set null on delete). A care message
 * always carries its practice (org_id), so those can't be told apart from a removed staff member's and read as the
 * practice's too. Family chat can tell them apart (see FORMER_MEMBER_ID).
 */
export const FORMER_STAFF_ID = 'former-staff';
export const isFormerStaff = (staffId?: string): boolean => staffId === FORMER_STAFF_ID;
/**
 * The poster of a family chat message whose family member was deleted by the admin's earlier member.remove (it left
 * their chat rows behind with member_id set null). The server sets org_id on every professional's post, so a chat row
 * with no member, no staff member and no practice, that isn't a pause notice, was a family member's. (A deleted
 * practice's posts lose org_id too and land here: an accepted edge.) It shows as a former family member's message,
 * never a notice and never the practice's.
 */
export const FORMER_MEMBER_ID = 'former-member';
export const isFormerMember = (memberId?: string): boolean => memberId === FORMER_MEMBER_ID;

export const messageFrom = (r: Row): CareMessage => ({
  id: r.id, familyId: r.family_id, orgId: r.org_id, senderMemberId: opt(r.sender_member_id),
  senderStaffId: r.sender_staff_id ?? (r.sender_member_id ? undefined : FORMER_STAFF_ID), text: r.text, at: ts(r.at)!, urgent: !!r.urgent, hiddenFromRecovery: !!r.hidden_from_recovery, answersMemberId: r.answers_member ?? undefined,
});
export const messageTo = (x: CareMessage): Row => ({
  id: x.id, family_id: x.familyId, org_id: x.orgId, sender_member_id: x.senderMemberId ?? null,
  sender_staff_id: x.senderStaffId && !isFormerStaff(x.senderStaffId) ? x.senderStaffId : null, text: x.text, urgent: !!x.urgent,
  ...(x.audience ? { audience_choice: x.audience } : {}), ...(x.answersMemberId ? { answers_member: x.answersMemberId } : {}),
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
