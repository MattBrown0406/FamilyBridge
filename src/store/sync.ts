import { dayKey } from '@/lib/dates';
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { accessFrom, handoffFrom, serverNowMs, syncServerClock, linkFrom, messageFrom, messageTo, orgFrom, sessionFrom, staffFrom, taskFrom } from '@/store/careMap';
import { chat } from '@/data/features/chat';
import { appointments, checkIns, doseLogs, goals, medications, meetings, wins } from '@/data/features/daily';
import { finance } from '@/data/features/money';
import { mergeRelapsePlan } from '@/data/features/relapse';
import { num, opt, ts, type Feature, type Row, type Spec } from '@/data/features/spec';
import { isMissingColumn } from '@/data/familyStart';
import type {
  FamilyCare, FamilyFocus,
  AgendaItem, AlignmentResponse, AlignmentRound, Ask, CareContact, ChatRelease, ConversationLog, DrugTest, FamilyInsight,
  FamilyMeetingRecord, FamilyScript, FamilyState, Boundary, InterventionLetter, Member, Pact, PactSignature,
  ProgramProgress, RelapsePlan, TreatmentPlan, TrustStep,
  FamilyMoment, NaloxoneKit, OutreachMessage, SafetyTraining, WarningObservation,
  FamilyDocument, InfoRelease, LocationCheckin, LocationRequest, LocationSharing,
} from '@/types';

// The money, chat and daily-life specs live with their features (src/data/features, 7.0 data layer); the rest are here.
export { moneyProofFrom } from '@/data/features/money';
export type { Spec } from '@/data/features/spec';

// Kept here (not imported from types) so sync.ts loads without runtime deps on '@/types'; matches FAMILY_FOCUSES.
const FOCUSES: readonly string[] = ['safety', 'treatment', 'talking', 'money', 'boundaries', 'relapse', 'myself'];

const boundaries: Spec<Boundary> = {
  table: 'boundaries',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, owner_id: x.ownerId, category: x.category, if_text: x.ifText, then_text: x.thenText, agreements: x.agreements, log: x.log }),
  fromRow: (r) => ({ id: r.id, ownerId: r.owner_id, category: r.category, ifText: r.if_text, thenText: r.then_text, agreements: r.agreements ?? {}, log: r.log ?? [] }),
};
const agenda: Spec<AgendaItem> = {
  table: 'agenda_items',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, added_by: x.addedBy, text: x.text, done: x.done, source: x.source ?? 'manual', helpers_only: !!x.helpersOnly }),
  fromRow: (r) => ({ id: r.id, addedBy: r.added_by, text: r.text, done: r.done, source: r.source, helpersOnly: !!r.helpers_only }),
};
const careTeam: Spec<CareContact> = {
  table: 'care_contacts',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, name: x.name, role: x.role, phone: x.phone ?? null, for_member_id: x.forMemberId ?? null }),
  fromRow: (r) => ({ id: r.id, name: r.name, role: r.role, phone: opt(r.phone), forMemberId: opt(r.for_member_id) }),
};

const drugTests: Spec<DrugTest> = {
  table: 'drug_tests',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, member_id: x.memberId, day: x.day, kind: x.kind, source: x.source, result: x.result, substances: x.substances, observed: x.observed, note: x.note ?? null, logged_by_member: x.loggedByMemberId ?? null, logged_by_staff: x.loggedByStaffId ?? null }),
  fromRow: (r) => ({ id: r.id, memberId: r.member_id, day: r.day, kind: r.kind, source: r.source, result: r.result, substances: r.substances ?? [], observed: r.observed, note: opt(r.note), loggedByMemberId: opt(r.logged_by_member), loggedByStaffId: opt(r.logged_by_staff), loggedByOrgId: opt(r.logged_by_org), labId: opt(r.lab_id), externalRef: opt(r.external_ref), reportUrl: opt(r.report_url), createdAt: ts(r.created_at)! }),
};
const letters: Spec<InterventionLetter> = {
  table: 'intervention_letters',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, author_id: x.authorId, recipient: x.recipient, body: x.body, status: x.status, share_family: x.shareFamily, share_pro: x.sharePro, feedback: x.feedback ?? null }),
  fromRow: (r) => ({ id: r.id, authorId: r.author_id, recipient: r.recipient, body: r.body, status: r.status, shareFamily: r.share_family, sharePro: r.share_pro, feedback: opt(r.feedback), updatedAt: ts(r.updated_at)! }),
};
const conversations: Spec<ConversationLog> = {
  table: 'conversation_logs',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, member_id: x.memberId, day: x.day, channel: x.channel, their_mood: x.theirMood, help_mentioned: x.helpMentioned, summary: x.summary, source: x.source }),
  fromRow: (r) => ({ id: r.id, memberId: r.member_id, ...(r.created_at ? { createdAt: ts(r.created_at) } : {}), day: r.day, channel: r.channel, theirMood: r.their_mood, helpMentioned: r.help_mentioned, summary: r.summary, source: r.source }),
};

/* ---------- Together ---------- */
const alignment: Spec<AlignmentResponse> = {
  table: 'alignment_responses',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, member_id: x.memberId, round: x.round, answers: x.answers, need: x.need, share_need: x.shareNeed, updated_at: x.updatedAt }),
  fromRow: (r) => ({ id: r.id, memberId: r.member_id, round: r.round, answers: r.answers ?? {}, need: r.need ?? '', shareNeed: !!r.share_need, updatedAt: ts(r.updated_at)! }),
};
const asks: Spec<Ask> = {
  table: 'asks',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, member_id: x.memberId, kind: x.kind, note: x.note, amount: x.amount ?? null, response: x.response }),
  fromRow: (r) => ({ id: r.id, memberId: r.member_id, kind: r.kind, note: r.note ?? '', amount: r.amount === null || r.amount === undefined ? undefined : Number(r.amount), response: r.response, createdAt: ts(r.created_at)! }),
};
const pacts: Spec<Pact> = {
  table: 'family_pacts',
  key: (x) => x.id,
  // The server sets the version (every change is a new version to sign) and who changed it.
  toRow: (x, f) => ({ id: x.id, family_id: f, body: x.body }),
  // pact_versioning moves the version on with every body change, as the screens do locally (pact.tsx, meeting-run.tsx).
  updateMatch: (old) => ({ version: old.version }),
  fromRow: (r) => ({ id: r.id, body: { goal: '', will: [], wont: [], answers: {}, invitation: '', ...(r.body ?? {}) }, version: r.version, updatedBy: opt(r.updated_by), updatedAt: ts(r.updated_at)! }),
};
const signatures: Spec<PactSignature> = {
  table: 'pact_signatures',
  key: (x) => x.id,
  // The server stamps the version being signed (always the current pact).
  toRow: (x, f) => ({ id: x.id, family_id: f, member_id: x.memberId, version: x.version, signed_at: x.signedAt }),
  fromRow: (r) => ({ id: r.id, memberId: r.member_id, version: r.version, signedAt: ts(r.signed_at)! }),
};
const scripts: Spec<FamilyScript> = {
  table: 'family_scripts',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, kind: x.kind, situation: x.situation, words: x.words, created_by: x.createdBy ?? null }),
  fromRow: (r) => ({ id: r.id, kind: r.kind, situation: r.situation, words: r.words, createdBy: opt(r.created_by), createdAt: ts(r.created_at)! }),
};
const treatmentPlans: Spec<TreatmentPlan> = {
  table: 'treatment_plans',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, data: x.data, updated_at: x.updatedAt }),
  // Only the app writes treatment_plans, and every save sends updated_at (millisecond ISO, as ts() reads it back).
  updateMatch: (old) => ({ updated_at: old.updatedAt }),
  fromRow: (r) => ({ id: r.id, data: { options: [], insurance: '', driver: '', bag: [], invitation: '', ...(r.data ?? {}) }, updatedAt: ts(r.updated_at)! }),
};
const trustSteps: Spec<TrustStep> = {
  table: 'trust_steps',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, title: x.title, requirement: x.requirement, days: x.days ?? null, status: x.status, agreements: x.agreements, created_by: x.createdBy ?? null }),
  fromRow: (r) => ({ id: r.id, title: r.title, requirement: r.requirement ?? '', days: opt(r.days), status: r.status, agreements: r.agreements ?? {}, earnedAt: ts(r.earned_at), createdBy: opt(r.created_by), createdAt: ts(r.created_at)! }),
};
const progress: Spec<ProgramProgress> = {
  table: 'program_progress',
  key: (x) => `${x.memberId}|${x.lesson}`,
  toRow: (x, f) => ({ family_id: f, member_id: x.memberId, lesson: x.lesson, done_at: x.doneAt }),
  fromRow: (r) => ({ memberId: r.member_id, lesson: r.lesson, doneAt: ts(r.done_at)! }),
  insertOnly: true,
  sameRowSaved: true,
  deleteMatch: (x) => ({ member_id: x.memberId, lesson: x.lesson }),
};
const familyMeetings: Spec<FamilyMeetingRecord> = {
  table: 'family_meetings',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, held_at: x.heldAt, topic: x.topic, decisions: x.decisions, attendees: x.attendees, created_by: x.createdBy ?? null }),
  fromRow: (r) => ({ id: r.id, heldAt: ts(r.held_at)!, topic: r.topic ?? '', decisions: r.decisions ?? [], attendees: r.attendees ?? [], createdBy: opt(r.created_by) }),
};

