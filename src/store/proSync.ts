import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { accessFrom, grantFrom, handoffFrom, isLinkLive, syncServerClock, linkFrom, messageFrom, messageTo, noteFrom, noteTo, orgFrom, sessionFrom, sessionTo, staffFrom, taskFrom, taskTo } from '@/store/careMap';
import { licensedLink, orgPaid } from '@/lib/chatRelease';
import { isFamilyUnavailable, loadFamily, readAll, readAllIn, type NotifyEvent, type ProReads } from '@/store/sync';
import type { DrugTest, FamilyState, ProState, Scopes } from '@/types';

export interface StaffMembership {
  orgId: string;
  staffId: string;
  status: 'active' | 'pending';
  orgName?: string;
}

export async function findMyStaff(sb: SupabaseClient, userId: string, opts: { noRetry?: boolean } = {}): Promise<StaffMembership | null> {
  const read = sb.from('org_staff').select('id, org_id, status, organizations(name)').eq('user_id', userId).order('created_at').limit(1);
  const q = read as typeof read & { retry?: (enabled: boolean) => typeof read };
  // No automatic retries while the splash waits on this (see loadSynced): they would hold it about 7 s with no network.
  const { data, error } = await (opts.noRetry && typeof q.retry === 'function' ? q.retry(false) : read);
  if (error) throw error;
  const r = data?.[0] as Record<string, any> | undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!r) return null;
  const org = Array.isArray(r.organizations) ? r.organizations[0] : r.organizations;
  return { orgId: r.org_id, staffId: r.id, status: r.status, orgName: org?.name };
}

/** Everything a professional sees: their practice, team, and each consenting family (scoped by RLS). */
export interface PracticeLoadOptions {
  /**
   * What the professional is looking at now: a family whose read fails (network, server) keeps this copy while its link
   * is still live. Never a copy holding an edit the server rejected (a rollback passes the state from before it).
   */
  prev?: ProState | null;
  /** Called with the families that couldn't be read this time (kept from `prev` or dropped); not those refused. */
  onUnreadable?: (familyIds: string[]) => void;
  /** False once the caller no longer wants this read (a newer one replaced it, or the person signed out): it then
   *  starts no more families and fails with PracticeReadAbandoned. */
  isWanted?: () => boolean;
  /**
   * Given the families with a live link, the ones to read now; none given: all of them. Any other family keeps its copy
   * from `prev` (the practice's own rows and links are read every time). One with no copy, or whose link now shares
   * something else, is read regardless.
   */
  pickFamilies?: (familyIds: string[]) => Set<string>;
  /** Called with the families this load did read (not those it kept, or that failed). */
  onFamiliesRead?: (familyIds: string[]) => void;
}

