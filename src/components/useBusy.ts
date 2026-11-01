import { useRef, useState } from 'react';

/**
 * One action at a time: while one runs, another tap is ignored, also one that lands before the re-render that disables
 * the button (a state flag alone lets a quick double tap through). `busy` is for the UI; `guard` runs the action.
 */
export function useBusy() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const guard = async (fn: () => unknown): Promise<void> => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await fn();
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  /** Whether an action is running now (the ref, so it's right even before the re-render). */
  const isBusy = () => running.current;
  return { busy, guard, isBusy };
}
