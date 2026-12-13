// Sends push notifications for family events. The client says WHAT happened (event + row id);
// the message and recipients are built here from the real row, so it can't be used to spam text.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { esc, sendEach } from '../_shared/email.ts';
import { pauseText } from '../_shared/pause.ts';
import { sendPush as sendExpoPush, type PushResult } from '../_shared/push.ts';
import { readJson, SMALL_BODY, tooLarge } from '../_shared/body.ts';

// Cut text to at most n characters (code points, as Postgres char_length counts them), backing off to a whole
// grapheme so a family emoji, a flag or a skin tone isn't split (where Intl.Segmenter is missing, a code-point cut,
// which still never leaves half a surrogate pair).
const cut = (s: string, n: number) => {
  if (s.length <= n) return s;
  // Only the head is looked at (n code points are at most 2n code units; one more unit tells "longer than n"), so a
  // huge field isn't spread whole. A grapheme cut short at the head's end never fits, as the head holds more than n.
  const head = s.slice(0, 2 * n + 1);
  const points = Array.from(head);
  if (points.length <= n) return s;
  const Segmenter = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: 'grapheme' }) => { segment: (t: string) => Iterable<{ segment: string }> } }).Segmenter;
  if (!Segmenter) return points.slice(0, n).join('');
  let out = '';
  let count = 0;
  for (const { segment } of new Segmenter(undefined, { granularity: 'grapheme' }).segment(head)) {
    const size = Array.from(segment).length;
    if (count + size > n) break;
    out += segment;
    count += size;
  }
  return out;
};
/** As the app's money(): whole dollars as "$40"; an amount with cents keeps them ("$12.50"), so it isn't shown rounded. */
const money = (n: number) => {
  const cents = Math.round(n * 100) % 100 !== 0;
  return `$${n.toLocaleString('en-US', cents ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 })}`;
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const APPROVER_ROLES = ['parent', 'spouse', 'grandparent'];
/** Same as HUDDLE_SIGNS in src/lib/safety.ts. */
const HUDDLE_SIGNS = 3;
// Pushes show on the lock screen (Android shows their text by default): the family-safety, came-home, missed-appointment
// and money-request ones say who and that something needs them; what happened (a situation, a place, an appointment, an
// amount) stays in the app.

/** The most of a person's name a push about their request to join carries. */
const PUSH_NAME_MAX = 60;
/** The claim for "wants to join": one push per family, account and day (UTC), however many requests that account makes. */
export const pendingOnceKey = (familyId: string, userId: string, now: Date): string => `${familyId}:${userId}:${now.toISOString().slice(0, 10)}`;
/**
 * The database has no such function: PostgREST's PGRST202 (not in its schema cache) or Postgres's own 42883. Any other
 * failure of the call is a real one.
 */
export const missingFunction = (e: { code?: string | null; message?: string | null } | null | undefined): boolean =>
  !!e && (e.code === 'PGRST202' || e.code === '42883' || /could not find the function/i.test(e.message ?? ''));

/** A practice is emailed about one family's urgent messages at most this often (each one is still pushed). */
const URGENT_EMAIL_GAP_MS = 10 * 60e3;
/** How many of a day's urgent messages the run check reads. */
const URGENT_RUN_READ = 1000;

type Event = 'member_pending' | 'finance_request' | 'finance_vote' | 'finance_receipt' | 'finance_receipt_decision' | 'pause' | 'appointment_missed' | 'win' | 'boundary_proposed' | 'care_message' | 'care_task' | 'crisis_started' | 'handoff_request' | 'handoff_accepted' | 'care_completed' | 'pro_chat' | 'ask' | 'pact_updated' | 'trust_earned' | 'moment' | 'warning_sign' | 'came_home' | 'location_request' | 'location_answer' | 'directory_request' | 'directory_answer' | 'listing_pending' | 'report_authorization' | 'listing_changed' | 'practice_full';
interface Member { id: string; user_id: string | null; name: string; role: string; status: string; left_at?: string | null; created_at?: string }

/**
 * Who approves for a family: members, handoffs, money (mirrors family_approver_ids): parents/partners with an account;
 * with none, the other account holders; when all of them are the person in recovery, the earliest-joined of them.
 */
function approversOf(active: Member[]): Member[] {
  const holders = active.filter((m) => m.user_id);
  const approvers = holders.filter((m) => APPROVER_ROLES.includes(m.role));
  if (approvers.length) return approvers;
  const others = holders.filter((m) => m.role !== 'recovery');
  if (others.length) return others;
  const first = [...holders].sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.id.localeCompare(b.id))[0];
  return first ? [first] : [];
}

// A read that fails throws (rather than reading as "nobody to tell"), and is answered as a 503.
Deno.serve((req) => handle(req).catch((e) => {
  console.error('notify', e);
  return json({ error: 'temporarily unavailable' }, 503);
}));

