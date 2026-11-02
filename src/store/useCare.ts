import { useCallback } from 'react';
import i18n from '@/i18n';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { canManageFamily } from '@/lib/scores';
import { supabase } from '@/lib/supabase';
import { DEFAULT_SCOPES, isLinkLive, messageTo, serverNowMs } from '@/store/careMap';
import { buyCrisisSession, getCrisisPackage } from '@/lib/purchases';
import { useFamily } from '@/store/FamilyStore';
import type { CareHandoff, CareTask, FamilyCare, Organization, Scopes } from '@/types';

// The same cleaning as cleanCode in src/lib/links.ts (upper-case, only A-Z0-9), so "ab12 cd34" or "AB12-CD34" finds the practice.
const cleanCode = (code: string) => code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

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
const bought = new Map<string, number>();
const CREDIT_WAIT = 30 * 60e3;

export interface CrisisLineStatus {
  configured: boolean;
  requiresPlus: boolean;
  premium: boolean;
  /** 1 if this billing cycle's included session hasn't been used yet. */
  includedRemaining: number;
  /** Purchased (or admin-granted) sessions not yet used. */
  credits: number;
  cycleEndsAt?: string;
  /** The family has an active, unexpired crisis link (an SOS session open now). False from a server that doesn't say. */
  live?: boolean;
  /**
   * 'not-in-family': this account is no longer a member of the family on screen (removed on another phone); nothing
   * else here is known (all false/0) and the family is being read again. Show common:errors.notInFamily, not "not set up".
   */
  error?: 'not-in-family';
}

