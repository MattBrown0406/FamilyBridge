// Deletes the signed-in person's account and their data (App Store 5.1.1(v)).
// - Family member: their member record and everything that belongs to it (their check-ins, meds,
//   tests, letters, requests, chat messages…). If they're the family's last account, the whole family goes.
// - Practice staff: their staff record. A practice's last owner hands ownership to the next active staff
//   member; if nobody else is on the team, the practice is deleted. The FamilyBridge crisis-line practice
//   can't be deleted this way.
// Subscriptions bought through Apple must be cancelled in the Apple ID settings (the app says so). A practice's Square
// renewal is stopped when the practice itself is deleted.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { cancelSquareSubscription } from '../_shared/square.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const auth = req.headers.get('Authorization') ?? '';
  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
  const { data: u } = await asUser.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
  if (!u?.user) return json({ error: 'Please sign in first.' }, 401);
  const body = (await req.json().catch(() => ({}))) as { confirm?: string };
  if (body.confirm !== 'DELETE') return json({ error: 'confirmation required' }, 400);
  const uid = u.user.id;

  try {
  // Practices first: the crisis line can't be removed from inside the app.
  const { data: staffRows } = await admin.from('org_staff').select('id, org_id, role, status, organizations(is_crisis_line)').eq('user_id', uid).throwOnError();
  for (const s of (staffRows ?? []) as Row[]) {
    const org = Array.isArray(s.organizations) ? s.organizations[0] : s.organizations;
    if (org?.is_crisis_line) return json({ error: 'crisis_line' }, 409);
  }

  const removed = { families: 0, members: 0, practices: 0, staff: 0 };

  for (const s of (staffRows ?? []) as Row[]) {
    const { data: team } = await admin.from('org_staff').select('id, role, status, created_at').eq('org_id', s.org_id).neq('id', s.id).order('created_at').throwOnError();
    const others = ((team ?? []) as Row[]).filter((x) => x.status === 'active');
    if (!others.length) {
      // Stop the practice's Square renewal first; if that fails, don't delete (the card would keep being charged).
      try {
        await cancelSquareSubscription(admin, s.org_id);
      } catch (e) {
        console.error('cancel square on delete', e);
        return json({ error: 'billing_cancel_failed' }, 409);
      }
      await removeFolder(admin, 'branding', s.org_id);
      await admin.from('organizations').delete().eq('id', s.org_id).throwOnError();
      removed.practices++;
      continue;
    }
    if (s.role === 'owner' && !others.some((x) => x.role === 'owner')) {
      await admin.rpc('admin_set_staff', { p_staff: others[0].id, p_status: null, p_role: 'owner' }).throwOnError();
      // The departing owner's card may still be paying for the plan: flag it for an admin.
      await admin.from('practice_billing').update({ note: 'The owner who set up billing deleted their account — confirm who pays.', updated_at: new Date().toISOString() }).eq('org_id', s.org_id).throwOnError();
    }
    await admin.from('org_staff').delete().eq('id', s.id).throwOnError();
    removed.staff++;
  }

  const { data: memberRows } = await admin.from('family_members').select('id, family_id').eq('user_id', uid).throwOnError();
  for (const m of (memberRows ?? []) as Row[]) {
    const { data: others } = await admin.from('family_members').select('id').eq('family_id', m.family_id).neq('id', m.id).not('user_id', 'is', null).throwOnError();
    if (!others?.length) {
      await removeFolder(admin, 'receipts', m.family_id);
      await admin.from('families').delete().eq('id', m.family_id).throwOnError();
      removed.families++;
      continue;
    }
    // Their own words leave with them; shared family records they're part of are removed by cascade.
    await admin.from('chat_messages').delete().eq('member_id', m.id).throwOnError();
    await admin.from('care_messages').delete().eq('sender_member_id', m.id).throwOnError();
    await admin.from('family_members').delete().eq('id', m.id).throwOnError();
    removed.members++;
  }

  await admin.from('push_tokens').delete().eq('user_id', uid).throwOnError();
  const { error } = await admin.auth.admin.deleteUser(uid);
  if (error) return json({ error: error.message }, 500);
  return json({ deleted: true, ...removed });
  } catch {
    // Never treat a failed read as an empty family/team or report a failed write
    // as deletion. This is fail-closed, not a transaction across external APIs.
    return json({ error: 'deletion_failed' }, 500);
  }
});

async function removeFolder(admin: SupabaseClient, bucket: string, folder: string) {
  const { data, error } = await admin.storage.from(bucket).list(folder, { limit: 1000 });
  if (error) throw error;
  const paths = (data ?? []).map((f: { name: string }) => `${folder}/${f.name}`);
  if (paths.length) {
    const { error: removeError } = await admin.storage.from(bucket).remove(paths);
    if (removeError) throw removeError;
  }
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
