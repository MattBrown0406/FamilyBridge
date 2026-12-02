/** What is_app_admin answered. Offline it resolves with an error (it doesn't reject): that is "couldn't check", not "not an admin". */
export type AdminCheck = 'admin' | 'notAdmin' | 'failed';
export function adminCheckResult(r: { data: unknown; error: unknown } | null | undefined): AdminCheck {
  if (!r || r.error) return 'failed';
  return r.data === true ? 'admin' : 'notAdmin';
}

/** The waits between tries: a blip is over in seconds, and a check that keeps failing stops after the last one. */
export const ADMIN_CHECK_WAITS_MS = [2_000, 6_000, 15_000];

/**
 * Ask whether this account is an app admin, asking again after a try that couldn't be made (offline, a server blip):
 * one failed try used to read as "not an admin" for good, and an admin with no family or practice was then sent to
 * onboarding with no way into the portal. Bounded: after the last wait's try it answers 'failed' (so does a check that
 * was cancelled), and the caller keeps what it knew.
 */
export async function checkIsAdmin(
  ask: () => PromiseLike<{ data: unknown; error: unknown } | null | undefined>,
  o: { waitsMs?: number[]; cancelled?: () => boolean; sleep?: (ms: number) => Promise<void> } = {},
): Promise<AdminCheck> {
  const waits = o.waitsMs ?? ADMIN_CHECK_WAITS_MS;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((res) => setTimeout(res, ms)));
  for (let attempt = 0; ; attempt++) {
    if (o.cancelled?.()) return 'failed';
    const result = adminCheckResult(await Promise.resolve(ask()).then((r) => r, () => null));
    if (result !== 'failed' || attempt >= waits.length) return result;
    await sleep(waits[attempt]);
  }
}