/* ---------- Family safety ---------- */
const moments: Spec<FamilyMoment> = {
  table: 'family_moments',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, member_id: x.memberId, situation: x.situation, note: x.note, told_family: x.toldFamily }),
  fromRow: (r) => ({ id: r.id, memberId: r.member_id, situation: r.situation, note: r.note ?? '', toldFamily: !!r.told_family, createdAt: ts(r.created_at)! }),
};
const outreach: Spec<OutreachMessage> = {
  table: 'outreach_messages',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, member_id: x.memberId, channel: x.channel, body: x.body, sent_at: x.sentAt }),
  fromRow: (r) => ({ id: r.id, memberId: r.member_id, ...(r.created_at ? { createdAt: ts(r.created_at) } : {}), channel: r.channel, body: r.body ?? '', sentAt: ts(r.sent_at)! }),
};
const observations: Spec<WarningObservation> = {
  table: 'warning_observations',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, member_id: x.memberId, sign: x.sign, note: x.note, self_report: x.selfReport }),
  fromRow: (r) => ({ id: r.id, memberId: r.member_id, sign: r.sign, note: r.note ?? '', selfReport: !!r.self_report, createdAt: ts(r.created_at)! }),
};
const naloxoneKits: Spec<NaloxoneKit> = {
  table: 'naloxone_kits',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, holder_id: x.holderId ?? null, location: x.location, expires_on: x.expiresOn ?? null, kind: x.kind, created_by: x.createdBy ?? null }),
  fromRow: (r) => ({ id: r.id, holderId: opt(r.holder_id), location: r.location ?? '', expiresOn: opt(r.expires_on), kind: r.kind, createdBy: opt(r.created_by), createdAt: ts(r.created_at)! }),
};
const training: Spec<SafetyTraining> = {
  table: 'safety_training',
  key: (x) => `${x.memberId}|${x.kind}`,
  toRow: (x, f) => ({ family_id: f, member_id: x.memberId, kind: x.kind, done_at: x.doneAt }),
  fromRow: (r) => ({ memberId: r.member_id, kind: r.kind, doneAt: ts(r.done_at)! }),
  insertOnly: true,
  sameRowSaved: true,
  deleteMatch: (x) => ({ member_id: x.memberId, kind: x.kind }),
};

/* ---------- Location check-ins ---------- */
const locationSharing: Spec<LocationSharing> = {
  table: 'location_sharing',
  key: (x) => x.memberId,
  toRow: (x, f) => ({ family_id: f, member_id: x.memberId }),
  fromRow: (r) => ({ memberId: r.member_id, since: ts(r.created_at)! }),
  // On is a row, off is no row: nothing to edit, and another phone of theirs may have saved the same choice first.
  insertOnly: true,
  sameRowSaved: true,
  deleteMatch: (x) => ({ member_id: x.memberId }),
};
const locationRequests: Spec<LocationRequest> = {
  table: 'location_requests',
  key: (x) => x.id,
  // The server sets when it was asked, when it lapses and when it was answered.
  toRow: (x, f) => ({ id: x.id, family_id: f, requester_id: x.requesterId, target_id: x.targetId, note: x.note, status: x.status, lat: x.lat ?? null, lng: x.lng ?? null, accuracy_m: x.accuracyM ?? null, place: x.place ?? null }),
  fromRow: (r) => ({ id: r.id, requesterId: r.requester_id, targetId: r.target_id, note: r.note ?? '', status: r.status, createdAt: ts(r.created_at)!, expiresAt: ts(r.expires_at)!, respondedAt: ts(r.responded_at), lat: num(r.lat), lng: num(r.lng), accuracyM: num(r.accuracy_m), place: opt(r.place) }),
  // Taking a request back only while nobody has answered it: one answered meanwhile comes back instead of vanishing here.
  deleteMatch: (x) => ({ id: x.id, status: 'pending' }),
  deleteReadBack: () => true,
};
const locationCheckins: Spec<LocationCheckin> = {
  table: 'location_checkins',
  key: (x) => x.id,
  // The server stamps both times with its own clock.
  toRow: (x, f) => ({ id: x.id, family_id: f, member_id: x.memberId, kind: x.kind, meeting_log_id: x.meetingLogId ?? null, label: x.label, lat: x.lat ?? null, lng: x.lng ?? null, accuracy_m: x.accuracyM ?? null, place: x.place ?? null, out_lat: x.outLat ?? null, out_lng: x.outLng ?? null, out_place: x.outPlace ?? null }),
  fromRow: (r) => ({ id: r.id, memberId: r.member_id, kind: r.kind, meetingLogId: opt(r.meeting_log_id), label: r.label ?? '', at: ts(r.at)!, lat: num(r.lat), lng: num(r.lng), accuracyM: num(r.accuracy_m), place: opt(r.place), outAt: ts(r.out_at), outLat: num(r.out_lat), outLng: num(r.out_lng), outPlace: opt(r.out_place) }),
};

/* ---------- Documents and releases ---------- */
const documents: Spec<FamilyDocument> = {
  table: 'family_documents',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, uploaded_by: x.uploadedBy, title: x.title, category: x.category, path: x.path, mime: x.mime, size_bytes: x.sizeBytes, audience: x.audience, share_pro: x.sharePro }),
  fromRow: (r) => ({ id: r.id, uploadedBy: r.uploaded_by, title: r.title, category: r.category, path: r.path, mime: r.mime, sizeBytes: Number(r.size_bytes) || 0, audience: r.audience, sharePro: !!r.share_pro, createdAt: ts(r.created_at)! }),
  // A delete the policy refuses changes no rows and answers no error: read back, so it isn't taken for done.
  deleteReadBack: () => true,
};
const releases: Spec<InfoRelease> = {
  table: 'info_releases',
  key: (x) => x.id,
  // Signed once (the server stamps when); afterwards only revoked_at changes, and the server stamps that too.
  toRow: (x, f) => ({ id: x.id, family_id: f, signer_id: x.signerId, org_id: x.orgId ?? null, provider: x.provider, recipients: x.recipients, recipient_names: x.recipientNames, info: x.info, purpose: x.purpose, expires_on: x.expiresOn, signed_name: x.signedName, revoked_at: x.revokedAt ?? null, form_version: x.formVersion }),
  fromRow: (r) => ({ id: r.id, signerId: r.signer_id, orgId: opt(r.org_id), provider: r.provider, recipients: r.recipients ?? [], recipientNames: r.recipient_names ?? '', info: r.info ?? [], purpose: r.purpose ?? '', expiresOn: r.expires_on, signedName: r.signed_name, signedAt: ts(r.signed_at)!, revokedAt: ts(r.revoked_at), formVersion: Number(r.form_version) || 1 }),
};

