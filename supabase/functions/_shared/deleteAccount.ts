// Deletes a person's account and their data. Used by the app's "Delete account" (delete-account) and by the admin portal.
// - Family member: their member record and everything that belongs to it (their check-ins, meds,
//   tests, letters, requests, chat messages…). If they're the family's last account, the whole family goes.
// - Practice staff: their staff record. A practice's last owner hands ownership to the next active staff
//   member; if nobody else is on the team, the practice is deleted. The FamilyBridge crisis-line practice
//   can't be deleted this way.
// Subscriptions bought through Apple must be cancelled in the Apple ID settings (the app says so). A practice's Square
// renewal is stopped when the practice itself is deleted.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { addNote, cancelSquareSubscription, closeOpenCheckouts, editNote, OWNER_LEFT_NOTE, paidOpenCheckout, settlePaidCheckouts, unfinishedCheckout } from './square.ts';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type DeleteResult = { status: number; body: Record<string, unknown> };

export async function deleteAccount(admin: SupabaseClient, uid: string): Promise<DeleteResult> {
  const json = (body: Record<string, unknown>, status = 200): DeleteResult => ({ status, body });
  try {
  // Practices first: the crisis line can't be removed from inside the app. Only an active seat there blocks;
  // a pending request to join it is simply withdrawn below.
  const { data: staffRows } = await admin.from('org_staff').select('id, org_id, role, status, organizations(is_crisis_line)').eq('user_id', uid).throwOnError();
  for (const s of (staffRows ?? []) as Row[]) {
    const org = Array.isArray(s.organizations) ? s.organizations[0] : s.organizations;
    if (org?.is_crisis_line && s.status !== 'pending') return json({ error: 'crisis_line' }, 409);
  }

  const removed = { families: 0, members: 0, practices: 0, staff: 0 };

  // Before anything changes: which practices go with this account (nobody else active on the team), and whether
  // each can go. A refusal after another practice was already handed on or left would say "not deleted" about an
  // account that was partly changed.
  const teams = new Map<string, Row[]>();
  for (const s of (staffRows ?? []) as Row[]) {
    if (s.status === 'pending') continue;
    const { data: team } = await admin.from('org_staff').select('id, role, status, created_at').eq('org_id', s.org_id).neq('id', s.id).order('created_at').throwOnError();
    teams.set(s.id, ((team ?? []) as Row[]).filter((x) => x.status === 'active'));
  }
  const lastSeat = ((staffRows ?? []) as Row[]).filter((s) => s.status !== 'pending' && !teams.get(s.id)?.length);
  for (const s of lastSeat) {
    // A paid checkout still being finished may have started a Square subscription that isn't on file yet: deleting
    // now would leave it charging with nothing to flag it. A payment link paid but not processed yet would leave the
    // money with a practice that's gone. Recent paid checkouts get one more finalize first (a superseded one stops its
    // stray subscription). Wait for any of these (minutes; a retry finishes it).
    if (!(await settlePaidCheckouts(admin, s.org_id)) || (await unfinishedCheckout(admin, s.org_id)) || (await paidOpenCheckout(admin, s.org_id))) {
      return json({ error: 'checkout_finishing' }, 409);
    }
  }
  for (const s of lastSeat) {
    // Stop each such practice's Square billing: close open payment links (paying one after the practice is gone
    // would take money for nothing) and cancel the renewal. If that fails, don't delete (the card would keep being
    // charged, or a link could still be paid).
    try {
      await closeOpenCheckouts(admin, s.org_id);
      await cancelSquareSubscription(admin, s.org_id);
    } catch (e) {
      console.error('cancel square on delete', e);
      return json({ error: 'billing_cancel_failed' }, 409);
    }
  }

  for (const s of (staffRows ?? []) as Row[]) {
    if (s.status === 'pending') {
      // A pending request to join a practice: withdraw it. It never deletes the practice or hands on ownership.
      await admin.from('org_staff').delete().eq('id', s.id).throwOnError();
      removed.staff++;
      continue;
    }
    const others = teams.get(s.id) ?? [];
    if (!others.length) {
      // The practice's row first, its logo after (as the admin's "delete practice"): a delete that fails keeps the logo.
      await admin.from('organizations').delete().eq('id', s.org_id).throwOnError();
      await removeFolderLogged(admin, 'branding', s.org_id);
      removed.practices++;
      continue;
    }
    if (s.role === 'owner' && !others.some((x) => x.role === 'owner')) {
      await handOnOwnership(admin, s.org_id, others[0].id);
    }
    await admin.from('org_staff').delete().eq('id', s.id).throwOnError();
    removed.staff++;
  }

  const { data: memberRows } = await admin.from('family_members').select('id, family_id, status').eq('user_id', uid).throwOnError();
  for (const m of (memberRows ?? []) as Row[]) {
    // Nothing is removed from storage until the database has answered: a member row that could not be deleted (the
    // call below throws) keeps every photo and document, so a failed deletion leaves the person as they were. What is
    // theirs alone is read now, while their rows still say which files those are: their own requests' receipt and bill
    // photos and the documents they added go with their member row when the family goes on (the others could still
    // open them). Only paths in the family's own folder; a failed read is logged and removes nothing.
    const receipts = await ownReceiptPaths(admin, m.id, m.family_id);
    const documents = await ownDocumentPaths(admin, m.id, m.family_id);
    // Leaves the family, or deletes it if they're its last active account (someone still waiting to be approved
    // doesn't keep a family going, and a pending request of this person's own is only withdrawn): decided under a
    // lock, so two people deleting at the same moment can't both leave and strand the family's records.
    const { data: outcome } = await admin.rpc('delete_account_membership', { p_member: m.id }).throwOnError();
    if (outcome === 'family') {
      // The family is gone, and nobody can open its files any more: both folders go. Best effort, as the admin's
      // "delete family" (a second run would no longer find this family to try again): a failure is logged.
      await removeFolderLogged(admin, 'receipts', m.family_id);
      await removeFolderLogged(admin, 'documents', m.family_id);
      removed.families++;
    } else if (outcome === 'member') {
      await removeReceiptPaths(admin, receipts);
      await removeDocumentPaths(admin, documents);
      removed.members++;
    }
  }

  await admin.from('push_tokens').delete().eq('user_id', uid).throwOnError();
  const { error } = await admin.auth.admin.deleteUser(uid);
  if (error) return json({ error: error.message }, 500);
  return json({ deleted: true, ...removed });
  } catch (e) {
    // Never treat a failed read as an empty family/team or report a failed write
    // as deletion. This is fail-closed, not a transaction across external APIs.
    console.error('delete-account failed:', e instanceof Error ? e.message : String(e));
    return json({ error: 'deletion_failed' }, 500);
  }
}

