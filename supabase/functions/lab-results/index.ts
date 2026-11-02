// Partner labs send kit status and final results here (one POST per update, or a batch).
// Auth: the lab's own key in the x-lab-key header (only its sha256 is stored in lab_partners).
// The result lands in the family's Drug Tests as a lab-verified result nobody in the family can edit.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { parseLabPayload } from '../_shared/labs.ts';
import { type PushMessage, sendPush } from '../_shared/push.ts';
import { readJson, tooLarge } from '../_shared/body.ts';
/** Up to 200 results a call, each with its analytes and notes: generous, but bounded (see docs/LAB_INTEGRATION.md). */
const MAX_BODY = 4 * 1024 * 1024;

// Kit statuses in order. A late or retried update never moves a kit back (e.g. a retried "received" after
// "resulted"); a resulted kit can still become rejected or the other way round.
const RANK: Record<string, number> = { registered: 0, collected: 1, received: 2, resulted: 3, rejected: 3 };

// A save the data itself can never pass (a bad date, number or value, a failed check): resending it won't help, so it
// says what's wrong. Anything else (a lost connection, a timeout, a lookup that failed) is worth sending again.
const PERMANENT_CODES = new Set(['23502', '23514']);
// When the lab reports a sample as rejected, its result never stood: the test it had saved leaves the family's Drug Tests
// (the kit keeps the rejected status). A later result for the kit is saved as a new one.
// A result sent with no collection or result time is dated today in US Pacific time (the app's families are in the
// US): a UTC date would put a result that arrives on a US evening on the next day.
const usToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

function saveFailure(e: { code?: string; message?: string } | null): string {
  if (e?.code && (e.code.startsWith('22') || PERMANENT_CODES.has(e.code))) return `invalid result data: ${e.message ?? e.code}`;
  return 'temporary error, please retry';
}

