// The morning list for professionals: once a day (pg_cron, pro_digest_items), each professional at a paying practice
// hears how many of the families they're responsible for need them today, and why, as a push and an email. Counts
// only: nothing about a family on a lock screen or in an inbox; the names are in the app (top of the Caseload).
// One send per person per day (pro_digest_sent), claimed before sending, given back if nothing went out.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { esc, sendEach } from '../_shared/email.ts';
import { sendPush } from '../_shared/push.ts';

type Lang = 'en' | 'es';
type Reason = 'reply' | 'task' | 'session' | 'test' | 'appointment' | 'release';
const REASONS: Reason[] = ['reply', 'session', 'test', 'appointment', 'task', 'release'];
/** The platform ends a request at 150 s: stop taking people well before that (the second run picks up the rest). */
const BUDGET_MS = 110_000;

const COPY: Record<Lang, { title: (n: number) => string; reasons: Record<Reason, (n: number) => string>; open: string; why: string; off: string }> = {
  en: {
    title: (n) => (n === 1 ? '1 family needs you today' : `${n} families need you today`),
    reasons: {
      reply: (n) => `${n} waiting for your reply`,
      session: (n) => `${n} with a session in the next 24 hours`,
      test: (n) => `${n} with a drug test to look at`,
      appointment: (n) => `${n} with a missed appointment`,
      task: (n) => `${n} with an overdue task`,
      release: (n) => `${n} with releases not answered yet`,
    },
    open: 'Open FamilyBridge to see who: they are at the top of your Caseload.',
    why: 'You get this because you are responsible for these families at your practice.',
    off: 'You can turn the morning summary off on the Practice tab in the app.',
  },
  es: {
    title: (n) => (n === 1 ? 'Una familia te necesita hoy' : `${n} familias te necesitan hoy`),
    reasons: {
      reply: (n) => `${n} esperando tu respuesta`,
      session: (n) => `${n} con una sesión en las próximas 24 horas`,
      test: (n) => `${n} con una prueba de drogas que revisar`,
      appointment: (n) => `${n} con una cita perdida`,
      task: (n) => `${n} con una tarea vencida`,
      release: (n) => `${n} con autorizaciones sin responder`,
    },
    open: 'Abre FamilyBridge para ver cuáles: aparecen arriba en Casos.',
    why: 'Recibes esto porque eres responsable de estas familias en tu consulta.',
    off: 'Puedes desactivar el resumen de la mañana en la pestaña Consulta de la app.',
  },
};

Deno.serve(async (req) => {
  const secret = Deno.env.get('INTERNAL_HOOK_SECRET');
  if (!secret || req.headers.get('x-internal-secret') !== secret) return json({ error: 'unauthorized' }, 401);
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const started = Date.now();
  const { data, error } = await admin.rpc('pro_digest_items');
  if (error) {
    console.error('pro-digest: could not read the lists', error.message);
    return json({ error: 'could not read the lists' }, 500);
  }
  // One entry per professional: their families and each family's reasons.
  const people = new Map<string, { userId: string; families: Map<string, Reason[]> }>();
  for (const r of (data ?? []) as { staff_id: string; user_id: string; family_id: string; reasons: Reason[] }[]) {
    const p = people.get(r.staff_id) ?? { userId: r.user_id, families: new Map() };
    p.families.set(r.family_id, r.reasons);
    people.set(r.staff_id, p);
  }
  const today = new Date().toISOString().slice(0, 10);
  let told = 0;
  for (const [staffId, p] of people) {
    if (Date.now() - started > BUDGET_MS) break;
    try {
      if (await tell(admin, staffId, p.userId, p.families, today)) told++;
    } catch (e) {
      console.error('pro-digest: could not tell', staffId, e instanceof Error ? e.message : e);
    }
  }
  return json({ people: people.size, told });
});

async function tell(admin: SupabaseClient, staffId: string, userId: string, families: Map<string, Reason[]>, today: string): Promise<boolean> {
  // Claimed first, so two runs can't both send; given back below if nothing went out.
  const { data: claimed, error: claimError } = await admin.from('pro_digest_sent').upsert({ staff_id: staffId, day: today }, { onConflict: 'staff_id,day', ignoreDuplicates: true }).select('staff_id');
  if (claimError) throw new Error(claimError.message);
  if (!claimed?.length) return false;

  const counts = new Map<Reason, number>();
  for (const reasons of families.values()) for (const r of reasons) counts.set(r, (counts.get(r) ?? 0) + 1);
  const { data: tokens } = await admin.from('push_tokens').select('token, private_previews, locale, updated_at').eq('user_id', userId).order('updated_at', { ascending: false });
  const toks = (tokens ?? []) as { token: string; private_previews?: boolean; locale: string | null }[];
  const lang: Lang = toks[0]?.locale === 'es' ? 'es' : 'en';
  const c = COPY[lang];
  const lines = REASONS.filter((r) => counts.get(r)).map((r) => c.reasons[r](counts.get(r)!));
  const title = c.title(families.size);

  let sent = 0;
  if (toks.length) {
    const result = await sendPush(admin, toks.map((t) => {
      const tc = COPY[t.locale === 'es' ? 'es' : 'en'];
      const tl = REASONS.filter((r) => counts.get(r)).map((r) => tc.reasons[r](counts.get(r)!));
      return { to: t.token, ...(t.private_previews ? { privateLocale: t.locale === 'es' ? 'es' : 'en' } : {}), title: tc.title(families.size), body: tl.join(' · '), sound: 'default', data: { event: 'pro_digest' } };
    }));
    sent += result.sent;
  }
  const { data: who } = await admin.auth.admin.getUserById(userId);
  const email = who?.user?.email;
  if (email) {
    const text = [title, '', ...lines.map((l) => `- ${l}`), '', c.open, '', c.why, c.off].join('\n');
    const html = `<p><strong>${esc(title)}</strong></p><ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul><p>${esc(c.open)}</p><p style="color:#667">${esc(c.why)} ${esc(c.off)}</p>`;
    const r = await sendEach([email], title, html, text, { idempotencyKey: `pro-digest-${staffId}-${today}` });
    sent += r.sent;
  }
  if (!sent) {
    const { error } = await admin.from('pro_digest_sent').delete().eq('staff_id', staffId).eq('day', today);
    if (error) console.error('pro-digest: could not give back the claim', staffId, error.message);
    return false;
  }
  return true;
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}
