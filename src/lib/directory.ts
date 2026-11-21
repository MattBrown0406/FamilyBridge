import i18n from '@/i18n';
import { friendlyError } from '@/lib/errors';
import { supabase } from '@/lib/supabase';

/**
 * "Find a professional": listings of professionals at paying practices, the questionnaire's matching, requests for
 * help and reviews. The database decides who is shown (supabase/migrations/20261123000000_directory.sql); these are
 * its calls and shapes.
 */

export type ListingRole = 'interventionist' | 'family_coach' | 'therapist' | 'counselor';
export const LISTING_ROLES: ListingRole[] = ['interventionist', 'family_coach', 'therapist', 'counselor'];
/** Roles that need a state credential: shown only to families in the states they're licensed in. */
export const REGULATED_ROLES: ListingRole[] = ['therapist', 'counselor'];

export type LovedOneStage = 'still_using' | 'considering' | 'in_treatment' | 'early_recovery' | 'long_recovery' | 'unsure';
export const STAGES: LovedOneStage[] = ['still_using', 'considering', 'in_treatment', 'early_recovery', 'long_recovery', 'unsure'];
export type HelpKind = 'intervention' | 'coaching' | 'therapy' | 'counseling';
export const HELP_KINDS: HelpKind[] = ['intervention', 'coaching', 'therapy', 'counseling'];

/** A loved one in treatment or early recovery is never referred to other treatment: only help for the family. */
export const helpForStage = (stage: LovedOneStage): HelpKind[] =>
  stage === 'in_treatment' || stage === 'early_recovery' ? ['coaching', 'therapy'] : HELP_KINDS;

export const US_STATES = ['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA',
  'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX',
  'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY', 'PR'] as const;
export type UsState = (typeof US_STATES)[number];

/** The questionnaire's answers (also sent with a request, so the professional knows what the family is looking for). */
export interface DirectoryAnswers {
  stage: LovedOneStage;
  help: HelpKind[];
  state: UsState;
  telehealth: boolean;
  inPerson: boolean;
  spanish: boolean;
  insurance: boolean;
}

/** A listing as a family sees it. rating: the average, only from 3 reviews (null before). */
export interface DirectoryListing {
  staffId: string;
  name: string;
  title: string;
  orgName: string;
  roles: ListingRole[];
  credentials: string;
  licenseNumber: string | null;
  licensedStates: string[];
  servesStates: string[];
  telehealth: boolean;
  inPerson: boolean;
  city: string | null;
  languages: ('en' | 'es')[];
  insurance: boolean;
  feeNote: string | null;
  bio: string;
  rating: number | null;
  reviews: number;
}

export interface DirectoryReview {
  id: string;
  rating: number;
  body: string;
  displayName: string;
  state: string | null;
  createdAt: string;
  reply: string | null;
  repliedAt: string | null;
}

export type RequestStatus = 'sent' | 'accepted' | 'declined' | 'withdrawn';
export interface DirectoryRequest {
  id: string;
  familyId: string;
  memberId: string;
  staffId: string;
  orgId: string;
  answers: Partial<DirectoryAnswers>;
  message: string;
  state: string;
  /** Shared by the family as it asked: its name and the asker's first name. */
  familyName: string;
  askerName: string;
  /** Who was asked, as the listing named them then. */
  proName: string;
  orgName: string;
  status: RequestStatus;
  connectCode: string | null;
  answerNote: string | null;
  createdAt: string;
  answeredAt: string | null;
}

