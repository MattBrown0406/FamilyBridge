import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { wireOnlineManager } from '@/data/online';
import { appQueryClient } from '@/data/queryClient';

/**
 * The data layer's query client for the whole app (7.0), mounted above the family store in app/_layout.tsx. Mounting it
 * starts the client's online listener: when NetInfo says the phone is back online, saves kept while it was offline are
 * resumed, in order (src/data/writeQueue.ts). What is kept on the phone, and for whom, is the store's to say
 * (src/data/familyCache.ts): nothing is restored here before an account is known.
 */
export function QueryProvider({ children }: { children: ReactNode }) {
  wireOnlineManager();
  return <QueryClientProvider client={appQueryClient()}>{children}</QueryClientProvider>;
}
