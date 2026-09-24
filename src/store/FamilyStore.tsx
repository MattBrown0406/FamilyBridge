import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { seedFamily } from '@/data/seed';
import type { FamilyState, Member } from '@/types';

const KEY = 'familybridge:v1';

interface Store {
  state: FamilyState;
  ready: boolean;
  me: Member;
  update: (fn: (s: FamilyState) => FamilyState) => void;
  member: (id: string) => Member | undefined;
  reset: (next?: FamilyState) => void;
}

const Ctx = createContext<Store | null>(null);

export function FamilyProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<FamilyState>(() => seedFamily());
  const [ready, setReady] = useState(false);
  const loaded = useRef(false);

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((raw) => {
        if (raw) {
          const parsed = JSON.parse(raw) as FamilyState;
          if (parsed?.version === 1) setState(parsed);
        }
      })
      .catch(() => {})
      .finally(() => {
        loaded.current = true;
        setReady(true);
      });
  }, []);

  useEffect(() => {
    if (!loaded.current) return;
    AsyncStorage.setItem(KEY, JSON.stringify(state)).catch(() => {});
  }, [state]);

  const update = useCallback((fn: (s: FamilyState) => FamilyState) => setState((s) => fn(s)), []);
  const reset = useCallback((next?: FamilyState) => setState(next ?? seedFamily()), []);

  const value = useMemo<Store>(() => {
    const byId = new Map(state.members.map((m) => [m.id, m]));
    const me = byId.get(state.currentMemberId) ?? state.members[0];
    return { state, ready, me, update, reset, member: (id) => byId.get(id) };
  }, [state, ready, update, reset]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useFamily(): Store {
  const v = useContext(Ctx);
  if (!v) throw new Error('useFamily must be used inside FamilyProvider');
  return v;
}