/**
 * Removes the receipt photos of one member's own money requests (requester_id = that member): only each request's own
 * photo, the path the app uploads for it (`<familyId>/<request id>-…`). A path saved before the database checked it
 * could name another request's photo in the same folder, which isn't theirs to remove. Never throws: a failed read or
 * removal is logged.
 */
export async function removeOwnReceipts(admin: SupabaseClient, memberId: string, familyId: string) {
  await removeReceiptPaths(admin, await ownReceiptPaths(admin, memberId, familyId));
}

/** The paths removeOwnReceipts would remove, read now (before the requests go with the member's row). [] on a failed read (logged). */
export async function ownReceiptPaths(admin: SupabaseClient, memberId: string, familyId: string): Promise<string[]> {
  // The bill sent with a request (proof_path, 20261127000000) goes with it; a database from before has no such column,
  // and is read without it.
  const read = (cols: string) => admin.from('finance_requests').select(cols).eq('requester_id', memberId).eq('family_id', familyId) as unknown as Promise<{ data: unknown[] | null; error: { message?: string } | null }>;
  let res = await read('id, receipt_path, proof_path');
  if (res.error && /proof_path/.test(res.error.message ?? '')) res = await read('id, receipt_path');
  const { data, error } = res;
  if (error) {
    console.error('remove receipts on delete: read', error.message);
    return [];
  }
  const own = (id: string, p: unknown): p is string => typeof p === 'string' && p.startsWith(`${familyId}/${id}-`) && !p.includes('..');
  return [...new Set(((data ?? []) as { id: string; receipt_path: string | null; proof_path?: string | null }[])
    .flatMap((r) => [r.receipt_path, r.proof_path].filter((p): p is string => own(r.id, p))))];
}

