import { HELP_KINDS, REGULATED_ROLES, STAGES, US_STATES, type DirectoryAnswers, type DirectoryRequest, type HelpKind, type ListingInput, type ListingRole, type LovedOneStage, type ProListing } from '@/lib/directory';

/**
 * The practice side of "Find a professional": what a listing needs before it can be sent for review, who may answer a
 * family's request, and a request's answers as the app shows them. The database checks the same things
 * (supabase/migrations/20261123000000_directory.sql); these say so before a save is refused.
 */

/** pro_listings' length checks. */
export const LISTING_MAX = { credentials: 200, licenseNumber: 60, city: 80, feeNote: 200, bio: 1200, answerNote: 500, reply: 1000 } as const;

export type ListingProblem = 'roles' | 'license' | 'licensedStates' | 'where' | 'languages' | 'tooLong' | 'noKickbacks';

/** A new listing's form: video on, English, nothing confirmed. An existing one's, to edit (the confirmation is asked again on every save). */
export function listingDraft(l: ProListing | null): ListingInput {
  return {
    roles: l ? [...l.roles] : [],
    credentials: l?.credentials ?? '',
    licenseNumber: l?.licenseNumber ?? '',
    licensedStates: l ? [...l.licensedStates] : [],
    servesStates: l ? [...l.servesStates] : [],
    telehealth: l ? l.telehealth : true,
    inPerson: l ? l.inPerson : false,
    city: l?.city ?? '',
    languages: l ? [...l.languages] : ['en'],
    insurance: l ? l.insurance : false,
    feeNote: l?.feeNote ?? '',
    bio: l?.bio ?? '',
    noKickbacks: false,
  };
}

/**
 * The kinds of practice whose people can be listed (the database's org_can_list): never a treatment center, an
 * outpatient/IOP program or a sober living home. Asked before the form shows, so nobody at one of those fills it all in
 * to be refused at the end.
 */
export const LISTABLE_KINDS: readonly string[] = ['interventionist', 'therapist', 'coach', 'other'];
export const orgCanList = (kind: string | null | undefined): boolean => !!kind && LISTABLE_KINDS.includes(kind);

/** A therapist or a counselor: a state credential, shown only in the states it's valid in. */
export const needsLicense = (roles: readonly ListingRole[]) => roles.some((r) => REGULATED_ROLES.includes(r));

const len = (s: string | null | undefined) => Array.from(s ?? '').length;

/** What stops this listing from being saved (empty: it can be sent for review). */
export function listingProblems(x: ListingInput): ListingProblem[] {
  const out: ListingProblem[] = [];
  if (!x.roles.length) out.push('roles');
  if (needsLicense(x.roles)) {
    if (!(x.licenseNumber ?? '').trim()) out.push('license');
    if (!x.licensedStates.length) out.push('licensedStates');
  }
  // Somewhere to be found: by video, or in person in at least one state.
  if (!x.telehealth && !(x.inPerson && x.servesStates.length + x.licensedStates.length > 0)) out.push('where');
  if (!x.languages.length) out.push('languages');
  if (
    len(x.credentials.trim()) > LISTING_MAX.credentials || len((x.licenseNumber ?? '').trim()) > LISTING_MAX.licenseNumber || len((x.city ?? '').trim()) > LISTING_MAX.city ||
    len((x.feeNote ?? '').trim()) > LISTING_MAX.feeNote || len(x.bio.trim()) > LISTING_MAX.bio
  )
    out.push('tooLong');
  if (x.noKickbacks !== true) out.push('noKickbacks');
  return out;
}

/** Only the US states the database takes, in the list's order. */
export const cleanStates = (states: readonly string[]) => US_STATES.filter((s) => states.includes(s));

/** Who may accept or decline a family's request: the professional asked, or the practice's owner. */
export function mayAnswer(r: Pick<DirectoryRequest, 'staffId'>, meId: string | undefined, staff: { id: string; role: string; status?: string }[]): boolean {
  if (!meId) return false;
  if (r.staffId === meId) return true;
  return staff.some((s) => s.id === meId && s.role === 'owner' && (s.status ?? 'active') === 'active');
}

/** Waiting requests first, then the newest. */
export const sortRequests = <T extends Pick<DirectoryRequest, 'status' | 'createdAt'>>(list: readonly T[]): T[] =>
  [...list].sort((a, b) => Number(b.status === 'sent') - Number(a.status === 'sent') || b.createdAt.localeCompare(a.createdAt));

export type Preference = 'telehealth' | 'inPerson' | 'spanish' | 'insurance';

/** A request's answers as words can show them: only known stages and kinds of help (the answers are what the family's app sent). */
export function readAnswers(a: Partial<DirectoryAnswers> | null | undefined): { stage: LovedOneStage | null; help: HelpKind[]; prefs: Preference[] } {
  const x = (a ?? {}) as Record<string, unknown>;
  const stage = STAGES.includes(x.stage as LovedOneStage) ? (x.stage as LovedOneStage) : null;
  const help = Array.isArray(x.help) ? HELP_KINDS.filter((h) => (x.help as unknown[]).includes(h)) : [];
  const prefs = (['telehealth', 'inPerson', 'spanish', 'insurance'] as const).filter((k) => x[k] === true);
  return { stage, help, prefs };
}