/** A professional's own listing (they, their practice's owner and the app's admins read it). */
export type ListingStatus = 'pending' | 'approved' | 'rejected' | 'paused';
export interface ProListing {
  id: string;
  staffId: string;
  orgId: string;
  roles: ListingRole[];
  credentials: string;
  licenseNumber: string | null;
  licensedStates: string[];
  servesStates: string[];
  telehealth: boolean;
  inPerson: boolean;
  city: string | null;
  languages: ('en' | 'es')[];
  insurance: boolean;
  feeNote: string | null;
  bio: string;
  status: ListingStatus;
  reviewNote: string | null;
  /** When they last confirmed no payment from treatment programs for placements (every save confirms it again). */
  noKickbacksAt: string;
  createdAt: string;
  updatedAt: string;
}
export type ListingInput = Omit<ProListing, 'id' | 'staffId' | 'orgId' | 'status' | 'reviewNote' | 'noKickbacksAt' | 'createdAt' | 'updatedAt'> & { noKickbacks: boolean };

/** Someone in the family may review this professional now (reviewable_professionals); reviewId when they already did. */
export interface Reviewable {
  staffId: string;
  staffName: string;
  staffTitle: string;
  orgId: string;
  orgName: string;
  reviewId: string | null;
  rating: number | null;
  body: string | null;
  state: string | null;
}

type Row = Record<string, any>;
const arr = <T,>(v: unknown) => (Array.isArray(v) ? (v as T[]) : []);
const notReady = () => new Error(i18n.t('common:errors.aiNotReady'));
const fail = (message: string) => new Error(friendlyError(message));

export const listingFrom = (r: Row): ProListing => ({
  id: r.id, staffId: r.staff_id, orgId: r.org_id, roles: arr(r.roles), credentials: r.credentials ?? '', licenseNumber: r.license_number ?? null,
  licensedStates: arr(r.licensed_states), servesStates: arr(r.serves_states), telehealth: !!r.telehealth, inPerson: !!r.in_person, city: r.city ?? null,
  languages: arr(r.languages), insurance: !!r.insurance, feeNote: r.fee_note ?? null, bio: r.bio ?? '', status: r.status, reviewNote: r.review_note ?? null,
  noKickbacksAt: r.no_kickbacks_at, createdAt: r.created_at, updatedAt: r.updated_at,
});
export const requestFrom = (r: Row): DirectoryRequest => ({
  id: r.id, familyId: r.family_id, memberId: r.member_id, staffId: r.staff_id, orgId: r.org_id, answers: r.answers ?? {}, message: r.message ?? '',
  state: r.state, familyName: r.family_name ?? '', askerName: r.asker_name ?? '', proName: r.pro_name ?? '', orgName: r.org_name ?? '', status: r.status, connectCode: r.connect_code ?? null, answerNote: r.answer_note ?? null, createdAt: r.created_at, answeredAt: r.answered_at ?? null,
});

/* ---------- Families ---------- */

export async function searchDirectory(a: DirectoryAnswers): Promise<DirectoryListing[]> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.rpc('directory_search', {
    p_state: a.state, p_stage: a.stage, p_help: a.help, p_telehealth: a.telehealth, p_in_person: a.inPerson, p_spanish: a.spanish, p_insurance: a.insurance,
  });
  if (error) throw fail(error.message);
  return arr<Row>(data).map((r) => ({
    staffId: r.staff_id, name: r.name, title: r.title ?? '', orgName: r.org_name, roles: arr(r.roles), credentials: r.credentials ?? '',
    licenseNumber: r.license_number ?? null, licensedStates: arr(r.licensed_states), servesStates: arr(r.serves_states), telehealth: !!r.telehealth,
    inPerson: !!r.in_person, city: r.city ?? null, languages: arr(r.languages), insurance: !!r.insurance, feeNote: r.fee_note ?? null, bio: r.bio ?? '',
    rating: r.rating == null ? null : Number(r.rating), reviews: Number(r.reviews) || 0,
  }));
}

export async function listingReviews(staffId: string): Promise<DirectoryReview[]> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.rpc('directory_reviews', { p_staff: staffId });
  if (error) throw fail(error.message);
  return arr<Row>(data).map((r) => ({ id: r.id, rating: r.rating, body: r.body ?? '', displayName: r.display_name, state: r.state ?? null, createdAt: r.created_at, reply: r.reply ?? null, repliedAt: r.replied_at ?? null }));
}