const COLLECTIONS = {
  financeRequests: finance, meetings, appointments, medications, doseLogs, chat, boundaries, goals, agenda, wins, checkIns, careTeam, drugTests, letters, conversations,
  alignment, asks, pacts, signatures, scripts, treatmentPlans, trustSteps, progress, familyMeetings,
  moments, outreach, observations, naloxoneKits, training,
  locationSharing, locationRequests, locationCheckins, documents, releases,
} as const;
type CollKey = keyof typeof COLLECTIONS;
const KEYS = Object.keys(COLLECTIONS) as CollKey[];
export const SYNCED_TABLES = [
  'families', 'family_members', 'family_subscriptions', 'family_links', 'care_handoffs', 'care_tasks', 'care_messages', 'care_sessions', 'access_log', 'family_insights', 'chat_releases', 'lab_kits',
  ...KEYS.map((k) => COLLECTIONS[k].table),
];

/** Family events that trigger a push notification to the rest of the family (see functions/notify). */
export type NotifyEvent =
  | 'member_pending'
  | 'finance_request'
  | 'finance_vote'
  | 'finance_receipt'
  | 'finance_receipt_decision'
  | 'pause'
  | 'appointment_missed'
  | 'win'
  | 'boundary_proposed'
  | 'care_message'
  | 'care_task'
  | 'crisis_started'
  | 'ask'
  | 'pact_updated'
  | 'trust_earned'
  | 'moment'
  | 'warning_sign'
  | 'came_home'
  | 'location_request'
  | 'location_answer';

/** How many of a practice's newest access-log rows the family reads (its page shows the newest 15). */
export const ACCESS_PER_PRACTICE = 30;

/** The family's side of its professional relationships (links, practices, shared workspace). */
export async function loadCare(sb: SupabaseClient, familyId: string, signal?: AbortSignal): Promise<FamilyCare> {
  const sig = <Q,>(q: Q) => withSignal(q, signal);
  const { data: linkRows, error } = await sig(sb.from('family_links').select('*').eq('family_id', familyId));
  if (error) throw error;
  const links = (linkRows ?? []).map(linkFrom);
  const orgIds = [...new Set(links.map((l) => l.orgId))];
  const readHandoffs = () => readAll(() => sig(sb.from('care_handoffs').select('*').eq('family_id', familyId)), { order: { column: 'created_at', ascending: false } });
  if (!orgIds.length) {
    // No practice now, but a referral can still wait for the family: one from a practice that was deleted since
    // (its link went with it, from_org is null, the referral is still pending), which only the family can decide.
    const handoffs = await readHandoffs();
    if (handoffs.error) throw handoffs.error;
    return { links: [], orgs: [], staff: [], tasks: [], messages: [], sessions: [], access: [], handoffs: (handoffs.data ?? []).map(handoffFrom) };
  }
  // Who opened the family's file, newest first, for each practice it is connected with now (a practice's page lists
  // its own): read practice by practice. One list of the family's newest rows let a busy practice's entries push
  // another's out, and that one's page then said "No one has opened your file yet".
  const accessOrgs = [...new Set(links.filter((l) => l.status === 'active').map((l) => l.orgId))];
  const readAccess = async (): Promise<{ data: Row[] | null; error: ReadError | null }> => {
    const parts = await Promise.all(accessOrgs.map((org) =>
      sig(sb.from('access_log').select('*').eq('family_id', familyId).eq('org_id', org).order('at', { ascending: false }).limit(ACCESS_PER_PRACTICE))));
    const failed = parts.find((r) => r.error);
    if (failed) return { data: null, error: failed.error };
    return { data: parts.flatMap((r) => (r.data ?? []) as Row[]).sort((a, b) => String(b.at).localeCompare(String(a.at))), error: null };
  };
  const [orgs, staff, tasks, messages, sessions, access, handoffs] = await Promise.all([
    sig(sb.from('organizations').select('id, name, kind, is_crisis_line, brand_name, brand_logo_path, brand_primary, brand_accent, white_label_until, plan, plan_until, billing_period').in('id', orgIds)),
    sig(sb.from('org_staff').select('id, org_id, name, title, role, status').in('org_id', orgIds).eq('status', 'active')),
    // Every row, not the first max_rows (readAll): the newest messages come last.
    readAll(() => sig(sb.from('care_tasks').select('*').eq('family_id', familyId))),
    readAll(() => sig(sb.from('care_messages').select('*').eq('family_id', familyId)), { order: { column: 'at' } }),
    readAll(() => sig(sb.from('care_sessions').select('*').eq('family_id', familyId)), { order: { column: 'at' } }),
    readAccess(),
    readHandoffs(),
  ]);
  // A failed read is not an empty list (it would hide messages and tasks); the caller keeps what it had.
  for (const result of [orgs, staff, tasks, messages, sessions, access, handoffs]) {
    if (result.error) throw result.error;
  }
  return {
    links,
    orgs: (orgs.data ?? []).map(orgFrom),
    staff: (staff.data ?? []).map(staffFrom),
    tasks: (tasks.data ?? []).map(taskFrom),
    messages: (messages.data ?? []).map(messageFrom),
    sessions: (sessions.data ?? []).map(sessionFrom),
    access: (access.data ?? []).map(accessFrom),
    handoffs: (handoffs.data ?? []).map(handoffFrom),
  };
}

/** Local-only parts of state that never go to the server. */
export type LocalPart = Pick<FamilyState, 'coach' | 'chatBlockedCount'>;

export interface Membership {
  familyId: string;
  memberId: string;
  status: 'active' | 'pending';
  familyName?: string;
}

export async function findMyFamily(sb: SupabaseClient, userId: string, opts: { noRetry?: boolean } = {}): Promise<Membership | null> {
  const read = sb.from('family_members').select('id, family_id, status').eq('user_id', userId).order('created_at').limit(1);
  const { data, error } = await (opts.noRetry ? withoutRetry(read) : read);
  if (error) throw error;
  const r = data?.[0] as Row | undefined;
  if (!r) return null;
  if (r.status !== 'pending') return { familyId: r.family_id, memberId: r.id, status: r.status };
  // Someone waiting for approval can't read the family itself — only its name, for the waiting screen.
  const { data: pending } = await sb.rpc('my_pending_family');
  const fam = (pending as Row[] | null)?.find((p) => p.family_id === r.family_id);
  return { familyId: r.family_id, memberId: r.id, status: r.status, familyName: fam?.family_name };
}

export interface LoadOptions {
  /** Load the family's side of its professional relationships (families do; professionals don't). */
  care?: boolean;
  /** What was showing before: kept if the care read fails, so a hiccup never looks like "no professionals". */
  prevCare?: FamilyCare;
  /** Called when the care read failed (prevCare kept, or none): that part of the read is not the server's copy. */
  onCareUnreadable?: () => void;
  /** A professional reading a family they work with: only what the family shares (pro_family). */
  asPro?: boolean;
  /** The whole read gives up (like a dropped connection) after this long; none: only each request's own timeout. */
  deadlineMs?: number;
  /** What a practice's reads share, so a caseload asks for each once (see ProReads). */
  proReads?: ProReads;
  /** A practice reading a family its plan covers: the family's release answers are read too (otherwise there are none). */
  licensed?: boolean;
}

/** Shared by the family reads of one practice load. */
export interface ProReads {
  /** This server has no load_family_bundle: the other families don't ask again. */
  noBundle?: boolean;
  /** The labs on offer (active_labs): the same list for every family. */
  labs?: PromiseLike<{ data: unknown; error: ReadError | null }>;
}

/** This query, cancelled with `signal`. A test's stand-in client may not have the method; it then just runs. */
function withSignal<Q>(q: Q, signal?: AbortSignal): Q {
  const b = q as { abortSignal?: (s: AbortSignal) => Q };
  return signal && typeof b.abortSignal === 'function' ? b.abortSignal(signal) : q;
}
/** This query with no automatic retries (the client backs off for about 7 s on a request that fails at once). */
function withoutRetry<Q>(q: Q): Q {
  const b = q as { retry?: (enabled: boolean) => Q };
  return typeof b.retry === 'function' ? b.retry(false) : q;
}

