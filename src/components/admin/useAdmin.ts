import { useCallback, useEffect, useState } from 'react';
import { demoAdmin, liveAdmin, type AdminApi } from '@/lib/adminApi';
import { useFamily } from '@/store/FamilyStore';

export function useAdminApi(): AdminApi {
  const { mode } = useFamily();
  return mode === 'adminDemo' ? demoAdmin : liveAdmin;
}

/** Load something from the admin API, with reload + error state. */
export function useAdminQuery<T>(load: (api: AdminApi) => Promise<T>, deps: unknown[]) {
  const api = useAdminApi();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(await load(api));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setLoading(false);
    }
  }, [api, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    reload();
  }, [reload]);
  return { data, error, loading, reload, api };
}
