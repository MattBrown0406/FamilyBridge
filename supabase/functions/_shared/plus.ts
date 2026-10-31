import { createClient } from 'npm:@supabase/supabase-js@2';

// AI features are part of Family Plus. Older app versions show the server's error text as-is, so it's a full sentence;
// newer ones read `code` and show the upgrade screen.
const MESSAGES = {
  en: 'AI features are part of Family Plus. You can upgrade in Tools → Family Members → FamilyBridge Plus.',
  es: 'Las funciones de IA son parte de Family Plus. Puedes mejorar tu plan en Herramientas → Miembros de la familia → FamilyBridge Plus.',
};
const PRO_MESSAGES = {
  en: 'The AI Assistant is included with paid practice plans (Solo, Practice and Organization).',
  es: 'El Asistente de IA está incluido en los planes de pago para prácticas (Solo, Práctica y Organización).',
};

export function plusRequired(language: string | undefined, headers: Record<string, string>): Response {
  return new Response(JSON.stringify({ error: MESSAGES[language === 'es' ? 'es' : 'en'], code: 'plus_required' }), {
    status: 403,
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}
export function paidPlanRequired(language: string | undefined, headers: Record<string, string>): Response {
  return new Response(JSON.stringify({ error: PRO_MESSAGES[language === 'es' ? 'es' : 'en'], code: 'paid_plan_required' }), {
    status: 403,
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}

// Free families get a small taste of some AI features (see use_free_ai). When it runs out, the answer is the same
// `plus_required` code (so every app version shows the upgrade screen) with `reason: 'free_limit'`.
type FreeKind = 'coach' | 'outreach' | 'insights';
const FREE_LIMIT_MESSAGES: Record<FreeKind, { en: string; es: string }> = {
  coach: {
    en: "You've used today's free AI Coach questions. They come back tomorrow, or Family Plus gives everyone in your family up to 60 a day.",
    es: 'Ya usaste las preguntas gratis de hoy al Coach de IA. Vuelven mañana, o con Family Plus todos en tu familia tienen hasta 60 al día.',
  },
  outreach: {
    en: "You've used today's free text rewrites. They come back tomorrow, or Family Plus makes them part of every day.",
    es: 'Ya usaste las reescrituras de mensajes gratis de hoy. Vuelven mañana, o con Family Plus las tienes todos los días.',
  },
  insights: {
    en: "Your family has used this month's free Family Insights read. Family Plus reads your family's week every day and tells you when a window is opening.",
    es: 'Tu familia ya usó la lectura gratis de Family Insights de este mes. Con Family Plus se lee la semana de tu familia cada día y te avisa cuando se abre una oportunidad.',
  },
};

export function freeLimitReached(kind: FreeKind, language: string | undefined, headers: Record<string, string>): Response {
  const m = FREE_LIMIT_MESSAGES[kind];
  return new Response(JSON.stringify({ error: language === 'es' ? m.es : m.en, code: 'plus_required', reason: 'free_limit', kind }), {
    status: 403,
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}

/** Gives back a free use (see refund_free_ai) when the AI produced nothing. Best effort: never throws. */
export async function refundFreeAi(kind: FreeKind, scope: string): Promise<void> {
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { error } = await admin.rpc('refund_free_ai', { p_kind: kind, p_scope: scope });
    if (error) console.error('refund_free_ai failed', error.message);
  } catch (e) {
    console.error('refund_free_ai failed', e);
  }
}