/**
 * The parts of one family read. supabase-js answers a failed request with { error } rather than throwing, so a plain
 * Promise.all waits for every request first: on a dead connection, for each to time out in turn, four at a time (over
 * three minutes, holding the write queue when it is a failed save's read back). Here the first part that can't be
 * accepted stops the read: `race` rejects with it at once, and the requests still out or queued are cancelled.
 */
function readTogether(deadlineMs?: number) {
  const controller = new AbortController();
  let reject!: (e: unknown) => void;
  const failed = new Promise<never>((_, r) => { reject = r; });
  failed.catch(() => {});
  const stop = (e: unknown) => {
    reject(e);
    controller.abort();
  };
  const timer = deadlineMs ? setTimeout(() => stop(new Error('Network request failed: the read took too long')), deadlineMs) : null;
  return {
    signal: controller.signal,
    stop,
    /** `problem` says what is wrong with an answer (by default its error); anything it returns stops the read. */
    required<T extends { error: unknown }>(read: PromiseLike<T>, problem: (r: T) => unknown = (r) => r.error): Promise<T> {
      return Promise.resolve(read).then((r) => {
        const wrong = problem(r);
        if (wrong) stop(wrong);
        return r;
      });
    },
    race: <T,>(work: PromiseLike<T>): Promise<T> => Promise.race([work, failed]),
    done: () => { if (timer) clearTimeout(timer); },
  };
}

/**
 * The server refused this family: pro_family gave nothing because the practice may not see it now (its link ended
 * server-side, e.g. an SOS link past its end while the device clock lags, or the family stopped sharing). Unlike a
 * transport error, an older copy must not stay on screen.
 */
export class FamilyUnavailableError extends Error {
  readonly code = 'family_unavailable';
  constructor() {
    super('family not available');
    this.name = 'FamilyUnavailableError';
  }
}
/** A read the server refused (see FamilyUnavailableError), told apart from a network or server failure. */
export const isFamilyUnavailable = (e: unknown): e is FamilyUnavailableError =>
  e instanceof Error && (e as { code?: unknown }).code === 'family_unavailable';

const NO_RELAPSE_PLAN = { warningSigns: [], steps: [], whatWeWillNotDo: [] };
const DEFAULT_RULES = { monthlyCap: 600, noCash: true, requireReceipt: true, approvalsNeeded: 2 };

export async function loadFamily(sb: SupabaseClient, familyId: string, userId: string, local: LocalPart, opts: LoadOptions = {}): Promise<FamilyState> {
  const reads = readTogether(opts.deadlineMs);
  try {
    return await readFamily(sb, familyId, userId, local, opts, reads);
  } finally {
    reads.done();
  }
}

/** The labs on offer, asked for once per practice load (not cancelled with one family's read). A failure isn't kept. */
function sharedLabs(sb: SupabaseClient, shared: ProReads): NonNullable<ProReads['labs']> {
  shared.labs ??= Promise.resolve(sb.rpc('active_labs')).then((r) => {
    if (r.error) shared.labs = undefined;
    return r;
  });
  return shared.labs;
}

/** A professional's family tables: one request (load_family_bundle), or table by table on a server without it. */
async function proCollections(sb: SupabaseClient, familyId: string, shared: ProReads, reads: ReadsTogether, readTable: (k: CollKey) => Promise<ReadResult>): Promise<ReadResult[]> {
  let bundle: Row | null = null;
  if (!shared.noBundle) {
    // SECURITY INVOKER, so each table answers under the same row security as its own read.
    const { data, error } = await withSignal(sb.rpc('load_family_bundle', { fid: familyId }), reads.signal);
    if (error && !isMissingOnServer(error)) {
      reads.stop(error);
      return [];
    }
    if (error) shared.noBundle = true;
    else if (data && typeof data === 'object' && !Array.isArray(data)) bundle = data as Row;
  }
  // A table the answer doesn't have (a bundle older than this app) is read by itself, never taken for an empty one.
  return Promise.all(KEYS.map((k) => {
    const rows = bundle?.[COLLECTIONS[k].table];
    return Array.isArray(rows) ? { data: rows as Row[], error: null } : readTable(k);
  }));
}

type ReadsTogether = ReturnType<typeof readTogether>;

/**
 * A table's rows in the order they were made (created_at, then id), when every row says when. The family's tables are
 * read with no order, so the database hands rows back as they lie on disk, and a row that was just updated (a boundary
 * someone agreed to, a naloxone kit whose date changed, a signed line of the pact's words) moves to the end: its card
 * jumped down the list right after the tap. Lists the screens show as read now stay put. A table with no created_at
 * (goals, the agenda, care contacts) keeps the server's order, as before.
 */
export function inSavedOrder(rows: Row[]): Row[] {
  if (rows.length < 2 || !rows.every((r) => typeof r?.created_at === 'string' && !Number.isNaN(Date.parse(r.created_at)))) return rows;
  return rows
    .map((r, i) => ({ r, i, at: Date.parse(r.created_at) }))
    .sort((a, b) => a.at - b.at || String(a.r.created_at).localeCompare(String(b.r.created_at)) || String(a.r.id ?? '').localeCompare(String(b.r.id ?? '')) || a.i - b.i)
    .map((x) => x.r);
}