async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  // Called by the database itself (triggers) with a shared secret, or by the app with a user token.
  const internalSecret = Deno.env.get('INTERNAL_HOOK_SECRET');
  const internal = !!internalSecret && req.headers.get('x-internal-secret') === internalSecret;
  let userId: string | null = null;
  if (!internal) {
    const auth = req.headers.get('Authorization') ?? '';
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
    const { data: u } = await asUser.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
    if (!u?.user) return json({ error: 'unauthorized' }, 401);
    userId = u.user.id;
  }

  let body: { event?: Event; id?: string };
  const got = await readJson(req, SMALL_BODY);
  if (!got.ok && got.tooLarge) return tooLarge(CORS);
  if (!got.ok) return json({ error: 'bad json' }, 400);
  body = got.value;
  const { event, id } = body;
  if (!event || !id) return json({ error: 'event and id required' }, 400);

  // Everything is scoped to a family the caller actually belongs to.
  // Messages, tasks and crisis sessions are announced by the database (so they fire even if the sender's
  // phone drops). App requests for these (older builds) are acknowledged but not sent twice.
  const workspace = event === 'care_message' || event === 'care_task' || event === 'crisis_started' || event === 'handoff_request' || event === 'handoff_accepted' || event === 'care_completed' || event === 'pro_chat' || event === 'directory_request' || event === 'directory_answer' || event === 'listing_pending' || event === 'report_authorization' || event === 'listing_changed' || event === 'practice_full';
  if (workspace && !internal) return json({ sent: 0, note: 'sent by server' });
  if (!workspace && internal) return json({ error: 'unsupported' }, 400);
  const { data: callerRows } = userId ? await admin.from('family_members').select('id, family_id, name, role, status, user_id').eq('user_id', userId) : { data: [] };
  const caller = (callerRows ?? []) as (Member & { family_id: string })[];

  const load = async (table: string) => {
    const { data, error } = await admin.from(table).select('*').eq('id', id).maybeSingle();
    if (error) throw error; // a failed read isn't "not found": answered as a 5xx
    return data as Record<string, any> | null;
  };
  const membersOf = async (fid: string) => {
    const { data, error } = await admin.from('family_members').select('id, user_id, name, role, status, left_at, created_at').eq('family_id', fid);
    if (error) throw error;
    return (data ?? []) as Member[];
  };
  const activeIn = (fid: string) => caller.find((c) => c.family_id === fid && c.status === 'active');
  // Who a push can go to: active and still in the family (a member who left keeps a row with left_at).
  const isCurrent = (m: Member) => m.status === 'active' && !m.left_at;

  let familyId: string | undefined;
  let recipients: Member[] = [];
  // Set when this call claimed a once-every-few-days alert: undoes the claim if no push was accepted.
  let unclaim: (() => Promise<void>) | null = null;
  // Set by an event announced once per row (and per state that makes a second push legitimate): claimed in push_claims
  // after the event's own checks, so calling again with the same id sends nothing more (20261128000100).
  let onceKey: string | null = null;
  const copy: Record<'en' | 'es', { title: string; message: string }> = { en: { title: 'FamilyBridge', message: '' }, es: { title: 'FamilyBridge', message: '' } };
  const set = (en: [string, string], es: [string, string]) => {
    copy.en = { title: en[0], message: en[1] };
    copy.es = { title: es[0], message: es[1] };
  };
  // Further recipients who get a copy of their own (the referring practice on an accepted handoff). Someone among the
  // main recipients gets only the main copy.
  const extra: { recipients: Member[]; copy: typeof copy }[] = [];

  let senderUserId: string | null = userId;
  type Lang = 'en' | 'es';
  let emailTo: { email: string; lang: Lang }[] = [];
  let emailKey: string | undefined;
  // Emails are queued and sent alongside the push at the end, so a failed email never holds up or loses a push.
  // Each address gets the copy in its own language (as its pushes do): one email per language group.
  const emails: { to: string[]; subject: string; html: string; text: string; key?: string }[] = [];
  // `key`: a Resend idempotency key (one per language group), so at most one email goes out per key.
  const queueEmail = (to: { email: string; lang: Lang }[], appNote: Record<Lang, string>, key?: string) => {
    for (const lang of ['en', 'es'] as const) {
      const group = to.filter((r) => r.lang === lang).map((r) => r.email);
      if (!group.length) continue;
      const c = copy[lang];
      // Line breaks kept (after escaping), as in the crisis report: an urgent message doesn't run together.
      emails.push({ ...(key ? { key: `${key}-${lang}` } : {}), to: group, subject: c.title, html: `<p><strong>${esc(c.title)}</strong></p><p>${esc(c.message).replace(/\n/g, '<br>')}</p><p style="color:#667384">${appNote[lang]}</p>`, text: `${c.title}\n\n${c.message}\n\n${appNote[lang]}` });
    }
  };
  const staffOf = async (orgId: string) => {
    const { data, error } = await admin.from('org_staff').select('id, user_id, name').eq('org_id', orgId).eq('status', 'active');
    if (error) throw error; // not "nobody staffs this practice"
    return (data ?? []) as { id: string; user_id: string | null; name: string }[];
  };
  // Each person's email address and language: the locale of their newest push token, else English.
  const emailsOf = async (userIds: (string | null)[]) => {
    const ids = [...new Set(userIds.filter((x): x is string => !!x))];
    const lang = new Map<string, Lang>();
    if (ids.length) {
      const { data: toks } = await admin.from('push_tokens').select('user_id, locale, updated_at').in('user_id', ids).order('updated_at', { ascending: false });
      for (const t of (toks ?? []) as { user_id: string; locale: string | null }[]) if (!lang.has(t.user_id)) lang.set(t.user_id, t.locale === 'es' ? 'es' : 'en');
    }
    const out: { email: string; lang: Lang }[] = [];
    for (const uid of ids) {
      const { data } = await admin.auth.admin.getUserById(uid);
      if (data?.user?.email) out.push({ email: data.user.email, lang: lang.get(uid) ?? 'en' });
    }
    return out;
  };
  const asRecipients = (staff: { id: string; user_id: string | null; name: string }[]) =>
    staff.map((st) => ({ id: st.id, user_id: st.user_id, name: st.name, role: 'professional', status: 'active' }));

  if (event === 'crisis_started') {
    // A family started a 24-hour crisis session: push + email everyone staffing the crisis line.
    const { data: link, error: linkError } = await admin.from('family_links').select('family_id, org_id, kind, connected_by').eq('id', id).maybeSingle();
    if (linkError) throw linkError; // not "no such link": answered as a 503, and crisis-close pages again
    if (!link || link.kind !== 'crisis') return json({ error: 'not found' }, 404);
    familyId = link.family_id;
    const { data: fam } = await admin.from('families').select('name').eq('id', familyId).single();
    const { data: starter } = await admin.from('family_members').select('name, user_id').eq('id', link.connected_by).maybeSingle();
    senderUserId = starter?.user_id ?? null;
    const staff = await staffOf(link.org_id);
    recipients = asRecipients(staff);
    emailTo = await emailsOf(staff.map((st) => st.user_id));
    const who = starter?.name ?? 'Someone';
    set([`🚨 Crisis session — ${fam?.name ?? 'A family'}`, `${who} started a 24-hour crisis session and is waiting for you.`], [`🚨 Sesión de crisis — ${fam?.name ?? 'Una familia'}`, `${who} inició una sesión de crisis de 24 horas y te está esperando.`]);
  } else if (event === 'handoff_request' || event === 'handoff_accepted') {
    const { data: h } = await admin.from('care_handoffs').select('*').eq('id', id).maybeSingle();
    if (!h) return json({ error: 'not found' }, 404);
    familyId = h.family_id;
    const { data: fam } = await admin.from('families').select('name').eq('id', familyId).single();
    senderUserId = null;
    if (event === 'handoff_request') {
      recipients = approversOf((await membersOf(familyId!)).filter(isCurrent));
      if (h.kind === 'invite')
        set([`${h.to_org_name} invited you to keep working together`, `Accept to stay connected after your SOS session. Open FamilyBridge to respond.`],
            [`${h.to_org_name} te invitó a seguir trabajando juntos`, `Acepta para seguir conectados después de tu sesión SOS. Abre FamilyBridge para responder.`]);
      else
        set([`${h.from_org_name} recommends ${h.to_org_name}`, `Review the handoff and choose what to share. Open FamilyBridge to approve.`],
            [`${h.from_org_name} recomienda ${h.to_org_name}`, `Revisa la transferencia y elige qué compartir. Abre FamilyBridge para aprobar.`]);
    } else {
      const staffTo = await staffOf(h.to_org);
      // An invitation's from_org is the inviting practice itself: only the receiving copy goes to it.
      const staffFrom = h.from_org && h.from_org !== h.to_org ? await staffOf(h.from_org) : [];
      recipients = asRecipients(staffTo);
      if (staffFrom.length) {
        const f = { en: fam?.name ?? 'A family', es: fam?.name ?? 'Una familia' };
        extra.push({
          recipients: asRecipients(staffFrom),
          copy: { en: { title: `${f.en} moved to ${h.to_org_name}`, message: `${f.en} accepted your referral to ${h.to_org_name}.` }, es: { title: `${f.es} pasó a ${h.to_org_name}`, message: `${f.es} aceptó tu derivación a ${h.to_org_name}.` } },
        });
      }
      emailTo = await emailsOf(staffTo.map((st) => st.user_id));
      if (h.kind === 'invite')
        set([`New client: ${fam?.name ?? 'A family'}`, `${fam?.name ?? 'A family'} accepted your invitation and is now an ongoing family in your caseload.`],
            [`Nuevo cliente: ${fam?.name ?? 'Una familia'}`, `${fam?.name ?? 'Una familia'} aceptó tu invitación y ya es una familia de tu cartera.`]);
      else {
        // History is only shared when the referral included it and the referring practice still exists (accept_handoff
        // grants it only then): a referral without history, or from a deleted practice, doesn't claim any.
        const history = !!(h.include_history && h.from_org);
        set([`New family: ${fam?.name ?? 'A family'}`, `${fam?.name ?? 'A family'} accepted the handoff from ${h.from_org_name} to ${h.to_org_name}.${history ? ' Their history is in their family file.' : ''}`],
            [`Nueva familia: ${fam?.name ?? 'Una familia'}`, `${fam?.name ?? 'Una familia'} aceptó la transferencia de ${h.from_org_name} a ${h.to_org_name}.${history ? ' Su historial está en su expediente.' : ''}`]);
      }
      // Nothing waits for a reply and nothing is urgent: a neutral note (the 911/988 one is for crisis sessions).
      if (emailTo.length) {
        queueEmail(emailTo, { en: 'Open FamilyBridge to see their family file.', es: 'Abre FamilyBridge para ver su expediente.' });
        emailTo = [];
      }
    }
  } else if (event === 'pro_chat') {
    const row = await load('chat_messages');
    if (!row || !row.sender_staff_id) return json({ error: 'not found' }, 404);
    familyId = row.family_id;
    const { data: st } = await admin.from('org_staff').select('name, user_id, organizations(name, brand_name)').eq('id', row.sender_staff_id).single();
    const org = Array.isArray(st?.organizations) ? st?.organizations[0] : st?.organizations;
    senderUserId = st?.user_id ?? null;
    recipients = (await membersOf(familyId!)).filter(isCurrent);
    const who = `${st?.name ?? 'Your professional'} (${org?.brand_name ?? org?.name ?? ''})`;
    set([`${who} · Family chat`, row.text], [`${who} · Chat familiar`, row.text]);
  } else if (event === 'directory_request') {
    // A family asked a listed professional for help: that person and the practice's owner (who may answer too).
    const row = await load('directory_requests');
    if (!row || row.status !== 'sent') return json({ error: 'not found' }, 404);
    const { data: team, error: teamErr } = await admin.from('org_staff').select('id, user_id, name, role').eq('org_id', row.org_id).eq('status', 'active');
    if (teamErr) throw teamErr;
    const to = ((team ?? []) as { id: string; user_id: string | null; name: string; role: string }[]).filter((st) => st.id === row.staff_id || st.role === 'owner');
    recipients = asRecipients(to);
    senderUserId = null;
    const who = `${row.asker_name || 'A family'}${row.family_name ? ` (${row.family_name})` : ''}`;
    set(['New request from a family', `${who} is looking for help in ${row.state}. Open FamilyBridge to answer.`],
        ['Nueva solicitud de una familia', `${who} busca ayuda en ${row.state}. Abre FamilyBridge para responder.`]);
    queueEmail(await emailsOf(to.map((st) => st.user_id)), {
      en: 'Requests are under Messages in FamilyBridge. Please answer within a day or two, even to say no.',
      es: 'Las solicitudes están en Mensajes, en FamilyBridge. Responde en uno o dos días, aunque sea para decir que no.',
    }, `directory-request-${id}`);
  } else if (event === 'directory_answer') {
    // The professional answered: the family member who asked.
    const row = await load('directory_requests');
    if (!row || (row.status !== 'accepted' && row.status !== 'declined')) return json({ error: 'not found' }, 404);
    familyId = row.family_id;
    recipients = (await membersOf(familyId!)).filter((m) => isCurrent(m) && m.id === row.member_id);
    const { data: st } = await admin.from('org_staff').select('name, user_id').eq('id', row.staff_id).maybeSingle();
    senderUserId = st?.user_id ?? null;
    const name = st?.name ?? 'The professional';
    if (row.status === 'accepted') {
      set([`${name} can help`, 'Open FamilyBridge to connect with their practice.'], [`${name} puede ayudarte`, 'Abre FamilyBridge para conectarte con su consulta.']);
    } else {
      set([`${name} can't take this on`, 'Open FamilyBridge to see their note and look for someone else.'], [`${name} no puede tomarlo`, 'Abre FamilyBridge para ver su nota y buscar a otra persona.']);
    }
  } else if (event === 'report_authorization') {
    // A practice asks the person in recovery to authorize a progress report: only them. Who it's for stays in the app.
    const row = await load('report_authorizations');
    if (!row || row.status !== 'requested') return json({ error: 'not found' }, 404);
    familyId = row.family_id;
    recipients = (await membersOf(familyId!)).filter((m) => isCurrent(m) && m.id === row.member_id);
    const { data: org } = await admin.from('organizations').select('name, brand_name').eq('id', row.org_id).single();
    const practice = org?.brand_name?.trim() || org?.name || 'Your care team';
    senderUserId = null;
    set([`${practice} asks for your OK`, 'They would like to share a progress report. Open FamilyBridge to read what and with whom, then decide.'],
        [`${practice} te pide tu autorización`, 'Quieren compartir un informe de progreso. Abre FamilyBridge para ver qué y con quién, y decide.']);
  } else if (event === 'listing_changed') {
    // An approved listing changed (no new approval needed): the app's admins hear, by email, to look it over.
    const row = await load('pro_listings');
    if (!row) return json({ error: 'not found' }, 404);
    const { data: admins, error: adminsErr } = await admin.from('app_admins').select('email');
    if (adminsErr) throw adminsErr;
    const { data: st } = await admin.from('org_staff').select('name').eq('id', row.staff_id).maybeSingle();
    senderUserId = null;
    recipients = [];
    set(['A directory listing changed', `${st?.name ?? 'A professional'} updated their listing (${(row.roles ?? []).join(', ')}${row.licensed_states?.length ? `; licensed in ${row.licensed_states.join(', ')}` : ''}). It stays live.`],
        ['Un perfil del directorio cambió', `${st?.name ?? 'Un profesional'} actualizó su perfil. Sigue visible.`]);
    queueEmail(((admins ?? []) as { email: string }[]).filter((a) => !!a.email).map((a) => ({ email: a.email, lang: 'en' as Lang })), {
      en: 'See it in FamilyBridge: Admin, Directory. You can turn it down there if something is wrong.',
      es: 'Míralo en FamilyBridge: Admin, Directorio. Puedes rechazarlo ahí si algo no está bien.',
    }, `listing-changed-${id}-${row.updated_at}`);
  } else if (event === 'practice_full') {
    // The practice reached its plan's family limit: its owners hear that referrals are paused until a slot opens or it
    // upgrades.
    const { data: owners, error: ownersErr } = await admin.from('org_staff').select('id, user_id, name').eq('org_id', id).eq('role', 'owner').eq('status', 'active');
    if (ownersErr) throw ownersErr;
    const to = (owners ?? []) as { id: string; user_id: string | null; name: string }[];
    recipients = asRecipients(to);
    senderUserId = null;
    set(['Your practice is full', 'You are at your plan\'s family limit, so new directory referrals are paused. Upgrade your plan to accept more families, or referrals start again when a spot opens.'],
        ['Tu consulta está completa', 'Llegaste al límite de familias de tu plan, así que las nuevas referencias del directorio están en pausa. Mejora tu plan para aceptar más familias, o las referencias vuelven cuando se libere un lugar.']);
    queueEmail(await emailsOf(to.map((st) => st.user_id)), {
      en: 'Plans are under Practice, Plan and billing, in FamilyBridge.',
      es: 'Los planes están en Consulta, Plan y facturación, en FamilyBridge.',
    }, `practice-full-${id}-${new Date().toISOString().slice(0, 10)}`);
  } else if (event === 'listing_pending') {
    // A listing waits for FamilyBridge's review: the app's admins, by email (they check the license with the state board).
    const row = await load('pro_listings');
    if (!row || row.status !== 'pending') return json({ error: 'not found' }, 404);
    const { data: admins, error: adminsErr } = await admin.from('app_admins').select('email');
    if (adminsErr) throw adminsErr;
    const { data: st } = await admin.from('org_staff').select('name').eq('id', row.staff_id).maybeSingle();
    senderUserId = null;
    recipients = [];
    set(['A directory listing is waiting for review', `${st?.name ?? 'A professional'} (${(row.roles ?? []).join(', ')}${row.licensed_states?.length ? `; licensed in ${row.licensed_states.join(', ')}` : ''}).`], ['Un perfil del directorio espera revisión', `${st?.name ?? 'Un profesional'} (${(row.roles ?? []).join(', ')}).`]);
    queueEmail(((admins ?? []) as { email: string }[]).filter((a) => !!a.email).map((a) => ({ email: a.email, lang: 'en' as Lang })), {
      en: 'Review it in FamilyBridge: Admin, Directory. Check any license with the state board before approving.',
      es: 'Revísalo en FamilyBridge: Admin, Directorio. Verifica cualquier licencia con la junta estatal antes de aprobar.',
    }, `listing-pending-${id}-${row.updated_at}`);
  } else if (event === 'care_completed') {
    const { data: link } = await admin.from('family_links').select('family_id, org_id, end_note, ended_by').eq('id', id).maybeSingle();
    if (!link || link.ended_by !== 'practice') return json({ error: 'not found' }, 404);
    familyId = link.family_id;
    const { data: org } = await admin.from('organizations').select('name, brand_name').eq('id', link.org_id).single();
    const name = org?.brand_name ?? org?.name ?? 'Your care team';
    recipients = (await membersOf(familyId!)).filter(isCurrent);
    senderUserId = null;
    set([`${name} completed their part of your care 🎉`, link.end_note || 'Your history stays with your family in FamilyBridge.'],
        [`${name} completó su parte de tu cuidado 🎉`, link.end_note || 'Tu historial sigue con tu familia en FamilyBridge.']);
  } else if (event === 'care_message' || event === 'care_task') {
    const row = await load(event === 'care_message' ? 'care_messages' : 'care_tasks');
    if (!row) return json({ error: 'not found' }, 404);
    familyId = row.family_id;
    const { data: org } = await admin.from('organizations').select('name, brand_name').eq('id', row.org_id).single();
    const { data: fam } = await admin.from('families').select('name').eq('id', familyId).single();
    const staff = await staffOf(row.org_id);
    const everyone = await membersOf(familyId!);
    const family = everyone.filter(isCurrent);
    // The name it set for families, as every screen shows it.
    const practice = org?.brand_name?.trim() || org?.name || 'Your care team';
    if (event === 'care_message' && row.sender_member_id) {
      const sender = everyone.find((m) => m.id === row.sender_member_id);
      senderUserId = sender?.user_id ?? null;
      const who = sender?.name ?? 'Family';
      recipients = asRecipients(staff);
      if (row.urgent) {
        set([`🚨 URGENT — ${fam?.name ?? who}`, `${who}: ${row.text}`], [`🚨 URGENTE — ${fam?.name ?? who}`, `${who}: ${row.text}`]);
        // Every urgent message tries the email of its 10-minute run, keyed by the run's first message: Resend sends at
        // most one email per key, so the run's email goes out once, by whichever message first gets it through (a
        // failed send of the first one doesn't hold back the next).
        emailKey = `urgent-email-${await urgentEmailRun(admin, row)}`;
        emailTo = await emailsOf(staff.map((st) => st.user_id));
      } else {
        set([`${who} (${practice})`, row.text], [`${who} (${practice})`, row.text]);
      }
    } else {
      const author = staff.find((st) => st.id === (row.sender_staff_id ?? row.created_by_staff_id));
      senderUserId = author?.user_id ?? null;
      if (event === 'care_message') {
        // Only those who can read it: the row says if it's kept from someone in recovery (who it answers still gets it).
        recipients = family.filter((m) => m.role !== 'recovery' || !row.hidden_from_recovery || m.id === row.answers_member);
        set([`${practice} · ${author?.name ?? ''}`, row.text], [`${practice} · ${author?.name ?? ''}`, row.text]);
      } else {
        const assignee = row.assigned_member_id ? family.find((m) => m.id === row.assigned_member_id) : null;
        if (assignee && !assignee.user_id && !assignee.left_at) {
          // A member with no account of their own (who hasn't left) gets nothing on a phone: the task goes to those who
          // can act for them, as can_act_for allows (the family's current members with an account), naming them.
          recipients = family.filter((m) => m.id !== assignee.id && m.user_id && !m.left_at);
          set([`New task from ${practice}`, `For ${assignee.name}: ${row.title}`], [`Nueva tarea de ${practice}`, `Para ${assignee.name}: ${row.title}`]);
        } else {
          recipients = row.assigned_member_id ? family.filter((m) => m.id === row.assigned_member_id) : family;
          set([`New task from ${practice}`, row.title], [`Nueva tarea de ${practice}`, row.title]);
        }
      }
    }
    if (emailTo.length) {
      // Only an urgent family message is emailed, at most once every 10 minutes per family and practice.
      queueEmail(emailTo, {
        en: 'Open FamilyBridge to reply. More urgent messages may follow in the app (this email is sent at most once every 10 minutes).',
        es: 'Abre FamilyBridge para responder. Puede que lleguen más mensajes urgentes en la app (este correo se envía como máximo una vez cada 10 minutos).',
      }, emailKey);
      emailTo = [];
    }
  } else if (event === 'member_pending') {
    const me = caller.find((c) => c.id === id && c.status === 'pending');
    if (!me) return json({ error: 'not found' }, 404);
    familyId = me.family_id;
    // Once a day per account and family: the name in it is the asker's own words, so calling again must not put it on
    // the parents' phones again. Not per member row: cancelling and asking again makes a new row whenever the asker
    // likes, and would be a new push each time. Asking again another day (UTC) is told again.
    onceKey = pendingOnceKey(me.family_id, me.user_id ?? me.id, new Date());
    recipients = approversOf((await membersOf(familyId)).filter(isCurrent));
    // Only as much of the name as a name needs (the database keeps names to 80 characters; rows from before may be longer).
    const asker = cut(String(me.name ?? '').replace(/\s+/g, ' ').trim(), PUSH_NAME_MAX) || 'Someone';
    set(['Someone wants to join', `${asker} asked to join your family. Open FamilyBridge to approve.`], ['Alguien quiere unirse', `${asker} pidió unirse a tu familia. Abre FamilyBridge para aprobar.`]);
  } else if (event === 'ask' || event === 'pact_updated' || event === 'trust_earned') {
    // Together: one voice (asks), the loved one asking for help, pact changes and trust earned back.
    const row = await load(event === 'ask' ? 'asks' : event === 'pact_updated' ? 'family_pacts' : 'trust_steps');
    if (!row) return json({ error: 'not found' }, 404);
    familyId = row.family_id;
    const me = activeIn(familyId!);
    if (!me) return json({ error: 'forbidden' }, 403);
    const current = (await membersOf(familyId!)).filter((m) => m.status === 'active' && !m.left_at);
    const everyone = current.filter((m) => m.user_id);
    const helpers = everyone.filter((m) => m.role !== 'recovery' && m.id !== row.member_id);
    // The loved one may have no account of their own: they're found among every current member.
    const loved = current.find((m) => m.role === 'recovery');
    // An ask once per answer, a pact once per version, trust earned once.
    onceKey = event === 'ask' ? `${row.id}:${row.kind ?? ''}:${row.response ?? ''}` : event === 'pact_updated' ? `${row.id}:${row.version ?? ''}` : row.id;
    if (event === 'ask') {
      if (row.kind === 'help') {
        if (row.member_id !== me.id) return json({ error: 'forbidden' }, 403);
        recipients = helpers;
        set([`${me.name} asked for help`, 'The window may be open. Open FamilyBridge — your plan is ready.'], [`${me.name} pidió ayuda`, 'Puede que la ventana esté abierta. Abre FamilyBridge: su plan está listo.']);
      } else {
        if (row.member_id !== me.id) return json({ error: 'forbidden' }, 403);
        recipients = helpers;
        if (row.response === 'struggling') {
          set([`${me.name} could use support`, `${me.name} is finding it hard to hold the line. A quick call or text can help.`], [`${me.name} necesita apoyo`, `A ${me.name} le está costando mantener el acuerdo. Una llamada o un mensaje pueden ayudar.`]);
        } else {
          const how: Record<string, [string, string]> = { holding: ['held the line', 'mantuvo el acuerdo'], family: ['is bringing it to the family', 'lo traerá a la familia'], yes: ['said yes', 'dijo que sí'] };
          const [hEn, hEs] = how[row.response] ?? how.holding;
          set([`${loved?.name ?? 'Your loved one'} asked ${me.name} for something`, `${me.name} ${hEn}.`], [`${loved?.name ?? 'Tu ser querido'} le pidió algo a ${me.name}`, `${me.name} ${hEs}.`]);
        }
      }
    } else if (event === 'pact_updated') {
      recipients = everyone.filter((m) => m.id !== me.id);
      set(['Your family pact changed', `Version ${row.version}. Open FamilyBridge to read it and sign.`], ['Su pacto familiar cambió', `Versión ${row.version}. Abre FamilyBridge para leerlo y firmarlo.`]);
    } else {
      if (row.status !== 'earned') return json({ sent: 0 });
      recipients = everyone.filter((m) => m.id !== me.id);
      set([`${loved?.name ?? 'Your loved one'} earned something back 🎉`, row.title], [`${loved?.name ?? 'Tu ser querido'} recuperó algo 🎉`, row.title]);
    }
  } else if (event === 'moment' || event === 'warning_sign') {
    // Family safety: a helper handling a hard moment right now, or warning signs adding up (the early-warning radar).
    const row = await load(event === 'moment' ? 'family_moments' : 'warning_observations');
    if (!row) return json({ error: 'not found' }, 404);
    familyId = row.family_id;
    const me = activeIn(familyId!);
    if (!me || row.member_id !== me.id) return json({ error: 'forbidden' }, 403);
    const helpers = (await membersOf(familyId!)).filter((m) => isCurrent(m) && m.user_id && m.role !== 'recovery');
    if (event === 'moment') {
      if (!row.told_family) return json({ sent: 0 });
      onceKey = row.id;
      recipients = helpers;
      set([`${me.name} needs the family right now`, 'Open FamilyBridge to see what’s happening and back them up.'], [`${me.name} necesita a la familia ahora mismo`, 'Abre FamilyBridge para ver qué está pasando y darle tu apoyo.']);
    } else {
      // Only when signs reach a huddle (HUDDLE_SIGNS distinct signs in 7 days), and at most once every 3 days.
      const { data: recent, error: recentError } = await admin.from('warning_observations').select('sign').eq('family_id', familyId).gte('created_at', new Date(Date.now() - 7 * 864e5).toISOString());
      if (recentError) throw recentError; // not "too few signs": answered 503, so the app can try again
      const distinct = new Set(((recent ?? []) as { sign: string }[]).map((r) => r.sign.trim().toLowerCase())).size;
      if (distinct < HUDDLE_SIGNS) return json({ sent: 0 });
      // Claimed by a compare-and-set on the last alert's time, so that, if no push is accepted, it can be put back (and
      // only if nobody claimed it since): otherwise the family's huddle alert would be silenced for 3 days.
      const cutoff = Date.now() - 3 * 864e5;
      const { data: fam, error: famError } = await admin.from('families').select('radar_alert_at').eq('id', familyId!).maybeSingle();
      if (famError) throw famError;
      const prev: string | null = fam?.radar_alert_at ?? null;
      if (!fam || (prev && new Date(prev).getTime() >= cutoff)) return json({ sent: 0 });
      const stamp = new Date().toISOString();
      const claim = admin.from('families').update({ radar_alert_at: stamp }).eq('id', familyId!);
      const { data: claimed, error: claimError } = await (prev ? claim.eq('radar_alert_at', prev) : claim.is('radar_alert_at', null)).select('id');
      if (claimError) throw claimError;
      if (!claimed?.length) return json({ sent: 0 });
      unclaim = async () => {
        const { error } = await admin.from('families').update({ radar_alert_at: prev }).eq('id', familyId!).eq('radar_alert_at', stamp);
        if (error) console.error('notify: could not put back radar_alert_at', familyId, error.message);
      };
      recipients = helpers;
      set(['Time for a calm family huddle', `${distinct} warning signs were noticed this week. Talk it through together — your relapse plan is ready in FamilyBridge.`], ['Es momento de hablar en familia', `Se notaron ${distinct} señales de alerta esta semana. Háblenlo con calma entre ustedes: su plan ante una recaída está listo en FamilyBridge.`]);
    }
  } else if (event === 'location_request' || event === 'location_answer') {
    // Location: one person asked where another is. Only those two ever hear about it, and where someone is never goes
    // on a lock screen.
    const row = await load('location_requests');
    if (!row) return json({ error: 'not found' }, 404);
    familyId = row.family_id;
    const me = activeIn(familyId!);
    if (!me) return json({ error: 'forbidden' }, 403);
    const current = (await membersOf(familyId!)).filter(isCurrent);
    // Each ask and each answer is announced once: the claim is a compare-and-set on its own column, put back if no
    // push was accepted, so calling again (or a second phone) sends nothing more.
    const claim = async (column: 'notified_at' | 'answer_notified_at') => {
      const stamp = new Date().toISOString();
      const { data: claimed, error: claimError } = await admin.from('location_requests').update({ [column]: stamp }).eq('id', id).is(column, null).select('id');
      if (claimError) throw claimError;
      if (!claimed?.length) return false;
      unclaim = async () => {
        const { error } = await admin.from('location_requests').update({ [column]: null }).eq('id', id).eq(column, stamp);
        if (error) console.error('notify: could not put back', column, id, error.message);
      };
      return true;
    };
    if (event === 'location_request') {
      if (row.requester_id !== me.id) return json({ error: 'forbidden' }, 403);
      // Answered, lapsed or taken back since: nothing to ask any more.
      if (row.status !== 'pending' || !row.expires_at || new Date(row.expires_at).getTime() <= Date.now()) return json({ sent: 0 });
      if (!(await claim('notified_at'))) return json({ sent: 0 });
      recipients = current.filter((m) => m.id === row.target_id);
      set([`${me.name} is asking where you are`, 'Open FamilyBridge to share where you are once, or to say not now.'], [`${me.name} pregunta dónde estás`, 'Abre FamilyBridge para compartir dónde estás una vez, o para decir que ahora no.']);
    } else {
      if (row.target_id !== me.id) return json({ error: 'forbidden' }, 403);
      if (row.status === 'pending') return json({ sent: 0 });
      if (!(await claim('answer_notified_at'))) return json({ sent: 0 });
      recipients = current.filter((m) => m.id === row.requester_id);
      if (row.status === 'shared') set([`${me.name} shared where they are`, 'Open FamilyBridge to see it.'], [`${me.name} compartió dónde está`, 'Abre FamilyBridge para verlo.']);
      else set([`${me.name} answered your request`, `${me.name} chose not to share their location right now.`], [`${me.name} respondió a tu solicitud`, `${me.name} prefirió no compartir su ubicación por ahora.`]);
    }
  } else if (event === 'came_home') {
    // The loved one is home after treatment, detox, jail or a hospital stay: tolerance is lower, so overdose risk is higher.
    familyId = id;
    const me = activeIn(familyId);
    if (!me || me.role === 'recovery') return json({ error: 'forbidden' }, 403);
    const { data: fam } = await admin.from('families').select('came_home').eq('id', familyId).maybeSingle();
    const home = fam?.came_home as { from?: string; day?: string } | null;
    if (!home?.day || Math.abs(Date.now() - new Date(`${home.day}T12:00:00Z`).getTime()) > 4 * 864e5) return json({ sent: 0 });
    // Once per homecoming (the day home and where from).
    onceKey = `${familyId}:${home.day}:${home.from ?? ''}`;
    const current = (await membersOf(familyId)).filter((m) => m.status === 'active' && !m.left_at);
    const everyone = current.filter((m) => m.user_id);
    // The loved one may have no account of their own: they're found among every current member.
    const loved = current.find((m) => m.role === 'recovery');
    recipients = everyone.filter((m) => m.role !== 'recovery');
    set(
      [`${loved?.name ?? 'Your loved one'} is home`, 'Open FamilyBridge for what to have ready this week.'],
      [`${loved?.name ?? 'Tu ser querido'} está en casa`, 'Abre FamilyBridge para ver qué tener listo esta semana.'],
    );
  } else {
    const table = { finance_request: 'finance_requests', finance_vote: 'finance_requests', finance_receipt: 'finance_requests', finance_receipt_decision: 'finance_requests', pause: 'chat_messages', appointment_missed: 'appointments', win: 'wins', boundary_proposed: 'boundaries' }[event];
    if (!table) return json({ error: 'unknown event' }, 400);
    const row = await load(table);
    if (!row) return json({ error: 'not found' }, 404);
    familyId = row.family_id;
    const me = activeIn(familyId!);
    if (!me) return json({ error: 'forbidden' }, 403);
    const others = (await membersOf(familyId!)).filter((m) => m.status === 'active');
    // Pushed: those still in the family. Named: anyone the row is about, a member who has since left included.
    const active = others.filter((m) => !m.left_at);
    const all = active.filter((m) => m.id !== me.id);
    const name = (mid: string) => others.find((m) => m.id === mid)?.name ?? me.name;

    // Once per row; a vote once per outcome. (finance_receipt has its own claim, claim_receipt_push; a decision on a
    // receipt replaces this key with its own below: once per decision.)
    if (event !== 'finance_receipt') onceKey = event === 'finance_vote' ? `${row.id}:${row.status}` : row.id;
    if (event === 'finance_request') {
      recipients = approversOf(active).filter((m) => m.id !== me.id && m.id !== row.requester_id);
      set(['Money request', `${name(row.requester_id)} made a money request. Open FamilyBridge to vote.`], ['Solicitud de dinero', `${name(row.requester_id)} hizo una solicitud de dinero. Abre FamilyBridge para votar.`]);
    } else if (event === 'finance_vote') {
      if (row.status === 'pending') return json({ sent: 0 });
      recipients = all.filter((m) => m.id === row.requester_id);
      // No amount or purpose on a lock screen, as with the request itself.
      if (row.status === 'approved') set(['Request approved', 'Your money request was approved.'], ['Solicitud aprobada', 'Tu solicitud de dinero fue aprobada.']);
      else set(['Request declined', 'Your money request was declined.'], ['Solicitud rechazada', 'Tu solicitud de dinero fue rechazada.']);
    } else if (event === 'finance_receipt') {
      // A receipt was sent (by the app, right after), or its AI check says a parent should look (by money-proof, as the
      // sender). To the parents and partners who didn't ask; no amount, purpose or picture on a lock screen.
      if (row.status !== 'approved' || !row.receipt_path || row.receipt_accepted_at || row.receipt_waived_at) return json({ sent: 0 });
      recipients = approversOf(active).filter((m) => m.id !== me.id && m.id !== row.requester_id);
      const verdict = row.receipt_check?.path === row.receipt_path ? row.receipt_check?.verdict : null;
      const flagged = Array.isArray(row.receipt_checks) && row.receipt_checks.some((c: { verdict?: string }) => c?.verdict === 'needs_review');
      const who = name(row.requester_id);
      const review = verdict === 'needs_review' || verdict === 'not_checked' || (verdict === 'looks_ok' && (row.receipt_source !== 'camera' || flagged));
      // Once per receipt file (and once more when it needs a parent), however many times this is asked.
      const { data: first, error: claimErr } = await admin.rpc('claim_receipt_push', { p_request: row.id, p_path: row.receipt_path, p_review: review });
      if (claimErr) throw claimErr;
      if (first !== true) return json({ sent: 0 });
      if (verdict === 'needs_review') set(['Receipt needs a look', `${who}'s receipt needs your look. Open FamilyBridge.`], ['Recibo por revisar', `El recibo de ${who} necesita que lo revises. Abre FamilyBridge.`]);
      else if (verdict === 'not_checked' || (verdict === 'looks_ok' && (row.receipt_source !== 'camera' || flagged))) set(['Receipt to accept', `${who}'s receipt is waiting for a parent to accept it.`], ['Recibo por aceptar', `El recibo de ${who} espera que uno de los padres lo acepte.`]);
      else set(['Receipt sent', `${who} sent a receipt. Open FamilyBridge to see it.`], ['Recibo enviado', `${who} envió un recibo. Abre FamilyBridge para verlo.`]);
    } else if (event === 'finance_receipt_decision') {
      // A parent or partner decided on a receipt (money_receipt_action): accepted it, asked for a new photo, or unlocked
      // new requests. Announced by the one who decided, read from the row (so it can't be made up), to the person whose
      // request it is and nobody else: until now they only found out by opening Money, and after "ask for a new photo"
      // they stayed locked without knowing. No amount, purpose or picture on a lock screen.
      if (row.status !== 'approved') return json({ sent: 0 });
      const decision =
        row.receipt_accepted_at && row.receipt_accepted_by === me.id ? { kind: 'accepted', at: row.receipt_accepted_at }
        : row.receipt_waived_at && row.receipt_waived_by === me.id ? { kind: 'unlocked', at: row.receipt_waived_at }
        : row.receipt_retake_at && row.receipt_retake_by === me.id && !row.receipt_accepted_at && !row.receipt_waived_at ? { kind: 'retake', at: row.receipt_retake_at }
        : null;
      // Not this caller's decision (or none stands now: a new photo already answered the ask).
      if (!decision) return json({ sent: 0 });
      // Once per decision (its own time): asking again sends nothing more; a later decision on the same request does.
      onceKey = `${row.id}:${decision.kind}:${decision.at}`;
      // Whose it is: the person who asked, or, when they have no account, whoever logged it for them (the one the
      // receipt holds). Never the one who decided, and nobody when the person has left the family.
      // Someone who left and joined again is still that person, on a new row: the receipt's lock follows them
      // (money_person_rows: the account their old row had, kept in money_former_accounts when remove_member cleared
      // it), so the word about it does too. Their row as it is now, or none (they haven't come back, or are still
      // waiting to be approved).
      const rowNow = async (mid: string | null | undefined): Promise<Member | undefined> => {
        if (!mid) return undefined;
        const own = active.find((m) => m.id === mid);
        if (own) return own;
        const { data: former, error: formerError } = await admin.from('money_former_accounts').select('user_id').eq('member_id', mid).maybeSingle();
        if (formerError) throw formerError; // not "they never came back": answered as a 5xx, so the app can try again
        const account = others.find((m) => m.id === mid)?.user_id ?? (former as { user_id?: string | null } | null)?.user_id;
        return account ? active.find((m) => m.user_id === account) : undefined;
      };
      const asker = await rowNow(row.requester_id);
      const holder = !asker ? undefined : asker.user_id ? asker : await rowNow(row.logged_by);
      recipients = holder && holder.id !== me.id ? [holder] : [];
      if (decision.kind === 'accepted') set(['Receipt accepted', 'Your receipt was accepted. Open FamilyBridge to see it.'], ['Recibo aceptado', 'Tu recibo fue aceptado. Abre FamilyBridge para verlo.']);
      else if (decision.kind === 'unlocked') set(['You can ask again', 'New money requests are open to you again.'], ['Ya puedes pedir de nuevo', 'Ya puedes volver a hacer solicitudes de dinero.']);
      else set(['New photo needed', 'Your receipt needs a new photo. Open FamilyBridge to send it.'], ['Hace falta otra foto', 'Tu recibo necesita otra foto. Abre FamilyBridge para enviarla.']);
    } else if (event === 'pause') {
      if (row.kind !== 'pause') return json({ sent: 0 });
      // A pause the server recorded a poster for is announced only by that poster, with their name as it is now and
      // only the topic and window from its text (anything else in it never reaches a phone, as it never shows in the
      // app). One posted before posters were recorded keeps its stored text.
      if (row.posted_by && row.posted_by !== me.id) return json({ error: 'forbidden' }, 403);
      recipients = all;
      if (row.posted_by) set(['Pause requested', pauseText('en', me.name, String(row.text ?? ''))], ['Se pidió una pausa', pauseText('es', me.name, String(row.text ?? ''))]);
      else set(['Pause requested', row.text], ['Se pidió una pausa', row.text]);
    } else if (event === 'appointment_missed') {
      if (row.status !== 'missed') return json({ sent: 0 });
      // A coaching line for the helpers: not sent to the person who missed it, as the other helper pushes leave out
      // the person they're about, and not to the person in recovery when it's someone else's.
      recipients = all.filter((m) => m.id !== row.member_id && m.role !== 'recovery');
      set(['Missed appointment', `${name(row.member_id)} missed an appointment. A good moment for a calm check-in.`], ['Cita perdida', `${name(row.member_id)} faltó a una cita. Buen momento para hablar con calma.`]);
    } else if (event === 'win') {
      recipients = all;
      set([`${name(row.member_id)} shared a win 🎉`, row.text], [`${name(row.member_id)} compartió un logro 🎉`, row.text]);
    } else if (event === 'boundary_proposed') {
      recipients = all;
      set(['New boundary proposed', 'Your family proposed a boundary. Open FamilyBridge to answer.'], ['Nuevo límite propuesto', 'Tu familia propuso un límite. Abre FamilyBridge para responder.']);
    }
  }

  if (onceKey) {
    const key = onceKey;
    const { data: first, error: claimErr } = await admin.rpc('claim_push', { p_event: event, p_key: key });
    if (claimErr && missingFunction(claimErr)) {
      // This function went out before the database has claim_push (migration 20261128000100): the push is sent without
      // the claim, as before there were claims, rather than every family push failing until the migration is applied.
      console.error('notify: claim_push is missing (apply migration 20261128000100); sending without the once-only claim', event);
    } else {
      if (claimErr) throw claimErr; // not "already sent": answered as a 5xx, so the app can try again
      if (first !== true) return json({ sent: 0 });
      unclaim = async () => {
        const { error } = await admin.rpc('release_push_claim', { p_event: event, p_key: key });
        if (error) console.error('notify: could not put back the push claim', event, key, error.message);
      };
    }
  }

  if (emailTo.length) {
    // Only crisis_started gets here (care_message and handoff_accepted queue their own).
    queueEmail(emailTo, {
      en: 'Open FamilyBridge to reply. If anyone is in danger, the family has been shown 911 and 988.',
      es: 'Abre FamilyBridge para responder. Si alguien está en peligro, a la familia se le han mostrado el 911 y el 988.',
    });
  }

  const none: PushResult = { sent: 0, failed: 0, dead: [] };
  const sendPush = async (): Promise<PushResult> => {
    const seen = new Set<string>(senderUserId ? [senderUserId] : []);
    const msgs: { to: string; title: string; body: string; sound: string; data: Record<string, unknown> }[] = [];
    for (const g of [{ recipients, copy }, ...extra]) {
      const userIds = [...new Set(g.recipients.map((m) => m.user_id).filter((x): x is string => !!x && !seen.has(x)))];
      userIds.forEach((x) => seen.add(x));
      if (!userIds.length) continue;
      const { data: tokens, error: tokensError } = await admin.from('push_tokens').select('token, private_previews, locale').in('user_id', userIds);
      if (tokensError) throw tokensError; // not "nobody has the app"
      const rows = (tokens ?? []) as { token: string; private_previews?: boolean; locale: 'en' | 'es' }[];
      // Title and body are cut (a long family, member or org name could otherwise push the message past Expo's
      // 4096-byte limit and it would be lost).
      for (const r of rows) {
        const c = g.copy[r.locale === 'es' ? 'es' : 'en'];
        msgs.push({ to: r.token, ...(r.private_previews ? { privateLocale: r.locale === 'es' ? 'es' : 'en' } : {}), title: cut(c.title, 100), body: cut(c.message, 180), sound: 'default', data: { event, id } });
      }
    }
    if (!msgs.length) return none;
    // In chunks Expo accepts; tokens Expo says are dead are dropped.
    return sendExpoPush(admin, msgs);
  };

  // The push goes out first and on its own; emails go alongside it and can't stop it (or each other).
  // One email per address (Resend takes at most 50 recipients, and staff don't see each other's addresses).
  const [push, ...mailed] = await Promise.allSettled([sendPush(), ...emails.map((e) => (e.key ? sendEach(e.to, e.subject, e.html, e.text, { idempotencyKey: e.key }) : sendEach(e.to, e.subject, e.html, e.text)))]);
  // A crisis page counts once someone's push or email was accepted; until then crisis-close pages again.
  if (event === 'crisis_started' && ((push.status === 'fulfilled' && push.value.sent > 0) || mailed.some((m) => m.status === 'fulfilled' && m.value.sent > 0))) {
    const { error } = await admin.from('crisis_sessions').update({ paged_at: new Date().toISOString() }).eq('link_id', id).is('paged_at', null);
    if (error) console.error('notify: could not record the crisis page', error.message);
  }
  if (unclaim && (push.status === 'rejected' || !push.value.sent)) await unclaim();
  if (push.status === 'rejected') {
    console.error('notify push failed', push.reason);
    return json({ error: 'push failed' }, 502);
  }
  const { sent, failed } = push.value;
  // Only what Expo accepted counts as sent; nothing accepted when some had to go is a failure.
  if (failed && !sent) return json({ error: 'push failed', sent, failed }, 502);
  return json({ sent, failed });
}

