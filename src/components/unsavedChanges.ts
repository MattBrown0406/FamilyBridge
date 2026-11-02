import { usePreventRemove } from '@react-navigation/native';
import { useNavigation } from 'expo-router';
import { Alert, Platform } from 'react-native';
import i18n from '@/i18n';

/** Asks before unsaved work is dropped: true when the person chooses to leave. A web page has no Alert, so it uses confirm. */
export function confirmLeave(): Promise<boolean> {
  const question = i18n.t('common:unsaved.question');
  if (Platform.OS === 'web') return Promise.resolve(typeof globalThis.confirm === 'function' ? globalThis.confirm(question) : true);
  return new Promise((resolve) => {
    Alert.alert(
      question,
      undefined,
      [
        { text: i18n.t('common:unsaved.stay'), style: 'cancel', onPress: () => resolve(false) },
        { text: i18n.t('common:unsaved.leave'), style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/** While `dirty`, the header back button and the back swipe ask first (usePreventRemove also holds iOS's native back). */
export function useUnsavedGuard(dirty: boolean) {
  const navigation = useNavigation();
  usePreventRemove(dirty, ({ data }) => {
    void confirmLeave().then((leave) => {
      if (leave) navigation.dispatch(data.action);
    });
  });
}
