import i18n from '@/i18n';
import { supabase } from '@/lib/supabase';

export type AssistantTask = 'summary' | 'draft_message' | 'next_steps' | 'session_prep' | 'handoff';

export async function askProAssistant(familyId: string, task: AssistantTask | null, question?: string): Promise<string> {
  if (!supabase) throw new Error('not-configured');
  const { data, error } = await supabase.functions.invoke('pro-assistant', {
    body: { family_id: familyId, task, question, language: i18n.language === 'es' ? 'es' : 'en' },
  });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const body = ctx ? await ctx.json().catch(() => null) : null;
    throw new Error(body?.error ?? error.message);
  }
  if (!data?.reply) throw new Error(data?.error ?? 'No reply');
  return data.reply as string;
}
