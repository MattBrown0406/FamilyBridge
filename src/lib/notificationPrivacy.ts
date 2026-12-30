import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { PRIVACY_KEY, registerForPush, onlyLocalReminders } from '@/lib/push';

type Snapshot = { enabled: boolean | null; busy: boolean; failed: boolean; scheduleFailed: boolean; revision: number };
let snapshot: Snapshot = { enabled: null, busy: false, failed: false, scheduleFailed: false, revision: 0 };
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
function publish(fields: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...fields };
  listeners.forEach((fn) => fn());
}
let loading = false;
export function useNotificationPrivacy() {
  useEffect(() => {
    if (loading) return;
    loading = true;
    AsyncStorage.getItem(PRIVACY_KEY).then((v) => publish({ enabled: v === '1' }), () => publish({ enabled: true, failed: true }));
  }, []);
  return useSyncExternalStore(subscribe, () => snapshot);
}
export function reportSchedule(ok: boolean) {
  if (snapshot.scheduleFailed === ok) publish({ scheduleFailed: !ok });
}
export async function changePrivacy(enabled: boolean, uid?: string) {
  if (snapshot.busy || snapshot.enabled === null) return;
  publish({ busy: true });
  try {
    await AsyncStorage.setItem(PRIVACY_KEY, enabled ? '1' : '0');
    publish({ enabled, revision: snapshot.revision + 1 });
    if (uid && Platform.OS !== 'web') {
      // A failure dismissing old banners must not leave future remote notices unprotected.
      const dismissed = !enabled || await Notifications.dismissAllNotificationsAsync().then(() => true, () => false);
      const registered = !(await Notifications.getPermissionsAsync()).granted ||
        (Platform.OS === 'android' && await onlyLocalReminders()) ||
        await registerForPush(uid, { ask: false });
      if (!dismissed || !registered) {
        publish({ failed: true });
        return;
      }
    }
    publish({ failed: false });
  } catch {
    publish({ failed: true });
  } finally {
    publish({ busy: false });
  }
}