/** A practice read stopped because its caller no longer wanted it (see PracticeLoadOptions.isWanted). */
export class PracticeReadAbandoned extends Error {
  constructor() {
    super('practice read no longer wanted');
    this.name = 'PracticeReadAbandoned';
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Shared before but not now: the family turned an area off, so an older copy may show what it no longer shares. */
const narrowed = (before: Scopes, now: Scopes) => (Object.keys(before) as (keyof Scopes)[]).some((k) => before[k] && !now[k]);

/** Families read at once: each is several requests, and a caseload read must not crowd out the professional's saves. */
export const FAMILIES_AT_ONCE = 3;
/**
 * A poll re-reads the families that waited longest, not the whole caseload (nothing says which changed): at least this
 * many a minute, and enough to get round everyone in FAMILIES_POLL_ROUND polls.
 */
export const FAMILIES_PER_POLL = 5;
export const FAMILIES_POLL_ROUND = 5;

/** The families a read should take: all of `must`, then, oldest read first, up to `batch` more. */
export function familiesToRead(familyIds: string[], must: ReadonlySet<string>, readAt: ReadonlyMap<string, number>, batch: number): Set<string> {
  const picked = new Set(familyIds.filter((id) => must.has(id)));
  const others = familyIds.filter((id) => !must.has(id)).sort((a, b) => (readAt.get(a) ?? 0) - (readAt.get(b) ?? 0));
  for (const id of others.slice(0, batch)) picked.add(id);
  return picked;
}
/** How many families beyond those that must be read a poll takes, for a caseload this size. */
export const pollBatch = (families: number) => Math.max(FAMILIES_PER_POLL, Math.ceil(families / FAMILIES_POLL_ROUND));

/**
 * One family's file, for a screen re-reading only that family. Null: the server refused it (see FamilyUnavailableError).
 * `licensed`: the family's link as the practice read has it (a family the practice's plan covers). It is read as the
 * caseload reads it (loadPractice), so the copy it replaces loses nothing: without it the family's release answers
 * aren't asked for, and every member would read as "hasn't answered the release yet".
 */
export async function loadProFamily(sb: SupabaseClient, familyId: string, userId: string, opts: { licensed?: boolean } = {}): Promise<FamilyState | null> {
  try {
    return await loadFamily(sb, familyId, userId, { coach: [], chatBlockedCount: 0 }, { care: false, asPro: true, licensed: !!opts.licensed });
  } catch (e) {
    if (isFamilyUnavailable(e)) return null;
    throw e;
  }
}

/** `fn` over `xs`, at most `limit` at a time; results in the order of `xs`. Starts no more once `wanted` says no. */
async function mapLimited<T, R>(xs: T[], limit: number, fn: (x: T) => Promise<R>, wanted: () => boolean = () => true): Promise<R[]> {
  const out = new Array<R>(xs.length);
  let next = 0;
  const worker = async () => {
    while (next < xs.length && wanted()) {
      const i = next++;
      out[i] = await fn(xs[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, xs.length) }, worker));
  return out;
}

export async function loadPractice(sb: SupabaseClient, m: StaffMembership, userId: string, local: Pick<ProState, 'assistant'>, opts: PracticeLoadOptions = {}): Promise<ProState> {
  const orgId = m.orgId;
  const wanted = opts.isWanted ?? (() => true);
  // The server's clock, once per practice load: which SOS links are still live is decided with it (serverClock.ts).
  const clock = syncServerClock(sb);
  const [org, staff, links, tasks, messages, sessions, notes, access] = await Promise.all([
    // Not '*': the staff code is readable by the owner only (org_staff_code).
    sb.from('organizations').select('id, name, kind, connect_code, is_crisis_line, brand_name, brand_logo_path, brand_primary, brand_accent, white_label_until, plan, plan_until, billing_period').eq('id', orgId).single(),
    // Every row, not the first max_rows (readAll): a busy practice's newest messages come last.
    readAll(() => sb.from('org_staff').select('*').eq('org_id', orgId), { order: { column: 'created_at' } }),
    readAll(() => sb.from('family_links').select('*').eq('org_id', orgId).eq('status', 'active')),
    readAll(() => sb.from('care_tasks').select('*').eq('org_id', orgId)),
    readAll(() => sb.from('care_messages').select('*').eq('org_id', orgId), { order: { column: 'at' } }),
    readAll(() => sb.from('care_sessions').select('*').eq('org_id', orgId), { order: { column: 'at' } }),
    readAll(() => sb.from('pro_notes').select('*').eq('org_id', orgId), { order: { column: 'created_at', ascending: false } }),
    sb.from('access_log').select('*').eq('org_id', orgId).order('at', { ascending: false }).limit(200),
  ]);
  // A failed read is not an empty list: publishing it hides urgent messages/tasks.
  for (const result of [org, staff, links, tasks, messages, sessions, notes, access]) {
    if (result.error) throw result.error;
  }
  await clock;
  // A practice that pays sees every area of the families its plan covers (personal items by release: chatRelease.ts).
  const paid = orgPaid(org.data ? orgFrom(org.data) : undefined);
  const linkList = (links.data ?? []).map(linkFrom).filter((l) => isLinkLive(l)).map((l) => licensedLink(l, paid));
  // Each family loads on its own: one that can't be read right now doesn't take the whole caseload down with it.
  // While its link is still live, the copy already on screen stays (a hiccup must not close the file a professional
  // has open, or lose what they were typing); with no earlier copy, or a link that ended, it drops out. The next load
  // tries it again. A family the server refused (the practice may no longer see it) drops out at once, earlier copy or not.
  const before = opts.prev && opts.prev.org.id === orgId ? new Map(opts.prev.cases.map((c) => [c.link.familyId, c])) : new Map<string, ProState['cases'][number]>();
  const unreadable: string[] = [];
  const read: string[] = [];
  const picked = opts.pickFamilies?.(linkList.map((l) => l.familyId));
  const proReads: ProReads = {};
  const loadedCases = await mapLimited(linkList, FAMILIES_AT_ONCE, async (link) => {
    const copy = before.get(link.familyId);
    if (picked && !picked.has(link.familyId) && copy && same(copy.link.scopes, link.scopes) && !!copy.link.licensed === !!link.licensed) return { link, family: copy.family };
    try {
      const family = await loadFamily(sb, link.familyId, userId, { coach: [], chatBlockedCount: 0 }, { care: false, asPro: true, proReads, licensed: !!link.licensed });
      read.push(link.familyId);
      return { link, family };
    } catch (e) {
      if (isFamilyUnavailable(e)) return null;
      unreadable.push(link.familyId);
      const kept = before.get(link.familyId);
      return kept && !narrowed(kept.link.scopes, link.scopes) ? { link, family: kept.family } : null;
    }
  }, wanted);
  if (!wanted()) throw new PracticeReadAbandoned();
  if (unreadable.length) opts.onUnreadable?.(unreadable);
  opts.onFamiliesRead?.(read);
  const cases = loadedCases.filter((c): c is NonNullable<typeof c> => c !== null);
  const activeFamilies = new Set(cases.map((c) => c.link.familyId));
  const mine = <T extends { familyId: string }>(xs: T[]) => xs.filter((x) => activeFamilies.has(x.familyId));
  // Handoffs this practice sent or received, and earlier practices' history it inherited (RLS decides what's readable).
  const famIds = [...activeFamilies];
  const [handoffs, grants, hTasks, hMsgs, hSessions, hNotes] = famIds.length
    ? await Promise.all([
        readAll(() => sb.from('care_handoffs').select('*'), { or: `from_org.eq.${orgId},to_org.eq.${orgId}`, order: { column: 'created_at', ascending: false } }),
        readAll(() => sb.from('care_history_access').select('*').eq('org_id', orgId), { key: ['family_id', 'source_org'] }),
        // The caseload's ids go IN_CHUNK at a time: all of them in one address could be too long for the server.
        readAllIn(famIds, (ids) => sb.from('care_tasks').select('*').in('family_id', ids).neq('org_id', orgId)),
        readAllIn(famIds, (ids) => sb.from('care_messages').select('*').in('family_id', ids).neq('org_id', orgId), { order: { column: 'at' } }),
        readAllIn(famIds, (ids) => sb.from('care_sessions').select('*').in('family_id', ids).neq('org_id', orgId), { order: { column: 'at' } }),
        readAllIn(famIds, (ids) => sb.from('pro_notes').select('*').in('family_id', ids).neq('org_id', orgId), { order: { column: 'created_at', ascending: false } }),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }, { data: [] }, { data: [] }, { data: [] }];
  for (const result of [handoffs, grants, hTasks, hMsgs, hSessions, hNotes]) {
    if ('error' in result && result.error) throw result.error;
  }
  return {
    version: 1,
    org: orgFrom(org.data!),
    meId: m.staffId,
    staff: (staff.data ?? []).map(staffFrom),
    cases,
    tasks: mine((tasks.data ?? []).map(taskFrom)),
    messages: mine((messages.data ?? []).map(messageFrom)),
    sessions: mine((sessions.data ?? []).map(sessionFrom)),
    notes: mine((notes.data ?? []).map(noteFrom)),
    access: (access.data ?? []).map(accessFrom),
    assistant: local.assistant,
    handoffs: (handoffs.data ?? []).map(handoffFrom),
    history: {
      grants: (grants.data ?? []).map(grantFrom),
      tasks: (hTasks.data ?? []).map(taskFrom),
      messages: (hMsgs.data ?? []).map(messageFrom),
      sessions: (hSessions.data ?? []).map(sessionFrom),
      notes: (hNotes.data ?? []).map(noteFrom),
    },
  };
}

/** Only the columns this edit changed: the practice's copy can be a minute old, and writing the whole row from it would
 *  undo what the family changed meanwhile (a task they ticked done). */
const changed = (old: Record<string, unknown>, now: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(now).filter(([k, v]) => k !== 'id' && !same(v, old[k])));

/**
 * A professional's update that comes back with no row changed nothing: the family disconnected (or the row was
 * removed) since this caseload was read, and RLS says nothing. It counts as a failed save, as on the family side
 * (changedRow in sync.ts, same message). Checked on the tables where staff read back every row they may update: the
 * SELECT and UPDATE policies of care_tasks, care_sessions and pro_notes both rest on pro_linked(family_id, org_id),
 * and drug_tests' staff UPDATE (pro_can_view / pro_org_can_view with 'tests') is covered by tests_read.
 */
const READ_BACK = new Set(['care_tasks', 'care_sessions', 'pro_notes', 'drug_tests']);
type UpdateQuery = PromiseLike<{ error: { message: string } | null }> & { select: (columns: string) => PromiseLike<{ error: { message: string } | null; data?: unknown }> };
function changedRow(table: string, q: UpdateQuery): PromiseLike<{ error: { message: string } | null }> {
  if (!READ_BACK.has(table)) return q;
  return Promise.resolve(q.select('id')).then((r) =>
    !r.error && Array.isArray(r.data) && r.data.length === 0 ? { ...r, error: { message: `not saved: no ${table} row was changed` } } : r,
  );
}

/** Write a professional's changes: tasks, messages, sessions, notes, and AI-coach guidance. */
export async function pushProDiff(sb: SupabaseClient, prev: ProState, next: ProState): Promise<{ errors: string[]; events: { event: NotifyEvent; id: string }[] }> {
  const ops: PromiseLike<{ error: { message: string } | null }>[] = [];
  const events: { event: NotifyEvent; id: string }[] = [];

  const diff = <T extends { id: string }>(a: T[], b: T[], table: string, to: (x: T) => Record<string, unknown>, opts: { insertOnly?: boolean; onInsert?: NotifyEvent } = {}) => {
    const before = new Map(a.map((x) => [x.id, x]));
    const after = new Set(b.map((x) => x.id));
    for (const x of b) {
      const old = before.get(x.id);
      if (!old) {
        ops.push(sb.from(table).insert(to(x)));
        if (opts.onInsert) events.push({ event: opts.onInsert, id: x.id });
      } else if (!opts.insertOnly && !same(to(old), to(x))) {
        const patch = changed(to(old), to(x));
        if (Object.keys(patch).length) ops.push(changedRow(table, sb.from(table).update(patch).eq('id', x.id)));
      }
    }
    if (!opts.insertOnly) for (const x of a) if (!after.has(x.id)) ops.push(sb.from(table).delete().eq('id', x.id));
  };

  // New tasks and messages are announced by database triggers, not from the phone.
  diff(prev.tasks, next.tasks, 'care_tasks', taskTo);
  diff(prev.messages, next.messages, 'care_messages', messageTo, { insertOnly: true });
  diff(prev.sessions, next.sessions, 'care_sessions', sessionTo);
  diff(prev.notes, next.notes, 'pro_notes', noteTo);

  // Drug tests a professional logs on a family (RLS: only families that share "tests").
  // Edits replace only the case they change, so a case that is the same object as before has nothing to send (this
  // runs on every edit, over every case's tests and chat).
  const prevCases = new Map(prev.cases.map((c) => [c.link.id, c]));
  for (const c of next.cases) {
    if (prevCases.get(c.link.id) === c) continue;
    // This professional's own tests, and any logged at this practice (also by a team member removed since): the ones
    // the practice can correct or remove (tests_update / tests_delete).
    // (Same rule as practiceCanCorrect in src/lib/drugTests.ts.)
    const orgId = next.org?.id;
    const editable = (x: DrugTest) => !x.labId && ((!!orgId && x.loggedByOrgId === orgId) || x.loggedByStaffId === next.meId);
    const before = new Map((prevCases.get(c.link.id)?.family.drugTests ?? []).filter((x) => x.loggedByStaffId || x.loggedByOrgId).map((x) => [x.id, x]));
    const testRow = (x: DrugTest) => ({ member_id: x.memberId, day: x.day, kind: x.kind, source: x.source, result: x.result, substances: x.substances, observed: x.observed, note: x.note ?? null });
    for (const x of c.family.drugTests) {
      const old = before.get(x.id);
      if (!old) {
        // New: only one this professional logs now.
        if (x.loggedByStaffId === next.meId && !x.labId) ops.push(sb.from('drug_tests').insert({ id: x.id, family_id: c.link.familyId, logged_by_staff: next.meId, ...testRow(x) }));
      } else if (editable(old) && JSON.stringify(old) !== JSON.stringify(x)) {
        const patch = changed(testRow(old), testRow(x));
        if (Object.keys(patch).length) ops.push(changedRow('drug_tests', sb.from('drug_tests').update(patch).eq('id', x.id)));
      }
    }
    const nowIds = new Set(c.family.drugTests.map((x) => x.id));
    for (const [id, x] of before) if (editable(x) && !nowIds.has(id)) ops.push(sb.from('drug_tests').delete().eq('id', id));
  }

  // Posts in a family's chat (only families that share chat; the server checks).
  for (const c of next.cases) {
    if (prevCases.get(c.link.id) === c) continue;
    const before = new Set((prevCases.get(c.link.id)?.family.chat ?? []).map((m) => m.id));
    for (const m of c.family.chat)
      if (!before.has(m.id) && m.senderStaffId === next.meId)
        ops.push(sb.from('chat_messages').insert({ id: m.id, family_id: c.link.familyId, sender_staff_id: next.meId, kind: 'message', text: m.text, reply_to: m.replyTo ?? null }));
  }

  const prevLinks = new Map(prev.cases.map((c) => [c.link.id, c.link]));
  for (const c of next.cases) {
    const old = prevLinks.get(c.link.id);
    if (!old) continue;
    // Only the field(s) this edit changed: the other keeps what's stored (a teammate may have changed it meanwhile).
    const fields = [...(old.guidance !== c.link.guidance ? ['guidance'] : []), ...(old.leadStaffId !== c.link.leadStaffId ? ['lead'] : [])];
    if (fields.length) {
      ops.push(sb.rpc('set_link_guidance', { p_link: c.link.id, p_guidance: c.link.guidance, p_lead: c.link.leadStaffId ?? null, p_fields: fields }));
    }
  }

  const results = await Promise.all(ops);
  const errors = results.map((r) => r.error?.message).filter((m): m is string => !!m);
  return { errors, events: errors.length ? [] : events };
}

/** The family a live change names, when it does (a delete sends only the row's key; org_staff has no family). */
const familyNamed = (payload: unknown): string | undefined => {
  const { new: now, old } = (payload ?? {}) as { new?: { family_id?: unknown }; old?: { family_id?: unknown } };
  const id = now?.family_id ?? old?.family_id;
  return typeof id === 'string' ? id : undefined;
};

/**
 * onChange hears the family a change names, if any; onStatus every channel status (e.g. SUBSCRIBED again after a
 * reconnect, when changes may have been missed).
 */
export function subscribePractice(sb: SupabaseClient, orgId: string, onChange: (familyId?: string) => void, onStatus?: (status: string) => void): RealtimeChannel {
  let ch = sb.channel(`org:${orgId}`);
  // pro_notes too: a teammate's note on a family shows without waiting for the minute poll.
  for (const table of ['family_links', 'care_tasks', 'care_messages', 'care_sessions', 'org_staff', 'care_history_access', 'pro_notes', 'chat_releases']) {
    ch = ch.on('postgres_changes', { event: '*', schema: 'public', table, filter: `org_id=eq.${orgId}` }, (payload) => onChange(familyNamed(payload)));
  }
  return ch.subscribe((status) => onStatus?.(status));
}
