import { useEffect, useState } from 'react';

/** The current time, re-rendering every `everyMs` (e.g. so a "3 hours left" countdown keeps moving). */
export function useNow(everyMs = 60000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}
