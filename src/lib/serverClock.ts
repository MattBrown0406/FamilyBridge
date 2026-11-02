/**
 * The server's clock, as an offset from this device's. Link expiry (24-hour SOS sessions), plan dates and the like
 * are the server's times; a phone whose clock runs ahead would end a fresh SOS session at once, or drop SOS families
 * from a practice's caseload. Each family and practice load reads public.server_now() alongside its other reads
 * (syncServerClock); comparisons with server times use serverNowMs(). Until a read succeeds, and on a server without
 * the function (or one that refuses it), the offset is 0: the device's clock, as before. A failed read keeps the last
 * good offset (one dropped request on a minute poll must not undo the correction). Leaving an account or starting the
 * demo (device times only) resets it to 0.
 */
let offset = 0;
// Each read and each reset takes the next number; an answer is kept only if nothing started after its read was kept
// (a slow older read can't put its offset over a newer one, or over a reset made while it was in flight).
let issued = 0;
let kept = 0;

/** Milliseconds to add to this device's clock to get the server's. */
export const clockOffset = (): number => offset;
/** The server's time now (or at `deviceNow`, a time read from this device's clock). */
export const serverNowMs = (deviceNow: number = Date.now()): number => deviceNow + offset;
/** Set the offset (0: the device's clock). Any read still in flight can no longer change it. */
export function setClockOffset(ms: number): void {
  offset = Number.isFinite(ms) ? ms : 0;
  kept = ++issued;
}

type ClockClient = { rpc: (fn: string) => PromiseLike<{ data: unknown; error: unknown }> };

/**
 * Read server_now() (the time the server started the request) and keep the offset, taking the request's midpoint on
 * this device as when it was read. Only a successful answer that is a time changes it. A server without the function
 * (PGRST202 / 42883), one that refuses it (42501), any other error or an answer that isn't a time leave the offset as
 * it was: 0 if no read ever succeeded, so a server without the function behaves as before. Never throws.
 */
export async function syncServerClock(sb: ClockClient): Promise<void> {
  const seq = ++issued;
  try {
    const sent = Date.now();
    const { data, error } = await sb.rpc('server_now');
    const back = Date.now();
    const server = !error && typeof data === 'string' ? Date.parse(data) : NaN;
    if (!Number.isFinite(server) || seq < kept) return;
    offset = server - (sent + back) / 2;
    kept = seq;
  } catch {
    // Keep the last good offset.
  }
}
