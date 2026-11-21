import { useEffect, useRef, useState } from 'react';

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

/**
 * For an action that adds something and clears its form at once: a second tap that lands before the re-render still
 * sees the old form (the same text, no id yet) and would add it twice. `once(fn)` runs fn at most once per render;
 * the next render (the form cleared, the sheet closed) takes taps again.
 */
export function useOncePerRender() {
  const fired = useRef(false);
  useEffect(() => {
    fired.current = false;
  });
  return <A extends unknown[]>(fn: (...a: A) => void) =>
    (...a: A) => {
      if (fired.current) return;
      fired.current = true;
      fn(...a);
    };
}
