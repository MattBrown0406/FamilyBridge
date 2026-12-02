import { isLinkLive, serverNowMs } from '@/store/careMap';
import { SCOPES, type CareHandoff, type ChatRelease, type FamilyCare, type FamilyLink, type FamilyState, type Member, type Organization, type Scopes } from '@/types';

/**
 * A practice that pays for a family (its plan includes the family's Family Plus) sees the family's records without the
 * Privacy switches: the family-wide areas while it pays, and each person's own writing (chat messages, conversation
 * notes, outreach drafts), location check-ins, medications and private documents under that person's own release.
 * The database decides (pro_can_view, pro_member_released); these mirror it for what the app says and shows.
 */

/**
 * The release's wording version: a change to the form in locales/<lang>/careTeam.json (release.p1–p8, familyWide)
 * bumps it, and the earlier wording is kept under releaseVersions.v<n> so what someone signed stays on record.
 * 2 (7.0): p6 says where to take it back now (Life, Our Professionals; it was Tools).
 */
export const RELEASE_FORM_VERSION = 2;

/** Every area off: what a connection to a paying practice is saved with (the switches decide only if its plan lapses). */
export const NOTHING_SHARED = Object.fromEntries(SCOPES.map((s) => [s, false])) as Scopes;

/** Every area on: what a practice that pays for the family sees (personal items still by release). */
export const ALL_SCOPES = Object.fromEntries(SCOPES.map((s) => [s, true])) as Scopes;

/** A practice whose plan lapses has 3 days to renew before it stops counting as paid (org_plan_active). */
export const PLAN_GRACE_MS = 3 * 864e5;

/** The practice's plan is paid and current, or within its 3 days to renew (as org_plan_active reads them). */
export const orgPaid = (org: Pick<Organization, 'plan' | 'planUntil'> | undefined, now = Date.now()) =>
  !!org && !!org.plan && org.plan !== 'none' && !!org.planUntil && new Date(org.planUntil).getTime() + PLAN_GRACE_MS > serverNowMs(now);

/** The plan ended but the 3 days to renew haven't: when they run out (ms), or null. */
export function planGraceEnds(org: Pick<Organization, 'plan' | 'planUntil'> | undefined, now = Date.now()): number | null {
  if (!org?.plan || org.plan === 'none' || !org.planUntil) return null;
  const end = new Date(org.planUntil).getTime();
  const t = serverNowMs(now);
  return end <= t && t < end + PLAN_GRACE_MS ? end + PLAN_GRACE_MS : null;
}

/** The plan ended more than 3 days ago (the practice paid once and didn't renew). */
export const planEnded = (org: Pick<Organization, 'plan' | 'planUntil'> | undefined, now = Date.now()) =>
  !!org?.plan && org.plan !== 'none' && !!org.planUntil && new Date(org.planUntil).getTime() + PLAN_GRACE_MS <= serverNowMs(now);

/** Practice side: a live, ongoing link to a practice that pays is licensed, and every area counts as shared. */
export function licensedLink(link: FamilyLink, paid: boolean, now = Date.now()): FamilyLink {
  return paid && (link.kind ?? 'ongoing') === 'ongoing' && isLinkLive(link, now) ? { ...link, licensed: true, aiAllowed: true, scopes: ALL_SCOPES } : link;
}

/**
 * The switches a referral's (or an invitation's) review starts from, until the family touches one:
 * - the family already works with the receiving practice: what that practice can see now (Accept writes over it);
 * - else, a referral: what the sending practice's switches say. Not when the sender pays for the family: its link is
 *   saved with every switch off (it sees the family by its licence, not the switches), and carrying those over would
 *   hand the next practice a file with everything locked. Then, as for an invitation: the usual defaults.
 * decide_handoff falls back the same way when no switches are sent (supabase/migrations/20261202000100_pro_fixes.sql).
 */
