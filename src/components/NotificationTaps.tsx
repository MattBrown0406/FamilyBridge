import * as Notifications from 'expo-notifications';
import { router, useSegments } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { routeForNotification, type NotificationRouteContext } from '@/lib/notificationRoute';
import { useFamily, type Mode } from '@/store/FamilyStore';
import { usePro } from '@/store/ProStore';

/** Taps already followed, so a cold-start tap read twice (the launch read and the listener) opens once. */
const handled = new Set<string>();
// A repeating reminder keeps its request id from one day to the next: each delivery is its own tap.
const tapKey = (r: Notifications.NotificationResponse) => `${r.notification.request.identifier}:${r.notification.date}`;

/** Modes the app may still be on its way out of: a tap waits through these. Any other mode but 'synced'/'pro' drops it. */
const WAITING: readonly Mode[] = ['loading', 'offline'];

/**
 * Opens the screen a tapped notification is about (src/lib/notificationRoute.ts). A tap that launched the app waits
 * until the account and its mode are loaded and the welcome/onboarding gate has settled, then opens once. Native only:
 * on the web nothing here runs.
 */
export function NotificationTaps() {
  const { mode, state, isAdmin } = useFamily();
  const { pro, loading: proLoading } = usePro();
  const seg = useSegments() as string[];
  const [tap, setTap] = useState<Notifications.NotificationResponse | null>(null);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    let live = true;
    const take = (r: Notifications.NotificationResponse | null) => {
      if (!live || !r || r.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
      if (handled.has(tapKey(r))) return;
      setTap(r);
    };
    const sub = Notifications.addNotificationResponseReceivedListener(take);
    // The tap that launched the app (cold start).
    Notifications.getLastNotificationResponseAsync().then(take, () => {});
    return () => {
      live = false;
      sub.remove();
    };
  }, []);

  const at = seg[0];
  // The gate (app/_layout.tsx) has put this account where it belongs: a family on its screens, a practice under /pro.
  const family = mode === 'synced' && !!state.familyId && at !== 'welcome' && at !== 'onboarding' && at !== 'pending' && at !== 'pro' && at !== 'offline';
  const practice = mode === 'pro' && !proLoading && at === 'pro' && seg[1] !== 'pending';

  useEffect(() => {
    if (!tap) return;
    const key = tapKey(tap);
    const done = () => {
      handled.add(key);
      setTap(null);
      // So a later launch doesn't read this tap again as the one that opened the app.
      Notifications.clearLastNotificationResponseAsync?.().catch(() => {});
    };
    if (handled.has(key)) return setTap(null);
    if (!family && !practice) {
      // Signed out, waiting for approval, a demo: nothing of this account's to open.
      if (!WAITING.includes(mode) && mode !== 'synced' && mode !== 'pro') done();
      return;
    }
    const care = state.care;
    const ctx: NotificationRouteContext = family
      ? { mode: 'family', isAdmin, family: { links: care?.links, messages: care?.messages, tasks: care?.tasks, handoffs: care?.handoffs, asks: state.asks } }
      : { mode: 'practice', isAdmin, practice: { cases: pro?.cases, messages: pro?.messages, handoffs: pro?.handoffs } };
    const href = routeForNotification(tap.notification.request.content.data, ctx);
    done();
    if (href) router.push(href);
  }, [tap, family, practice, mode, state, pro, isAdmin]);

  return null;
}
