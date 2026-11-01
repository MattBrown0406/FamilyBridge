import i18n from '@/i18n';
import { friendlyError } from '@/lib/errors';
import type { CareHandoff, Organization } from '@/types';

/** A failed handoff, cancel or complete-care call in the person's language — never raw server or Postgres text. */
export function handoffError(e: unknown): string {
  const raw = (e as { message?: unknown } | null)?.message;
  const message = typeof raw === 'string' ? raw : null;
  if (message?.includes('already pending')) return i18n.t('pro:journey.alreadyPending');
  // create_handoff / complete_care work only on an ongoing link (not a 24-hour SOS session, or a link that ended).
  if (message?.trim() === 'not your family') return i18n.t('pro:journey.notOngoing');
  return friendlyError(message);
}

/**
 * A pending invitation or referral to this practice for this family. invite_to_practice refuses ('already pending') on
 * any pending handoff to the practice, its own invite or another practice's referral.
 */
export function pendingToPractice(handoffs: CareHandoff[] | undefined, familyId: string, orgId: string): CareHandoff | undefined {
  return (handoffs ?? []).find((h) => h.familyId === familyId && h.toOrgId === orgId && h.status === 'pending');
}

/** A failed "Invite to become a client": already invited/referred or already a client says so (and reloads); others are friendly text. */
export function inviteFailure(e: unknown): { text: string; reload: boolean } {
  const raw = (e as { message?: unknown } | null)?.message;
  const message = typeof raw === 'string' ? raw : null;
  if (message && /already pending|already a client/i.test(message)) return { text: i18n.t('pro:invite.already'), reload: true };
  return { text: friendlyError(message), reload: false };
}

/** Refer and Complete care are offered only on ongoing care: create_handoff and complete_care refuse a 24-hour SOS (crisis) link. */
export const offersReferAndComplete = (link: { kind?: string }) => (link.kind ?? 'ongoing') === 'ongoing';

/** On an SOS case's Journey tab: point to "Invite to become a client", or, once an invite or referral waits, say so. */
export const crisisJourneyKey = (handoffs: CareHandoff[] | undefined, familyId: string, orgId: string) =>
  pendingToPractice(handoffs, familyId, orgId) ? 'journey.crisisPending' : 'journey.crisisOnly';

/**
 * A failed cancel: what to say, and whether to reload. cancel_handoff says 'not found' once the handoff is no longer
 * pending (the family already decided, or it was cancelled elsewhere): that is "already handled", and the list reloads
 * so it shows what happened.
 */
export function cancelFailure(e: unknown): { text: string; reload: boolean } {
  const raw = (e as { message?: unknown } | null)?.message;
  const message = typeof raw === 'string' ? raw : '';
  if (/^not found$|not pending|no pending request/i.test(message.trim())) return { text: i18n.t('common:errors.alreadyHandled'), reload: true };
  return { text: handoffError(e), reload: false };
}

/** What a practice-code lookup found: the practice to refer to, or why not. A failed lookup (offline) is that error, not "no practice matches". */
export function previewOutcome(
  data: unknown,
  error: { message?: string } | null,
  ownOrgId: string,
): { target: Organization | null; err: string | null } {
  if (error) return { target: null, err: friendlyError(error.message) };
  const r = (data as { id: string; name: string; kind: Organization['kind'] }[] | null)?.[0];
  if (!r) return { target: null, err: i18n.t('careTeam:connect.notFound') };
  if (r.id === ownOrgId) return { target: null, err: i18n.t('pro:journey.notYourself') };
  return { target: { id: r.id, name: r.name, kind: r.kind }, err: null };
}