/** The paths removeOwnDocuments would remove, read now (before the rows go with the member's row): only paths in the family's own folder. [] on a failed read (logged). */
export async function ownDocumentPaths(admin: SupabaseClient, memberId: string, familyId: string): Promise<string[]> {
  const { data, error } = await admin.from('family_documents').select('path').eq('uploaded_by', memberId).eq('family_id', familyId);
  if (error) {
    console.error('remove documents on delete: read', error.message);
    return [];
  }
  return [...new Set(((data ?? []) as { path: string | null }[])
    .map((r) => r.path).filter((p): p is string => typeof p === 'string' && p.startsWith(`${familyId}/`) && !p.includes('..')))];
}

/** Removes those document files. Never throws: a failed removal is logged. */
export async function removeDocumentPaths(admin: SupabaseClient, paths: string[]) {
  try {
    for (let i = 0; i < paths.length; i += 1000) {
      const { error: removeError } = await admin.storage.from('documents').remove(paths.slice(i, i + 1000));
      if (removeError) throw removeError;
    }
  } catch (e) {
    console.error('remove documents on delete', e);
  }
}

/** Removes those receipt photos. Never throws: a failed removal is logged. */
export async function removeReceiptPaths(admin: SupabaseClient, paths: string[]) {
  try {
    for (let i = 0; i < paths.length; i += 1000) {
      const { error: removeError } = await admin.storage.from('receipts').remove(paths.slice(i, i + 1000));
      if (removeError) throw removeError;
    }
  } catch (e) {
    console.error('remove receipts on delete', e);
  }
}

/**
 * A practice's last active owner is leaving while others stay on: the next active member becomes owner. The departing
 * owner's card may still be paying for the plan, so an admin is asked to confirm who pays, next to any note already
 * there (e.g. "cancel it in Square"), never in its place; a second run doesn't add it twice. The note goes before the
 * next owner is named: a retry after a failed note write then still sees no owner and writes it. Throws on failure.
 * `note` says why the owner is leaving: their account was deleted (the default), or an admin removed them.
 */
export async function handOnOwnership(admin: SupabaseClient, orgId: string, nextStaffId: string, note: string = OWNER_LEFT_NOTE) {
  await editNote(admin, orgId, addNote(note), { updated_at: new Date().toISOString() });
  await admin.rpc('admin_set_staff', { p_staff: nextStaffId, p_status: null, p_role: 'owner' }).throwOnError();
}

/**
 * removeFolder for a family or practice that has just been deleted: tried twice, never throws (its rows are already
 * gone, so there is nothing to put back and no later run that would find it), a failure is logged with the folder.
 */
async function removeFolderLogged(admin: SupabaseClient, bucket: string, folder: string) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await removeFolder(admin, bucket, folder);
      return;
    } catch (e) {
      if (attempt) console.error(`delete account: could not remove ${bucket}/${folder}; remove it by hand`, e);
    }
  }
}

/** Removes every file in a family's (receipts, documents) or practice's (branding) storage folder. Throws on failure. */
export async function removeFolder(admin: SupabaseClient, bucket: string, folder: string) {
  // Listing returns at most 1,000 files, so keep going until the folder is empty.
  for (;;) {
    const { data, error } = await admin.storage.from(bucket).list(folder, { limit: 1000 });
    if (error) throw error;
    const paths = (data ?? []).filter((f: { id: string | null }) => f.id).map((f: { name: string }) => `${folder}/${f.name}`);
    if (!paths.length) return;
    const { error: removeError } = await admin.storage.from(bucket).remove(paths);
    if (removeError) throw removeError;
  }
}
