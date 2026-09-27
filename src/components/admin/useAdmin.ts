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
  const { mode, session } = useFamily();
  // Wait until we know whether this is the demo or a signed-in admin (avoids calling the real API from the demo).
  const ready = mode === 'adminDemo' || !!session;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    if (!ready) return;
    const mine = ++seq.current;
    setLoading(true);
    try {
      const next = await load(api);
      if (mine !== seq.current) return;
      setData(next);
      setError(null);
    } catch (e) {
      if (mine === seq.current) setError(e instanceof Error ? e.message : i18n.t('auth:errors.generic'));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [api, ready, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );
  return { data, error, loading, reload, api };
}
