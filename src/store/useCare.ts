import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback } from 'react';
import i18n from '@/i18n';
import { RELEASE_FORM_VERSION } from '@/lib/chatRelease';
import { cleanCode } from '@/lib/codes';
import { isNetworkFailure } from '@/data/familyData';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { canManageFamily } from '@/lib/scores';
import { supabase } from '@/lib/supabase';
import { DEFAULT_SCOPES, isLinkLive, messageTo, serverNowMs } from '@/store/careMap';
import { androidStoreLocked, buyCrisisSession, getCrisisPackage, isPaymentPending } from '@/lib/purchases';
import { useFamily } from '@/store/FamilyStore';
import type { CareHandoff, CareTask, FamilyCare, Organization, Scopes } from '@/types';

const EMPTY: FamilyCare = { links: [], orgs: [], staff: [], tasks: [], messages: [], sessions: [], access: [] };

/** Demo practices a family can "connect" to by code while exploring offline. */
const DEMO_CODES: Record<string, Organization> = {
  SUNRISE1: { id: 'demo-org-sunrise', name: 'Sunrise Sober Living', kind: 'sober_living' },
};

/** Offline stand-in for FamilyBridge's crisis line. */
const DEMO_CRISIS_ORG: Organization = { id: 'demo-org-crisis', name: 'FamilyBridge Crisis Support', kind: 'interventionist', isCrisisLine: true };
const DEMO_FOUNDER = { id: 'demo-staff-founder', orgId: DEMO_CRISIS_ORG.id, name: 'FamilyBridge founder', title: 'Certified interventionist', role: 'owner' as const, status: 'active' as const };

/**
 * When this device last bought an extra SOS session, per family. The credit arrives a little later (App Store →
 * RevenueCat → webhook); until it does, the screen offers "Start my session" instead of a second purchase.
 */
const bought = new Map<string, number>(); // family → until when
/** The message to a practice being sent, for a retry of the same words. */
const sendingMessage = { text: '', id: '' };
const CREDIT_WAIT = 30 * 60e3;
/**
 * A purchase the store has been asked for and hasn't answered yet. Marked before the store's sheet opens, so an app
 * closed (or killed while a bank's own app approves the payment) with the purchase still settling doesn't come back
 * offering to buy again. Short: if nothing was paid after all, buying is on offer again in ten minutes, not thirty.
 */
const PURCHASE_WAIT = 10 * 60e3;
/** A payment the store is holding (Ask to Buy) can take a while, but not so long that a declined one blocks SOS for days. */
const HELD_WAIT = 2 * 3600e3;
/** On the device too: paying $399, then closing the app before the credit arrives, must not offer the purchase again. */
const BOUGHT_KEY = 'fb.sosBought';
let boughtRead: Promise<void> | null = null;
const readBought = () =>
  (boughtRead ??= AsyncStorage.getItem(BOUGHT_KEY)
    .then((raw) => {
      for (const [family, until] of JSON.parse(raw ?? '[]') as [string, number][]) if (!bought.has(family)) bought.set(family, until);
    })
    .catch(() => {}));
const keepBought = () => void AsyncStorage.setItem(BOUGHT_KEY, JSON.stringify([...bought])).catch(() => {});
const markBought = (family: string, wait: number) => {
  bought.set(family, Date.now() + wait);
  keepBought();
};
const clearBought = (family: string) => {
  if (bought.delete(family)) keepBought();
};

export interface CrisisLineStatus {
  configured: boolean;
  requiresPlus: boolean;
  premium: boolean;
  /** 1 if this billing cycle's included session hasn't been used yet. */
  includedRemaining: number;
  /** Purchased (or admin-granted) sessions not yet used. */
  credits: number;
  cycleEndsAt?: string;
}

