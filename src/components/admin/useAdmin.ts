import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import i18n from '@/i18n';
import { demoAdmin, liveAdmin, type AdminApi } from '@/lib/adminApi';
import { useFamily } from '@/store/FamilyStore';

export function useAdminApi(): AdminApi {
  const { mode } = useFamily();
  return mode === 'adminDemo' ? demoAdmin : liveAdmin;
}

/**
 * Load something from the admin API, with reload + error state. Reloads whenever the screen comes back into view
 * (so lists are fresh after deleting or approving something), and ignores out-of-date responses (fast typing in search).
 */
export function useAdminQuery<T>(load: (api: AdminApi) => Promise<T>, deps: unknown[]) {
  const api = useAdminApi();
  const { mode, session, isAdmin } = useFamily();
  // Wait until we know whether this is the demo or a signed-in admin (avoids calling the real API from the demo).
  const ready = mode === 'adminDemo' || (!!session && isAdmin);
  const scope = `${mode}:${session?.user.id ?? ''}:${ready}`;
  const [result, setResult] = useState<{ scope: string; data: T } | null>(null);
  const [error, setError] = useState<{ scope: string; message: string } | null>(null);
  const [status, setStatus] = useState({ scope, loading: true });
  const seq = useRef(0);
  const scopeRef = useRef(scope);
  if (scopeRef.current !== scope) {
    scopeRef.current = scope;
    seq.current++;
  }
  const reload = useCallback(async () => {
    if (!ready || scopeRef.current !== scope) return;
    const mine = ++seq.current;
    setStatus({ scope, loading: true });
    try {
      const next = await load(api);
      if (mine !== seq.current) return;
      setResult({ scope, data: next });
      setError(null);
    } catch (e) {
      if (mine === seq.current) setError({ scope, message: e instanceof Error ? e.message : i18n.t('auth:errors.generic') });
    } finally {
      if (mine === seq.current) setStatus({ scope, loading: false });
    }
  }, [api, ready, scope, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  useFocusEffect(
    useCallback(() => {
      void reload();
      return () => { seq.current++; };
    }, [reload]),
  );
  const current = ready && result?.scope === scope;
  return { data: current ? result.data : null, error: ready && error?.scope === scope ? error.message : null, loading: ready && (status.scope !== scope || status.loading), reload, api };
}
