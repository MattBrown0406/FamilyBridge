import { Redirect } from 'expo-router';

/**
 * The Tools tab became Life in 7.0 (app/(tabs)/life.tsx); every tool moved to a hub (src/lib/hubs.ts, HUB_HOME). This
 * route stays so an old link or bookmark to /tools still lands somewhere sensible. Every /tools/* screen is unchanged.
 */
export default function Tools() {
  return <Redirect href="/life" />;
}