/** Family-side actions for working with professionals. Consent changes go through server RPCs. */
export function useCare() {
  const { state, me, mode, update, save, refresh, poll } = useFamily();
  const care = state.care ?? EMPTY;
  // Synced with no care read (its part of the read failed at cold start): unknown, not "no professionals".
  const careKnown = mode !== 'synced' || state.care !== undefined;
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
      const r = (data as { id: string; name: string; kind: Organization['kind'] }[] | null)?.[0];
      return { org: r ? { id: r.id, name: r.name, kind: r.kind } : null, error: null };
    },
    [synced],
  );

  const connect = useCallback(
    async (code: string, scopes: Scopes, org: Organization): Promise<string | null> => {
      if (synced && supabase && state.familyId) {
        const { error } = await supabase.rpc('connect_org', { p_family: state.familyId, p_code: cleanCode(code), p_scopes: scopes });
        if (error) return friendlyError(error.message);
        await refresh();
        return null;
      }
      update((s) => {
        const c = s.care ?? EMPTY;
        const existing = c.links.find((l) => l.orgId === org.id);
        const links = existing
          ? // Already the family's practice (live, ongoing): what they share stays as they set it, as connect_org keeps it.
            c.links.map((l) => (l.orgId === org.id ? { ...l, status: 'active' as const, scopes: isLinkLive(l) && l.kind !== 'crisis' ? l.scopes : scopes } : l))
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

  /** Resolves with the server's refusal (friendly), or null once it saved: the composer clears only then. */
  const sendMessage = useCallback(
    async (orgId: string, text: string) => {
      const refused = await save((s) => ({
        ...s,
        care: { ...(s.care ?? EMPTY), messages: [...(s.care ?? EMPTY).messages, { id: uid(), familyId: s.familyId ?? 'demo', orgId, senderMemberId: me.id, text, at: new Date(serverNowMs()).toISOString() }] },
      }));
      return refused ? friendlyError(refused) : null;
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
    if (!synced || !supabase || !state.familyId) {
      const a = state.care?.demoAllowance ?? { includedUsed: false, credits: 0 };
      const end = new Date();
      end.setMonth(end.getMonth() + 1, 1);
      return { configured: true, requiresPlus: false, premium: !!state.premium, includedRemaining: !state.premium || a.includedUsed ? 0 : 1, credits: a.credits, cycleEndsAt: end.toISOString() };
    }
    // A failed lookup must not look like "not set up" or "nothing left" (callers retry or show an error).
    const { data, error } = await supabase.rpc('crisis_line_status', { p_family: state.familyId });
    if (error) throw error;
    // The server answers null (with no error) only to someone who isn't a member of the family: not "not set up".
    // Read the family again so the app sees it (as after any other refusal for a member who has gone).
    if (data === null) {
      void poll().catch(() => {});
      return { configured: false, requiresPlus: false, premium: false, includedRemaining: 0, credits: 0, live: false, error: 'not-in-family' };
    }
    const d = (data ?? {}) as { configured?: boolean; requires_plus?: boolean; premium?: boolean; included_remaining?: number; credits?: number; cycle_ends_at?: string; live?: boolean };
    return { configured: !!d.configured, requiresPlus: !!d.requires_plus, premium: !!d.premium, includedRemaining: d.included_remaining ?? 0, credits: d.credits ?? 0, cycleEndsAt: d.cycle_ends_at, live: d.live === true };
  }, [synced, state.familyId, state.premium, state.care?.demoAllowance, poll]);

  /**
   * Start (or reopen) a 24-hour messaging session with the crisis line. Returns the crisis org id, or `started` when the
   * session started but its org couldn't be read back (the connection dropped): it opens once the link is read.
   */
  const startCrisis = useCallback(async (): Promise<{ orgId?: string; error?: string; started?: boolean }> => {
    if (synced && supabase && state.familyId) {
      const { data: linkId, error } = await supabase.rpc('start_crisis_session', { p_family: state.familyId });
      if (error) {
        const m = error.message;
        return { error: m.includes('purchase required') ? 'purchase-required' : m.includes('plus required') ? 'plus-required' : m.includes('not configured') ? 'not-configured' : 'error' };
      }
      bought.delete(state.familyId);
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
  }, [synced, state.familyId, poll, update]);

  /** A purchase from this device whose credit hasn't reached the server yet (so don't offer to buy again). */
  const creditPending = useCallback(() => {
    const at = bought.get(state.familyId ?? 'demo');
    return !!at && Date.now() - at < CREDIT_WAIT;
  }, [state.familyId]);
  const creditArrived = useCallback(() => void bought.delete(state.familyId ?? 'demo'), [state.familyId]);

  /**
   * Buy one extra 24-hour session, then wait for the server to record the credit
   * (RevenueCat → webhook). Returns 'ok' | 'cancelled' | 'pending' | 'unavailable' | 'error'.
   */
  const buyExtraSession = useCallback(async (): Promise<'ok' | 'cancelled' | 'pending' | 'unavailable' | 'error'> => {
    if (!synced) {
      update((s) => {
        const c = s.care ?? EMPTY;
        const a = c.demoAllowance ?? { includedUsed: true, credits: 0 };
        return { ...s, care: { ...c, demoAllowance: { ...a, credits: a.credits + 1 } } };
      });
      return 'ok';
    }
    const pkg = await getCrisisPackage();
    if (!pkg) return 'unavailable';
    const before = (await crisisStatus().catch(() => null))?.credits ?? 0;
    let paid: boolean;
    try {
      // Tagged with the family on screen, so the credit lands where it's polled for below (not the buyer's oldest family).
      paid = await buyCrisisSession(pkg, state.familyId ?? undefined);
    } catch {
      return 'error';
    }
    if (!paid) return 'cancelled';
    bought.set(state.familyId ?? 'demo', Date.now());
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      if (((await crisisStatus().catch(() => null))?.credits ?? 0) > before) return 'ok';
    }
    return 'pending';
  }, [synced, update, crisisStatus, state.familyId]);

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

  return { care, careKnown, canDecide, previewOrg, connect, setScopes, disconnect, decideHandoff, sendMessage, toggleTask, canToggleTask, defaultScopes: DEFAULT_SCOPES, crisisStatus, startCrisis, sendUrgent, buyExtraSession, creditPending, creditArrived };
}