async function readFamily(sb: SupabaseClient, familyId: string, userId: string, local: LocalPart, opts: LoadOptions, reads: ReadsTogether): Promise<FamilyState> {
  const sig = <Q,>(q: Q) => withSignal(q, reads.signal);
  // A failed read counts unless the server just doesn't have that table or function (read as none: rowsOrMissing).
  const unlessMissing = (r: { error: { code?: string } | null }) => (isMissingOnServer(r.error) ? null : r.error);
  const carePromise = (opts.care ?? !opts.asPro) ? loadCare(sb, familyId, reads.signal).catch(() => { opts.onCareUnreadable?.(); return opts.prevCare; }) : Promise.resolve(undefined);
  // The combined Alignment Check map (family helpers and professionals with the plan; the person in recovery gets nothing).
  const alignmentPromise = loadAlignmentMap(sb, familyId, reads.signal);
  // Awaited at the end; a failure stops the rest of the read like any other part's.
  alignmentPromise.catch(reads.stop);
  // The server's clock, with the family's other reads (a practice reads it once for its whole caseload): link expiry
  // and plan dates are compared with it, not with a phone clock that may be off (serverClock.ts). Never fails.
  const clock = opts.asPro ? Promise.resolve() : syncServerClock(sb);
  const readTable = (k: CollKey) => reads.required(readAll(() => sig(sb.from(COLLECTIONS[k].table).select('*').eq('family_id', familyId))));
  const shared = opts.proReads ?? {};
  const [fam, mem, sub, ins, labs, kits, rel, rest] = await reads.race(Promise.all([
    // No data and no error: pro_family refused this family, and the rest of the read has no use.
    reads.required(sig(opts.asPro ? sb.rpc('pro_family', { fid: familyId }) : sb.from('families').select('*').eq('id', familyId).single()), (r) => r.error ?? (r.data ? null : new FamilyUnavailableError())),
    reads.required(sig(sb.from('family_members').select('*').eq('family_id', familyId).order('created_at'))),
    // Own subscription, or Family Plus included by a practice (see family_plan_status).
    reads.required(sig(sb.rpc('family_plan_status', { p_family: familyId }))),
    // Readable by family helpers (never the person in recovery) and by professionals the family shares chat with.
    reads.required(sig(sb.from('family_insights').select('id, created_at, trigger, data').eq('family_id', familyId).order('created_at', { ascending: false }).limit(5)), unlessMissing),
    reads.required(opts.proReads ? sharedLabs(sb, opts.proReads) : sig(sb.rpc('active_labs')), unlessMissing),
    reads.required(readAll(() => sig(sb.from('lab_kits').select('*').eq('family_id', familyId)), { order: { column: 'created_at', ascending: false } }), unlessMissing),
    // Each member's answer to the release of a practice that pays for the family (the family and that practice read them).
    // A practice has none to read for a family it doesn't pay for: no request then (a caseload asks for little per family).
    opts.asPro && !opts.licensed
      ? Promise.resolve({ data: [], error: null })
      : reads.required(readAll(() => sig(sb.from('chat_releases').select('*').eq('family_id', familyId)), { order: { column: 'answered_at' } }), unlessMissing),
    // Every row, not the first max_rows: a family with years of dose logs or check-ins must still read today's.
    opts.asPro ? proCollections(sb, familyId, shared, reads, readTable) : Promise.all(KEYS.map(readTable)),
  ]));
  if (fam.error) throw fam.error;
  if (!fam.data) throw new FamilyUnavailableError();
  if (mem.error) throw mem.error;
  // A failed plan lookup must not look like "free" (a paying family would be shown upgrade prompts).
  if (sub.error) throw sub.error;
  // Nor may a failed insights or lab read look like none (the latest insight, or a practice's open-window signal, would
  // vanish). Only a server too old to have the table or function reads as empty.
  const insRows = rowsOrMissing(ins);
  const labRows = rowsOrMissing(labs);
  const kitRows = rowsOrMissing(kits);
  const releaseRows = rowsOrMissing(rel);
  const f = fam.data as Row;
  const allRows = (mem.data ?? []) as Row[];
  const toMember = (r: Row): Member => ({ id: r.id, name: r.name, role: r.role, relation: r.relation, color: r.color, userId: opt(r.user_id), status: r.status, ...(r.left_at ? { left: true } : {}) });
  const memberRows = allRows.filter((r) => r.status !== 'pending');
  const members: Member[] = memberRows.map(toMember);
  const pendingMembers = allRows.filter((r) => r.status === 'pending').map(toMember);
  const plan = (sub.data ?? {}) as Row;
  const planStatus = { ownUntil: ts(plan.own_until), sponsorOrg: opt(plan.sponsor_org), sponsorOrgId: opt(plan.sponsor_org_id), sponsorUntil: ts(plan.sponsor_until) };
  await reads.race(clock);
  // family_plan_status returns these only while they're after the server's now(); checked again with the same clock.
  const future = (v?: string) => !!v && new Date(v).getTime() > serverNowMs();
  const me = memberRows.find((r) => r.user_id === userId);
  const collections = {} as Record<CollKey, unknown[]>;
  KEYS.forEach((k, i) => {
    const res = rest[i];
    if (res.error) throw res.error;
    collections[k] = inSavedOrder((res.data ?? []) as Row[]).map((r) => (COLLECTIONS[k] as Spec<unknown>).fromRow(r));
  });
  return {
    version: 1,
    familyId,
    inviteCode: f.invite_code,
    familyName: f.name,
    currentMemberId: me?.id ?? members[0]?.id ?? '',
    // No saved day (a family that signed up while still using): nothing is counted. The fallback is only a default for
    // the date setting and is never written back on its own.
    recoveryStartDay: f.recovery_start_day ?? dayKey(),
    recoveryStartSaved: f.recovery_start_day ?? null,
    members,
    pendingMembers,
    premium: future(planStatus.ownUntil) || future(planStatus.sponsorUntil),
    plan: planStatus,
    // A professional only gets these when the family shares money / plan.
    financeRules: f.finance_rules ?? DEFAULT_RULES,
    financeRulesChangedBy: opt(f.finance_rules_changed_by),
    financeRulesChangedAt: ts(f.finance_rules_changed_at),
    meetingGoals: Object.fromEntries(memberRows.map((r) => [r.id, r.meeting_goal ?? 0])),
    relapsePlan: f.relapse_plan ?? NO_RELAPSE_PLAN,
    nextFamilyMeeting: ts(f.next_family_meeting),
    insightsEnabled: !!f.insights_enabled,
    stage: f.stage === 'treatment' || f.stage === 'recovery' ? f.stage : 'active',
    focus: FOCUSES.includes(f.focus) ? (f.focus as FamilyFocus) : undefined,
    firstStepDoneAt: ts(f.first_step_done_at),
    programStartedAt: ts(f.program_started_at),
    alignmentMap: await reads.race(alignmentPromise),
    homeState: opt(f.home_state),
    outreachRotation: f.outreach_rotation && typeof f.outreach_rotation === 'object' && !Array.isArray(f.outreach_rotation) ? f.outreach_rotation : {},
    radarShared: !!f.radar_shared,
    riskDates: Array.isArray(f.risk_dates) ? f.risk_dates : [],
    cameHome: f.came_home && typeof f.came_home === 'object' ? f.came_home : undefined,
    ...(collections as unknown as Pick<FamilyState, CollKey>),
    insights: insRows.map(insightFrom),
    chatReleases: releaseRows.map(chatReleaseFrom),
    labs: labRows.map((l) => ({ id: l.id, name: l.name, kitKinds: l.kit_kinds ?? [] })),
    labKits: kitRows.map((k) => ({ id: k.id, memberId: k.member_id, labId: k.lab_id, kitCode: k.kit_code, status: k.status, statusAt: ts(k.status_at)!, testId: opt(k.test_id), registeredBy: opt(k.registered_by) })),
    care: await reads.race(carePromise),
    ...local,
  };
}

/**
 * One feature's lists, read on their own (7.0 data layer: a live change to one of its tables reads only it). Every row,
 * as the whole read reads them; a failed table fails the read (never shown as an empty list).
 */
export async function loadFeature(sb: SupabaseClient, familyId: string, feature: Feature): Promise<Partial<FamilyState>> {
  const out: Record<string, unknown> = {};
  await Promise.all(Object.entries(feature.specs).map(async ([key, spec]) => {
    const res = await readAll(() => sb.from(spec.table).select('*').eq('family_id', familyId));
    if (res.error) throw res.error;
    out[key] = res.data.map((r) => spec.fromRow(r));
  }));
  return out as Partial<FamilyState>;
}

/** How the family answered the Alignment Check, month by month (counts only — never who). */
export async function loadAlignmentMap(sb: SupabaseClient, familyId: string, signal?: AbortSignal): Promise<AlignmentRound[] | undefined> {
  const { data, error } = await withSignal(sb.rpc('alignment_map', { p_family: familyId }), signal);
  // Refused on purpose (the person in recovery, a practice without the plan scope), or an older server: no map.
  // Any other failure fails the read, so a hiccup never looks like "no answers yet".
  if (error) {
    if (isAlignmentRefused(error) || isMissingOnServer(error)) return undefined;
    throw error;
  }
  if (!Array.isArray(data)) return undefined;
  return (data as Row[]).map((r) => ({ round: r.round, respondents: Number(r.respondents) || 0, counts: r.counts ?? {}, needs: r.needs ?? [] }));
}

/** A table or function the server doesn't have (an older database): Postgres and PostgREST codes for each. */
export const isMissingOnServer = (e: { code?: string } | null | undefined) =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST202' || e.code === '42883');

/** alignment_map's own refusal: `raise exception 'not allowed'` (P0001) for those who may not see the map. */
const isAlignmentRefused = (e: { code?: string; message?: string }) => e.code === 'P0001' && /not allowed/i.test(e.message ?? '');

/** A read's rows; a failed read throws, except on a server that doesn't have the table or function (read as none). */
function rowsOrMissing(res: { data: unknown; error: { code?: string } | null }): Row[] {
  if (res.error && !isMissingOnServer(res.error)) throw res.error;
  return res.error ? [] : ((res.data ?? []) as Row[]);
}

export const insightFrom = (r: Row): FamilyInsight => ({ id: r.id, createdAt: ts(r.created_at)!, trigger: r.trigger, data: r.data });
export const chatReleaseFrom = (r: Row): ChatRelease => ({
  id: r.id, memberId: r.member_id, orgId: r.org_id, answer: r.answer === 'signed' ? 'signed' : 'declined', signedName: opt(r.signed_name),
  answeredAt: ts(r.answered_at)!, endedAt: ts(r.ended_at), formVersion: Number(r.form_version) || 1, language: r.language === 'es' ? 'es' : 'en',
});

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// A local edit must not resend untouched, possibly stale columns from another device.
const changedColumns = (before: Row, after: Row): Row => Object.fromEntries(
  Object.entries(after).filter(([key, value]) => !same(before[key], value)),
);