/** Family-side actions for working with professionals. Consent changes go through server RPCs. */
export function useCare() {
  const { state, me, mode, update, save, refresh, poll } = useFamily();
  const care = state.care ?? EMPTY;
  const synced = mode === 'synced';
  const canDecide = canManageFamily(me, state.members, mode === 'demo');

  /**
   * The practice a connect code belongs to. A lookup that failed (offline, timed out) says so in `error`, so the screen
   * doesn't say "no practice matches" for a correct code; `org: null` with no error is a real no-match.
   */
  const previewOrg = useCallback(
    async (code: string): Promise<{ org: Organization | null; error: string | null }> => {
      const c = cleanCode(code);
      if (!synced || !supabase) return { org: DEMO_CODES[c] ?? null, error: null };
      const { data, error } = await supabase.rpc('preview_org', { p_code: c }).then(
        (r) => r,
        (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : '' } }),
      );
      if (error) return { org: null, error: friendlyError(error.message) };
      const r = (data as { id: string; name: string; kind: Organization['kind']; paid?: boolean }[] | null)?.[0];
      // paid: connecting puts the family under the practice's licence (every family-wide area, by release for the rest).
      return { org: r ? { id: r.id, name: r.name, kind: r.kind, ...(r.paid ? { licenses: true } : {}) } : null, error: null };
    },
    [synced],
  );

  const connect = useCallback(
    async (code: string, scopes: Scopes, org: Organization): Promise<string | null> => {
      if (synced && supabase && state.familyId) {
        const { error } = await supabase.rpc('connect_org', { p_family: state.familyId, p_code: cleanCode(code), p_scopes: scopes });
        if (error && isNetworkFailure(error.message)) {
          // The connection may have gone through with only its answer lost (December 2): if the family is now connected
          // to this practice, it's done. The screen only offers Connect for a practice the family isn't connected to.
          const { data: rows } = await supabase
            .from('family_links').select('id').eq('family_id', state.familyId).eq('org_id', org.id).eq('status', 'active').eq('kind', 'ongoing')
            .then((r) => r, () => ({ data: null }));
          if (!rows?.length) return friendlyError(error.message);
        } else if (error) return friendlyError(error.message);
        await refresh();
        return null;
      }
      update((s) => {
        const c = s.care ?? EMPTY;
        const existing = c.links.find((l) => l.orgId === org.id);
        const links = existing
          ? c.links.map((l) => (l.orgId === org.id ? { ...l, status: 'active' as const, scopes } : l))
          : [...c.links, { id: uid(), familyId: s.familyId ?? 'demo', orgId: org.id, status: 'active' as const, scopes, guidance: '', createdAt: new Date().toISOString() }];
        return { ...s, care: { ...c, links, orgs: c.orgs.some((o) => o.id === org.id) ? c.orgs : [...c.orgs, org] } };
      });
      return null;
    },
    [synced, state.familyId, refresh, update],
  );

  const setScopes = useCallback(
    async (linkId: string, scopes: Scopes): Promise<string | null> => {
      if (synced && supabase) {
        const { error } = await supabase.rpc('update_link_scopes', { p_link: linkId, p_scopes: scopes });
        if (error) return friendlyError(error.message);
        await refresh();
        return null;
      }
      update((s) => ({ ...s, care: { ...(s.care ?? EMPTY), links: (s.care ?? EMPTY).links.map((l) => (l.id === linkId ? { ...l, scopes } : l)) } }));
      return null;
    },
    [synced, refresh, update],
  );

  /** Whether this practice may use AI on what the family shares (an approver's choice; the server checks). */
  const setLinkAi = useCallback(
    async (linkId: string, allowed: boolean): Promise<string | null> => {
      if (synced && supabase) {
        const { error } = await supabase.rpc('set_link_ai', { p_link: linkId, p_allowed: allowed });
        if (error) return friendlyError(error.message);
        await refresh();
        return null;
      }
      update((s) => ({ ...s, care: { ...(s.care ?? EMPTY), links: (s.care ?? EMPTY).links.map((l) => (l.id === linkId ? { ...l, aiAllowed: allowed } : l)) } }));
      return null;
    },
    [synced, refresh, update],
  );

  /**
   * This member's answer to the release of the practice that pays for the family (signed with their typed name, or
   * declined). The server records it as theirs and ends their earlier answer; the practice reads it at once.
   */
  const answerChatRelease = useCallback(
    async (orgId: string, answer: 'signed' | 'declined', signedName?: string): Promise<string | null> => {
      const language = i18n.language?.startsWith('es') ? 'es' : 'en';
      if (synced && supabase && state.familyId) {
        const { error } = await supabase.rpc('answer_chat_release', {
          p_family: state.familyId, p_org: orgId, p_answer: answer, p_name: answer === 'signed' ? (signedName ?? '').trim() : null,
          p_version: RELEASE_FORM_VERSION, p_language: language,
        });
        if (error) return friendlyError(error.message);
        await refresh();
        return null;
      }
      // Not saved anywhere without the server (offline, or no family yet): say so rather than show an answer the
      // practice never gets.
      if (mode !== 'demo') return i18n.t('careTeam:release.needsConnection');
      // The demo: kept on this device, the same shape the server writes.
      const at = new Date().toISOString();
      const me = state.currentMemberId;
      update((s) => ({
        ...s,
        chatReleases: [
          ...(s.chatReleases ?? []).map((r) => (r.memberId === me && r.orgId === orgId && !r.endedAt ? { ...r, endedAt: at } : r)),
          { id: uid(), memberId: me, orgId, answer, signedName: answer === 'signed' ? (signedName ?? '').trim() : undefined, answeredAt: at, formVersion: RELEASE_FORM_VERSION, language },
        ],
      }));
      return null;
    },
    [synced, mode, refresh, update, state.familyId, state.currentMemberId],
  );

  const disconnect = useCallback(
    async (linkId: string): Promise<string | null> => {
      if (synced && supabase) {
        const { error } = await supabase.rpc('revoke_link', { p_link: linkId });
        if (error) return friendlyError(error.message);
        await refresh();
        return null;
      }
      update((s) => ({ ...s, care: { ...(s.care ?? EMPTY), links: (s.care ?? EMPTY).links.map((l) => (l.id === linkId ? { ...l, status: 'revoked' as const } : l)) } }));
      return null;
    },
    [synced, refresh, update],
  );

  /**
   * A parent/partner accepts (choosing what the new practice may see) or declines a handoff. `quietRead`: the screen
   * must not give way to the offline one if the read after the decision fails (the SOS screen); the live change event
   * and the reconnect read bring the decision in then.
   */
  /** Whether the practice a handoff or invite goes to pays (accepting then puts the family under its licence). */
  const handoffOrgPaid = useCallback(
    async (handoffId: string): Promise<boolean | null> => {
      if (!synced || !supabase) return false;
      const { data, error } = await supabase.rpc('handoff_org_paid', { p_handoff: handoffId }).then((r) => r, () => ({ data: null, error: true }));
      return error || typeof data !== 'boolean' ? null : data;
    },
    [synced],
  );

  const decideHandoff = useCallback(
    async (h: CareHandoff, accept: boolean, scopes: Scopes, quietRead = false): Promise<string | null> => {
      if (synced && supabase) {
        const { error } = await supabase.rpc('decide_handoff', { p_handoff: h.id, p_accept: accept, p_scopes: accept ? scopes : null });
        if (error) return error.message.includes('capacity') ? i18n.t('careTeam:handoff.capacity', { name: h.toOrgName }) : friendlyError(error.message);
        await (quietRead ? poll({ afterWrite: true }) : refresh());
        return null;
      }
      update((s) => {
        const c = s.care ?? EMPTY;
        const now = new Date().toISOString();
        const handoffs = (c.handoffs ?? []).map((x) => (x.id === h.id ? { ...x, status: accept ? ('accepted' as const) : ('declined' as const), decidedAt: now } : x));
        if (!accept) return { ...s, care: { ...c, handoffs } };
        const links = c.links
          .map((l) => (h.endMyCare && l.orgId === h.fromOrgId && l.status === 'active' ? { ...l, status: 'revoked' as const, revokedAt: now, endedBy: 'handoff' as const } : l))
          // An existing connection (e.g. a 24-hour SOS session) becomes ongoing.
          .map((l) => (l.orgId === h.toOrgId && l.status === 'active' ? { ...l, kind: 'ongoing' as const, expiresAt: undefined, scopes } : l))
          .concat(c.links.some((l) => l.orgId === h.toOrgId && l.status === 'active') ? [] : [{ id: uid(), familyId: s.familyId ?? 'demo', orgId: h.toOrgId, status: 'active' as const, scopes, guidance: '', createdAt: now, kind: 'ongoing' as const }]);
        const orgs = c.orgs.some((o) => o.id === h.toOrgId) ? c.orgs : [...c.orgs, { id: h.toOrgId, name: h.toOrgName, kind: h.toOrgKind }];
        return { ...s, care: { ...c, handoffs, links, orgs } };
      });
      return null;
    },
    [synced, refresh, poll, update],
  );

  /** Resolves 'refused' when the server refused it (the store takes it back), so the screen can put the text back. */
  const sendMessage = useCallback(
    async (orgId: string, text: string): Promise<'saved' | 'refused'> => {
      // One id across tries of the same words: a save can land and lose its answer.
      if (sendingMessage.text !== text) Object.assign(sendingMessage, { text, id: uid() });
      const { id } = sendingMessage;
      const refused = await save((s) => (s.care ?? EMPTY).messages.some((m) => m.id === id) ? s : ({
        ...s,
        care: { ...(s.care ?? EMPTY), messages: [...(s.care ?? EMPTY).messages, { id, familyId: s.familyId ?? 'demo', orgId, senderMemberId: me.id, text, at: new Date(serverNowMs()).toISOString() }] },
      }));
      if (!refused) sendingMessage.text = '';
      return refused ? 'refused' : 'saved';
    },
    [save, me.id],
  );

  const toggleTask = useCallback(
    (task: CareTask) =>
      update((s) => {
        // Reopening a done task for someone who has left makes it a whole-family one, as guard_task_update does on the
        // server (only done_at is sent; the server clears the assignee itself), so the screen matches what it stores.
        const gone = (id?: string) => !!id && !!s.members.find((m) => m.id === id)?.left;
        return {
          ...s,
          care: {
            ...(s.care ?? EMPTY),
            tasks: (s.care ?? EMPTY).tasks.map((x) =>
              x.id !== task.id
                ? x
                : x.doneAt
                  ? { ...x, doneAt: undefined, doneByMemberId: undefined, ...(gone(x.assignedMemberId) ? { assignedMemberId: undefined } : {}) }
                  : { ...x, doneAt: new Date(serverNowMs()).toISOString(), doneByMemberId: me.id },
            ),
          },
        };
      }),
    [update, me.id],
  );

  /**
   * Who can tick a task off: as can_act_for. Yours, a whole-family one, or (in a synced family) one for a member without
   * an account of their own. A task for someone who has left becomes a whole-family one, so it doesn't stay overdue with
   * nobody able to close it; reopening a done one makes it the family's (toggleTask, as the server does). The same in
   * the offline demo. The server lets any family member update it (tasks_update) and stamps who did.
   */
  const canToggleTask = (x: CareTask) => {
    if (!x.assignedMemberId || x.assignedMemberId === me.id) return true;
    const who = state.members.find((m) => m.id === x.assignedMemberId);
    if (!who || who.left) return true;
    return synced && !who.userId;
  };

  const crisisStatus = useCallback(async (): Promise<CrisisLineStatus> => {
    if (androidStoreLocked && !synced && mode !== 'demo') throw new Error('SOS status unavailable');
    if (synced && (!supabase || !state.familyId)) throw new Error('SOS status unavailable');
    if (!synced || !supabase || !state.familyId) {
      const a = state.care?.demoAllowance ?? { includedUsed: false, credits: 0 };
      const end = new Date();
      end.setMonth(end.getMonth() + 1, 1);
      return { configured: true, requiresPlus: false, premium: !!state.premium, includedRemaining: !state.premium || a.includedUsed ? 0 : 1, credits: a.credits, cycleEndsAt: end.toISOString() };
    }
    // A failed lookup must not look like "not set up" or "nothing left" (callers retry or show an error).
    const { data, error } = await supabase.rpc('crisis_line_status', { p_family: state.familyId });
    if (error) throw error;
    // The status RPC returns null for a nonmember. Never turn an unknown allowance into zero.
    if (!data || typeof data.configured !== 'boolean' || !Number.isSafeInteger(data.included_remaining) ||
        data.included_remaining < 0 || !Number.isSafeInteger(data.credits) || data.credits < 0) {
      throw new Error('SOS status unavailable');
    }
    const d = data as { configured?: boolean; requires_plus?: boolean; premium?: boolean; included_remaining?: number; credits?: number; cycle_ends_at?: string };
    return { configured: !!d.configured, requiresPlus: !!d.requires_plus, premium: !!d.premium, includedRemaining: d.included_remaining ?? 0, credits: d.credits ?? 0, cycleEndsAt: d.cycle_ends_at };
  }, [mode, synced, state.familyId, state.premium, state.care?.demoAllowance]);

  /**
   * Start (or reopen) a 24-hour messaging session with the crisis line. Returns the crisis org id, or `started` when the
   * session started but its org couldn't be read back (the connection dropped): it opens once the link is read.
   */
  const startCrisis = useCallback(async (): Promise<{ orgId?: string; error?: string; started?: boolean }> => {
    if (androidStoreLocked && mode !== 'demo' && (!synced || !supabase || !state.familyId)) return { error: 'error' };
    if (synced && supabase && state.familyId) {
      const { data: linkId, error } = await supabase.rpc('start_crisis_session', { p_family: state.familyId });
      if (error) {
        const m = error.message;
        return { error: m.includes('purchase required') ? 'purchase-required' : m.includes('plus required') ? 'plus-required' : m.includes('not configured') ? 'not-configured' : 'error' };
      }
      if (!androidStoreLocked) clearBought(state.familyId);
      // The session has started: a failed read now must not swap the SOS screen for the offline one (the caller opens
      // the conversation from the link read below). A quiet read keeps the screen, and one that starts after this write
      // (not a read already running from before it); the live change event and the reconnect catch-up read bring the
      // new link in if it fails.
      await poll({ afterWrite: true });
      const { data: link } = await supabase.from('family_links').select('org_id').eq('id', linkId as string).single();
      // Never "couldn't start": the session is open (and a credit may be used) even when this lookup fails. Calling
      // start_crisis_session again returns the same open session without spending another one.
      return link?.org_id ? { orgId: link.org_id as string } : { started: true };
    }
    // Demo: same allowance rules as the server (included first, then purchased credits).
    // Decided inside the updater so it always sees the latest state (e.g. right after a purchase).
    let blocked = false;
    update((s) => {
      const c = s.care ?? EMPTY;
      const live0 = c.links.find((l) => l.orgId === DEMO_CRISIS_ORG.id && isLinkLive(l));
      const a = c.demoAllowance ?? { includedUsed: false, credits: 0 };
      if (!live0 && a.includedUsed && a.credits < 1) {
        blocked = true;
        return s;
      }
      const nextAllowance = live0 ? a : a.includedUsed ? { ...a, credits: a.credits - 1 } : { ...a, includedUsed: true };
      const expiresAt = live0?.expiresAt ?? new Date(Date.now() + 24 * 3600e3).toISOString();
      const existing = c.links.find((l) => l.orgId === DEMO_CRISIS_ORG.id);
      const link = { id: existing?.id ?? uid(), familyId: s.familyId ?? 'demo', orgId: DEMO_CRISIS_ORG.id, status: 'active' as const, kind: 'crisis' as const, expiresAt, guidance: '', createdAt: new Date().toISOString(),
        scopes: { money: false, meetings: false, appointments: false, meds: false, tests: false, plan: false, checkins: false, chat: false } };
      return {
        ...s,
        care: {
          ...c,
          links: live0 ? c.links : [...c.links.filter((l) => l.orgId !== DEMO_CRISIS_ORG.id), link],
          orgs: c.orgs.some((o) => o.id === DEMO_CRISIS_ORG.id) ? c.orgs : [...c.orgs, DEMO_CRISIS_ORG],
          staff: c.staff.some((x) => x.id === DEMO_FOUNDER.id) ? c.staff : [...c.staff, DEMO_FOUNDER],
          demoAllowance: nextAllowance,
        },
      };
    });
    if (blocked) return { error: 'purchase-required' };
    return { orgId: DEMO_CRISIS_ORG.id };
  }, [mode, synced, state.familyId, poll, update]);

  /** A purchase from this device whose credit hasn't reached the server yet (so don't offer to buy again). */
  const creditPending = useCallback(() => {
    const until = bought.get(state.familyId ?? 'demo');
    return !!until && Date.now() < until;
  }, [state.familyId]);
  const creditArrived = useCallback(() => {
    if (!androidStoreLocked) clearBought(state.familyId ?? 'demo');
  }, [state.familyId]);

  /**
   * Buy one extra 24-hour session, then wait for the server to record the credit
   * (RevenueCat → webhook). Returns 'ok' | 'cancelled' | 'pending' | 'unavailable' | 'error' | 'held', or 'covered'
   * when the family has a session to use already and nothing was bought.
   */
  const buyExtraSession = useCallback(async (): Promise<'ok' | 'cancelled' | 'pending' | 'unavailable' | 'error' | 'held' | 'covered'> => {
    // Never touch an Android marker or open a billing sheet, including calls
    // outside the SOS screen. Only an explicit demo can grant simulated credit.
    if (androidStoreLocked && mode !== 'demo') return 'unavailable';
    if (!synced) {
      update((s) => {
        const c = s.care ?? EMPTY;
        const a = c.demoAllowance ?? { includedUsed: true, credits: 0 };
        return { ...s, care: { ...c, demoAllowance: { ...a, credits: a.credits + 1 } } };
      });
      return 'ok';
    }
    if (!supabase || !state.familyId) return 'error';
    const pkg = await getCrisisPackage();
    if (!pkg) return 'unavailable';
    const family = state.familyId ?? 'demo';
    // What the family has now, not what the screen last showed: that can be from before the subscription renewed (a new
    // included session) or before a free session was given. With a session to use there is nothing to buy, and when
    // the server can't say, $399 isn't charged on a guess.
    let now: CrisisLineStatus;
    try {
      now = await crisisStatus();
    } catch {
      return 'error';
    }
    if (!now.configured) return 'unavailable';
    if (now.includedRemaining >= 1 || now.credits >= 1) return 'covered';
    if (now.requiresPlus && !now.premium) return 'unavailable';
    // A purchase from this phone is still settling: another one now would charge twice.
    await readBought();
    if (creditPending()) return 'pending';
    const before = now.credits;
    let paid: boolean;
    // Marked before the store is asked (see PURCHASE_WAIT), and taken back when the store says nothing was bought.
    markBought(family, PURCHASE_WAIT);
    try {
      // Tagged with the family on screen, so the credit lands where it's polled for below (not the buyer's oldest family).
      paid = await buyCrisisSession(pkg, state.familyId ?? undefined);
    } catch (e) {
      if (!isPaymentPending(e)) {
        clearBought(family);
        return 'error';
      }
      // Waiting for approval: another purchase now would charge twice once it's approved.
      markBought(family, HELD_WAIT);
      return 'held';
    }
    if (!paid) {
      clearBought(family);
      return 'cancelled';
    }
    markBought(family, CREDIT_WAIT);
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      if (((await crisisStatus().catch(() => null))?.credits ?? 0) > before) return 'ok';
    }
    return 'pending';
  }, [mode, synced, update, crisisStatus, creditPending, state.familyId]);

  /**
   * An urgent message to the family's professional. Resolves true once the server has it (and the practice was alerted).
   * A refusal (the respect filter, a lost connection) rejects with the server's message, so the screen can say why; a
   * caller that only wants yes or no can `.catch(() => false)`.
   * `id`: the caller keeps one id across retries of the same message, so a retry after a timed-out send whose insert
   * did land is refused as a duplicate (counted as delivered) instead of a second urgent row and a second alert.
   */
  const sendUrgent = useCallback(
    async (orgId: string, text: string, id: string = uid()): Promise<boolean> => {
      // Stamped on the server's clock, like the row it becomes, so it sorts and reads as "just now" beside the others.
      const msg = { id, familyId: state.familyId ?? 'demo', orgId, senderMemberId: me.id, text, at: new Date(serverNowMs()).toISOString(), urgent: true };
      if (synced && supabase) {
        const { error: refused } = await supabase.from('care_messages').insert(messageTo(msg));
        // 23505 on the id (the table's only unique key): the earlier try of this same message is already on the server,
        // and the alert went with it. That counts as delivered.
        const error = refused?.code === '23505' ? null : refused;
        if (error) throw new Error(error.message || 'send failed');
        // The server has it and the practice was alerted: a failed read now must not send the person from the SOS screen
        // (and its "sent" confirmation) to the offline one, so the follow-up read is the quiet one (after this write).
        void poll({ afterWrite: true });
        return true;
      }
      update((s) => {
        const c = s.care ?? EMPTY;
        return c.messages.some((m) => m.id === id) ? s : { ...s, care: { ...c, messages: [...c.messages, msg] } };
      });
      return true;
    },
    [synced, state.familyId, update, poll, me.id],
  );

  return { care, canDecide, previewOrg, connect, setScopes, setLinkAi, answerChatRelease, handoffOrgPaid, disconnect, decideHandoff, sendMessage, toggleTask, canToggleTask, defaultScopes: DEFAULT_SCOPES, crisisStatus, startCrisis, sendUrgent, buyExtraSession, creditPending, creditArrived, whenCreditKnown: readBought };
}
