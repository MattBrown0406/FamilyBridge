import { Alert, Platform } from 'react-native';
import i18n from '@/i18n';

/**
 * Before signing out with edits made offline still waiting to be sent (7.0 data layer): they are only on this phone, and
 * signing out removes them (a shared phone never keeps one person's changes for the next). Asks first; true to go on.
 * Nothing waiting: true at once. A web page has no Alert, so it uses confirm.
 */
export function confirmSignOut(waiting: number | undefined): Promise<boolean> {
  if (!waiting || waiting <= 0) return Promise.resolve(true);
  const question = i18n.t('common:signOutWaiting.question', { count: waiting });
  if (Platform.OS === 'web') return Promise.resolve(typeof globalThis.confirm === 'function' ? globalThis.confirm(question) : true);
  return new Promise((resolve) => {
    Alert.alert(
      question,
      undefined,
      [
        { text: i18n.t('common:signOutWaiting.stay'), style: 'cancel', onPress: () => resolve(false) },
        { text: i18n.t('common:signOutWaiting.signOut'), style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}