function eventsFor(k: CollKey, old: unknown, x: unknown): NotifyEvent | null {
  const o = old as Row | undefined;
  const n = x as Row;
  // A receipt sent: the parents hear it is there. One that is owed is announced by its AI check instead (money-proof),
  // so they get one push, saying whether it needs them.
  if (k === 'financeRequests') return !o ? 'finance_request' : !same(o.votes, n.votes) ? 'finance_vote' : n.receiptPath && o.receiptPath !== n.receiptPath && !n.receiptOwed ? 'finance_receipt' : null;
  if (k === 'chat') return !o && n.kind === 'pause' ? 'pause' : null;
  if (k === 'appointments') return o && o.status !== 'missed' && n.status === 'missed' ? 'appointment_missed' : null;
  if (k === 'wins') return !o ? 'win' : null;
  if (k === 'boundaries') return !o ? 'boundary_proposed' : null;
  // One voice: the family hears when someone is asked for something, and when someone is struggling to hold the line.
  if (k === 'asks') return !o || (o.response !== 'struggling' && n.response === 'struggling') ? 'ask' : null;
  if (k === 'pacts') return !same(o?.body, n.body) ? 'pact_updated' : null;
  if (k === 'trustSteps') return o && o.status !== 'earned' && n.status === 'earned' ? 'trust_earned' : null;
  // Family safety: a helper told the others about a hard moment; a warning sign (the server decides if it's time to huddle).
  if (k === 'moments') return n.toldFamily && !o?.toldFamily ? 'moment' : null;
  if (k === 'observations') return !o ? 'warning_sign' : null;
  // Location: the person asked hears about the request; the person who asked hears the answer.
  if (k === 'locationRequests') return !o ? 'location_request' : o.status === 'pending' && n.status !== 'pending' ? 'location_answer' : null;
  return null;
}

export interface PushResult {
  errors: string[];
  events: { event: NotifyEvent; id: string }[];
  /** New rows whose save failed, which may have landed anyway. */
  unsure?: { event: NotifyEvent; id: string }[];
  /** Requests sent. 0: nothing to save (a change kept on the phone only), so nothing was learned about the server. */
  sent: number;
}

/**
 * Tables whose SELECT policy lets a current member read back any row its UPDATE policy lets them change (family_rw
 * and the like, checked against the migrations). An update there that comes back with no row changed nothing: the
 * member was removed (remove_member clears user_id), the family was deleted, or another phone deleted the row. RLS
 * says nothing in those cases, so without this the edit would read as saved (and its push go out) though nothing was
 * stored; it counts as a failed save instead, so it is undone and the family read again.
 * Left out, because a legitimate update could come back with no row: medications (whoever looks after a member can
 * update their private medication but only its owner reads it back), and conversation_logs, asks, family_moments and
 * outreach_messages (the author updates their own row, but only members who aren't the person in recovery read them).
 */
const READ_BACK = new Set([
  'families', 'family_members', 'care_tasks', 'finance_requests', 'meeting_logs', 'appointments', 'boundaries', 'goals', 'agenda_items', 'wins',
  'check_ins', 'care_contacts', 'drug_tests', 'intervention_letters', 'alignment_responses', 'family_pacts', 'pact_signatures', 'family_scripts',
  'treatment_plans', 'trust_steps', 'family_meetings', 'warning_observations', 'naloxone_kits',
  'location_requests', 'location_checkins', 'family_documents', 'info_releases',
]);
type UpdateQuery = PromiseLike<{ error: { message: string } | null }> & { select: (columns: string) => PromiseLike<{ error: { message: string } | null; data?: unknown }> };
function changedRow(table: string, q: UpdateQuery, always = false): PromiseLike<{ error: { message: string } | null }> {
  if (!always && !READ_BACK.has(table)) return q;
  return Promise.resolve(q.select('id')).then((r) =>
    !r.error && Array.isArray(r.data) && r.data.length === 0 ? { ...r, error: { message: `not saved: no ${table} row was changed` } } : r,
  );
}

/** Equal as data, whatever the order of an object's keys (jsonb hands them back in its own order). */
function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameData(x, b[i]));
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a as Row).filter((k) => (a as Row)[k] !== undefined);
    const kb = Object.keys(b as Row).filter((k) => (b as Row)[k] !== undefined);
    return ka.length === kb.length && ka.every((k) => sameData((a as Row)[k], (b as Row)[k]));
  }
  // Timestamps come back in the server's own format ("+00:00", microseconds): the same instant is the same value.
  const stamp = (v: unknown) => typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v);
  return (a ?? null) === (b ?? null) || (stamp(a) && stamp(b) && Date.parse(a as string) === Date.parse(b as string));
}

/** `already`: saved before (a kept edit sent again found its change there): nothing new to announce. */
type OpResult = { error: { message: string; code?: string; details?: string } | null; already?: boolean };
/**
 * A kept edit sent again (writeQueue retries one whose answer was lost, or one sent again after the app was killed): a
 * guarded update or a read-back delete that changed no row may have landed the first time. Read the row: already as
 * this edit leaves it (the update's columns, or gone) counts as saved; anything else stays "not saved".
 */
function landedBefore(sb: SupabaseClient, table: string, id: string, op: PromiseLike<OpResult>, want: Row | null): PromiseLike<OpResult> {
  return Promise.resolve(op).then(async (r) => {
    if (!r.error || !/^not saved: no \w+ row was changed$/.test(r.error.message)) return r;
    const { data, error } = await sb.from(table).select('*').eq('id', id).maybeSingle();
    // A failed verification read cannot tell us whether the first write landed. Preserve its
    // error so the queue retries a dropped connection instead of rolling back an uncertain save.
    if (error) return { error };
    const row = data as Row | null;
    const landed = want === null ? !row : !!row && Object.entries(want).every(([col, v]) => sameData(row[col], v));
    return landed ? { error: null, already: true } : r;
  });
}

/**
 * Saves the relapse plan (families.relapse_plan, a whole document) only onto the copy it was edited from: the update
 * matches that copy's updatedAt (every edit sets a new one; a plan never edited has none). A save from an older copy,
 * because someone else added a line a moment ago, changes no row: the plan there now is read, this edit is made again on
 * top of it (mergeRelapsePlan: both people's lines stay) and saved the same guarded way, twice at most. A plan found
 * already as this edit leaves it (a kept edit sent again) counts as saved.
 */
function saveRelapsePlan(sb: SupabaseClient, fid: string, base: RelapsePlan, mine: RelapsePlan): PromiseLike<OpResult> {
  const guarded = (from: RelapsePlan | undefined, plan: RelapsePlan): PromiseLike<OpResult> => {
    const q = sb.from('families').update({ relapse_plan: plan }).eq('id', fid);
    return changedRow('families', from?.updatedAt ? q.eq('relapse_plan->>updatedAt', from.updatedAt) : q.is('relapse_plan->>updatedAt', null));
  };
  return (async () => {
    let r = await guarded(base, mine);
    for (let i = 0; i < 2 && r.error && /^not saved: no families row was changed$/.test(r.error.message); i++) {
      const { data, error } = await sb.from('families').select('relapse_plan').eq('id', fid).maybeSingle();
      // Not readable (removed from the family, offline): not saved, as before.
      if (error || !data) return r;
      const theirs = ((data as Row).relapse_plan ?? NO_RELAPSE_PLAN) as RelapsePlan;
      if (sameData(theirs, mine)) return { error: null, already: true };
      r = await guarded(theirs, mergeRelapsePlan(base, mine, theirs));
    }
    return r;
  })();
}

/**
 * The new row's own key is already there (its primary key: the id this phone made for it), so it was saved before —
 * not another row colliding with a unique rule (another phone's check-in for the same day), which stays an error.
 */
