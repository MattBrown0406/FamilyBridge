import { supabase } from '@/lib/supabase';
import type { NotifyEvent } from '@/store/sync';

/** Fire-and-forget: ask the server to push this family event to the right people. */
export function notifyFamily(event: NotifyEvent, id: string): void {
  if (!supabase) return;
  supabase.functions.invoke('notify', { body: { event, id } }).catch(() => {});
}