async function sha256(s: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const key = req.headers.get('x-lab-key') ?? '';
  if (key.length < 24) return json({ error: 'unauthorized' }, 401);
  const { data: lab, error: labError } = await admin.from('lab_partners').select('id, name, slug, active').eq('key_hash', await sha256(key)).maybeSingle();
  // A failed lookup is not a bad key: a 401 tells the lab to stop, and the result would be lost. 503 asks it to retry.
  if (labError) return json({ error: 'temporary error, please retry' }, 503);
  if (!lab || !lab.active) return json({ error: 'unauthorized' }, 401);

  const got = await readJson(req, MAX_BODY);
  if (!got.ok && got.tooLarge) return tooLarge();
  const payload = got.ok ? got.value : null;
  if (!payload) return json({ error: 'bad json' }, 400);
  let results;
  try {
    results = parseLabPayload(lab.slug, payload);
  } catch (e) {
    console.error('lab-results: payload not readable', lab.slug, e);
    return json({ error: 'payload not readable' }, 400); // a 5xx would have the lab resend it forever
  }
  const out: { kit_code: string; ok: boolean; error?: string }[] = [];
  // Up to MAX_PER_CALL entries are processed; each one past that comes back as an error to resend (never dropped
  // silently), so results[] stays in the order sent.
  const MAX_PER_CALL = 200;
  // "A result is ready" pushes, sent together once every result is saved (Expo takes 100 a request), so a stalled
  // Expo can't hold up the kits after the first one past the call's time limit.
  const toNotify: PushMessage[] = [];

  for (const r of results.slice(0, MAX_PER_CALL)) {
    if (r.invalid) { out.push({ kit_code: r.kitCode, ok: false, error: r.invalid }); continue; }
    if (!r.kitCode) { out.push({ kit_code: '', ok: false, error: 'missing kit_code' }); continue; }
    const { data: kit, error: kitError } = await admin.from('lab_kits').select('*').eq('lab_id', lab.id).eq('kit_code', r.kitCode).maybeSingle();
    if (kitError) { out.push({ kit_code: r.kitCode, ok: false, error: 'temporary error, please retry' }); continue; }
    if (!kit) { out.push({ kit_code: r.kitCode, ok: false, error: 'unknown kit (not registered in FamilyBridge)' }); continue; }
    // The tested person agreed to share results with the family they were in: once they have left it, no new result
    // is saved there and nobody is told (a permanent refusal: resending can't change it). A result already saved for
    // this kit before they left can still be corrected (a wrong positive mustn't stay), in place, telling no one.
    const { data: tested, error: testedError } = await admin.from('family_members').select('family_id, left_at').eq('id', kit.member_id).maybeSingle();
    if (testedError) { out.push({ kit_code: r.kitCode, ok: false, error: 'temporary error, please retry' }); continue; }
    const left = !tested || !!tested.left_at || tested.family_id !== kit.family_id;
    if (left && !kit.test_id) {
      // Saved but not yet linked to the kit (that link failed, or its reply was lost): a correction of it, as above.
      const { data: saved, error: savedError } = await admin.from('drug_tests').select('id, family_id, member_id').eq('lab_id', lab.id).eq('external_ref', r.kitCode).maybeSingle();
      if (savedError) { out.push({ kit_code: r.kitCode, ok: false, error: 'temporary error, please retry' }); continue; }
      if (!saved || saved.family_id !== kit.family_id || saved.member_id !== kit.member_id) { out.push({ kit_code: r.kitCode, ok: false, error: LEFT_FAMILY }); continue; }
    }

    // A kit reported as resulted with no result to save (no overall result, or one still pending or unclear) would be
    // shown as resulted with nothing in it: it is left as it was and this entry comes back for the lab to resend.
    if (r.status === 'resulted' && (!r.result || r.result === 'pending')) {
      out.push({ kit_code: r.kitCode, ok: false, error: 'no overall result: send the result (negative, positive or dilute) to save it' });
      continue;
    }
    let testId: string | null = kit.test_id;
    let notifyId: string | null = null;
    // Sent however the kit's save below goes: the test has already changed, and a resend wouldn't see a change.
    const changed = async (id: string) => toNotify.push(...(await familyNotices(admin, kit.family_id, kit.member_id, id, 'changed')));
    if (r.status === 'resulted' && r.result && r.result !== 'pending') {
      const row = {
        family_id: kit.family_id, member_id: kit.member_id, lab_id: lab.id, external_ref: r.kitCode,
        day: r.collectedOn ?? r.resultedOn ?? usToday(), kind: r.kind ?? 'saliva', source: 'lab',
        result: r.result, substances: r.substances ?? [], observed: r.observed ?? false, note: r.note ?? null, report_url: r.reportUrl ?? null,
      };
      // Corrections from the lab update the same result. Collection day, specimen, observed, substances (analytes),
      // the note and the report link change only when the lab sends them (the defaults above are for a new result,
      // not a reason to rewrite a saved one); a negative result has no substances.
      const correction = {
        result: row.result,
        ...(r.substances !== undefined || r.result === 'negative' ? { substances: r.substances ?? [] } : {}),
        ...(r.note !== undefined ? { note: r.note } : {}),
        // Only a readable collection day (see isoDay in labs.ts) changes the saved day.
        ...(r.collectedOn ? { day: r.collectedOn } : {}),
        ...(r.kind ? { kind: r.kind } : {}),
        ...(r.observed !== undefined ? { observed: r.observed } : {}),
        ...(r.reportUrl ? { report_url: r.reportUrl } : {}),
      };
      let first = !testId; // a result no kit links yet: the family is told once it is linked (below)
      // What it said before: a correction that changes the result is told (never what it says; that's for the app).
      let before: string | null = null;
      if (testId) {
        const { data: old, error: oldError } = await admin.from('drug_tests').select('result').eq('id', testId).maybeSingle();
        if (oldError) { out.push({ kit_code: r.kitCode, ok: false, error: 'temporary error, please retry' }); continue; }
        before = old?.result ?? null;
      }
      let { data: t, error } = testId
        ? await admin.from('drug_tests').update(correction).eq('id', testId).select('id').single()
        : await admin.from('drug_tests').insert(row).select('id').single();
      if (error?.code === '23505') {
        // The result was saved before but not linked to the kit (that save failed, or its reply was lost): link and
        // update that one, for this kit's own family and member only. The family hears about a result once, when it is
        // first linked to a kit, so it is still new here if no kit links it yet.
        const { data: had, error: findError } = await admin.from('drug_tests').select('id, family_id, member_id, result').eq('lab_id', lab.id).eq('external_ref', r.kitCode).maybeSingle();
        if (!findError && had && had.family_id === kit.family_id && had.member_id === kit.member_id) {
          const { data: linked, error: linkedError } = await admin.from('lab_kits').select('id').eq('test_id', had.id).limit(1);
          if (linkedError) { out.push({ kit_code: r.kitCode, ok: false, error: 'temporary error, please retry' }); continue; }
          before = had.result ?? null;
          ({ data: t, error } = await admin.from('drug_tests').update(correction).eq('id', had.id).select('id').single());
          first = !linked?.length;
        } else if (!findError && had) {
          out.push({ kit_code: r.kitCode, ok: false, error: 'a result with this kit code belongs to another kit' });
          continue;
        }
      }
      if (error || !t) { out.push({ kit_code: r.kitCode, ok: false, error: saveFailure(error) }); continue; }
      testId = t.id;
      if (first) notifyId = t.id;
      else if (before && before !== row.result) await changed(t.id);
    }
    // A rejected sample has no result: the test it had saved goes (the family is told below, once the kit says so).
    const rejecting = r.status === 'rejected' && kit.status !== 'rejected';
    if (r.status === 'rejected' && testId) {
      const { error: removeError } = await admin.from('drug_tests').delete().eq('id', testId);
      if (removeError) { out.push({ kit_code: r.kitCode, ok: false, error: 'temporary error, please retry' }); continue; }
      testId = null;
    }
    // Unsaved, the next update for this kit wouldn't find its result: the lab is told to send it again.
    const forward = (RANK[r.status] ?? 0) >= (RANK[kit.status] ?? 0);
    const { error: kitSaveError } = await admin.from('lab_kits')
      .update({ test_id: testId, ...(forward ? { status: r.status, status_at: new Date().toISOString() } : {}) }).eq('id', kit.id);
    if (kitSaveError) { out.push({ kit_code: r.kitCode, ok: false, error: 'temporary error, please retry' }); continue; }
    // Told only once the result is linked, so a resend after a failed link (or a lost reply) tells them exactly once.
    // Nobody is told of a correction for a person who has left.
    if (notifyId && !left) toNotify.push(...(await familyNotices(admin, kit.family_id, kit.member_id, notifyId)));
    if (rejecting && !left) toNotify.push(...(await familyNotices(admin, kit.family_id, kit.member_id, kit.id, 'rejected')));
    out.push({ kit_code: r.kitCode, ok: true });
  }
  if (toNotify.length) {
    // The results are saved either way: a push that didn't go out is only logged.
    const sent = await sendPush(admin, toNotify).catch((e) => (console.error('lab result push', e), null));
    if (sent?.failed) console.error('lab result push: not sent to', sent.failed, 'of', toNotify.length);
  }
  for (const r of results.slice(MAX_PER_CALL)) out.push({ kit_code: typeof r.kitCode === 'string' ? r.kitCode : '', ok: false, error: 'too many results in one call, please resend' });
  return json({ lab: lab.name, processed: out.length, results: out }, out.every((o) => o.ok) ? 200 : 207);
});

