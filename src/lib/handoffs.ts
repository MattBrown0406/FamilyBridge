import i18n from '@/i18n';
import { friendlyError } from '@/lib/errors';
import { serverNowMs } from '@/lib/serverClock';
import type { CareHandoff, FamilyLink, Organization } from '@/types';

/** A failed handoff, cancel or complete-care call in the person's language — never raw server or Postgres text. */
export function handoffError(e: unknown): string {
  const raw = (e as { message?: unknown } | null)?.message;
  const message = typeof raw === 'string' ? raw : null;
  if (message?.includes('already pending')) return i18n.t('pro:journey.alreadyPending');
  // create_handoff / complete_care work only on an ongoing link (not a 24-hour SOS session, or a link that ended).
  if (message?.trim() === 'not your family') return i18n.t('pro:journey.notOngoing');
  // A practice code that changed between Look up and Send: the practice-facing words, not the family-facing ones.
  if (message && /invalid connect code/i.test(message)) return i18n.t('pro:journey.codeNotFound');
  return friendlyError(message);
}

/**
 * A pending invitation or referral to this practice for this family. invite_to_practice refuses ('already pending') on
 * any pending handoff to the practice, its own invite or another practice's referral.
 */
export function pendingToPractice(handoffs: CareHandoff[] | undefined, familyId: string, orgId: string): CareHandoff | undefined {
  return current(handoffs).find((h) => h.familyId === familyId && h.toOrgId === orgId && h.status === 'pending');
}

/**
 * Handoffs this practice cancelled in this session. Until a read shows them no longer pending (the reload after a cancel
 * can fail, and practices get no live updates for handoffs), they read as cancelled, so a stale Cancel can't come back.
 */
const cancelledHere = new Set<string>();

/** The handoffs as this session knows them: ones it cancelled read as cancelled until the server's read agrees. */
function current(handoffs: CareHandoff[] | undefined): CareHandoff[] {
  const out: CareHandoff[] = [];
  for (const h of handoffs ?? []) {
    if (!cancelledHere.has(h.id)) out.push(h);
    else if (h.status === 'pending') out.push({ ...h, status: 'cancelled' });
    else {
      cancelledHere.delete(h.id);
      out.push(h);
    }
  }
  return out;
}

/**
 * Families this practice was told already have a pending handoff to it ('already pending' from invite_to_practice), with
 * when it was told. Another practice's pending referral is hidden from the receiving practice until accepted (RLS), so
 * this is the only sign of it; kept for the session.
 */
const toldPending = new Map<string, number>();
const pendingKey = (familyId: string, orgId: string) => `${familyId}:${orgId}`;

/** When this practice itself sent an invite to a family in this session (the read may not show it yet). */
const ownInviteSentAt = new Map<string, { at: number; known: Set<string> }>();
/** How long a just-sent own invite explains an 'already pending' answer while the read catches up. */
const OWN_INVITE_WINDOW_MS = 10 * 60e3;

/** Test hook: forget what invite refusals said and which invites were sent. */
export const forgetToldPending = () => {
  toldPending.clear();
  ownInviteSentAt.clear();
  cancelledHere.clear();
};

/**
 * This practice sent (true) or cancelled (false) its own invite to the family. `visible` is the handoff list it could
 * see when sending: its own earlier invites in it are not the new one, so they never count as the new one decided.
 */
export function noteOwnInvite(familyId: string, orgId: string, sent: boolean, now = Date.now(), visible?: CareHandoff[]) {
  const key = pendingKey(familyId, orgId);
  if (!sent) return void ownInviteSentAt.delete(key);
  const known = new Set((visible ?? []).filter((h) => h.familyId === familyId && h.kind === 'invite' && h.fromOrgId === orgId && h.toOrgId === orgId).map((h) => h.id));
  ownInviteSentAt.set(key, { at: now, known });
}

/**
 * What waits at this practice for this family: a pending handoff it can see, or one invite_to_practice said exists.
 * The remembered one is dropped once the link is ongoing or a handoff to this practice shows up (pending, or decided
 * after the refusal).
 */
export function waitingAtPractice(
  handoffs: CareHandoff[] | undefined,
  familyId: string,
  orgId: string,
  linkKind?: string,
  now = Date.now(),
): { kind: 'invite' | 'handoff' } | undefined {
  const key = pendingKey(familyId, orgId);
  const told = toldPending.get(key);
  const real = pendingToPractice(handoffs, familyId, orgId);
  if (told !== undefined) {
    const appeared = (handoffs ?? []).some(
      (h) => h.familyId === familyId && h.toOrgId === orgId && (h.status === 'pending' || new Date(h.decidedAt ?? h.createdAt).getTime() >= told),
    );
    if ((linkKind ?? 'ongoing') === 'ongoing' || appeared) toldPending.delete(key);
  }
  if (real) return { kind: real.kind ?? 'handoff' };
  // Its own invite was just sent and the read doesn't show it yet (slow or failed reload): it waits all the same.
  const sent = ownInviteSentAt.get(key);
  if (sent !== undefined) {
    // A read showing that invite decided (one not already visible when it was sent, created since then give or take clock
    // drift), an ongoing link, or the window passing ends it.
    const decided = current(handoffs).some(
      (h) =>
        h.familyId === familyId && h.kind === 'invite' && h.fromOrgId === orgId && h.toOrgId === orgId &&
        !sent.known.has(h.id) && new Date(h.createdAt).getTime() >= sent.at - 5 * 60e3,
    );
    if (decided || (linkKind ?? 'ongoing') === 'ongoing' || now - sent.at >= OWN_INVITE_WINDOW_MS) ownInviteSentAt.delete(key);
    else return { kind: 'invite' };
  }
  return toldPending.has(key) ? { kind: 'handoff' } : undefined;
}

