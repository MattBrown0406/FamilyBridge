// FamilyBridge admin portal API. Account management only — never returns families' private content
// (chat, money, meds, check-ins). Every request re-checks that the caller is an app admin, and every
// change is written to admin_audit.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { deleteAccount, handOnOwnership, ownDocumentPaths, ownReceiptPaths, removeDocumentPaths, removeFolder, removeReceiptPaths } from '../_shared/deleteAccount.ts';
import { cancelSquareSubscription, closeOpenCheckouts, OWNER_REMOVED_NOTE, paidOpenCheckout, settlePaidCheckouts, unfinishedCheckout } from '../_shared/square.ts';
import { readJson, SMALL_BODY, tooLarge } from '../_shared/body.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const ROLES = ['recovery', 'parent', 'spouse', 'sibling', 'child', 'grandparent', 'professional'];
const CONFIG_KEYS = ['crisis_requires_plus'];
/** The most rows a family or practice list returns; with withMeta, `capped` says there were more (refine the search). */
const LIST_CAP = 200;

/** Why a value can't be stored for an app_config key the app reads, or null when it can (other keys aren't checked). */
export function configValueError(key: string, value: unknown): string | null {
  if (key === 'crisis_requires_plus') return typeof value === 'boolean' ? null : 'crisis_requires_plus must be true or false.';
  if (key === 'free_ai_limits') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return 'free_ai_limits must be an object.';
    for (const k of ['coach', 'outreach', 'insights']) {
      const n = (value as Row)[k];
      if (n !== undefined && !(Number.isInteger(n) && n >= 0 && n <= 999999)) return `free_ai_limits.${k} must be a whole number from 0 to 999999.`;
    }
  }
  return null;
}

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
/** A read the Overview needs didn't come back (answered as the other failed reads are: 400 with the message). */
class ReadFailed extends Error {}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const auth = req.headers.get('Authorization') ?? '';
  const url = Deno.env.get('SUPABASE_URL')!;
  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
  const { data: u } = await asUser.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
  if (!u?.user) return json({ error: 'Please sign in.' }, 401);
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: adminRow, error: adminErr } = await db.from('app_admins').select('user_id, email').eq('user_id', u.user.id).maybeSingle();
  // A failed read isn't "not an admin": busy (nothing done), so an admin isn't told they have no access.
  if (adminErr) {
    console.error('app_admins read failed', adminErr.message);
    return json({ error: 'The admin tools are busy. Try again in a minute.' }, 503);
  }
  if (!adminRow) return json({ error: 'Admins only.' }, 403);

  const got = await readJson(req, SMALL_BODY);
  if (!got.ok && got.tooLarge) return tooLarge(CORS);
  const body = ((got.ok ? got.value : null) ?? {}) as Row;
  const { action } = body;
  // The change has already been made when this runs: a failed audit write is logged, never reported as a failed change.
  const audit = async (act: string, targetType: string, targetId: string | null, detail: Row = {}) => {
    const { error } = await db.from('admin_audit').insert({ admin_user_id: u.user!.id, admin_email: adminRow.email, action: act, target_type: targetType, target_id: targetId, detail });
    if (error) console.error('admin audit not saved', act, targetType, targetId, error.message);
  };
  // An update that matched no practice (deleted meanwhile) is a 404, not "ok" with an audit row.
  const NO_PRACTICE = () => json({ error: 'Practice not found.' }, 404);
  const fail = (e: { message: string }) => json({ error: e.message }, 400); // callers check `if (error)` first
  // Files left behind by a deleted family (receipt photos) or practice (logo). Best effort: the delete itself has
  // already happened, so a storage failure is logged rather than reported as a failed delete.
  const removeStored = async (bucket: 'receipts' | 'documents' | 'branding', folder: string) => {
    try {
      await removeFolder(db, bucket, folder);
    } catch (e) {
      console.error(`admin: could not remove ${bucket}/${folder}`, e);
    }
  };

  // Emails live in auth.users; fetch them for a set of user ids.
  const emailsFor = async (ids: string[]) => {
    const out: Record<string, { email: string; banned: boolean }> = {};
    await Promise.all([...new Set(ids.filter(Boolean))].map(async (id) => {
      const { data } = await db.auth.admin.getUserById(id);
      if (data?.user) out[id] = { email: data.user.email ?? '', banned: !!(data.user as Row).banned_until && new Date((data.user as Row).banned_until) > new Date() };
    }));
    return out;
  };

  try {
    switch (action) {
      case 'overview': {
        // A failed count is an error, never shown as 0 ("no crisis line", "nobody waiting").
        const count = async (t: string, f?: (q: Row) => Row) => {
          let q: Row = db.from(t).select('*', { count: 'exact', head: true });
          if (f) q = f(q);
          const { count: n, error } = await q;
          if (error) throw new ReadFailed(error.message ?? `could not count ${t}`);
          return n ?? 0;
        };
        const { data: users } = await db.auth.admin.listUsers({ page: 1, perPage: 1 });
        try {
          const { data: cfg, error: cfgError } = await db.from('app_config').select('key, value');
          // Nor is a failed settings read "every setting off".
          if (cfgError) throw new ReadFailed(cfgError.message);
          return json({
            accounts: (users as Row)?.total ?? null,
            families: await count('families'),
            practices: await count('organizations'),
            pendingMembers: await count('family_members', (q) => q.eq('status', 'pending').is('left_at', null)),
            pendingStaff: await count('org_staff', (q) => q.eq('status', 'pending')),
            activeCrisis: await count('family_links', (q) => q.eq('kind', 'crisis').eq('status', 'active').gt('expires_at', new Date().toISOString())),
            premiumFamilies: await count('family_subscriptions', (q) => q.gt('active_until', new Date().toISOString())),
            crisisLines: await count('organizations', (q) => q.eq('is_crisis_line', true)),
            config: Object.fromEntries((cfg ?? []).map((r: Row) => [r.key, r.value])),
          });
        } catch (e) {
          if (e instanceof ReadFailed) return fail(e);
          throw e;
        }
      }

      case 'families': {
        // families.insights_enabled_by also points at family_members, so the join names the membership link (without it
        // PostgREST answers 300 "more than one relationship" and the list fails). The accounts search does the same.
        let q = db.from('families').select('id, name, created_at, family_members!family_members_family_id_fkey(id, status, left_at), family_links(status, kind, expires_at, organizations(name)), family_subscriptions(active_until)').order('created_at', { ascending: false }).limit(LIST_CAP + 1);
        if (body.q) q = q.ilike('name', `%${body.q}%`);
        const { data, error } = await q;
        if (error) return fail(error);
        const now = Date.now();
        const families = (data ?? []).slice(0, LIST_CAP).map((f: Row) => ({
          id: f.id, name: f.name, createdAt: f.created_at,
          // A removed member keeps a row (status as it was, user_id null, left_at set): not counted.
          members: f.family_members.filter((m: Row) => m.status === 'active' && !m.left_at).length,
          pending: f.family_members.filter((m: Row) => m.status === 'pending' && !m.left_at).length,
          practices: f.family_links.filter((l: Row) => l.status === 'active' && (!l.expires_at || new Date(l.expires_at).getTime() > now)).map((l: Row) => l.organizations?.name).filter(Boolean),
          premium: (Array.isArray(f.family_subscriptions) ? f.family_subscriptions : [f.family_subscriptions]).some((s: Row) => s && new Date(s.active_until).getTime() > now),
        }));
        return json(body.withMeta ? { families, capped: (data ?? []).length > LIST_CAP } : families);
      }

      case 'family': {
        const { data: f, error } = await db.from('families').select('id, name, invite_code, created_at, recovery_start_day').eq('id', body.id).single();
        if (error) return fail(error);
        // Every read is checked: a failed one is an error, never shown as "no members / no practices / no credits".
        const { data: members, error: membersError } = await db.from('family_members').select('id, name, role, relation, status, user_id, created_at, left_at').eq('family_id', body.id).order('created_at');
        if (membersError) return fail(membersError);
        const { data: links, error: linksError } = await db.from('family_links').select('id, org_id, kind, status, expires_at, scopes, created_at, organizations(name)').eq('family_id', body.id);
        if (linksError) return fail(linksError);
        const emails = await emailsFor((members ?? []).map((m: Row) => m.user_id));
        const { data: sub, error: subError } = await db.from('family_subscriptions').select('period_start, active_until').eq('family_id', body.id).gt('active_until', new Date().toISOString()).maybeSingle();
        if (subError) return fail(subError);
        const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString();
        const cycleStart = sub?.period_start ?? monthStart;
        const { data: sessions, error: sessionsError } = await db.from('crisis_sessions').select('started_at, ends_at, source').eq('family_id', body.id).order('started_at', { ascending: false }).limit(20);
        if (sessionsError) return fail(sessionsError);
        const { count: credits, error: creditsError } = await db.from('crisis_credits').select('*', { count: 'exact', head: true }).eq('family_id', body.id).is('used_at', null).is('refunded_at', null);
        if (creditsError) return fail(creditsError);
        const { data: premium, error: premiumError } = await db.rpc('family_is_premium', { fid: body.id });
        if (premiumError) return fail(premiumError);
        return json({
          crisis: {
            // The included session is a Family Plus benefit (own subscription or a paid practice).
            includedRemaining: !premium || (sessions ?? []).some((x: Row) => x.source === 'included' && x.started_at >= cycleStart) ? 0 : 1,
            credits: credits ?? 0,
            sessions: (sessions ?? []).map((x: Row) => ({ startedAt: x.started_at, endsAt: x.ends_at, source: x.source })),
          },
          id: f.id, name: f.name, inviteCode: f.invite_code, createdAt: f.created_at, recoveryStartDay: f.recovery_start_day,
          members: (members ?? []).map((m: Row) => ({ id: m.id, name: m.name, role: m.role, relation: m.relation, status: m.status, leftAt: m.left_at ?? null, userId: m.user_id, email: emails[m.user_id]?.email ?? null, banned: emails[m.user_id]?.banned ?? false })),
          links: (links ?? []).map((l: Row) => ({ id: l.id, orgId: l.org_id, orgName: l.organizations?.name, kind: l.kind, status: l.status, expiresAt: l.expires_at, scopes: l.scopes, createdAt: l.created_at })),
        });
      }

      case 'practices': {
        let q = db.from('organizations').select('id, name, kind, is_crisis_line, white_label_until, plan, plan_until, billing_period, created_at, org_staff(id, status), family_links(status, expires_at)').order('created_at', { ascending: false }).limit(LIST_CAP + 1);
        if (body.q) q = q.ilike('name', `%${body.q}%`);
        const { data, error } = await q;
        if (error) return fail(error);
        const now = Date.now();
        const practices = (data ?? []).slice(0, LIST_CAP).map((o: Row) => ({
          id: o.id, name: o.name, kind: o.kind, isCrisisLine: o.is_crisis_line, whiteLabelUntil: o.white_label_until, plan: o.plan, planUntil: o.plan_until, billingPeriod: o.billing_period, createdAt: o.created_at,
          staff: o.org_staff.filter((s: Row) => s.status === 'active').length,
          pending: o.org_staff.filter((s: Row) => s.status === 'pending').length,
          families: o.family_links.filter((l: Row) => l.status === 'active' && (!l.expires_at || new Date(l.expires_at).getTime() > now)).length,
        }));
        return json(body.withMeta ? { practices, capped: (data ?? []).length > LIST_CAP } : practices);
      }

      case 'practice': {
        const { data: o, error } = await db.from('organizations').select('*').eq('id', body.id).single();
        if (error) return fail(error);
        const { data: staff, error: staffError } = await db.from('org_staff').select('id, name, title, role, status, user_id, created_at').eq('org_id', body.id).order('created_at');
        if (staffError) return fail(staffError);
        // Every connected family, newest first, a page at a time (a read returns at most 1000 rows; the crisis-line
        // practice has more). Each page starts after the last row of the one before (created_at, then id), so a family
        // connecting meanwhile neither repeats a row nor pushes one out.
        const links: Row[] = [];
        const seen = new Set<string>();
        for (let last: Row | null = null, pages = 0; pages < 100; pages++) {
          let q = db.from('family_links').select('id, family_id, kind, status, expires_at, created_at, families(name)').eq('org_id', body.id);
          if (last) q = q.or(`created_at.lt."${last.created_at}",and(created_at.eq."${last.created_at}",id.lt.${last.id})`);
          const { data, error: linksError } = await q.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1000);
          if (linksError) return fail(linksError);
          for (const l of data ?? []) if (!seen.has(l.id)) { seen.add(l.id); links.push(l); }
          if ((data ?? []).length < 1000) break;
          last = data![data!.length - 1];
        }
        const emails = await emailsFor((staff ?? []).map((s: Row) => s.user_id));
        const { data: bill, error: billError } = await db.from('practice_billing').select('source, status, note, last_payment_at').eq('org_id', body.id).maybeSingle();
        if (billError) return fail(billError);
        return json({
          billing: bill ? { source: bill.source, status: bill.status, note: bill.note, lastPaymentAt: bill.last_payment_at } : null,
          id: o.id, name: o.name, kind: o.kind, isCrisisLine: o.is_crisis_line, whiteLabelUntil: o.white_label_until, plan: o.plan, planUntil: o.plan_until, billingPeriod: o.billing_period, brandName: o.brand_name, brandPrimary: o.brand_primary, brandLogoPath: o.brand_logo_path, connectCode: o.connect_code, staffCode: o.staff_code, createdAt: o.created_at,
          staff: (staff ?? []).map((s: Row) => ({ id: s.id, name: s.name, title: s.title, role: s.role, status: s.status, userId: s.user_id, email: emails[s.user_id]?.email ?? null, banned: emails[s.user_id]?.banned ?? false })),
          families: (links ?? []).map((l: Row) => ({ linkId: l.id, familyId: l.family_id, name: l.families?.name, kind: l.kind, status: l.status, expiresAt: l.expires_at, createdAt: l.created_at })),
        });
      }

      case 'accounts': {
        // The first 100 matches, newest first: pages are read until there are more than 100 or the list ends. A
        // generous bound keeps one search from running too long; hitting it is reported (truncated), and more than 100
        // matches is reported too (capped), not hidden. Pages are by offset, so an account made meanwhile can shift one
        // into the next page: each account is kept once.
        const needle = String(body.q ?? '').trim().toLowerCase();
        const users: Row[] = [];
        const seen = new Set<string>();
        let truncated = true;
        for (let page = 1; page <= 250; page++) {
          const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
          if (error) return fail(error);
          for (const x of data.users as Row[]) {
            if (seen.has(x.id) || (needle && !(x.email ?? '').toLowerCase().includes(needle))) continue;
            seen.add(x.id);
            users.push(x);
          }
          if (users.length > 100 || data.users.length < 200) { truncated = false; break; }
        }
        const capped = users.length > 100;
        users.splice(100);
        if (truncated) console.error('admin account search stopped at the page bound', needle);
        const ids = users.map((x) => x.id);
        const [{ data: fm, error: fmError }, { data: st, error: stError }, { data: ad, error: adError }] = await Promise.all([
          db.from('family_members').select('user_id, status, role, families!family_members_family_id_fkey(id, name)').in('user_id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']),
          db.from('org_staff').select('user_id, status, role, organizations(id, name)').in('user_id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']),
          db.from('app_admins').select('user_id'),
        ]);
        // A failed read isn't "no families", "no practices" or "not an admin": the search fails instead of showing that.
        const readError = fmError ?? stError ?? adError;
        if (readError) return fail(readError);
        const admins = new Set((ad ?? []).map((a: Row) => a.user_id));
        const accounts = users.map((x: Row) => ({
          id: x.id, email: x.email, createdAt: x.created_at, lastSignIn: x.last_sign_in_at,
          banned: !!x.banned_until && new Date(x.banned_until) > new Date(),
          isAdmin: admins.has(x.id),
          families: (fm ?? []).filter((m: Row) => m.user_id === x.id).map((m: Row) => ({ id: m.families?.id, name: m.families?.name, role: m.role, status: m.status })),
          practices: (st ?? []).filter((s: Row) => s.user_id === x.id).map((s: Row) => ({ id: s.organizations?.id, name: s.organizations?.name, role: s.role, status: s.status })),
        }));
        // The app reads the plain list; `withMeta` asks for { accounts, truncated } instead.
        return json(body.withMeta ? { accounts, truncated, capped } : accounts);
      }

      case 'audit': {
        const { data, error } = await db.from('admin_audit').select('*').order('at', { ascending: false }).limit(Math.min(Number(body.limit) || 100, 500));
        if (error) return fail(error);
        return json((data ?? []).map((r: Row) => ({ id: r.id, adminEmail: r.admin_email, action: r.action, targetType: r.target_type, targetId: r.target_id, detail: r.detail, at: r.at })));
      }

      // ---- Changes (all audited) ----
      case 'member.update': {
        if (body.role && !ROLES.includes(body.role)) return json({ error: 'Unknown role' }, 400);
        if (body.status && !['active', 'pending'].includes(body.status)) return json({ error: 'Unknown status' }, 400);
        const { error } = await db.rpc('admin_set_member', { p_member: body.id, p_status: body.status ?? null, p_role: body.role ?? null });
        if (error) return fail(error);
        await audit('member.update', 'family_member', body.id, { status: body.status, role: body.role });
        return json({ ok: true });
      }
      case 'member.remove': {
        const { data: m, error: mError } = await db.from('family_members').select('name, family_id, user_id, status').eq('id', body.id).maybeSingle();
        // Without the row's family the receipts can't be found: stop before deleting anything (they'd be orphaned).
        if (mError) return fail(mError);
        // Already removed (e.g. a repeated click): nothing left to do.
        if (!m) return json({ ok: true });
        // As remove_member: the family's last active account isn't removed (the family would be left with nobody who
        // can approve, manage its practice link or delete it); delete the family or the account instead.
        if (m.status === 'active' && m.user_id) {
          const { data: others, error: othersError } = await db.from('family_members').select('id').eq('family_id', m.family_id).eq('status', 'active').not('user_id', 'is', null).neq('id', body.id).limit(1);
          if (othersError) return fail(othersError);
          if (!others?.length) return json({ error: 'last_account' }, 409);
        }
        const { family_id, name } = m;
        // Their requests go with the row: their receipt photos' paths are read now and the photos removed only once the
        // row is gone (best effort, never throws), so a refusal below (last_account) leaves a member with their photos.
        const receipts = m.family_id ? await ownReceiptPaths(db, body.id, m.family_id) : [];
        // The same for the documents they added to the vault.
        const documents = m.family_id ? await ownDocumentPaths(db, body.id, m.family_id) : [];
        // One transaction under the family's lock, as delete_account_membership: their own words leave with them
        // (otherwise chat lines would show with no author, as system notices, and practice messages with no sender),
        // then the row. Without the lock it could deadlock with an account deletion or a rule change in the family.
        // It re-checks the last account under that lock (another member may have left since the check above).
        const { data: outcome, error } = await db.rpc('admin_remove_member', { p_member: body.id });
        if (error?.message === 'last_account') return json({ error: 'last_account' }, 409);
        if (error) return fail(error);
        // Removed meanwhile by someone else: nothing was changed here, so nothing is audited.
        if (outcome === 'gone') return json({ ok: true });
        if (outcome === 'removed') {
          await removeReceiptPaths(db, receipts);
          await removeDocumentPaths(db, documents);
        }
        await audit('member.remove', 'family_member', body.id, { name, family_id });
        return json({ ok: true });
      }
      case 'family.delete': {
        const { data: f } = await db.from('families').select('name').eq('id', body.id).single();
        if (!f || body.confirm !== f.name) return json({ error: 'Type the family name exactly to confirm.' }, 400);
        const { error } = await db.from('families').delete().eq('id', body.id);
        if (error) return fail(error);
        await removeStored('receipts', body.id);
        await removeStored('documents', body.id);
        await audit('family.delete', 'family', body.id, { name: f.name });
        return json({ ok: true });
      }
      case 'staff.update': {
        if (body.role && !['owner', 'staff'].includes(body.role)) return json({ error: 'Unknown role' }, 400);
        if (body.status && !['active', 'pending'].includes(body.status)) return json({ error: 'Unknown status' }, 400);
        // A practice keeps an active owner: demoting (or setting back to pending) its only active owner would leave
        // nobody who can manage or cancel its plan. Another active owner must exist first.
        const { data: s, error: readError } = await db.from('org_staff').select('org_id, role, status').eq('id', body.id).maybeSingle();
        if (readError) return fail(readError);
        if (!s) return json({ error: 'not found' }, 404);
        const stopsOwning = s.role === 'owner' && s.status === 'active' && ((body.role && body.role !== 'owner') || (body.status && body.status !== 'active'));
        if (stopsOwning) {
          const { data: owners, error: ownersError } = await db.from('org_staff').select('id').eq('org_id', s.org_id).eq('role', 'owner').eq('status', 'active').neq('id', body.id);
          if (ownersError) return fail(ownersError);
          if (!owners?.length) return json({ error: 'last_owner' }, 409);
        }
        const { error } = await db.rpc('admin_set_staff', { p_staff: body.id, p_status: body.status ?? null, p_role: body.role ?? null });
        // admin_set_staff refuses it too (raises last_owner), which is what answers when another change to the
        // practice's owners lands between the check above and this call.
        if (error?.message === 'last_owner') return json({ error: 'last_owner' }, 409);
        if (error) return fail(error);
        await audit('staff.update', 'staff', body.id, { status: body.status, role: body.role });
        return json({ ok: true });
      }
      case 'staff.remove': {
        const { data: s, error: readError } = await db.from('org_staff').select('name, org_id, role, status').eq('id', body.id).maybeSingle();
        if (readError) return fail(readError);
        if (!s) return json({ error: 'not found' }, 404);
        if (s.status === 'active') {
          // As when someone deletes their own account: the last active member can't be removed (the practice would
          // keep renewing, and sponsoring families, with nobody in it); delete the practice or the account instead.
          // The last active owner hands the practice on to the next active member first, so someone can still manage
          // and cancel the plan, and an admin is asked to confirm who pays.
          const { data: team, error: teamError } = await db.from('org_staff').select('id, role, status, created_at').eq('org_id', s.org_id).neq('id', body.id).order('created_at');
          if (teamError) return fail(teamError);
          const others = ((team ?? []) as { id: string; role: string; status: string }[]).filter((x) => x.status === 'active');
          if (!others.length) return json({ error: 'last_seat' }, 409);
          if (s.role === 'owner' && !others.some((x) => x.role === 'owner')) {
            try {
              await handOnOwnership(db, s.org_id, others[0].id, OWNER_REMOVED_NOTE);
            } catch (e) {
              console.error('staff.remove: hand on ownership', e);
              return json({ error: 'Could not hand the practice on to another owner. Please try again.' }, 500);
            }
          }
        }
        const { error } = await db.from('org_staff').delete().eq('id', body.id);
        if (error) return fail(error);
        await audit('staff.remove', 'staff', body.id, s ?? {});
        return json({ ok: true });
      }
      case 'practice.crisisLine': {
        const { data: updated, error } = await db.from('organizations').update({ is_crisis_line: !!body.value }).eq('id', body.id).select('id');
        // organizations_one_crisis_line: every SOS goes to one practice.
        if (error?.code === '23505') return json({ error: 'Another practice is already the crisis line. Turn it off there first.' }, 409);
        if (error) return fail(error);
        if (!updated?.length) return NO_PRACTICE();
        await audit('practice.crisisLine', 'practice', body.id, { value: !!body.value });
        return json({ ok: true });
      }
      case 'practice.plan': {
        // plan: none | solo | practice | organization; until = ISO date (null with plan 'none');
        // period: monthly | quarterly | annual — how the practice pays (cleared with plan 'none').
        const plan = ['none', 'solo', 'practice', 'organization'].includes(body.plan) ? body.plan : null;
        if (!plan) return json({ error: 'bad plan' }, 400);
        const until = plan === 'none' || !body.until ? null : new Date(body.until);
        if (until && isNaN(until.getTime())) return json({ error: 'bad date' }, 400);
        if (body.period != null && !['monthly', 'quarterly', 'annual'].includes(body.period)) return json({ error: 'bad period' }, 400);
        const period = plan === 'none' ? null : (body.period ?? null);
        // Removing the plan stops a Square renewal first: left running, Square would keep charging the card for a
        // practice with no plan. If it can't be stopped, the plan stays (as when a practice is deleted). An App Store
        // subscription can't be cancelled from here: the owner cancels that with Apple.
        let squareStopped = false;
        if (plan === 'none') {
          const { data: org, error: orgError } = await db.from('organizations').select('id').eq('id', body.id).maybeSingle();
          if (orgError) return fail(orgError);
          if (!org) return NO_PRACTICE();
          try {
            squareStopped = await cancelSquareSubscription(db, body.id);
          } catch (e) {
            console.error('practice.plan: cancel square', e instanceof Error ? e.message : e, (e as { detail?: unknown })?.detail ?? '');
            return json({ error: "Couldn't stop this practice's Square renewal, so the plan wasn't removed. Cancel it in Square first, then try again." }, 409);
          }
        }
        const { data: updated, error } = await db.from('organizations').update({ plan, plan_until: until ? until.toISOString() : null, billing_period: period }).eq('id', body.id).select('id');
        if (error) return fail(error);
        if (!updated?.length) return NO_PRACTICE();
        await audit('practice.plan', 'practice', body.id, { plan, until: until?.toISOString() ?? null, period, ...(squareStopped ? { squareStopped: true } : {}) });
        return json({ ok: true });
      }
      case 'practice.whiteLabel': {
        // until = ISO date to turn on / extend, null to turn off.
        const until = body.until ? new Date(body.until) : null;
        if (until && isNaN(until.getTime())) return json({ error: 'bad date' }, 400);
        const { data: updated, error } = await db.from('organizations').update({ white_label_until: until ? until.toISOString() : null }).eq('id', body.id).select('id');
        if (error) return fail(error);
        if (!updated?.length) return NO_PRACTICE();
        await audit('practice.whiteLabel', 'practice', body.id, { until: until?.toISOString() ?? null });
        return json({ ok: true });
      }
      case 'practice.regenerateCodes': {
        // The RPC returns nothing either way, so the practice is looked up first.
        const { data: org, error: orgError } = await db.from('organizations').select('id').eq('id', body.id).maybeSingle();
        if (orgError) return fail(orgError);
        if (!org) return NO_PRACTICE();
        const { error } = await db.rpc('admin_regenerate_codes', { p_org: body.id });
        if (error) return fail(error);
        await audit('practice.regenerateCodes', 'practice', body.id);
        return json({ ok: true });
      }
      case 'practice.delete': {
        const { data: o } = await db.from('organizations').select('name, is_crisis_line').eq('id', body.id).single();
        if (!o || body.confirm !== o.name) return json({ error: 'Type the practice name exactly to confirm.' }, 400);
        // Deleting the crisis line would end open SOS sessions and remove their messages.
        if (o.is_crisis_line) return json({ error: 'This is the SOS crisis line. Choose another practice as the crisis line first.' }, 400);
        // A paid checkout still being finished may have started a Square subscription that isn't on file yet.
        // So may a payment link that was paid but not processed yet (the money would stay with a deleted practice).
        // Recent paid checkouts get one more finalize first, so a superseded one stops its stray subscription.
        // These ask Square: a failure is logged, and the browser gets a fixed text rather than Square's own wording.
        let settling: boolean;
        try {
          settling = !(await settlePaidCheckouts(db, body.id)) || (await unfinishedCheckout(db, body.id)) || (await paidOpenCheckout(db, body.id));
        } catch (e) {
          console.error('practice.delete: billing check failed', e instanceof Error ? e.message : e, (e as { detail?: unknown })?.detail ?? '');
          return json({ error: "Couldn't check this practice's billing, so it wasn't deleted. Please try again." }, 502);
        }
        if (settling) return json({ error: "A payment for this practice is still being set up, so it wasn't deleted. Try again in a few minutes." }, 409);
        try {
          // Open payment links are closed too, so none can be paid once the practice is gone.
          await closeOpenCheckouts(db, body.id);
          await cancelSquareSubscription(db, body.id);
        } catch (e) {
          console.error('cancel square on delete', e);
          return json({ error: "Couldn't cancel this practice's Square renewal, so it wasn't deleted. Cancel it in Square first, then try again." }, 409);
        }
        const { error } = await db.from('organizations').delete().eq('id', body.id);
        if (error) return fail(error);
        await removeStored('branding', body.id);
        await audit('practice.delete', 'practice', body.id, { name: o.name });
        return json({ ok: true });
      }
      case 'crisis.grantCredit': {
        const { error } = await db.from('crisis_credits').insert({ family_id: body.id, source: 'admin' });
        if (error) return fail(error);
        await audit('crisis.grantCredit', 'family', body.id);
        return json({ ok: true });
      }
      case 'config.set': {
        if (!CONFIG_KEYS.includes(body.key)) return json({ error: 'Unknown setting' }, 400);
        const invalid = configValueError(body.key, body.value);
        if (invalid) return json({ error: invalid }, 400);
        const { error } = await db.from('app_config').upsert({ key: body.key, value: body.value });
        if (error) return fail(error);
        await audit('config.set', 'config', body.key, { value: body.value });
        return json({ ok: true });
      }
      case 'account.ban':
      case 'account.unban': {
        if (body.id === u.user.id) return json({ error: "You can't disable your own account." }, 400);
        const { error } = await db.auth.admin.updateUserById(body.id, { ban_duration: action === 'account.ban' ? '876000h' : 'none' });
        if (error) return fail(error);
        await audit(action, 'account', body.id);
        return json({ ok: true });
      }
      case 'account.resetPassword': {
        const { data } = await db.auth.admin.getUserById(body.id);
        if (!data?.user?.email) return json({ error: 'No email on this account.' }, 400);
        // The link has to open a reset screen, which reads the recovery tokens (as the app's own "forgot password" does):
        // the app's for someone with the app on a device (a push token), else the web app's, which opens anywhere (also
        // when that read fails). PASSWORD_RESET_REDIRECT_URL overrides both; each must be in Supabase Auth's redirect
        // allow list, or the link goes to the site URL instead.
        let redirectTo = Deno.env.get('PASSWORD_RESET_REDIRECT_URL');
        if (!redirectTo) {
          const { data: devices, error: devicesError } = await db.from('push_tokens').select('user_id').eq('user_id', body.id).limit(1);
          redirectTo = !devicesError && devices?.length ? 'familybridge://reset-password' : 'https://app.familybridgeapp.com/reset-password';
        }
        const { error } = await db.auth.resetPasswordForEmail(data.user.email, { redirectTo });
        if (error) return fail(error);
        await audit('account.resetPassword', 'account', body.id, { email: data.user.email });
        return json({ ok: true });
      }
      case 'account.delete': {
        if (body.id === u.user.id) return json({ error: "You can't delete your own account here." }, 400);
        const { data } = await db.auth.admin.getUserById(body.id);
        if (!data?.user || body.confirm !== data.user.email) return json({ error: 'Type the email exactly to confirm.' }, 400);
        // Same routine as the app's own "Delete account": family/practice rows first (deleting only the sign-in
        // was blocked by the family and staff guards), Square renewal stopped, last-account families removed.
        const r = await deleteAccount(db, body.id);
        if (r.status !== 200) return json({ error: String(r.body.error ?? 'deletion_failed') }, r.status);
        await audit('account.delete', 'account', body.id, { email: data.user.email, ...r.body });
        return json({ ok: true });
      }
      default:
        return json({ error: 'Unknown action' }, 400);
    }
  } catch (e) {
    console.error('admin error', e);
    return json({ error: e instanceof Error ? e.message : 'Something went wrong.' }, 500);
  }
});

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
