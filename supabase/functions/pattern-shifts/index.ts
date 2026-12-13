// Pattern-shift alerts: once a day (pg_cron), reads each due family's last six weeks, works out what has shifted
// (the same rules the app shows: _shared/shifts.ts, plain arithmetic, no AI) and tells the family's helpers when a
// concern is more than minor. A family hears about the same shifts at most once a week. The push says only that
// something changed; what changed stays in the app.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { sendPush } from '../_shared/push.ts';
import { alertKeys, BASE_DAYS, computeShifts, keysToRemember, RECENT_DAYS, shiftRecoveryIds, shouldAlert, type ShiftInput } from '../_shared/shifts.ts';

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
const DAYS = RECENT_DAYS + BASE_DAYS + 1;
const day = (d: Date) => d.toISOString().slice(0, 10);
/** Families read per run (the schedule runs it three times each morning). */
const PER_RUN = 60;
/** The platform ends a request at 150 s: stop taking families well before that. */
const BUDGET_MS = 110_000;
/** Rows a request answers at most (max_rows), and the most of one kind the check reads for a family. */
const PAGE = 1000;
const MAX_ROWS = 30_000;

Deno.serve(async (req) => {
  const secret = Deno.env.get('INTERNAL_HOOK_SECRET');
  if (!secret || req.headers.get('x-internal-secret') !== secret) return json({ error: 'unauthorized' }, 401);
  // Off until the build that shows "What changed lately" is the one families have: an older build has no screen for
  // this push to lead to. Set PATTERN_SHIFT_ALERTS=on to start. Nothing is read or claimed while it is off.
  if (Deno.env.get('PATTERN_SHIFT_ALERTS') !== 'on') return json({ skipped: 'off' });
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const started = Date.now();
  const { data: due, error } = await admin.rpc('families_due_shift_check', { p_limit: PER_RUN });
  if (error) {
    console.error('pattern-shifts: could not pick families', error.message);
    return json({ error: 'could not pick families' }, 500);
  }
  let checked = 0;
  let told = 0;
  for (const { family_id } of (due ?? []) as { family_id: string }[]) {
    if (Date.now() - started > BUDGET_MS) break;
    try {
      if (await checkFamily(admin, family_id, new Date())) told++;
      checked++;
    } catch (e) {
      // One family's failed read doesn't stop the rest; it is read again tomorrow.
      console.error('pattern-shifts', family_id, e instanceof Error ? e.message : e);
    }
  }
  return json({ picked: (due ?? []).length, checked, told });
});

type FamilyRows = { members: Row[]; meetings: Row[]; checkIns: Row[]; appointments: Row[]; meds: Row[]; doses: Row[]; boundaries: Row[]; money: Row[]; chat: Row[]; older?: ShiftInput['older'] };

/**
 * The calendar day a moment falls on, `hours` from UTC. The app counts an appointment, a message or a money request
 * by the phone's own day; an evening one in the US is already tomorrow in UTC.
 */
const dayAt = (at: unknown, hours: number): string => {
  const ms = new Date(String(at)).getTime();
  return Number.isFinite(ms) ? day(new Date(ms + hours * 36e5)) : String(at).slice(0, 10);
};

/**
 * The clocks a family's phones may be on, as hours from UTC: Hawaii to central Europe. A family is told only about
 * what shows on every one of them (each with its own "today"), so the push never leads to a screen with nothing on
 * it, whatever hour the check runs.
 */
export const PHONE_OFFSETS = [0, -10, -9, -8, -7, -6, -5, -4, -3, 1, 2];

/** The concerns to tell a family about: those the rules find whichever of those clocks the days are counted on. */
export function sharedAlertKeys(now: Date, rows: FamilyRows): string[] {
  const each = PHONE_OFFSETS.map((hours) => alertKeys(computeShifts(inputFrom(now, rows, hours)).shifts));
  return each[0].filter((key) => each.every((keys) => keys.includes(key)));
}