/**
 * A failed "Invite to become a client": already invited/referred or already a client says so (and reloads); others are
 * friendly text. 'already pending' is remembered for this family and practice (see waitingAtPractice).
 */
export function inviteFailure(
  e: unknown,
  at?: { familyId: string; orgId: string; handoffs?: CareHandoff[] },
  now = Date.now(),
): { text: string; reload: boolean } {
  const raw = (e as { message?: unknown } | null)?.message;
  const message = typeof raw === 'string' ? raw : null;
  if (message && /already pending/i.test(message) && at) {
    const key = pendingKey(at.familyId, at.orgId);
    // The practice's own invite (visible, or just sent and not read back yet) explains it: not another practice's referral.
    const own = pendingToPractice(at.handoffs, at.familyId, at.orgId);
    const ownVisible = own?.kind === 'invite' && own.fromOrgId === at.orgId;
    const sent = ownInviteSentAt.get(key);
    const justSent = sent !== undefined && now - sent.at < OWN_INVITE_WINDOW_MS;
    if (!ownVisible && !justSent) toldPending.set(key, now);
  }
  if (message && /already pending|already a client/i.test(message)) return { text: i18n.t('pro:invite.already'), reload: true };
  return { text: friendlyError(message), reload: false };
}

/** Refer and Complete care are offered only on ongoing care: create_handoff and complete_care refuse a 24-hour SOS (crisis) link. */
export const offersReferAndComplete = (link: { kind?: string }) => (link.kind ?? 'ongoing') === 'ongoing';

/** On an SOS case's Journey tab: point to "Invite to become a client", or, once an invite or referral waits, say so. */
export const crisisJourneyKey = (handoffs: CareHandoff[] | undefined, familyId: string, orgId: string, linkKind?: string) =>
  waitingAtPractice(handoffs, familyId, orgId, linkKind) ? 'journey.crisisPending' : 'journey.crisisOnly';

/**
 * The Journey tab's handoffs for this family: ones received (accepted) from other practices, and ones this practice sent.
 * A practice's own "Invite to become a client" (from and to itself) is neither, except while it is still pending on a
 * link that is no longer an SOS one (the family connected another way): the invite card is gone then, so it is listed
 * under sent, where it can be cancelled.
 */
export function journeyHandoffs(handoffs: CareHandoff[] | undefined, familyId: string, orgId: string, linkKind?: string) {
  const crisis = linkKind === 'crisis';
  const mine = current(handoffs).filter(
    (h) => h.familyId === familyId && (h.kind !== 'invite' || (!crisis && h.status === 'pending' && h.fromOrgId === orgId)),
  );
  return {
    received: mine.filter((h) => h.toOrgId === orgId && h.status === 'accepted' && h.kind !== 'invite'),
    sent: mine.filter((h) => h.fromOrgId === orgId),
  };
}

/**
 * The handoffs a family still has to decide. A practice's pending "invite to keep working together" is left out once the
 * family already has a live ongoing link to that practice (they connected with its code): accepting it would only reset
 * what they share. `now` is this device's clock; the link's expiry is the server's, so it is compared with the
 * server's time (serverClock.ts).
 */
export function familyPendingHandoffs(handoffs: CareHandoff[] | undefined, links: FamilyLink[] | undefined, now = Date.now()): CareHandoff[] {
  const ongoing = new Set(
    (links ?? [])
      .filter((l) => (l.kind ?? 'ongoing') === 'ongoing' && l.status === 'active' && (!l.expiresAt || new Date(l.expiresAt).getTime() > serverNowMs(now)))
      .map((l) => l.orgId),
  );
  return (handoffs ?? []).filter((h) => h.status === 'pending' && !(h.kind === 'invite' && ongoing.has(h.toOrgId)));
}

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

/**
 * Cancel a handoff or invite this practice sent, then reload (awaited, so the screen holds until the list shows it). Returns null when it worked, or what to show when it
 * didn't (see cancelFailure: an already-decided one reloads so it shows what happened).
 */
export async function cancelSent(
  handoffId: string,
  cancel: (id: string) => PromiseLike<{ error: unknown }>,
  refresh: () => Promise<void>,
): Promise<string | null> {
  try {
    const { error } = await cancel(handoffId);
    if (error) throw error;
  } catch (e) {
    const f = cancelFailure(e);
    if (f.reload) await refresh().catch(() => {});
    return f.text;
  }
  // Cancelled: it reads as cancelled from now on, and a reload that fails afterwards (offline) doesn't make it a failure.
  cancelledHere.add(handoffId);
  await refresh().catch(() => {});
  return null;
}

/** What a practice-code lookup found: the practice to refer to, or why not. A failed lookup (offline) is that error, not "no practice matches". */
export function previewOutcome(
  data: unknown,
  error: { message?: string } | null,
  ownOrgId: string,
): { target: Organization | null; err: string | null } {
  if (error) return { target: null, err: friendlyError(error.message) };
  const r = (data as { id: string; name: string; kind: Organization['kind'] }[] | null)?.[0];
  // The practice-facing words (the family-facing ones talk about a relative's invite code and "your professional").
  if (!r) return { target: null, err: i18n.t('pro:journey.codeNotFound') };
  if (r.id === ownOrgId) return { target: null, err: i18n.t('pro:journey.notYourself') };
  return { target: { id: r.id, name: r.name, kind: r.kind }, err: null };
}
