import i18n from '@/i18n';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { seedPractice } from '@/data/proSeed';
import { uid } from '@/lib/id';
import { notifyFamily } from '@/lib/notify';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { findMyStaff, loadPractice, pushProDiff, subscribePractice } from '@/store/proSync';
import type { ProCase, ProState, Staff } from '@/types';

const DEMO_KEY = 'familybridge:proDemo:v1';
const localKey = (u: string) => `familybridge:proLocal:${u}`;

interface ProStore {
  pro: ProState | null;
  loading: boolean;
  error: string | null;
  clearError: () => void;
  me: Staff | null;
  update: (fn: (s: ProState) => ProState) => void;
  refresh: () => Promise<void>;
  caseById: (familyId: string) => ProCase | undefined;
  staffName: (id?: string) => string;
  /** Record that this professional opened a family's file (the family can see this). */
  logView: (familyId: string, action: string) => void;
  approveStaff: (staffId: string, approve: boolean) => Promise<string | null>;
  resetDemo: () => void;
}

const Ctx = createContext<ProStore | null>(null);

export function ProProvider({ children }: { children: ReactNode }) {
  const { mode, session } = useFamily();
  // Reload only when the signed-in person changes, not on every hourly token refresh.
  const userId = session?.user.id ?? null;
  const [pro, setPro] = useState<ProState | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<ProState | null>(null);
  const pending = useRef<Promise<unknown>>(Promise.resolve());
  const channel = useRef<RealtimeChannel | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const set = useCallback((p: ProState | null) => {
    ref.current = p;
    setPro(p);
  }, []);

  const load = useCallback(async () => {
    if (!supabase || !userId) return;
    const m = await findMyStaff(supabase, userId);
    if (!m || m.status !== 'active') return;
    const raw = await AsyncStorage.getItem(localKey(userId)).catch(() => null);
    const local = raw ? JSON.parse(raw) : { assistant: [] };
    set(await loadPractice(supabase, m, userId, local));
    setError(null);
    if (!channel.current) {
      channel.current = subscribePractice(supabase, m.orgId, () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(async () => {
          await pending.current;
          if (!supabase || !userId || !ref.current) return;
          try {
            set(await loadPractice(supabase, m, userId, { assistant: ref.current.assistant }));
          } catch {
            /* next change retries */
          }
        }, 400);
      });
    }
  }, [userId, set]);

  useEffect(() => {
    let live = true;
    if (mode === 'proDemo') {
      AsyncStorage.getItem(DEMO_KEY)
        .then((raw) => {
          const saved = raw ? (JSON.parse(raw) as ProState) : null;
          if (live) set(saved?.version === 1 ? saved : seedPractice());
        })
        .catch(() => live && set(seedPractice()));
    } else if (mode === 'pro') {
      setLoading(true);
      load()
        .catch((e) => setError(e instanceof Error ? e.message : i18n.t('pro:loadFailed')))
        .finally(() => setLoading(false));
      // Family-side data (meetings, meds…) doesn't stream to the practice channel; refresh it every minute.
      const poll = setInterval(() => load().catch(() => {}), 60000);
      return () => {
        live = false;
        clearInterval(poll);
      };
    } else {
      set(null);
      if (channel.current && supabase) supabase.removeChannel(channel.current);
      channel.current = null;
    }
    return () => {
      live = false;
    };
  }, [mode, load, set]);

  useEffect(() => {
    if (!pro) return;
    if (mode === 'proDemo') AsyncStorage.setItem(DEMO_KEY, JSON.stringify(pro)).catch(() => {});
    if (mode === 'pro' && session) AsyncStorage.setItem(localKey(session.user.id), JSON.stringify({ assistant: pro.assistant })).catch(() => {});
  }, [pro, mode, session]);

  const update = useCallback(
    (fn: (s: ProState) => ProState) => {
      const prev = ref.current;
      if (!prev) return;
      const next = fn(prev);
      if (next === prev) return;
      set(next);
      if (mode !== 'pro' || !supabase) return;
      const sb = supabase;
      pending.current = pending.current.catch(() => {}).then(async () => {
        try {
          const { errors, events } = await pushProDiff(sb, prev, next).catch((e: Error) => ({ errors: [e.message], events: [] }));
          events.forEach((e) => notifyFamily(e.event, e.id));
          if (errors.length) {
            setError(errors[0]);
            await load().catch(() => {});
          } else setError(null);
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
        }
      });
    },
    [mode, set, load],
  );

  const logView = useCallback(
    (familyId: string, action: string) => {
      const p = ref.current;
      if (!p) return;
      if (mode === 'pro' && supabase) {
        supabase.rpc('log_access', { p_family: familyId, p_org: p.org.id, p_action: action }).then(() => {}, () => {});
      } else if (mode === 'proDemo') {
        const recent = p.access.find((a) => a.familyId === familyId && a.action === action && Date.now() - new Date(a.at).getTime() < 30 * 60e3);
        if (!recent) set({ ...p, access: [{ id: uid(), familyId, orgId: p.org.id, staffId: p.meId, action, at: new Date().toISOString() }, ...p.access] });
      }
    },
    [mode, set],
  );

  const approveStaff = useCallback(
    async (staffId: string, approve: boolean) => {
      if (mode === 'proDemo') {
        const p = ref.current;
        if (p) set({ ...p, staff: approve ? p.staff.map((s) => (s.id === staffId ? { ...s, status: 'active' } : s)) : p.staff.filter((s) => s.id !== staffId) });
        return null;
      }
      if (!supabase) return 'offline';
      const { error: e } = await supabase.rpc('approve_staff', { p_staff: staffId, p_approve: approve });
      if (e) return e.message;
      await load();
      return null;
    },
    [mode, set, load],
  );

  const value = useMemo<ProStore>(() => {
    const byFamily = new Map((pro?.cases ?? []).map((c) => [c.link.familyId, c]));
    const byStaff = new Map((pro?.staff ?? []).map((s) => [s.id, s]));
    return {
      pro,
      loading,
      error,
      clearError: () => setError(null),
      me: pro ? byStaff.get(pro.meId) ?? null : null,
      update,
      refresh: load,
      caseById: (id) => byFamily.get(id),
      staffName: (id) => (id ? byStaff.get(id)?.name ?? '' : ''),
      logView,
      approveStaff,
      resetDemo: () => set(seedPractice()),
    };
  }, [pro, loading, error, update, load, logView, approveStaff, set]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePro(): ProStore {
  const v = useContext(Ctx);
  if (!v) throw new Error('usePro must be used inside ProProvider');
  return v;
}
