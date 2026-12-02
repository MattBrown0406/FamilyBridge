import type { MoneyLock } from '@/lib/moneyTypes';
import { supabase } from '@/lib/supabase';

/**
 * Who can't ask for money right now because of a receipt still owed, as the server decides it (money_locks,
 * 20261202000400): this person's own lock, and for a parent or partner everyone's, each with whether it only stops them
 * sending (senderOnly: owed on a request they logged for someone with no account). Null when there is no answer (a
 * server from before the function, no connection): the phone's own rules then stand alone, as they did before.
 */
export async function loadMoneyLocks(familyId: string | undefined): Promise<MoneyLock[] | null> {
  if (!supabase || !familyId) return null;
  const { data, error } = await Promise.resolve(supabase.rpc('money_locks', { p_family: familyId })).then((r) => r, () => ({ data: null, error: { message: 'failed' } }));
  if (error || !Array.isArray(data)) return null;
  return (data as { member_id?: unknown; request_id?: unknown; sender_only?: unknown }[]).flatMap((r) => (typeof r.member_id === 'string' && typeof r.request_id === 'string' ? [{ memberId: r.member_id, requestId: r.request_id, senderOnly: r.sender_only === true }] : []));
}