const ownRowExists = (e: { code?: string; message?: string; details?: string } | null | undefined) =>
  e?.code === '23505' && (/_pkey"/.test(e.message ?? '') || /^Key \(id\)=/.test(e.details ?? ''));

/**
 * Write every difference between two states to the server. `retry`: an edit that may already have been sent once (one
 * kept on the phone while offline, sent again after a dropped connection): a new row whose own id is already there
 * (23505) landed the first time, so it counts as saved, not refused.
 */
export async function pushDiff(sb: SupabaseClient, prev: FamilyState, next: FamilyState, opts: { retry?: boolean } = {}): Promise<PushResult> {
  const fid = next.familyId;
  if (!fid) return { errors: [], events: [], sent: 0 };
  const ops: PromiseLike<{ error: { message: string } | null }>[] = [];
  // Each push goes with the request that saves its change (op: its index in ops), and goes out only if that request
  // saved: one stale row elsewhere in the same save (another phone deleted it) doesn't hold back the others' pushes.
  // A push with no request of its own goes out only when everything saved.
  const events: { event: NotifyEvent; id: string; op?: number; created?: boolean }[] = [];

  const famPatch: Row = {};
  if (prev.familyName !== next.familyName) famPatch.name = next.familyName;
  // The saved day is written only when an edit changed it (a date picked, a stage change that starts or clears the
  // count), never copied back from what was loaded. States that don't track it (older callers) diff the day itself.
  if (prev.recoveryStartSaved !== undefined || next.recoveryStartSaved !== undefined) {
    if ((prev.recoveryStartSaved ?? null) !== (next.recoveryStartSaved ?? null)) famPatch.recovery_start_day = next.recoveryStartSaved ?? null;
  } else if (prev.recoveryStartDay !== next.recoveryStartDay) famPatch.recovery_start_day = next.recoveryStartDay;
  if (!same(prev.financeRules, next.financeRules)) famPatch.finance_rules = next.financeRules;
  // The relapse plan is saved by itself, guarded and merged (saveRelapsePlan), after the rest of the family's row.
  const planChanged = !same(prev.relapsePlan, next.relapsePlan);
  if (prev.nextFamilyMeeting !== next.nextFamilyMeeting) famPatch.next_family_meeting = next.nextFamilyMeeting ?? null;
  if (prev.stage !== next.stage) famPatch.stage = next.stage;
  if (prev.focus !== next.focus) famPatch.focus = next.focus ?? null;
  if (prev.firstStepDoneAt !== next.firstStepDoneAt) famPatch.first_step_done_at = next.firstStepDoneAt ?? null;
  if (prev.programStartedAt !== next.programStartedAt) famPatch.program_started_at = next.programStartedAt ?? null;
  if (prev.homeState !== next.homeState) famPatch.home_state = next.homeState ?? null;
  if (!same(prev.outreachRotation, next.outreachRotation)) famPatch.outreach_rotation = next.outreachRotation;
  if (prev.radarShared !== next.radarShared) famPatch.radar_shared = next.radarShared;
  if (!same(prev.riskDates, next.riskDates)) famPatch.risk_dates = next.riskDates;
  if (!same(prev.cameHome, next.cameHome)) {
    famPatch.came_home = next.cameHome ?? null;
    // Coming home after treatment, detox, jail or a hospital stay: the family hears about the overdose risk.
    if (next.cameHome) events.push({ event: 'came_home', id: fid, op: ops.length });
  }
  // Today's "where are things?" card saves the stage as where the family started (stageStartMark, set in this very
  // edit): the server's stage history then doesn't read it as a move ("Treatment started"). Its trigger only takes the
  // marker for a family still at 'active' with no real change. A server without the column saves the stage alone, as
  // src/data/familyStart.ts does.
  const startMark = famPatch.stage !== undefined && next.stageStartMark === next.stage && prev.stageStartMark !== next.stageStartMark;
  if (Object.keys(famPatch).length) {
    const send = (patch: Row) => changedRow('families', sb.from('families').update(patch).eq('id', fid));
    ops.push(startMark ? Promise.resolve(send({ ...famPatch, stage_is_start: true })).then((r) => (r.error && isMissingColumn(r.error) ? send(famPatch) : r)) : send(famPatch));
  }
  if (planChanged) ops.push(saveRelapsePlan(sb, fid, prev.relapsePlan, next.relapsePlan));

  const prevMembers = new Map(prev.members.map((m) => [m.id, m]));
  for (const m of next.members) {
    const row = { name: m.name, role: m.role, relation: m.relation, color: m.color, meeting_goal: next.meetingGoals[m.id] ?? 0 };
    const old = prevMembers.get(m.id);
    if (!old) ops.push(sb.from('family_members').insert({ id: m.id, family_id: fid, ...row }));
    else {
      const patch = changedColumns({ name: old.name, role: old.role, relation: old.relation, color: old.color, meeting_goal: prev.meetingGoals[m.id] ?? 0 }, row);
      if (Object.keys(patch).length) ops.push(changedRow('family_members', sb.from('family_members').update(patch).eq('id', m.id)));
    }
  }

  for (const k of KEYS) {
    const spec = COLLECTIONS[k] as Spec<unknown>;
    const a = prev[k] as unknown[];
    const b = next[k] as unknown[];
    if (a === b) continue;
    const before = new Map(a.map((x) => [spec.key(x), x]));
    const after = new Map(b.map((x) => [spec.key(x), x]));
    // The replacement INSERT closes its original in the same database transaction.
    const replaced = new Set(k === 'appointments' ? next.appointments.filter((v) => v.replacesId && !before.has(v.id)).map((v) => v.replacesId) : []);
    for (const [key, x] of after) {
      if (replaced.has(key)) continue;
      const old = before.get(key);
      const ev = eventsFor(k, old, x);
      const at = ops.length;
      if (!old) {
        const insert = sb.from(spec.table).insert(spec.toRow(x, fid));
        // unique (med_id, day, time) / (member_id, lesson) / (member_id, kind): saved already, by another phone. A kept
        // edit sent again: only its own id already there means it landed (ownRowExists).
        ops.push(spec.sameRowSaved || opts.retry
          ? Promise.resolve(insert).then((r: OpResult) => (spec.sameRowSaved && r.error?.code === '23505' ? { ...r, error: null } : ownRowExists(r.error) ? { ...r, error: null, already: true } : r))
          : insert);
      }
      else if (!spec.insertOnly && !same(spec.toRow(old, fid), spec.toRow(x, fid))) {
        const row = spec.toRow(x, fid);
        const { id, family_id, ...patch } = changedColumns(spec.toRow(old, fid), row);
        void id;
        void family_id;
        let q = sb.from(spec.table).update(patch).eq('id', row.id);
        for (const [col, val] of Object.entries(spec.updateMatch ? spec.updateMatch(old) : {})) q = q.eq(col, val);
        ops.push(opts.retry && READ_BACK.has(spec.table) ? landedBefore(sb, spec.table, row.id, changedRow(spec.table, q), patch) : changedRow(spec.table, q));
      }
      if (ev) events.push({ event: ev, id: key, op: ops.length > at ? at : undefined, created: !old });
    }
    for (const [key, x] of before) {
      if (after.has(key)) continue;
      let q = sb.from(spec.table).delete();
      for (const [col, val] of Object.entries(spec.deleteMatch ? spec.deleteMatch(x) : { id: key })) q = q.eq(col, val);
      const del = spec.deleteReadBack?.(x) ? changedRow(spec.table, q as unknown as UpdateQuery, true) : q;
      ops.push(opts.retry && spec.deleteReadBack?.(x) ? landedBefore(sb, spec.table, key, del, null) : del);
    }
  }

  // Care workspace: families complete tasks and message their professionals.
  const beforeTasks = new Map((prev.care?.tasks ?? []).map((t) => [t.id, t]));
  for (const t of next.care?.tasks ?? []) {
    const old = beforeTasks.get(t.id);
    if (old && old.doneAt !== t.doneAt) ops.push(changedRow('care_tasks', sb.from('care_tasks').update({ done_at: t.doneAt ?? null }).eq('id', t.id)));
  }
  const beforeMsgs = new Set((prev.care?.messages ?? []).map((m) => m.id));
  for (const m of next.care?.messages ?? []) {
    if (!beforeMsgs.has(m.id)) {
      // The database announces new messages itself (alert_care_message trigger).
      ops.push(sb.from('care_messages').insert(messageTo(m)));
    }
  }

  const results = await Promise.all(ops);
  const errors = results.map((r) => r.error?.message).filter((m): m is string => !!m);
  const saved = (e: { op?: number }) => (e.op === undefined ? !errors.length : !results[e.op].error);
  // A new row's save that failed may have landed with its answer lost: a retry finds the row there and announces nothing.
  // notify builds its message from the row, and finds none if it didn't land.
  const unsure = events.filter((e) => e.created && !saved(e)).map(({ event, id }) => ({ event, id }));
  // A change found already saved (a kept edit sent again, e.g. by another tab) was announced when it first landed.
  const fresh = (e: { op?: number }) => e.op === undefined || !(results[e.op] as OpResult).already;
  return { errors, events: events.filter((e) => saved(e) && fresh(e)).map(({ event, id }) => ({ event, id })), unsure, sent: ops.length };
}

/** The family's live channels: `main` for its tables, `events` for delete cues (see subscribeFamily). Remove both. */
export interface FamilyChannels {
  main: RealtimeChannel;
  events: RealtimeChannel;
}

/**
 * onChange is called on any change; onStatus hears every status of the main channel (e.g. SUBSCRIBED again after a
 * reconnect, when changes may have been missed).
 *
 * Deletes: a removed row can't be matched by a family_id filter (realtime sends only its key), so the server adds a row
 * to family_change_events for each family a delete statement removed rows from. That table is not family data to load
 * (not in SYNCED_TABLES): only a cue to read again. It has a channel of its own: Realtime sets up all of a channel's
 * postgres_changes bindings in one transaction, so on a server without that table yet (the app can ship before the
 * migration) one shared channel would lose every table's changes, while still reporting SUBSCRIBED. Separate, a
 * failure there loses only the delete cues. onChange is debounced by the caller, so a cascade's several rows are one read.
 */
export function subscribeFamily(sb: SupabaseClient, familyId: string, onChange: () => void, onStatus?: (status: string) => void): FamilyChannels {
  let main = sb.channel(`family:${familyId}`);
  for (const table of SYNCED_TABLES) {
    const filter = table === 'families' ? `id=eq.${familyId}` : `family_id=eq.${familyId}`;
    main = main.on('postgres_changes', { event: '*', schema: 'public', table, filter }, onChange);
  }
  const events = sb
    .channel(`family-events:${familyId}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'family_change_events', filter: `family_id=eq.${familyId}` }, onChange);
  return { main: main.subscribe((status) => onStatus?.(status)), events: events.subscribe() };
}

// ---- Reads that return every matching row ----

/**
 * Reads that return every matching row.
 *
 * PostgREST caps a select with no range of its own at max_rows (1000: supabase/config.toml and the hosted default),
 * after ORDER BY and with no error. A read ordered oldest first loses the newest rows, every time it runs. These
 * helpers read page by page until a short page, in a total order (the read's own order, then a unique key). Each page
 * starts after the last row of the one before (keyset), not at an offset, so a row saved or deleted on another phone
 * between pages can't make one repeat or go missing; rows are also kept once per key. A failed page fails the whole
 * read: a partial set is never returned as all. Pages of one read go one after another, so a read takes one place in
 * the request queue (see withRestTimeout).
 */

/** Rows per page. Matches max_rows: a full page means there may be more. */
export const PAGE_ROWS = 1000;
/** Ids per request for `.in(column, ids)`, so a large caseload can't make a URL too long for the server (414). */
export const IN_CHUNK = 100;

type ReadError = { message: string; code?: string };
export type ReadResult<T = Row> = { data: T[]; error: null } | { data: null; error: ReadError };
type Response = { data: unknown; error: ReadError | null };
/** The part of a PostgREST filter builder these helpers use. */
export interface PagedQuery extends PromiseLike<Response> {
  order(column: string, options?: { ascending?: boolean }): PagedQuery;
  or(filters: string): PagedQuery;
  limit(count: number): PromiseLike<Response>;
}

export interface ReadAllOptions {
  /** The read's own order (applied here, not by `query`). Without one, see readAll. */
  order?: { column: string; ascending?: boolean };
  /** A unique key, after the order (default id). */
  key?: string[];
  /** The read's own or() filter, if it has one (given here: a page's start is an or() filter too, and the two are
   *  combined into one, since a second or= in the address would not be ANDed reliably). */
  or?: string;
}

const rows = (data: unknown): Row[] => (Array.isArray(data) ? data : data == null ? [] : [data]);
/** A value inside a PostgREST or=() filter: quoted, since timestamps hold the reserved . and : characters. */
const quoted = (v: unknown) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** The rows that sort after `last`: (c1 after v1) or (c1 = v1 and c2 after v2) or … */
function after(columns: { column: string; ascending: boolean }[], last: Row): string {
  const terms = columns.map(({ column, ascending }, i) => {
    const same = columns.slice(0, i).map((c) => `${c.column}.eq.${quoted(last[c.column])}`);
    const next = `${column}.${ascending ? 'gt' : 'lt'}.${quoted(last[column])}`;
    return same.length ? `and(${[...same, next].join(',')})` : next;
  });
  return terms.join(',');
}

async function pages(query: () => PagedQuery, opts: ReadAllOptions): Promise<ReadResult> {
  const columns = [
    ...(opts.order ? [{ column: opts.order.column, ascending: opts.order.ascending !== false }] : []),
    ...(opts.key ?? ['id']).map((column) => ({ column, ascending: true })),
  ];
  const out: Row[] = [];
  const seen = new Set<string>();
  let last: Row | null = null;
  for (;;) {
    let q = query();
    // A key value the server left empty can't be paged after: fail rather than guess (none of these columns allow it).
    if (last && columns.some((c) => last![c.column] == null)) return { data: null, error: { message: 'unpageable read: a sort column is empty' } };
    if (last) q = q.or(opts.or ? `and(or(${opts.or}),or(${after(columns, last)}))` : after(columns, last));
    else if (opts.or) q = q.or(opts.or);
    for (const c of columns) q = q.order(c.column, { ascending: c.ascending });
    const { data, error } = await q.limit(PAGE_ROWS);
    if (error) return { data: null, error };
    const page = rows(data);
    for (const r of page) {
      const k = JSON.stringify(columns.slice(opts.order ? 1 : 0).map((c) => r[c.column]));
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(r);
    }
    if (page.length < PAGE_ROWS) return { data: out, error: null };
    last = page[page.length - 1];
  }
}

/**
 * Every row `query()` matches. `query` builds the read afresh each time, with its filters only (no order, no range):
 * the order is given in `opts`.
 *
 * A read with no order keeps the server's order when it all fits in one page, exactly as before (so short lists read as
 * they always have). Only when the first page is full is it read again in key order, page by page.
 */
export async function readAll(query: () => PagedQuery, opts: ReadAllOptions = {}): Promise<ReadResult> {
  if (opts.order) return pages(query, opts);
  const { data, error } = await (opts.or ? query().or(opts.or) : query()).limit(PAGE_ROWS);
  if (error) return { data: null, error };
  const first = rows(data);
  if (first.length < PAGE_ROWS) return { data: first, error: null };
  return pages(query, opts);
}

/**
 * readAll over `ids` in chunks of IN_CHUNK (one chunk after another), merged. `query(chunk)` applies `.in(…, chunk)`.
 * With an order, the merged rows are put back in it (each chunk is only ordered within itself).
 */
export async function readAllIn(ids: string[], query: (chunk: string[]) => PagedQuery, opts: ReadAllOptions = {}): Promise<ReadResult> {
  const out: Row[] = [];
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const chunk = ids.slice(i, i + IN_CHUNK);
    const res = await readAll(() => query(chunk), opts);
    if (res.error) return res;
    out.push(...res.data);
  }
  const { order } = opts;
  if (order && ids.length > IN_CHUNK) {
    const dir = order.ascending === false ? -1 : 1;
    const key = opts.key ?? ['id'];
    const cmp = (a: unknown, b: unknown) => (a == null ? (b == null ? 0 : -1) : b == null ? 1 : a < b ? -1 : a > b ? 1 : 0);
    out.sort((a, b) => cmp(a[order.column], b[order.column]) * dir || key.reduce((c, k) => c || cmp(a[k], b[k]), 0));
  }
  return { data: out, error: null };
}