/** What the shift rules read, from the family's rows. Dated moments are counted on the day `hours` from UTC. */
export function inputFrom(now: Date, rows: FamilyRows, hours = 0): ShiftInput & { helperUserIds: string[] } {
  const current = rows.members.filter((m) => m.status === 'active' && !m.left_at);
  const helpers = current.filter((m) => m.role !== 'recovery' && m.role !== 'professional');
  return {
    today: dayAt(now.toISOString(), hours),
    older: rows.older,
    // The same people the app counts: in the family now, plus their own rows from before a remove-and-rejoin. Never
    // someone who was removed and has not come back, and never someone still waiting to be approved.
    recoveryIds: shiftRecoveryIds(rows.members.map((m) => ({ id: m.id as string, role: m.role as string, name: m.name as string | null, left: !!m.left_at, pending: m.status !== 'active' }))),
    helperIds: helpers.map((m) => m.id as string),
    helperUserIds: [...new Set(helpers.map((m) => m.user_id as string | null).filter((x): x is string => !!x))],
    meetings: rows.meetings.map((m) => ({ memberId: m.member_id, day: String(m.date) })),
    checkIns: rows.checkIns.map((c) => ({ memberId: c.member_id, day: String(c.day), mood: Number(c.mood), stress: Number(c.stress), craving: c.craving === null || c.craving === undefined ? null : Number(c.craving) })),
    appointments: rows.appointments.map((a) => ({ memberId: a.member_id, day: dayAt(a.at, hours), status: a.status })),
    meds: rows.meds.map((m) => ({ id: m.id, memberId: m.member_id, times: Array.isArray(m.times) ? m.times.length : 0, startDay: m.created_at ? dayAt(m.created_at, hours) : null })),
    doses: rows.doses.map((d) => ({ medId: d.med_id, day: String(d.day) })),
    boundaryLogs: rows.boundaries.flatMap((b) => (Array.isArray(b.log) ? b.log : []))
      .filter((l: Row) => l && typeof l.day === 'string' && typeof l.held === 'boolean').map((l: Row) => ({ day: l.day, held: l.held })),
    money: rows.money.map((r) => ({ memberId: r.requester_id, day: dayAt(r.created_at, hours) })),
    activity: [
      ...rows.chat.filter((m) => m.member_id && (m.kind ?? 'message') === 'message').map((m) => ({ memberId: m.member_id, day: dayAt(m.at, hours) })),
      ...rows.checkIns.map((c) => ({ memberId: c.member_id, day: String(c.day) })),
      ...rows.meetings.map((m) => ({ memberId: m.member_id, day: String(m.date) })),
    ],
  };
}