/** The per-entry refusal for a kit whose tested person has left the family it was registered in. */
const LEFT_FAMILY = 'tested person is no longer in this family';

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

const NOTICES = {
  ready: {
    en: { title: 'Lab result ready', body: (who: string) => `${who}'s test result is in Drug Tests.` },
    es: { title: 'Resultado de laboratorio listo', body: (who: string) => `El resultado de la prueba de ${who} está en Pruebas de drogas.` },
  },
  changed: {
    en: { title: 'Lab result corrected', body: (who: string) => `The lab corrected ${who}'s test result. See Drug Tests.` },
    es: { title: 'Resultado de laboratorio corregido', body: (who: string) => `El laboratorio corrigió el resultado de la prueba de ${who}. Míralo en Pruebas de drogas.` },
  },
  rejected: {
    en: { title: 'Lab sample rejected', body: (who: string) => `The lab couldn't test ${who}'s sample, so there is no result from it.` },
    es: { title: 'Muestra de laboratorio rechazada', body: (who: string) => `El laboratorio no pudo analizar la muestra de ${who}, así que no hay resultado.` },
  },
};

// "A lab result is ready", corrected or rejected — the result itself is only shown in the app. The messages for one
// result, to send later.
async function familyNotices(admin: SupabaseClient, familyId: string, memberId: string, id: string, what: keyof typeof NOTICES = 'ready'): Promise<PushMessage[]> {
  // Those still in the family (a member who left keeps a row with left_at).
  const { data: members } = await admin.from('family_members').select('id, user_id, name, role').eq('family_id', familyId).eq('status', 'active').is('left_at', null);
  // Cut, so a long name can't push the message past Expo's 4096-byte limit.
  const who = cut((members ?? []).find((m: { id: string }) => m.id === memberId)?.name ?? '', 60);
  const userIds = (members ?? []).map((m: { user_id: string | null }) => m.user_id).filter(Boolean);
  if (!userIds.length) return [];
  const { data: tokens } = await admin.from('push_tokens').select('token, locale').in('user_id', userIds);
  if (!tokens?.length) return [];
  return tokens.map((t: { token: string; locale: string }) => {
    const copy = NOTICES[what][t.locale === 'es' ? 'es' : 'en'];
    return { to: t.token, title: copy.title, body: copy.body(who), sound: 'default', data: { event: 'lab_result', id } };
  });
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}
