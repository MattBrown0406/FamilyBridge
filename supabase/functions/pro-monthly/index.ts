// The monthly directory email (Matt, November 20): on the 1st (pg_cron), each practice with a directory listing hears,
// for the month before, how many times its professionals were shown to families in "Find a professional" (one count per
// family per day), how many families asked them for help, and how many they accepted. To the practice's owner.
// One email per practice per month (pro_monthly_sent), claimed first and given back if it didn't go out.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { esc, sendEach } from '../_shared/email.ts';

type Lang = 'en' | 'es';
type Item = { org_id: string; org_name: string; staff_id: string; staff_name: string; views: number; families: number; accepted: number };
/** The platform ends a request at 150 s: stop well before that (the second run picks up the rest). */
const BUDGET_MS = 110_000;

const MONTHS: Record<Lang, string[]> = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
};
const plural = (n: number, one: string, other: string) => (n === 1 ? one : other.replace('{n}', String(n)));

const COPY: Record<Lang, {
  subject: (month: string) => string;
  summary: (views: number, families: number, accepted: number) => string;
  person: (name: string, views: number, families: number, accepted: number) => string;
  note: string;
}> = {
  en: {
    subject: (m) => `Your FamilyBridge directory: ${m}`,
    summary: (v, f, a) => `In ${'{month}'}, your practice was viewed ${plural(v, 'once', '{n} times')} in Find a professional, and ${plural(f, '1 family', '{n} families')} asked for help (${a} accepted).`,
    person: (n, v, f, a) => `${n}: viewed ${plural(v, 'once', '{n} times')}, ${plural(f, '1 family', '{n} families')} asked, ${a} accepted`,
    note: 'A view is a family seeing your professional in its search results, counted once per family per day. Listings, requests and reviews are on the Practice tab and in Messages in FamilyBridge.',
  },
  es: {
    subject: (m) => `Tu directorio en FamilyBridge: ${m}`,
    summary: (v, f, a) => `En ${'{month}'}, tu consulta se vio ${plural(v, 'una vez', '{n} veces')} en Buscar un profesional, y ${plural(f, '1 familia pidió ayuda', '{n} familias pidieron ayuda')} (${plural(a, '1 aceptada', '{n} aceptadas')}).`,
    person: (n, v, f, a) => `${n}: se vio ${plural(v, 'una vez', '{n} veces')}, ${plural(f, '1 familia pidió ayuda', '{n} familias pidieron ayuda')}, ${plural(a, '1 aceptada', '{n} aceptadas')}`,
    note: 'Una vista es una familia que ve a tu profesional en sus resultados de búsqueda, contada una vez por familia y por día. Los perfiles, solicitudes y reseñas están en la pestaña Consulta y en Mensajes de FamilyBridge.',
  },
};

Deno.serve(async (req) => {
  const secret = Deno.env.get('INTERNAL_HOOK_SECRET');
  if (!secret || req.headers.get('x-internal-secret') !== secret) return json({ error: 'unauthorized' }, 401);
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const started = Date.now();
  const now = new Date();
  // The month before this one, in UTC: [from, to).
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const from = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth() - 1, 1));
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const { data, error } = await admin.rpc('pro_monthly_items', { p_from: day(from), p_to: day(to) });
  if (error) {
    console.error('pro-monthly: could not read the totals', error.message);
    return json({ error: 'could not read the totals' }, 500);
  }
  const orgs = new Map<string, Item[]>();
  for (const r of (data ?? []) as Item[]) orgs.set(r.org_id, [...(orgs.get(r.org_id) ?? []), r]);
  let told = 0;
  for (const [orgId, items] of orgs) {
    if (Date.now() - started > BUDGET_MS) break;
    try {
      if (await tell(admin, orgId, items, from)) told++;
    } catch (e) {
      console.error('pro-monthly: could not tell', orgId, e instanceof Error ? e.message : e);
    }
  }
  return json({ practices: orgs.size, told });
});

async function tell(admin: SupabaseClient, orgId: string, items: Item[], from: Date): Promise<boolean> {
  const month = from.toISOString().slice(0, 10);
  const { data: claimed, error: claimError } = await admin.from('pro_monthly_sent').upsert({ org_id: orgId, month }, { onConflict: 'org_id,month', ignoreDuplicates: true }).select('org_id');
  if (claimError) throw new Error(claimError.message);
  if (!claimed?.length) return false;

  // The practice's owners (active, with an account), each in their own language (their newest push token's).
  const { data: owners, error: ownersError } = await admin.from('org_staff').select('user_id').eq('org_id', orgId).eq('role', 'owner').eq('status', 'active').not('user_id', 'is', null);
  if (ownersError) throw new Error(ownersError.message);
  const views = items.reduce((n, i) => n + i.views, 0);
  const families = items.reduce((n, i) => n + i.families, 0);
  const accepted = items.reduce((n, i) => n + i.accepted, 0);
  let sent = 0;
  for (const { user_id } of (owners ?? []) as { user_id: string }[]) {
    const { data: who } = await admin.auth.admin.getUserById(user_id);
    const email = who?.user?.email;
    if (!email) continue;
    const { data: tok } = await admin.from('push_tokens').select('locale').eq('user_id', user_id).order('updated_at', { ascending: false }).limit(1);
    const lang: Lang = (tok as { locale: string | null }[] | null)?.[0]?.locale === 'es' ? 'es' : 'en';
    const c = COPY[lang];
    const monthName = `${MONTHS[lang][from.getUTCMonth()]} ${from.getUTCFullYear()}`;
    const summary = c.summary(views, families, accepted).replace('{month}', monthName);
    const lines = items.length > 1 ? items.map((i) => c.person(i.staff_name, i.views, i.families, i.accepted)) : [];
    const subject = c.subject(monthName);
    const text = [summary, ...(lines.length ? ['', ...lines.map((l) => `- ${l}`)] : []), '', c.note].join('\n');
    const html = `<p>${esc(summary)}</p>${lines.length ? `<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}<p style="color:#667">${esc(c.note)}</p>`;
    const r = await sendEach([email], subject, html, text, { idempotencyKey: `pro-monthly-${orgId}-${month}-${user_id}` });
    sent += r.sent;
  }
  if (!sent) {
    const { error } = await admin.from('pro_monthly_sent').delete().eq('org_id', orgId).eq('month', month);
    if (error) console.error('pro-monthly: could not give back the claim', orgId, error.message);
    return false;
  }
  return true;
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}