/** True when the family's helpers were told. */
async function checkFamily(admin: SupabaseClient, familyId: string, now: Date): Promise<boolean> {
  const since = day(new Date(now.getTime() - DAYS * 864e5));
  const sinceTs = `${since}T00:00:00Z`;
  // Every matching row, a page at a time in a fixed order. The API answers at most 1,000 rows a request and says
  // nothing when it stops there: a busy family's newest messages would be the ones left out, and it would then look
  // as if the family had gone quiet. A failed page fails the family's read; it is never "nothing happened".
  // deno-lint-ignore no-explicit-any
  const all = async (query: () => any, order: string[]): Promise<Row[]> => {
    const out: Row[] = [];
    for (let from = 0; from < MAX_ROWS; from += PAGE) {
      let q = query();
      for (const column of order) q = q.order(column, { ascending: true });
      const { data, error } = await q.range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      const page = (data ?? []) as Row[];
      out.push(...page);
      if (page.length < PAGE) return out;
    }
    // More than the check will read: no alert is better than one worked out from part of the family's records.
    throw new Error('too many rows to read');
  };
  const [members, meetings, checkIns, appointments, meds, boundaries, money, chat] = await Promise.all([
    all(() => admin.from('family_members').select('id, user_id, name, role, status, left_at').eq('family_id', familyId), ['id']),
    all(() => admin.from('meeting_logs').select('member_id, date').eq('family_id', familyId).gte('date', since), ['date', 'id']),
    all(() => admin.from('check_ins').select('member_id, day, mood, stress, craving').eq('family_id', familyId).gte('day', since), ['day', 'id']),
    all(() => admin.from('appointments').select('member_id, at, status').eq('family_id', familyId).gte('at', sinceTs), ['at', 'id']),
    // Only medications the family can see: a private one never moves an alert.
    all(() => admin.from('medications').select('id, member_id, times, created_at').eq('family_id', familyId).eq('share_with_family', true), ['id']),
    all(() => admin.from('boundaries').select('log').eq('family_id', familyId), ['id']),
    all(() => admin.from('finance_requests').select('requester_id, created_at').eq('family_id', familyId).gte('created_at', sinceTs), ['created_at', 'id']),
    all(() => admin.from('chat_messages').select('member_id, at, kind').eq('family_id', familyId).gte('at', sinceTs), ['at', 'id']),
  ]);
  const medIds = meds.map((m) => m.id as string);
  const doses = medIds.length ? await all(() => admin.from('dose_logs').select('med_id, day').in('med_id', medIds).gte('day', since), ['day', 'med_id', 'time']) : [];
  // Each medication's first dose ever logged, when that was before the six weeks read: the rules count doses as due
  // only from that day, and the app, which holds every dose, knows it. Without it a medication whose logging lapsed
  // and resumed would read as "all taken" here and "half taken" in the app.
  const firstDoses = await Promise.all(medIds.map(async (id) => {
    const { data, error } = await admin.from('dose_logs').select('med_id, day').eq('med_id', id).lt('day', since).order('day', { ascending: true }).limit(1);
    if (error) throw new Error(error.message);
    return (data ?? []) as Row[];
  }));
  doses.push(...firstDoses.flat());
  const people = inputFrom(now, { members, meetings: [], checkIns: [], appointments: [], meds: [], doses: [], boundaries: [], money: [], chat: [] });
  if (!people.recoveryIds.length || !people.helperUserIds.length) return false;
  // Only six weeks of rows are read. Whether each kind of record goes back further is asked on its own (one row is
  // enough to know), for the same people the rules count: the app, which holds everything, reaches the same answer.
  // deno-lint-ignore no-explicit-any
  const any = async (query: any): Promise<boolean> => {
    const { data, error } = await query.limit(1);
    if (error) throw new Error(error.message);
    return (data ?? []).length > 0;
  };
  const theirs = people.recoveryIds;
  const helperIds = people.helperIds;
  const [oldMeetings, oldCheckIns, oldAppointments, oldMoney, oldChat, oldHelperCheckIns, oldHelperMeetings] = await Promise.all([
    any(admin.from('meeting_logs').select('id').eq('family_id', familyId).in('member_id', theirs).lt('date', since)),
    any(admin.from('check_ins').select('id').eq('family_id', familyId).in('member_id', theirs).lt('day', since)),
    any(admin.from('appointments').select('id').eq('family_id', familyId).in('member_id', theirs).lt('at', sinceTs)),
    any(admin.from('finance_requests').select('id').eq('family_id', familyId).lt('created_at', sinceTs)),
    helperIds.length ? any(admin.from('chat_messages').select('id').eq('family_id', familyId).eq('kind', 'message').in('member_id', helperIds).lt('at', sinceTs)) : Promise.resolve(false),
    helperIds.length ? any(admin.from('check_ins').select('id').eq('family_id', familyId).in('member_id', helperIds).lt('day', since)) : Promise.resolve(false),
    helperIds.length ? any(admin.from('meeting_logs').select('id').eq('family_id', familyId).in('member_id', helperIds).lt('date', since)) : Promise.resolve(false),
  ]);
  const older = { meetings: oldMeetings, checkIns: oldCheckIns, appointments: oldAppointments, money: oldMoney, activity: oldChat || oldHelperCheckIns || oldHelperMeetings };
  const rows = { members, meetings, checkIns, appointments, meds, doses, boundaries, money, chat, older };
  const input = inputFrom(now, rows);
  const keys = sharedAlertKeys(now, rows);
  if (!keys.length) return false;

  const { data: last, error: lastError } = await admin.from('family_shift_alerts').select('alerted_at, alerted_keys').eq('family_id', familyId).maybeSingle();
  if (lastError) throw new Error(lastError.message);
  const prevAt: string | null = last?.alerted_at ?? null;
  const prevKeys: string[] = last?.alerted_keys ?? [];
  if (!shouldAlert(keys, { alertedAt: prevAt ? new Date(prevAt).getTime() : null, keys: prevKeys }, now.getTime())) return false;

  // Claimed before sending (compare-and-set on the last alert's time), so two runs can't both tell the family; put
  // back if no push was accepted, so the family isn't silenced for a week by a push that never went.
  const stamp = now.toISOString();
  const remembered = keysToRemember(keys, { alertedAt: prevAt ? new Date(prevAt).getTime() : null, keys: prevKeys }, now.getTime());
  const claim = admin.from('family_shift_alerts').update({ alerted_at: stamp, alerted_keys: remembered }).eq('family_id', familyId);
  const { data: claimed, error: claimError } = await (prevAt ? claim.eq('alerted_at', prevAt) : claim.is('alerted_at', null)).select('family_id');
  if (claimError) throw new Error(claimError.message);
  if (!claimed?.length) return false;

  let sent = 0;
  const { data: tokens, error: tokensError } = await admin.from('push_tokens').select('token, private_previews, locale').in('user_id', input.helperUserIds);
  if (tokensError) console.error('pattern-shifts: could not read push tokens', familyId, tokensError.message);
  else if (tokens?.length) {
    // Nothing about what changed on a lock screen: that stays in the app.
    const copy = {
      en: { title: 'Something has shifted lately', body: 'The last two weeks look different from the weeks before. Open FamilyBridge to see what changed and how to bring it up.' },
      es: { title: 'Algo ha cambiado últimamente', body: 'Las últimas dos semanas se ven distintas a las anteriores. Abre FamilyBridge para ver qué cambió y cómo hablarlo.' },
    };
    const result = await sendPush(admin, (tokens as { token: string; private_previews?: boolean; locale: string | null }[]).map((t) => {
      const c = copy[t.locale === 'es' ? 'es' : 'en'];
      return { to: t.token, ...(t.private_previews ? { privateLocale: t.locale === 'es' ? 'es' : 'en' } : {}), title: c.title, body: c.body, sound: 'default', data: { event: 'pattern_shift', id: familyId } };
    }));
    sent = result.sent;
  }
  if (!sent) {
    const { error: undo } = await admin.from('family_shift_alerts').update({ alerted_at: prevAt, alerted_keys: prevKeys }).eq('family_id', familyId).eq('alerted_at', stamp);
    if (undo) console.error('pattern-shifts: could not put back the claim', familyId, undo.message);
    return false;
  }
  return true;
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}