/** Shares the asker's first name, the family's name, the answers and the message with that professional and their practice. */
export async function sendRequest(familyId: string, staffId: string, answers: DirectoryAnswers, message: string): Promise<string> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.rpc('send_directory_request', { p_family: familyId, p_staff: staffId, p_state: answers.state, p_answers: answers, p_message: message });
  if (error) throw fail(error.message);
  return data as string;
}

export async function withdrawRequest(id: string): Promise<void> {
  if (!supabase) throw notReady();
  const { error } = await supabase.rpc('withdraw_directory_request', { p_request: id });
  if (error) throw fail(error.message);
}

export async function familyRequests(familyId: string): Promise<DirectoryRequest[]> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.from('directory_requests').select('*').eq('family_id', familyId).order('created_at', { ascending: false });
  if (error) throw fail(error.message);
  return arr<Row>(data).map(requestFrom);
}

export async function reviewable(familyId: string): Promise<Reviewable[]> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.rpc('reviewable_professionals', { p_family: familyId });
  if (error) throw fail(error.message);
  return arr<Row>(data).map((r) => ({ staffId: r.staff_id, staffName: r.staff_name, staffTitle: r.staff_title ?? '', orgId: r.org_id, orgName: r.org_name, reviewId: r.review_id ?? null, rating: r.rating ?? null, body: r.body ?? null, state: r.state ?? null }));
}

export async function saveReview(familyId: string, staffId: string, rating: number, body: string, state: string | null): Promise<void> {
  if (!supabase) throw notReady();
  const { error } = await supabase.rpc('save_review', { p_family: familyId, p_staff: staffId, p_rating: rating, p_body: body, p_state: state });
  if (error) throw fail(error.message);
}

/* ---------- Professionals ---------- */

export async function myListing(staffId: string): Promise<ProListing | null> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.from('pro_listings').select('*').eq('staff_id', staffId).maybeSingle();
  if (error) throw fail(error.message);
  return data ? listingFrom(data as Row) : null;
}

export async function saveMyListing(x: ListingInput): Promise<void> {
  if (!supabase) throw notReady();
  const { error } = await supabase.rpc('save_my_listing', {
    p_roles: x.roles, p_credentials: x.credentials, p_license_number: x.licenseNumber ?? '', p_licensed_states: x.licensedStates, p_serves_states: x.servesStates,
    p_telehealth: x.telehealth, p_in_person: x.inPerson, p_city: x.city ?? '', p_languages: x.languages, p_insurance: x.insurance, p_fee_note: x.feeNote ?? '',
    p_bio: x.bio, p_no_kickbacks: x.noKickbacks,
  });
  if (error) throw fail(error.message);
}

export async function setListingPaused(paused: boolean): Promise<void> {
  if (!supabase) throw notReady();
  const { error } = await supabase.rpc('set_my_listing_paused', { p_paused: paused });
  if (error) throw fail(error.message);
}

/** Requests to this practice (its staff read them all; the professional asked or the owner answers). */
export async function practiceRequests(orgId: string): Promise<DirectoryRequest[]> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.from('directory_requests').select('*').eq('org_id', orgId).order('created_at', { ascending: false }).limit(200);
  if (error) throw fail(error.message);
  return arr<Row>(data).map(requestFrom);
}

export async function answerRequest(id: string, accept: boolean, note: string): Promise<void> {
  if (!supabase) throw notReady();
  const { error } = await supabase.rpc('answer_directory_request', { p_request: id, p_accept: accept, p_note: note });
  if (error) throw fail(error.message);
}

