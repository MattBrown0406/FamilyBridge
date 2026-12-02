import i18n from '@/i18n';
import { isResponseLike } from '@/lib/responseLike';

/** LIMITS.message (src/lib/limits.ts), kept here so this module needs nothing but i18n; a test checks they agree. */
export const MESSAGE_MAX = 4000;

/** Database/server messages the app knows. Order matters: the first match wins. */
const KNOWN: [RegExp, string][] = [
  // Location check-ins and releases: the server names each refusal (guard_location_request, guard_location_checkin,
  // guard_info_release). First, so "location_off" is never read as "offline".
  [/location_off\b/, 'location:errors.off'],
  [/location_waiting\b/, 'location:errors.waiting'],
  [/location_limit\b/, 'location:errors.limit'],
  [/location_answered\b/, 'location:errors.answered'],
  [/location_expired\b/, 'location:errors.expired'],
  [/location_late\b/, 'location:errors.late'],
  [/release_dates\b/, 'documents:errors.releaseDates'],
  // Proof for money requests (guard_finance_request, money_receipt_action in 20261127000000_money_proof.sql).
  [/you still owe a receipt, so you can't turn off/i, 'finances:errors.rulesWhileOwed'],
  [/receipt still owed:/i, 'finances:errors.voteWhileOwed'],
  [/a receipt was already sent; a parent can ask/i, 'receipts:errors.alreadySent'],
  [/a new photo arrived; take a look first/i, 'receipts:errors.newPhoto'],
  [/a receipt is still owed on this request; unlock it/i, 'finances:errors.deleteOwed'],
  [/receipt owed:/i, 'finances:errors.receiptOwed'],
  [/proof needed:/i, 'finances:errors.proofNeeded'],
  [/must be a photo taken with the camera/i, 'receipts:errors.cameraOnly'],
  [/this receipt was already accepted/i, 'common:errors.alreadyHandled'],
  [/only the person who did not ask can decide/i, 'receipts:errors.notOwn'],
  // Since Expo SDK 56 the iPhone's fetch rejects with "fetch failed: <the phone's own words>" (in the phone's language):
  // the English prefix is what's always there.
  [/failed to fetch|fetch failed|network request failed|networkerror|network connection was lost|could not connect to the server|timed? ?out|offline|load failed/i, 'auth:errors.network'],
  [/not authenticated|jwt|sign in first|please sign in/i, 'auth:errors.signInFirst'],
  [/already a member of a family/i, 'auth:errors.alreadyInFamily'],
  [/already on a practice team/i, 'auth:errors.alreadyOnTeam'],
  [/invalid invite code/i, 'auth:onboarding.invalidCode'],
  [/invalid staff code/i, 'pro:onboarding.invalidStaffCode'],
  [/invalid connect code/i, 'careTeam:connect.notFound'],
  [/practice at capacity/i, 'careTeam:connect.capacity'],
  // Code guessing (December 2, assert_code_tries): 20 codes that matched nothing in one clock hour, then every code is
  // refused until the hour turns. Not auth:errors.tooMany ("wait a minute"): this can take up to an hour.
  [/too many tries, wait a bit/i, 'auth:errors.codeTries'],
  // join_family takes only the app's own roles; create_org needs a name (both December 2).
  [/unknown role/i, 'auth:errors.unknownRole'],
  [/practice name required/i, 'pro:onboarding.practiceNameRequired'],
  [/respect filter/i, 'common:errors.respectFilter'],
  [/only a parent or partner|only parents or partners|logs their own money requests|family helpers set/i, 'common:errors.parentsOnly'],
  // A practice task given to a member who has left (verify_member_family on care_tasks.assigned_member_id). The store
  // reads the family again after the refusal, so the chip for them goes away.
  [/that person has left this family/i, 'common:errors.memberLeft'],
  // A family member's post after they left or were removed from the family (guard_chat_message): before notYours.
  [/you can only post in your own family/i, 'common:errors.notInFamily'],
  // "you can only post as yourself" stays here: the server sends it both when a member posts as someone else and when a
  // professional who is no longer active on the team posts, and the message doesn't say which.
  // The directory and releases (supabase/migrations/20261121000000, 20261123000000): before the general "you can only".
  [/three requests are waiting already/i, 'directory:errors.tooMany'],
  [/you already asked this professional/i, 'directory:errors.alreadyAsked'],
  [/not available for your state/i, 'directory:errors.notInState'],
  [/you can review a professional who has worked/i, 'directory:errors.notEligible'],
  [/a rating is 1 to 5 stars/i, 'directory:errors.rating'],
  [/does not offer help for your family at this stage/i, 'directory:errors.notForStage'],
  [/answered recently; try someone else/i, 'directory:errors.declinedRecently'],
  [/a lot of requests for one day/i, 'directory:errors.daily'],
  [/only family helpers can ask for help here/i, 'directory:errors.helpersOnly'],
  [/treatment programs are not listed/i, 'listing:errors.treatmentProgram'],
  [/listing changed since you opened it/i, 'listing:errors.changed'],
  [/you can only ask for your own family/i, 'common:errors.notInFamily'],
  [/listing requires confirming no payment/i, 'listing:errors.noKickbacks'],
  [/directory listings are part of paid plans/i, 'listing:errors.paidOnly'],
  [/at its plan's family limit; upgrade/i, 'listing:errors.full'],
  [/already answered or withdrawn|nothing to withdraw/i, 'common:errors.alreadyHandled'],
  [/not your request to answer|not your review to answer/i, 'common:errors.notYours'],
  [/only the practice owner assigns/i, 'pro:leadOwnerOnly'],
  [/that person is not active at your practice/i, 'pro:leadNotActive'],
  [/your family is not connected with this practice/i, 'careTeam:release.notConnected'],
  [/type your (full )?name to sign/i, 'careTeam:release.nameNeeded'],
  // Intake and reports (supabase/migrations/20261124000000): before the general ones.
  [/only the practice owner sets up the intake/i, 'intake:errors.ownerOnly'],
  [/only family helpers fill in the intake/i, 'intake:errors.helpersOnly'],
  [/this practice has no intake/i, 'intake:errors.none'],
  [/intake changed while you were filling it in/i, 'intake:errors.changed'],
  [/at most 30 questions|each intake question needs/i, 'intake:errors.questions'],
  [/a request for this recipient is already waiting/i, 'reports:errors.pending'],
  [/this request has ended; the practice can ask again/i, 'reports:errors.requestEnded'],
  [/only the person in recovery, with their own account, can authorize/i, 'reports:errors.recoveryOnly'],
  [/an authorization lasts from tomorrow up to a year/i, 'reports:errors.dates'],
  [/only the person it asks can answer it/i, 'reports:errors.notYours'],
  [/this was already answered/i, 'common:errors.alreadyHandled'],
  [/nothing to revoke/i, 'common:errors.alreadyHandled'],
  [/authorization is not signed or has ended/i, 'reports:errors.notSigned'],
  [/may only include what the authorization allows/i, 'reports:errors.sections'],
  [/choose a date range that has already happened/i, 'reports:errors.range'],
  [/only the person|only that person|you can only|as yourself/i, 'common:errors.notYours'],
  [/no pending request|not pending/i, 'common:errors.alreadyHandled'],
  // pushDiff: an update that changed no row (another phone removed it, or this phone is no longer in the family).
  [/^not saved: no \w+ row was changed$/, 'common:errors.changedElsewhere'],
  // A write row security refused ("new row violates row-level security policy for table …"): the row or this person's
  // access to it changed on another device (removed from the family, a link ended), not a problem to report as unknown.
  [/violates row-level security/i, 'common:errors.changedElsewhere'],
  [/ai consent required/i, 'common:errors.aiConsent'],
];

/** A server or database error in the person's language. Anything unknown gets `fallback` — never raw server text. */
export function friendlyError(message?: string | null, fallback = 'auth:errors.generic'): string {
  const m = message ?? '';
  const hit = KNOWN.find(([re]) => re.test(m));
  return i18n.t(hit ? hit[1] : fallback);
}

/**
 * Why an SOS urgent message didn't go, in the person's language. The respect filter gets a crisis wording that points
 * to the Call 911 button on the same screen; a network failure (or anything unknown) keeps the "call 911" reminder.
 */
export function urgentSendFailure(message?: string | null): string {
  const m = message ?? '';
  if (/respect filter/i.test(m)) return i18n.t('crisis:sos.filtered');
  // Over the 4000-character limit (the table's check constraint): say so, not "check your connection".
  if (/\b(care|chat)_messages_text_check\b/.test(m)) return i18n.t('common:errors.tooLong', { max: MESSAGE_MAX });
  const key = KNOWN.find(([re]) => re.test(m))?.[1];
  // Anything that only says why it didn't go (network, unknown, refused by row security, no longer in the family) keeps
  // the "call 911" reminder: an urgent message must never fail with a sentence that doesn't say what to do now.
  const keepsCall = !key || key === 'auth:errors.network' || key === 'common:errors.changedElsewhere' || key === 'common:errors.notInFamily';
  return i18n.t(keepsCall ? 'crisis:sos.sendFailed' : key);
}

/** create_family / create_org refuse a second one: the account already has a family or practice to open. */
export const alreadySetUp = (message?: string | null) => /already a member of a family|already on a practice team/i.test(message ?? '');

export interface FunctionFailure {
  /** 0 when there was no answer at all (offline, timed out). */
  status: number;
  /** The server's `error` (a code like 'ai_consent_required', or an English sentence) and optional `code`. */
  error: string | null;
  code: string | null;
  /** Why, when the server says (e.g. 'free_limit' with plus_required: the free AI allowance ran out). */
  /** Why the server refused, when it said (e.g. free_limit). */
  reason?: string | null;
}

/** Why an edge function call failed. An HTTP error carries the Response; a network failure carries the fetch error instead. */
export async function functionFailure(error: unknown): Promise<FunctionFailure> {
  const ctx = (error as { context?: unknown } | null)?.context;
  if (!isResponseLike(ctx)) return { status: 0, error: null, code: null };
  const b = (await ctx.json().catch(() => null)) as { error?: unknown; code?: unknown; reason?: unknown } | null;
  return {
    status: ctx.status,
    error: typeof b?.error === 'string' ? b.error : null,
    code: typeof b?.code === 'string' ? b.code : null,
    reason: typeof b?.reason === 'string' ? b.reason : null,
  };
}

/** The failures every AI function shares, in the person's language. */
export function aiFailureText(f: FunctionFailure): string {
  if (f.status === 0) return i18n.t('auth:errors.network');
  if (f.error === 'ai_consent_required') return i18n.t('common:errors.aiConsent');
  // The free allowance ran out: the server's sentence says which one and when it comes back.
  if (f.code === 'plus_required' && f.reason === 'free_limit' && f.error) return f.error;
  if (f.code === 'plus_required') return i18n.t('common:errors.plusRequired');
  if (f.code === 'paid_plan_required') return i18n.t('common:errors.paidPlanRequired');
  if (f.status === 401) return i18n.t('auth:errors.signInFirst');
  // The request was over the function's size limit: the app's "too long, send less" words.
  if (f.status === 413) return i18n.t('common:errors.docTooLong');
  if (f.status === 429) return i18n.t(/limit/i.test(f.error ?? '') ? 'common:errors.aiLimit' : 'common:errors.aiBusy');
  if (f.status === 503) return i18n.t('common:errors.aiNotReady');
  return i18n.t('common:errors.aiUnavailable');
}
