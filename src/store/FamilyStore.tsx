import AsyncStorage from '@react-native-async-storage/async-storage';
import type { RealtimeChannel, Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { seedFamily } from '@/data/seed';
import { dayKey } from '@/lib/dates';
import { notifyFamily } from '@/lib/notify';
import { configurePurchases, logOutPurchases } from '@/lib/purchases';
import { registerForPush, unregisterPush } from '@/lib/push';
import { supabase } from '@/lib/supabase';
import { findMyStaff } from '@/store/proSync';
import { findMyFamily, loadFamily, pushDiff, subscribeFamily, type LocalPart } from '@/store/sync';
import type { FamilyState, Member, Role } from '@/types';

const DEMO_KEY = 'familybridge:v1';
const MODE_KEY = 'familybridge:mode';
const localKey = (uid: string) => `familybridge:local:${uid}`;

/**
 * loading   – restoring session
 * signedOut – show welcome (sign in / sign up / demo)
 * demo      – local-only demo family on this device
 * noFamily  – signed in, needs to create or join a family
 * pending   – joined with a code, waiting for a parent/partner to approve
 * synced    – signed in, live family data from Supabase
 * pro       – signed in as practice staff (Professional Hub)
 * proPending – joined a practice, waiting for the owner to approve
 * proDemo   – local-only Professional Hub demo
 * adminDemo – local-only admin portal demo
 */
export type Mode = 'loading' | 'signedOut' | 'demo' | 'noFamily' | 'pending' | 'synced' | 'pro' | 'proPending' | 'proDemo' | 'adminDemo';

export interface JoinInfo {
  name: string;
  role: Role;
  relation: string;
}

interface Store {
  state: FamilyState;
  mode: Mode;
  ready: boolean;
  me: Member;
  session: Session | null;
  syncError: string | null;
  /** FamilyBridge app administrator (checked on the server). */
  isAdmin: boolean;
  /** Family name shown on the "waiting for approval" screen. */
  pendingFamilyName: string | null;
  refresh: () => Promise<void>;
  approveMember: (memberId: string, approve: boolean) => Promise<string | null>;
  update: (fn: (s: FamilyState) => FamilyState) => void;
  member: (id: string) => Member | undefined;
  reset: (next?: FamilyState) => void;
  startDemo: (kind?: 'family' | 'pro' | 'admin') => void;
  createOrg: (name: string, kind: string, you: { name: string; title: string }) => Promise<string | null>;
  joinOrg: (code: string, you: { name: string; title: string }) => Promise<string | null>;
  leaveDemo: () => void;
  signIn: (email: string, password: string) => Promise<string | null>;
  signUp: (email: string, password: string) => Promise<string | null>;
  signOut: () => Promise<void>;
  createFamily: (familyName: string, you: JoinInfo, recoveryStartDay?: string) => Promise<string | null>;
  joinFamily: (code: string, you: JoinInfo) => Promise<string | null>;
}

const Ctx = createContext<Store | null>(null);

const localPart = (s: FamilyState): LocalPart => ({ coach: s.coach, chatBlockedCount: s.chatBlockedCount });

export function FamilyProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<FamilyState>(() => seedFamily());
  const [mode, setMode] = useState<Mode>('loading');
  const [session, setSession] = useState<Session | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [pendingFamilyName, setPendingFamilyName] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const stateRef = useRef(state);
  const modeRef = useRef<Mode>('loading');
  const channel = useRef<RealtimeChannel | null>(null);
  const pending = useRef<Promise<unknown>>(Promise.resolve());
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const setBoth = useCallback((next: FamilyState) => {
    stateRef.current = next;
    setState(next);
  }, []);
  const go = useCallback((m: Mode) => {
    modeRef.current = m;
    setMode(m);
  }, []);

  const stopRealtime = useCallback(() => {
    if (channel.current && supabase) supabase.removeChannel(channel.current);
    channel.current = null;
  }, []);

  const loadSynced = useCallback(
    async (s: Session) => {
      if (!supabase) return;
      const uid = s.user.id;
      supabase.rpc('is_app_admin').then(({ data }) => setIsAdmin(data === true), () => setIsAdmin(false));
      try {
        const staff = await findMyStaff(supabase, uid);
        if (staff) {
          setPendingFamilyName(staff.orgName ?? null);
          go(staff.status === 'active' ? 'pro' : 'proPending');
          if (staff.status === 'active') {
            registerForPush(uid).catch(() => {});
            configurePurchases(uid).catch(() => {}); // practice owners can subscribe to a plan in the App Store
          }
          return;
        }
        const membership = await findMyFamily(supabase, uid);
        if (!membership) {
          go('noFamily');
          return;
        }
        if (membership.status === 'pending') {
          setPendingFamilyName(membership.familyName ?? null);
          go('pending');
          return;
        }
        const familyId = membership.familyId;
        const rawLocal = await AsyncStorage.getItem(localKey(uid)).catch(() => null);
        const local: LocalPart = rawLocal ? JSON.parse(rawLocal) : { coach: [], chatBlockedCount: 0 };
        setBoth(await loadFamily(supabase, familyId, uid, local));
        setSyncError(null);
        go('synced');
        registerForPush(uid).catch(() => {});
        configurePurchases(uid).catch(() => {});
        if (!channel.current) {
          channel.current = subscribeFamily(supabase, familyId, () => {
            if (reloadTimer.current) clearTimeout(reloadTimer.current);
            reloadTimer.current = setTimeout(async () => {
              await pending.current;
              if (modeRef.current !== 'synced' || !supabase) return;
              try {
                setBoth(await loadFamily(supabase, familyId, uid, localPart(stateRef.current)));
              } catch {
                /* keep showing what we have; next change retries */
              }
            }, 350);
          });
        }
      } catch (e) {
        setSyncError(e instanceof Error ? e.message : 'Could not load your family');
        go('noFamily');
      }
    },
    [go, setBoth],
  );

  // Boot: restore auth session, else demo, else welcome.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const savedMode = await AsyncStorage.getItem(MODE_KEY).catch(() => null);
      const s = supabase ? (await supabase.auth.getSession()).data.session : null;
      if (cancelled) return;
      if (s) {
        setSession(s);
        await loadSynced(s);
      } else if (savedMode === 'proDemo') {
        go('proDemo');
      } else if (savedMode === 'adminDemo') {
        go('adminDemo');
      } else if (savedMode === 'demo') {
        const raw = await AsyncStorage.getItem(DEMO_KEY).catch(() => null);
        if (raw) {
          const parsed = JSON.parse(raw) as FamilyState;
          // Demos saved before drug tests / insights / white label existed start fresh so the new features have sample data.
          if (parsed?.version === 1 && Array.isArray(parsed.drugTests) && parsed.care?.handoffs?.length && parsed.chat.some((m) => m.senderStaffId)) setBoth(parsed);
        }
        go('demo');
      } else {
        go('signedOut');
      }
    })();
    const sub = supabase?.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === 'SIGNED_OUT') {
        stopRealtime();
        go('signedOut');
      }
    });
    return () => {
      cancelled = true;
      sub?.data.subscription.unsubscribe();
      stopRealtime();
    };
  }, [go, loadSynced, setBoth, stopRealtime]);

  // Persist: whole state in demo; only private local bits when synced.
  useEffect(() => {
    if (mode === 'demo') AsyncStorage.setItem(DEMO_KEY, JSON.stringify(state)).catch(() => {});
    if (mode === 'synced' && session) AsyncStorage.setItem(localKey(session.user.id), JSON.stringify(localPart(state))).catch(() => {});
  }, [state, mode, session]);

  const update = useCallback(
    (fn: (s: FamilyState) => FamilyState) => {
      const prev = stateRef.current;
      const next = fn(prev);
      if (next === prev) return;
      setBoth(next);
      if (modeRef.current !== 'synced' || !supabase) return;
      const sb = supabase;
      pending.current = pending.current.then(async () => {
        const { errors, events } = await pushDiff(sb, prev, next).catch((e: Error) => ({ errors: [e.message], events: [] }));
        events.forEach((e) => notifyFamily(e.event, e.id));
        if (errors.length) {
          setSyncError(errors[0]);
          // Server is the source of truth: reload to undo anything it rejected.
          const s = (await sb.auth.getSession()).data.session;
          if (s && next.familyId) setBoth(await loadFamily(sb, next.familyId, s.user.id, localPart(stateRef.current)));
        } else {
          setSyncError(null);
        }
      });
    },
    [setBoth],
  );

  const reset = useCallback((next?: FamilyState) => setBoth(next ?? seedFamily()), [setBoth]);

  const startDemo = useCallback((kind: 'family' | 'pro' | 'admin' = 'family') => {
    if (kind === 'admin') {
      AsyncStorage.setItem(MODE_KEY, 'adminDemo').catch(() => {});
      go('adminDemo');
      return;
    }
    if (kind === 'pro') {
      AsyncStorage.setItem(MODE_KEY, 'proDemo').catch(() => {});
      go('proDemo');
      return;
    }
    AsyncStorage.setItem(MODE_KEY, 'demo').catch(() => {});
    AsyncStorage.getItem(DEMO_KEY)
      .then((raw) => {
        const parsed = raw ? (JSON.parse(raw) as FamilyState) : null;
        setBoth(parsed?.version === 1 ? parsed : seedFamily());
      })
      .catch(() => setBoth(seedFamily()))
      .finally(() => go('demo'));
  }, [go, setBoth]);

  const leaveDemo = useCallback(() => {
    AsyncStorage.removeItem(MODE_KEY).catch(() => {});
    go('signedOut');
  }, [go]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      if (!supabase) return 'Accounts are not available in this build.';
      const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) return error.message;
      AsyncStorage.removeItem(MODE_KEY).catch(() => {});
      if (data.session) {
        setSession(data.session);
        go('loading');
        await loadSynced(data.session);
      }
      return null;
    },
    [go, loadSynced],
  );

  const signUp = useCallback(
    async (email: string, password: string) => {
      if (!supabase) return 'Accounts are not available in this build.';
      const { data, error } = await supabase.auth.signUp({ email: email.trim(), password });
      if (error) return error.message;
      if (!data.session) return 'Check your email to confirm your account, then sign in.';
      AsyncStorage.removeItem(MODE_KEY).catch(() => {});
      setSession(data.session);
      go('noFamily');
      return null;
    },
    [go],
  );

  const signOut = useCallback(async () => {
    stopRealtime();
    await unregisterPush();
    await logOutPurchases();
    await supabase?.auth.signOut();
    setSession(null);
    setIsAdmin(false);
    go('signedOut');
  }, [go, stopRealtime]);

  const createFamily = useCallback(
    async (familyName: string, you: JoinInfo, recoveryStartDay?: string) => {
      if (!supabase || !session) return 'Please sign in first.';
      const { data: fid, error } = await supabase.rpc('create_family', { p_name: familyName.trim(), p_member_name: you.name.trim(), p_role: you.role, p_relation: you.relation.trim() });
      if (error) return error.message;
      await supabase.from('families').update({ recovery_start_day: recoveryStartDay ?? dayKey() }).eq('id', fid);
      go('loading');
      await loadSynced(session);
      return null;
    },
    [go, loadSynced, session],
  );

  const joinFamily = useCallback(
    async (code: string, you: JoinInfo) => {
      if (!supabase || !session) return 'Please sign in first.';
      const { error } = await supabase.rpc('join_family', { p_code: code.trim(), p_member_name: you.name.trim(), p_role: you.role, p_relation: you.relation.trim() });
      if (error) return error.message.includes('invalid invite') ? 'invalid-code' : error.message;
      const mine = await findMyFamily(supabase, session.user.id).catch(() => null);
      if (mine?.status === 'pending') notifyFamily('member_pending', mine.memberId);
      go('loading');
      await loadSynced(session);
      return null;
    },
    [go, loadSynced, session],
  );

  const createOrg = useCallback(
    async (name: string, kind: string, you: { name: string; title: string }) => {
      if (!supabase || !session) return 'Please sign in first.';
      const { error } = await supabase.rpc('create_org', { p_name: name.trim(), p_kind: kind, p_staff_name: you.name.trim(), p_title: you.title.trim() });
      if (error) return error.message;
      go('loading');
      await loadSynced(session);
      return null;
    },
    [go, loadSynced, session],
  );

  const joinOrg = useCallback(
    async (code: string, you: { name: string; title: string }) => {
      if (!supabase || !session) return 'Please sign in first.';
      const { error } = await supabase.rpc('join_org', { p_code: code.trim(), p_staff_name: you.name.trim(), p_title: you.title.trim() });
      if (error) return error.message.includes('invalid staff code') ? 'invalid-code' : error.message;
      go('loading');
      await loadSynced(session);
      return null;
    },
    [go, loadSynced, session],
  );

  const refresh = useCallback(async () => {
    if (session) await loadSynced(session);
  }, [loadSynced, session]);

  const approveMember = useCallback(
    async (memberId: string, approve: boolean) => {
      if (!supabase || !session) return 'Please sign in first.';
      const { error } = await supabase.rpc('approve_member', { p_member: memberId, p_approve: approve });
      if (error) return error.message;
      await loadSynced(session);
      return null;
    },
    [loadSynced, session],
  );

  const value = useMemo<Store>(() => {
    const byId = new Map(state.members.map((m) => [m.id, m]));
    const me = byId.get(state.currentMemberId) ?? state.members[0];
    return {
      state, mode, ready: mode !== 'loading', me, session, syncError, isAdmin, pendingFamilyName,
      update, reset, member: (id) => byId.get(id), refresh, approveMember,
      startDemo, leaveDemo, signIn, signUp, signOut, createFamily, joinFamily, createOrg, joinOrg,
    };
  }, [state, mode, session, syncError, isAdmin, pendingFamilyName, update, reset, refresh, approveMember, startDemo, leaveDemo, signIn, signUp, signOut, createFamily, joinFamily, createOrg, joinOrg]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useFamily(): Store {
  const v = useContext(Ctx);
  if (!v) throw new Error('useFamily must be used inside FamilyProvider');
  return v;
}