/** Reviews of this professional, with any reply (the practice reads its own reviews, hidden ones included). */
export async function myReviews(staffId: string): Promise<(DirectoryReview & { hidden: boolean })[]> {
  if (!supabase) throw notReady();
  // Through the server: the text and any reply, never which family wrote it.
  const { data, error } = await supabase.rpc('my_listing_reviews', { p_staff: staffId });
  if (error) throw fail(error.message);
  return arr<Row>(data).map((r) => ({ id: r.id, rating: r.rating, body: r.body ?? '', displayName: r.display_name, state: r.state ?? null, createdAt: r.created_at, reply: r.reply ?? null, repliedAt: r.replied_at ?? null, hidden: !!r.hidden }));
}

/** Anyone signed in can report a review or its reply; the admin sees reported ones first. */
export async function reportReview(id: string): Promise<void> {
  if (!supabase) throw notReady();
  const { error } = await supabase.rpc('report_review', { p_review: id });
  if (error) throw fail(error.message);
}

export async function replyToReview(id: string, reply: string): Promise<void> {
  if (!supabase) throw notReady();
  const { error } = await supabase.rpc('reply_review', { p_review: id, p_reply: reply });
  if (error) throw fail(error.message);
}

/* ---------- Admin ---------- */

export async function listingsToReview(): Promise<(ProListing & { staffName: string; orgName: string; orgKind: string })[]> {
  if (!supabase) throw notReady();
  const { data, error } = await supabase.from('pro_listings').select('*, org_staff(name), organizations(name, brand_name, kind)').order('updated_at', { ascending: false }).limit(200);
  if (error) throw fail(error.message);
  return arr<Row>(data).map((r) => ({ ...listingFrom(r), staffName: r.org_staff?.name ?? '', orgName: r.organizations?.brand_name || r.organizations?.name || '', orgKind: r.organizations?.kind ?? '' }));
}

/** seen: the listing's updatedAt as the admin read it; a listing changed since then is refused (read it again). */
export async function reviewListing(id: string, approve: boolean, note: string, seen: string): Promise<void> {
  if (!supabase) throw notReady();
  const { error } = await supabase.rpc('review_listing', { p_listing: id, p_approve: approve, p_note: note, p_seen: seen });
  if (error) throw fail(error.message);
}

export async function hideReview(id: string, hidden: boolean, note: string): Promise<void> {
  if (!supabase) throw notReady();
  const { error } = await supabase.rpc('hide_review', { p_review: id, p_hidden: hidden, p_note: note });
  if (error) throw fail(error.message);
}

/** All reviews, for the admin's moderation list, with who and which practice they're about. */
export async function allReviews(): Promise<(DirectoryReview & { hidden: boolean; staffId: string; staffName: string; orgName: string; reports: number })[]> {
  if (!supabase) throw notReady();
  // Reported ones first.
  const { data, error } = await supabase.from('pro_reviews').select('id, staff_id, rating, body, display_name, state, created_at, reply, replied_at, hidden, reports, org_staff(name), organizations(name, brand_name)').order('reports', { ascending: false }).order('created_at', { ascending: false }).limit(200);
  if (error) throw fail(error.message);
  return arr<Row>(data).map((r) => ({
    id: r.id, staffId: r.staff_id, rating: r.rating, body: r.body ?? '', displayName: r.display_name, state: r.state ?? null, createdAt: r.created_at,
    reply: r.reply ?? null, repliedAt: r.replied_at ?? null, hidden: !!r.hidden, staffName: r.org_staff?.name ?? '', orgName: r.organizations?.brand_name || r.organizations?.name || '',
    reports: Number(r.reports) || 0,
  }));
}

/** Whether anyone is listed yet (the entry to the directory shows only then). Unknown (null) on a failed read. */
export async function directoryHasListings(): Promise<boolean | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('directory_has_listings');
  return error ? null : data === true;
}

/** Block whoever wrote this review: their reviews no longer show to you (you never learn who it was). */
export async function blockReviewAuthor(reviewId: string): Promise<void> {
  if (!supabase) throw notReady();
  const { error } = await supabase.rpc('block_review_author', { p_review: reviewId });
  if (error) throw fail(error.message);
}
