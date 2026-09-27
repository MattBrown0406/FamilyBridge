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
