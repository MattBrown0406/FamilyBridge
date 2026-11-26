import { usePreventRemove } from 'expo-router';
import { useEffect, useRef } from 'react';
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
  // A browser's Back has already moved the address bar by the time this asks: staying puts it back, or a refresh would
  // open the screen behind and lose the edits.
  const here = useRef<string | null>(null);
  useEffect(() => {
    if (dirty && Platform.OS === 'web' && typeof location !== 'undefined') here.current = location.href;
  }, [dirty]);
  // The website's demo is steered by the tour beside it, and nothing typed there is anyone's real work: it doesn't ask.
  // repeat() lifts the hold and replays the blocked back: since SDK 58 a plain dispatch of the action would be held again.
  usePreventRemove(dirty && process.env.EXPO_PUBLIC_DEMO_SITE !== '1', ({ repeat }) => {
    void confirmLeave().then((leave) => {
      if (leave) repeat();
      else if (Platform.OS === 'web' && here.current && location.href !== here.current) history.forward();
    });
  });
}