/**
 * The id of the message that starts this urgent family message's run: the first urgent family message to the practice,
 * then the next one at least URGENT_EMAIL_GAP_MS after the last run's start. Worked out from the urgent family messages
 * of the day before it (their own times), so nothing extra is stored and every call agrees. The upper bound is the
 * row's own `at` as the database gave it (microseconds; a Date would drop them and leave the row itself out). A failed
 * read, or not finding the message, makes it a run of its own: an urgent email is never held back by this check. Past
 * URGENT_RUN_READ messages that day, the message's own 10-minute slot is its run.
 */
// deno-lint-ignore no-explicit-any
async function urgentEmailRun(admin: any, row: Record<string, any>): Promise<string> {
  try {
    // Someone new asking for help in a session always gets through.
    if (row.text === 'Asked for help here. / Pidió ayuda aquí.') return row.id;
    const at = row.at ? new Date(row.at).getTime() : NaN;
    if (!Number.isFinite(at) || typeof row.at !== 'string') return row.id;
    const { data, error } = await admin.from('care_messages').select('id, at, sender_member_id').eq('family_id', row.family_id).eq('org_id', row.org_id).eq('urgent', true)
      .gte('at', new Date(at - 864e5).toISOString()).lte('at', row.at).order('at', { ascending: true }).order('id', { ascending: true }).limit(URGENT_RUN_READ);
    if (error || !data) return row.id;
    let last = -Infinity;
    let start = row.id as string;
    for (const m of data as { id: string; at: string; sender_member_id: string | null }[]) {
      if (!m.sender_member_id) continue;
      const t = new Date(m.at).getTime();
      if (t - last >= URGENT_EMAIL_GAP_MS) {
        last = t;
        start = m.id;
      }
      if (m.id === row.id) return start;
    }
    // Past URGENT_RUN_READ urgent messages that day the message itself is beyond the read: a 10-minute slot of its own
    // time stands in for its run, so a flood still emails at most once per slot rather than once per message.
    if (data.length >= URGENT_RUN_READ) return `${row.family_id}-${row.org_id}-${Math.floor(at / URGENT_EMAIL_GAP_MS)}`;
    return row.id;
  } catch (e) {
    console.error('notify: urgent email check', e);
    return row.id;
  }
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
