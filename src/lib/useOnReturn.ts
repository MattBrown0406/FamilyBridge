import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';

/**
 * Runs `fn` each time the screen comes back into view (not the first time it shows: the screen reads for itself then)
 * and each time the app comes back to the front. For a screen that stays mounted (a tab) and shows something that can
 * change while it is out of sight: what it read when it first showed may be days old.
 */
export function useOnReturn(fn: () => void): void {
  const latest = useRef(fn);
  latest.current = fn;
  const first = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (first.current) first.current = false;
      else latest.current();
    }, []),
  );
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') latest.current();
    });
    return () => sub.remove();
  }, []);
}
