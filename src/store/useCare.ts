import { useCallback } from 'react';
import { uid } from '@/lib/id';
import { isApprover } from '@/lib/scores';
import { supabase } from '@/lib/supabase';
import { DEFAULT_SCOPES, isLinkLive } from '@/store/careMap';
import { notifyFamily } from '@/lib/notify';
import { useFamily } from '@/store/FamilyStore';
import type { CareTask, FamilyCare, Organization, Scopes } from '@/types';

const EMPTY: FamilyCare = { links: [], orgs: [], staff: [], tasks: [], messages: [], sessions: [], access: [] };

/** Demo practices a family can "connect" to by code while exploring offline. */
const DEMO_CODES: Record<string, Organization> = {
  SUNRISE1: { id: 'demo-org-sunrise', name: 'Sunrise Sober Living', kind: 'sober_living' },
};

/** Offline stand-in for FamilyBridge's crisis line. */
const DEMO_CRISIS_ORG: Organization = { id: 'demo-org-crisis', name: 'FamilyBridge Crisis Support', kind: 'interventionist', isCrisisLine: true };
const DEMO_FOUNDER = { id: 'demo-staff-founder', orgId: DEMO_CRISIS_ORG.id, name: 'FamilyBridge founder', title: 'Certified interventionist', role: 'owner' as const, status: 'active' as const };

export interface CrisisLineStatus {
  configured: boolean;
  requiresPlus: boolean;
  premium: boolean;
}

/** Family-side actions for working with professionals. Consent changes go through server RPCs. */
export function useCare() {
  const { state, me, mode, update, refresh } = useFamily();
  const care = state.care ?? EMPTY;
  const synced = mode === 'synced';
  const canDecide = isApprover(me) || !state.members.some((m) => isApprover(m) && (m.userId || mode === 'demo'));

  const previewOrg = useCallback(
    async (code: string): Promise<Organization | null> => {
      const c = code.trim().toUpperCase();
      if (!synced || !supabase) return DEMO_CODES[c] ?? null;
      const { data } = await supabase.rpc('preview_org', { p_code: c });
      const r = (data as { id: string; name: string; kind: Organization['kind'] }[] | null)?.[0];
      return r ? { id: r.id, name: r.name, kind: r.kind } : null;
    },
    [synced],
  );

  const connect = useCallback(
    async (code: string, scopes: Scopes, org: Organization): Promise<string | null> => {
      if (synced && supabase && state.familyId) {
        const { error } = await supabase.rpc('connect_org', { p_family: state.familyId, p_code: code.trim().toUpperCase(), p_scopes: scopes });
        if (error) return error.message;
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
        if (error) return error.message;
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
        if (error) return error.message;
        await refresh();
        return null;
      }
      update((s) => ({ ...s, care: { ...(s.care ?? EMPTY), links: (s.care ?? EMPTY).links.map((l) => (l.id === linkId ? { ...l, status: 'revoked' as const } : l)) } }));
      return null;
    },
    [synced, refresh, update],
  );

  const sendMessage = useCallback(
    (orgId: string, text: string) =>
      update((s) => ({
        ...s,
        care: { ...(s.care ?? EMPTY), messages: [...(s.care ?? EMPTY).messages, { id: uid(), familyId: s.familyId ?? 'demo', orgId, senderMemberId: me.id, text, at: new Date().toISOString() }] },
      })),
    [update, me.id],
  );

  const toggleTask = useCallback(
    (task: CareTask) =>
      update((s) => ({
        ...s,
        care: {
          ...(s.care ?? EMPTY),
          tasks: (s.care ?? EMPTY).tasks.map((x) =>
            x.id === task.id ? (x.doneAt ? { ...x, doneAt: undefined, doneByMemberId: undefined } : { ...x, doneAt: new Date().toISOString(), doneByMemberId: me.id }) : x,
          ),
        },
      })),
    [update, me.id],
  );

  const canToggleTask = (x: CareTask) => !x.assignedMemberId || x.assignedMemberId === me.id;

  const crisisStatus = useCallback(async (): Promise<CrisisLineStatus> => {
    if (!synced || !supabase || !state.familyId) return { configured: true, requiresPlus: false, premium: !!state.premium };
    const { data } = await supabase.rpc('crisis_line_status', { p_family: state.familyId });
    const d = (data ?? {}) as { configured?: boolean; requires_plus?: boolean; premium?: boolean };
    return { configured: !!d.configured, requiresPlus: !!d.requires_plus, premium: !!d.premium };
  }, [synced, state.familyId, state.premium]);

  /** Start (or reopen) a 24-hour messaging session with the crisis line. Returns the crisis org id. */
  const startCrisis = useCallback(async (): Promise<{ orgId?: string; error?: string }> => {
    if (synced && supabase && state.familyId) {
      const { data: linkId, error } = await supabase.rpc('start_crisis_session', { p_family: state.familyId });
      if (error) return { error: error.message.includes('plus required') ? 'plus-required' : error.message.includes('not configured') ? 'not-configured' : error.message };
      notifyFamily('crisis_started', linkId as string);
      await refresh();
      const { data: link } = await supabase.from('family_links').select('org_id').eq('id', linkId as string).single();
      return { orgId: link?.org_id };
    }
    update((s) => {
      const c = s.care ?? EMPTY;
      const expiresAt = new Date(Date.now() + 24 * 3600e3).toISOString();
      const existing = c.links.find((l) => l.orgId === DEMO_CRISIS_ORG.id);
      const link = { id: existing?.id ?? uid(), familyId: s.familyId ?? 'demo', orgId: DEMO_CRISIS_ORG.id, status: 'active' as const, kind: 'crisis' as const, expiresAt, guidance: '', createdAt: new Date().toISOString(),
        scopes: { money: false, meetings: false, appointments: false, meds: false, plan: false, checkins: false, chat: false } };
      return {
        ...s,
        care: {
          ...c,
          links: existing && isLinkLive(existing) ? c.links : [...c.links.filter((l) => l.orgId !== DEMO_CRISIS_ORG.id), link],
          orgs: c.orgs.some((o) => o.id === DEMO_CRISIS_ORG.id) ? c.orgs : [...c.orgs, DEMO_CRISIS_ORG],
          staff: c.staff.some((x) => x.id === DEMO_FOUNDER.id) ? c.staff : [...c.staff, DEMO_FOUNDER],
        },
      };
    });
    return { orgId: DEMO_CRISIS_ORG.id };
  }, [synced, state.familyId, refresh, update]);

  const sendUrgent = useCallback(
    (orgId: string, text: string) =>
      update((s) => ({
        ...s,
        care: { ...(s.care ?? EMPTY), messages: [...(s.care ?? EMPTY).messages, { id: uid(), familyId: s.familyId ?? 'demo', orgId, senderMemberId: me.id, text, at: new Date().toISOString(), urgent: true }] },
      })),
    [update, me.id],
  );

  return { care, canDecide, previewOrg, connect, setScopes, disconnect, sendMessage, toggleTask, canToggleTask, defaultScopes: DEFAULT_SCOPES, crisisStatus, startCrisis, sendUrgent };
}