export function handoffStartScopes(h: Pick<CareHandoff, 'kind' | 'fromOrgId' | 'toOrgId'>, care: Pick<FamilyCare, 'links'> & { orgs?: FamilyCare['orgs'] }, defaults: Scopes, now = Date.now()): Scopes {
  const existing = care.links.find((l) => l.orgId === h.toOrgId && l.kind !== 'crisis' && isLinkLive(l, now));
  if (existing) return existing.scopes;
  const from = h.kind === 'invite' ? undefined : care.links.find((l) => l.orgId === h.fromOrgId);
  if (!from?.scopes) return defaults;
  const fromLicensed = (from.kind ?? 'ongoing') === 'ongoing' && orgPaid((care.orgs ?? []).find((o) => o.id === from.orgId), now);
  return fromLicensed ? defaults : from.scopes;
}

/** A practice that pays for this family, as the family sees it. */
export interface LicensedPractice {
  orgId: string;
  name: string;
  link: FamilyLink;
}

/**
 * Family side: every practice the family is connected to (ongoing, live) whose plan is paid and current, as the server
 * counts them (pro_licensed). Usually one; a family can be with two paying practices at once.
 */
export function licensedPractices(state: Pick<FamilyState, 'care'> | undefined, now = Date.now()): LicensedPractice[] {
  const care = state?.care;
  if (!care) return [];
  return care.links
    .filter((l) => (l.kind ?? 'ongoing') === 'ongoing' && isLinkLive(l, now))
    .map((link) => ({ link, org: care.orgs.find((o) => o.id === link.orgId) }))
    .filter((x) => orgPaid(x.org, now))
    .map(({ link, org }) => ({ orgId: link.orgId, name: org!.brandName || org!.name, link }));
}

/** The paying practice with this id (or the first one), if any. */
export const licensedPractice = (state: Pick<FamilyState, 'care'> | undefined, orgId?: string, now = Date.now()): LicensedPractice | null =>
  licensedPractices(state, now).find((p) => !orgId || p.orgId === orgId) ?? null;

/** A member's standing answer to a practice's release (undefined: not answered). */
export const currentRelease = (releases: ChatRelease[] | undefined, memberId: string, orgId: string): ChatRelease | undefined =>
  (releases ?? [])
    .filter((r) => r.memberId === memberId && r.orgId === orgId && !r.endedAt)
    .sort((a, b) => b.answeredAt.localeCompare(a.answeredAt))[0];

/** Whether what a member wrote at `at` reaches the practice: their release stood then. */
export const releasedAt = (releases: ChatRelease[] | undefined, memberId: string | undefined, orgId: string, at: string) =>
  !!memberId &&
  (releases ?? []).some((r) => r.memberId === memberId && r.orgId === orgId && r.answer === 'signed' && Date.parse(r.answeredAt) <= Date.parse(at) && (!r.endedAt || Date.parse(at) < Date.parse(r.endedAt)));

/**
 * Who has a say: active members with an account (an entry with no app can't sign, and nothing of theirs is written).
 * The demo has no accounts at all: there everyone in it counts.
 */
export function releaseSigners(members: Member[]) {
  const accounts = members.some((m) => !!m.userId);
  return members.filter((m) => (m.status ?? 'active') === 'active' && !m.left && (!!m.userId || !accounts));
}

/** Everyone with a say has signed this practice's release (Family Insights, which sum up everyone, reach it then). */
export function everyoneReleased(members: Member[], releases: ChatRelease[] | undefined, orgId: string) {
  const { declined, waiting } = releaseStatus(members, releases, orgId);
  return declined.length === 0 && waiting.length === 0;
}

/** The family split by their standing answers to this practice. */
export function releaseStatus(members: Member[], releases: ChatRelease[] | undefined, orgId: string) {
  const shared: Member[] = [];
  const declined: Member[] = [];
  const waiting: Member[] = [];
  for (const m of releaseSigners(members)) {
    const r = currentRelease(releases, m.id, orgId);
    (r?.answer === 'signed' ? shared : r ? declined : waiting).push(m);
  }
  return { shared, declined, waiting };
}
