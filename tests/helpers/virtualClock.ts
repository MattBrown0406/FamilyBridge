/**
 * A clock that moves only when the test moves it. Timers made with it fire in time order (ties in the order they were
 * made) as `sleep` passes their time, and between two timers everything already in motion (promise chains, the
 * fetch double's answers, the client's body reads) runs to a stop first. Nothing waits on the machine's own clock, so
 * a loaded machine runs the same sequence as an idle one, only slower.
 */
export function virtualClock() {
  const immediate = setImmediate;
  type Timer = { id: number; at: number; run: () => void; every?: number };
  const timers = new Map<number, Timer>();
  let now = 0;
  let seq = 0;
  const add = (run: () => void, ms: unknown, repeat: boolean) => {
    const delay = Math.max(0, Number(ms) || 0);
    const id = ++seq;
    timers.set(id, { id, at: now + delay, run, ...(repeat ? { every: Math.max(1, delay) } : {}) });
    return id;
  };
  const clear = (id: unknown) => { timers.delete(id as number); };
  // Work already started runs on through promise jobs and a few turns of the event loop (no real I/O is involved).
  const settle = async () => {
    for (let i = 0; i < 4; i++) await new Promise<void>((r) => immediate(r));
  };
  const due = (until: number) => {
    let first: Timer | undefined;
    for (const t of timers.values()) if (t.at <= until && (!first || t.at < first.at || (t.at === first.at && t.id < first.id))) first = t;
    return first;
  };
  return {
    now: () => now,
    setTimeout: (fn: (...a: any[]) => void, ms?: number, ...args: any[]) => add(() => fn(...args), ms, false),
    setInterval: (fn: (...a: any[]) => void, ms?: number, ...args: any[]) => add(() => fn(...args), ms, true),
    clearTimeout: clear,
    clearInterval: clear,
    /** Moves the clock on by `ms`, firing every timer that comes due on the way. */
    async sleep(ms: number) {
      const until = now + ms;
      for (;;) {
        await settle();
        const t = due(until);
        if (!t) break;
        now = t.at;
        if (t.every) t.at += t.every;
        else timers.delete(t.id);
        t.run();
      }
      now = until;
      await settle();
    },
  };
}
