// Sends push notifications for family events. The client says WHAT happened (event + row id);
// the message and recipients are built here from the real row, so it can't be used to spam text.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { esc, sendEmail } from '../_shared/email.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const APPROVER_ROLES = ['parent', 'spouse', 'grandparent'];

type Event = 'member_pending' | 'finance_request' | 'finance_vote' | 'pause' | 'appointment_missed' | 'win' | 'boundary_proposed' | 'care_message' | 'care_task' | 'crisis_started' | 'handoff_request' | 'handoff_accepted' | 'care_completed' | 'pro_chat' | 'ask' | 'pact_updated' | 'trust_earned';
interface Member { id: string; user_id: string | null; name: string; role: string; status: string }

Deno.serve(async (req) => {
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
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad json' }, 400);
  }
  const { event, id } = body;
  if (!event || !id) return json({ error: 'event and id required' }, 400);

  // Everything is scoped to a family the caller actually belongs to.
  // Messages, tasks and crisis sessions are announced by the database (so they fire even if the sender's
  // phone drops). App requests for these (older builds) are acknowledged but not sent twice.
  const workspace = event === 'care_message' || event === 'care_task' || event === 'crisis_started' || event === 'handoff_request' || event === 'handoff_accepted' || event === 'care_completed' || event === 'pro_chat';
  if (workspace && !internal) return json({ sent: 0, note: 'sent by server' });
  if (!workspace && internal) return json({ error: 'unsupported' }, 400);
  const { data: callerRows } = userId ? await admin.from('family_members').select('id, family_id, name, role, status, user_id').eq('user_id', userId) : { data: [] };
  const caller = (callerRows ?? []) as (Member & { family_id: string })[];

  const load = async (table: string) => {
    const { data } = await admin.from(table).select('*').eq('id', id).maybeSingle();
    return data as Record<string, any> | null;
  };
  const membersOf = async (fid: string) => {
    const { data } = await admin.from('family_members').select('id, user_id, name, role, status').eq('family_id', fid);
    return (data ?? []) as Member[];
  };
  const activeIn = (fid: string) => caller.find((c) => c.family_id === fid && c.status === 'active');

  let familyId: string | undefined;
  let recipients: Member[] = [];
  const copy: Record<'en' | 'es', { title: string; message: string }> = { en: { title: 'FamilyBridge', message: '' }, es: { title: 'FamilyBridge', message: '' } };
  const set = (en: [string, string], es: [string, string]) => {
    copy.en = { title: en[0], message: en[1] };
    copy.es = { title: es[0], message: es[1] };
  };

  let senderUserId: string | null = userId;
  let emailTo: string[] = [];
  const staffOf = async (orgId: string) => {
    const { data } = await admin.from('org_staff').select('id, user_id, name').eq('org_id', orgId).eq('status', 'active');
    return (data ?? []) as { id: string; user_id: string | null; name: string }[];
  };
  const emailsOf = async (userIds: (string | null)[]) => {
    const out: string[] = [];
    for (const uid of userIds) {
      if (!uid) continue;
      const { data } = await admin.auth.admin.getUserById(uid);
      if (data?.user?.email) out.push(data.user.email);
    }
    return out;
  };
  const asRecipients = (staff: { id: string; user_id: string | null; name: string }[]) =>
    staff.map((st) => ({ id: st.id, user_id: st.user_id, name: st.name, role: 'professional', status: 'active' }));

  if (event === 'crisis_started') {
    // A family started a 24-hour crisis session: push + email everyone staffing the crisis line.
    const { data: link } = await admin.from('family_links').select('family_id, org_id, kind, connected_by').eq('id', id).maybeSingle();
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
      const all = (await membersOf(familyId!)).filter((m) => m.status === 'active');
      const approvers = all.filter((m) => APPROVER_ROLES.includes(m.role));
      recipients = approvers.length ? approvers : all.filter((m) => m.role !== 'recovery');
      if (h.kind === 'invite')
        set([`${h.to_org_name} invited you to keep working together`, `Accept to stay connected after your SOS session. Open FamilyBridge to respond.`],
            [`${h.to_org_name} te invitó a seguir trabajando juntos`, `Acepta para seguir conectados después de tu sesión SOS. Abre FamilyBridge para responder.`]);
      else
        set([`${h.from_org_name} recommends ${h.to_org_name}`, `Review the handoff and choose what to share. Open FamilyBridge to approve.`],
            [`${h.from_org_name} recomienda ${h.to_org_name}`, `Revisa la transferencia y elige qué compartir. Abre FamilyBridge para aprobar.`]);
    } else {
      const staffTo = await staffOf(h.to_org);
      const staffFrom = h.from_org ? await staffOf(h.from_org) : [];
      recipients = asRecipients([...staffTo, ...staffFrom]);
      emailTo = await emailsOf(staffTo.map((st) => st.user_id));
      if (h.kind === 'invite')
        set([`New client: ${fam?.name ?? 'A family'}`, `${fam?.name ?? 'A family'} accepted your invitation and is now an ongoing family in your caseload.`],
            [`Nuevo cliente: ${fam?.name ?? 'Una familia'}`, `${fam?.name ?? 'Una familia'} aceptó tu invitación y ya es una familia de tu cartera.`]);
      else set([`New family: ${fam?.name ?? 'A family'}`, `${fam?.name ?? 'A family'} accepted the handoff from ${h.from_org_name} to ${h.to_org_name}. Their history is in their family file.`],
          [`Nueva familia: ${fam?.name ?? 'Una familia'}`, `${fam?.name ?? 'Una familia'} aceptó la transferencia de ${h.from_org_name} a ${h.to_org_name}. Su historial está en su expediente.`]);
    }
  } else if (event === 'pro_chat') {
    const row = await load('chat_messages');
    if (!row || !row.sender_staff_id) return json({ error: 'not found' }, 404);
    familyId = row.family_id;
    const { data: st } = await admin.from('org_staff').select('name, user_id, organizations(name, brand_name)').eq('id', row.sender_staff_id).single();
    const org = Array.isArray(st?.organizations) ? st?.organizations[0] : st?.organizations;
    senderUserId = st?.user_id ?? null;
    recipients = (await membersOf(familyId!)).filter((m) => m.status === 'active');
    const who = `${st?.name ?? 'Your professional'} (${org?.brand_name ?? org?.name ?? ''})`;
    set([`${who} · Family chat`, row.text], [`${who} · Chat familiar`, row.text]);
  } else if (event === 'care_completed') {
    const { data: link } = await admin.from('family_links').select('family_id, org_id, end_note, ended_by').eq('id', id).maybeSingle();
    if (!link || link.ended_by !== 'practice') return json({ error: 'not found' }, 404);
    familyId = link.family_id;
    const { data: org } = await admin.from('organizations').select('name, brand_name').eq('id', link.org_id).single();
    const name = org?.brand_name ?? org?.name ?? 'Your care team';
    recipients = (await membersOf(familyId!)).filter((m) => m.status === 'active');
    senderUserId = null;
    set([`${name} completed their part of your care 🎉`, link.end_note || 'Your history stays with your family in FamilyBridge.'],
        [`${name} completó su parte de tu cuidado 🎉`, link.end_note || 'Tu historial sigue con tu familia en FamilyBridge.']);
  } else if (event === 'care_message' || event === 'care_task') {
    const row = await load(event === 'care_message' ? 'care_messages' : 'care_tasks');
    if (!row) return json({ error: 'not found' }, 404);
    familyId = row.family_id;
    const { data: org } = await admin.from('organizations').select('name').eq('id', row.org_id).single();
    const { data: fam } = await admin.from('families').select('name').eq('id', familyId).single();
    const staff = await staffOf(row.org_id);
    const family = (await membersOf(familyId!)).filter((m) => m.status === 'active');
    const practice = org?.name ?? 'Your care team';
    if (event === 'care_message' && row.sender_member_id) {
      const sender = family.find((m) => m.id === row.sender_member_id);
      senderUserId = sender?.user_id ?? null;
      const who = sender?.name ?? 'Family';
      recipients = asRecipients(staff);
      if (row.urgent) {
        set([`🚨 URGENT — ${fam?.name ?? who}`, `${who}: ${row.text}`], [`🚨 URGENTE — ${fam?.name ?? who}`, `${who}: ${row.text}`]);
        emailTo = await emailsOf(staff.map((st) => st.user_id));
      } else {
        set([`${who} (${practice})`, row.text], [`${who} (${practice})`, row.text]);
      }
    } else {
      const author = staff.find((st) => st.id === (row.sender_staff_id ?? row.created_by_staff_id));
      senderUserId = author?.user_id ?? null;
      if (event === 'care_message') {
        recipients = family;
        set([`${practice} · ${author?.name ?? ''}`, row.text], [`${practice} · ${author?.name ?? ''}`, row.text]);
      } else {
        recipients = row.assigned_member_id ? family.filter((m) => m.id === row.assigned_member_id) : family;
        set([`New task from ${practice}`, row.title], [`Nueva tarea de ${practice}`, row.title]);
      }
    }
    if (emailTo.length) {
      const subject = copy.en.title;
      const appNote = 'Open FamilyBridge to reply.';
      await sendEmail(emailTo, subject, `<p><strong>${esc(copy.en.title)}</strong></p><p>${esc(copy.en.message)}</p><p style="color:#667384">${appNote}</p>`, `${copy.en.title}\n\n${copy.en.message}\n\n${appNote}`);
      emailTo = [];
    }
  } else if (event === 'member_pending') {
    const me = caller.find((c) => c.id === id && c.status === 'pending');
    if (!me) return json({ error: 'not found' }, 404);
    familyId = me.family_id;
    const all = (await membersOf(familyId)).filter((m) => m.status === 'active');
    const approvers = all.filter((m) => APPROVER_ROLES.includes(m.role));
    recipients = approvers.length ? approvers : all;
    set(['Someone wants to join', `${me.name} asked to join your family. Open FamilyBridge to approve.`], ['Alguien quiere unirse', `${me.name} pidió unirse a tu familia. Abre FamilyBridge para aprobar.`]);
  } else if (event === 'ask' || event === 'pact_updated' || event === 'trust_earned') {
    // Together: one voice (asks), the loved one asking for help, pact changes and trust earned back.
    const row = await load(event === 'ask' ? 'asks' : event === 'pact_updated' ? 'family_pacts' : 'trust_steps');
    if (!row) return json({ error: 'not found' }, 404);
    familyId = row.family_id;
    const me = activeIn(familyId!);
    if (!me) return json({ error: 'forbidden' }, 403);
    const everyone = (await membersOf(familyId!)).filter((m) => m.status === 'active' && m.user_id);
    const helpers = everyone.filter((m) => m.role !== 'recovery' && m.id !== row.member_id);
    const loved = everyone.find((m) => m.role === 'recovery');
    if (event === 'ask') {
      const kinds: Record<string, [string, string]> = { money: ['money', 'dinero'], housing: ['a place to stay', 'un lugar donde quedarse'], ride: ['a ride', 'que lo lleven'], bills: ['a bill to be paid', 'que le paguen una cuenta'], legal: ['legal help', 'ayuda legal'], other: ['something', 'algo'] };
      if (row.kind === 'help') {
        if (row.member_id !== me.id) return json({ error: 'forbidden' }, 403);
        recipients = helpers;
        set([`${me.name} asked for help`, 'The window may be open. Open FamilyBridge — your plan is ready.'], [`${me.name} pidió ayuda`, 'Puede que la ventana esté abierta. Abre FamilyBridge: su plan está listo.']);
      } else {
        if (row.member_id !== me.id) return json({ error: 'forbidden' }, 403);
        recipients = helpers;
        const [en, es] = kinds[row.kind] ?? kinds.other;
        if (row.response === 'struggling') {
          set([`${me.name} could use support`, `${me.name} is finding it hard to hold the line on ${en}. A quick call or text can help.`], [`${me.name} necesita apoyo`, `A ${me.name} le está costando mantener el acuerdo sobre ${es}. Una llamada o un mensaje pueden ayudar.`]);
        } else {
          const how: Record<string, [string, string]> = { holding: ['held the line', 'mantuvo el acuerdo'], family: ['is bringing it to the family', 'lo traerá a la familia'], yes: ['said yes', 'dijo que sí'] };
          const [hEn, hEs] = how[row.response] ?? how.holding;
          set([`${loved?.name ?? 'Your loved one'} asked ${me.name} for ${en}`, `${me.name} ${hEn}.`], [`${loved?.name ?? 'Tu ser querido'} le pidió ${es} a ${me.name}`, `${me.name} ${hEs}.`]);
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
  } else {
    const table = { finance_request: 'finance_requests', finance_vote: 'finance_requests', pause: 'chat_messages', appointment_missed: 'appointments', win: 'wins', boundary_proposed: 'boundaries' }[event];
    if (!table) return json({ error: 'unknown event' }, 400);
    const row = await load(table);
    if (!row) return json({ error: 'not found' }, 404);
    familyId = row.family_id;
    const me = activeIn(familyId!);
    if (!me) return json({ error: 'forbidden' }, 403);
    const all = (await membersOf(familyId!)).filter((m) => m.status === 'active' && m.id !== me.id);
    const name = (mid: string) => all.find((m) => m.id === mid)?.name ?? me.name;

    if (event === 'finance_request') {
      recipients = all.filter((m) => APPROVER_ROLES.includes(m.role) && m.id !== row.requester_id);
      const amt = `$${Number(row.amount).toFixed(0)}`;
      set(['Money request', `${name(row.requester_id)} requested ${amt} — ${row.purpose}. Your vote is needed.`], ['Solicitud de dinero', `${name(row.requester_id)} pidió ${amt} — ${row.purpose}. Se necesita tu voto.`]);
    } else if (event === 'finance_vote') {
      if (row.status === 'pending') return json({ sent: 0 });
      recipients = all.filter((m) => m.id === row.requester_id);
      const amt = `$${Number(row.amount).toFixed(0)}`;
      if (row.status === 'approved') set(['Request approved', `Your ${amt} request for ${row.purpose} was approved.`], ['Solicitud aprobada', `Tu solicitud de ${amt} para ${row.purpose} fue aprobada.`]);
      else set(['Request declined', `Your ${amt} request for ${row.purpose} was declined.`], ['Solicitud rechazada', `Tu solicitud de ${amt} para ${row.purpose} fue rechazada.`]);
    } else if (event === 'pause') {
      if (row.kind !== 'pause') return json({ sent: 0 });
      recipients = all;
      set(['Pause requested', row.text], ['Se pidió una pausa', row.text]);
    } else if (event === 'appointment_missed') {
      if (row.status !== 'missed') return json({ sent: 0 });
      recipients = all;
      set(['Missed appointment', `${name(row.member_id)} missed ${row.title}. A good moment for a calm check-in.`], ['Cita perdida', `${name(row.member_id)} faltó a ${row.title}. Buen momento para hablar con calma.`]);
    } else if (event === 'win') {
      recipients = all;
      set([`${name(row.member_id)} shared a win 🎉`, row.text], [`${name(row.member_id)} compartió un logro 🎉`, row.text]);
    } else if (event === 'boundary_proposed') {
      recipients = all;
      set(['New boundary proposed', `If ${row.if_text}, then ${row.then_text}. Do you agree?`], ['Nuevo límite propuesto', `Si ${row.if_text}, entonces ${row.then_text}. ¿Estás de acuerdo?`]);
    }
  }

  if (emailTo.length) {
    const appNote = 'Open FamilyBridge to reply. If anyone is in danger, the family has been shown 911 and 988.';
    await sendEmail(emailTo, copy.en.title, `<p><strong>${esc(copy.en.title)}</strong></p><p>${esc(copy.en.message)}</p><p style="color:#667384">${appNote}</p>`, `${copy.en.title}\n\n${copy.en.message}\n\n${appNote}`);
  }
  const userIds = recipients.map((m) => m.user_id).filter((x): x is string => !!x && x !== senderUserId);
  if (!userIds.length) return json({ sent: 0 });
  const { data: tokens } = await admin.from('push_tokens').select('token, locale').in('user_id', userIds);
  const rows = (tokens ?? []) as { token: string; locale: 'en' | 'es' }[];
  const list = rows.map((t) => t.token);
  if (!list.length) return json({ sent: 0 });

  const res = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(rows.map((r) => ({ to: r.token, title: copy[r.locale === 'es' ? 'es' : 'en'].title, body: copy[r.locale === 'es' ? 'es' : 'en'].message.slice(0, 180), sound: 'default', data: { event, id } }))),
  });
  // Drop tokens Expo says are dead.
  const out = await res.json().catch(() => ({}));
  const dead = (out?.data ?? []).map((r: any, i: number) => (r?.details?.error === 'DeviceNotRegistered' ? list[i] : null)).filter(Boolean);
  if (dead.length) await admin.from('push_tokens').delete().in('token', dead);
  return json({ sent: list.length - dead.length });
});

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
