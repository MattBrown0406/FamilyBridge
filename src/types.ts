export type Role = 'recovery' | 'parent' | 'spouse' | 'sibling' | 'child' | 'grandparent' | 'professional';

export interface Member {
  id: string;
  name: string;
  role: Role;
  relation: string;
  color: string;
  /** Set when this person has their own account; placeholder members (e.g. a young child) have none. */
  userId?: string;
  status?: 'active' | 'pending';
  /** Removed or left: their history stays, but nobody can act for them (unlike a placeholder). */
  left?: boolean;
}

export type PayMethod = 'vendor' | 'reimburse' | 'cash';
export type RequestStatus = 'pending' | 'approved' | 'declined';
export type Vote = 'yes' | 'no';

/** The kinds of help (supabase/functions/_shared/moneyTypes.ts MONEY_TYPES: the one list of what each takes). */
export type MoneyCategory = 'utility' | 'rent' | 'phone' | 'medical' | 'legal' | 'fuel' | 'food' | 'transport' | 'other';
/** How a receipt was taken: a live photo in the app, a photo or screenshot from the library, or a file. */
export type ReceiptSource = 'camera' | 'library' | 'file' | 'web_photo';

/**
 * The AI's check of a bill or receipt (set by the server only: functions/money-proof). It flags things for a parent to
 * look at; it never decides. reasons are codes (supabase/functions/_shared/moneyCheck.ts), shown in kind words.
 */
export interface MoneyCheck {
  verdict: 'looks_ok' | 'needs_review' | 'not_checked';
  reasons: string[];
  /** What the AI read off it. */
  seen?: { total: number | null; date: string | null; business: string | null };
  /** The file this check is for: a newer file waits for its own. */
  path?: string;
  checkedAt?: string;
  /** The demo's made-up verdict: no AI read anything. */
  sample?: boolean;
}

export interface FinanceRequest {
  id: string;
  requesterId: string;
  amount: number;
  purpose: string;
  category: MoneyCategory;
  payTo: PayMethod;
  status: RequestStatus;
  votes: Record<string, Vote>;
  /** A parent confirmed the payment (with or without a receipt). Set by the server only (money_receipt_action). */
  receiptConfirmed: boolean;
  /** Storage path (synced) or local file URI (demo) of the receipt photo or file. */
  receiptPath?: string;
  receiptSource?: ReceiptSource;
  /** Storage path (synced) or local file URI (demo) of the bill sent with the request. */
  proofPath?: string;
  /** The picked file's type, on this phone only (a web "blob:" address doesn't say it is a PDF). */
  proofFileType?: string;
  receiptFileType?: string;
  /** Server-set from here down. Who logged it (when someone logged it for another member). */
  loggedBy?: string;
  proofCheck?: MoneyCheck;
  receiptCheck?: MoneyCheck;
  /** Every check of the receipt, oldest first (earlier photos included). */
  receiptChecks?: MoneyCheck[];
  /** Approved while "Receipt required" was on (after proof for money requests began): a receipt is owed. */
  receiptOwed?: boolean;
  receiptAcceptedBy?: string;
  receiptAcceptedAt?: string;
  receiptRetakeBy?: string;
  receiptRetakeAt?: string;
  receiptWaivedBy?: string;
  receiptWaivedAt?: string;
  receiptWaiveNote?: string;
  createdAt: string;
  decidedAt?: string;
}

export interface FinanceRules {
  monthlyCap: number;
  noCash: boolean;
  requireReceipt: boolean;
  approvalsNeeded: number;
  /** "Proof required for bills": a bill's kinds need the bill before sending. Missing means on. */
  proofForBills?: boolean;
}

export type MeetingType = 'AA' | 'NA' | 'SMART' | 'Celebrate Recovery' | 'Al-Anon' | 'Nar-Anon' | 'CRAFT group' | 'Family Squares' | 'Other';
export type Verification = 'self' | 'sponsor' | 'photo' | 'location';

export interface MeetingLog {
  id: string;
  memberId: string;
  type: MeetingType;
  name: string;
  date: string;
  verification: Verification;
  takeaway?: string;
}

export type ApptKind = 'therapy' | 'psychiatry' | 'medical' | 'family-therapy' | 'IOP' | 'drug-test' | 'sponsor';
export type ApptStatus = 'upcoming' | 'attended' | 'missed' | 'rescheduled';

export interface Appointment {
  id: string;
  memberId: string;
  kind: ApptKind;
  title: string;
  provider: string;
  at: string;
  status: ApptStatus;
  replacesId?: string;
  note?: string;
}

export interface Medication {
  id: string;
  memberId: string;
  name: string;
  dose: string;
  purpose: string;
  times: string[];
  refillDate?: string;
  shareWithFamily: boolean;
  /** Day it was added (YYYY-MM-DD, local): adherence starts counting from here. */
  startDay?: string;
  /** When it was added (ISO): on startDay, a dose time before this wasn't due yet. Absent on older data. */
  startedAt?: string;
}

export interface DoseLog {
  medId: string;
  day: string;
  time: string;
  takenAt: string;
}

export interface ChatMessage {
  id: string;
  memberId: string | 'system';
  text: string;
  at: string;
  kind?: 'message' | 'pause' | 'win';
  /** Set when a professional (who the family shares chat with) posted it. */
  senderStaffId?: string;
  orgId?: string;
  /** The message this one replies to (shown as a quote). */
  replyTo?: string;
  /** Who posted it, as the server recorded it (posted_by): set on a pause notice posted since that was recorded. */
  postedBy?: string;
}

export type BoundaryCategory = 'money' | 'home' | 'substances' | 'communication' | 'safety' | 'treatment';
export type Agreement = 'agree' | 'discuss';

export interface Boundary {
  id: string;
  ownerId: string;
  category: BoundaryCategory;
  ifText: string;
  thenText: string;
  agreements: Record<string, Agreement>;
  log: { day: string; held: boolean; note?: string }[];
}

export interface Goal {
  id: string;
  title: string;
  ownerId: string | 'family';
  why: string;
  steps: { text: string; done: boolean }[];
  dueDay?: string;
}

export interface RelapsePlan {
  warningSigns: string[];
  steps: { who: string; action: string }[];
  whatWeWillNotDo: string[];
  updatedAt?: string;
}

export interface AgendaItem {
  id: string;
  text: string;
  addedBy: string;
  done: boolean;
  source?: 'boundary' | 'manual' | 'alignment' | 'lesson';
  /** Only the family's helpers can read it (e.g. a radar huddle); the person in recovery never sees it. */
  helpersOnly?: boolean;
}

export interface Win {
  id: string;
  memberId: string;
  text: string;
  at: string;
  cheers: string[];
}

export interface CheckIn {
  id: string;
  memberId: string;
  day: string;
  mood: number;
  stress: number;
  craving?: number;
  selfCare: string[];
  note?: string;
}

export interface CareContact {
  id: string;
  name: string;
  role: string;
  phone?: string;
  forMemberId?: string;
}

export interface CoachMessage {
  id: string;
  from: 'me' | 'coach';
  text: string;
  at: string;
  /** 7.0: the AI crisis check (behind the word check) said this question looks like an emergency. Kept on the phone. */
  crisis?: boolean;
}

export type TestKind = 'urine' | 'saliva' | 'breath' | 'hair' | 'blood' | 'patch';
export type TestSource = 'home' | 'lab' | 'program';
export type TestResult = 'negative' | 'positive' | 'dilute' | 'missed' | 'refused' | 'pending';

export interface DrugTest {
  id: string;
  memberId: string;
  day: string;
  kind: TestKind;
  source: TestSource;
  result: TestResult;
  substances: string[];
  observed: boolean;
  note?: string;
  loggedByMemberId?: string;
  loggedByStaffId?: string;
  /** The practice whose professional logged it (logged_by_org, set by the server). It stays after that staff member is
   *  removed (logged_by_staff is then empty), so the practice's active staff can still correct or remove it. */
  loggedByOrgId?: string;
  /** Set when a partner lab sent this result (lab-verified; nobody in the family can edit it). */
  labId?: string;
  /** The lab's own id for this result (external_ref). It stays when the lab partner is deleted (labId then empty), so
   *  such a row is still a lab result, not one the family logged. Read only; never written by the app. */
  externalRef?: string;
  reportUrl?: string;
  createdAt: string;
}

export interface LabPartner {
  id: string;
  name: string;
  kitKinds: string[];
}

export interface LabKit {
  id: string;
  memberId: string;
  labId: string;
  kitCode: string;
  status: 'registered' | 'collected' | 'received' | 'resulted' | 'rejected';
  statusAt: string;
  testId?: string;
  registeredBy?: string;
}

/** The three paragraphs of an intervention letter (the guide's template). */
export type LetterSection = 'whyHere' | 'howAffected' | 'requestBoundary';
export interface LetterFeedback {
  overall: string;
  tone: 'loving' | 'mixed' | 'harsh';
  strengths: string[];
  concerns: { quote: string; issue: string; suggestion: string }[];
  missing: LetterSection[];
  readMinutes: number;
  at?: string;
}

export interface InterventionLetter {
  id: string;
  authorId: string;
  recipient: string;
  body: string;
  status: 'draft' | 'ready';
  shareFamily: boolean;
  sharePro: boolean;
  feedback?: LetterFeedback;
  updatedAt: string;
}

export type LovedOneMood = 'calm' | 'receptive' | 'remorseful' | 'defensive' | 'angry' | 'intoxicated' | 'withdrawn';
export interface ConversationLog {
  createdAt?: string;
  id: string;
  memberId: string;
  day: string;
  channel: 'in_person' | 'phone' | 'text' | 'other';
  theirMood: LovedOneMood;
  helpMentioned: boolean;
  summary: string;
  source: 'manual' | 'live_coach' | 'outreach';
}

export type WindowState = 'closed' | 'opening' | 'open';
/** A moment from the family's records: the words, where and when, and what it could mean. */
export interface InsightMoment { quote: string; source: string; meaning: string }
export interface InsightData {
  /** 2 since 7.0: no readiness rating, stage or ranking of relatives (stage, window and messengers are kept neutral). */
  version?: 2;
  headline: string;
  safety: string | null;
  /** What was said, and when (7.0 on; older reads carry these in window.signals). */
  said?: InsightMoment[];
  /** One next step (7.0 on; older reads carry it in window.move). */
  nextStep?: string;
  /** @deprecated Not shown since 7.0 (a readiness verdict); kept for builds up to 6.3.x. Always 'unknown' from version 2. */
  stage: 'precontemplation' | 'contemplation' | 'preparation' | 'action' | 'maintenance' | 'unknown';
  /** @deprecated The readiness rating is not shown since 7.0; kept for builds up to 6.3.x. Always 'closed' from version 2. */
  window: { state: WindowState; confidence: 'low' | 'medium' | 'high'; why: string; signals: InsightMoment[]; move: string; timing: string };
  /** @deprecated Not shown since 7.0 (a ranking of relatives); kept for builds up to 6.3.x. Always empty from version 2. */
  messengers: { memberId: string; why: string }[];
  coaching: { memberId: string; working: string; shifts: { said: string; instead: string }[]; nextLine: string }[];
  drift: { area: string; title: string; detail: string; severity: 'low' | 'medium' | 'high'; memberId: string | null }[];
  patterns: string[];
  nextSteps: string[];
}
export interface FamilyInsight {
  id: string;
  createdAt: string;
  trigger: 'manual' | 'daily';
  data: InsightData;
}

/* ---------- Together: from divided to united ---------- */

/** Where the family is right now: the loved one is still using, in treatment, or in early recovery. */
export type FamilyStage = 'active' | 'treatment' | 'recovery';
export const FAMILY_STAGES: FamilyStage[] = ['active', 'treatment', 'recovery'];

/** What the family said is hardest right now, at sign-up. Picks their first step (src/lib/firstStep.ts). */
export type FamilyFocus = 'safety' | 'treatment' | 'talking' | 'money' | 'boundaries' | 'relapse' | 'myself';
export const FAMILY_FOCUSES: FamilyFocus[] = ['safety', 'treatment', 'talking', 'money', 'boundaries', 'relapse', 'myself'];

/** One helper's private Alignment Check answers for a month (synced: only your own are ever loaded). */
export interface AlignmentResponse {
  id: string;
  memberId: string;
  /** YYYY-MM */
  round: string;
  /** Question key → answer 1–5. */
  answers: Record<string, number>;
  /** What I most need from the rest of the family (shared without a name only if shareNeed). */
  need: string;
  shareNeed: boolean;
  updatedAt: string;
}
/** The family's combined answers for one month: how many chose each option — never who. */
export interface AlignmentRound {
  round: string;
  respondents: number;
  /** Question key → five counts (answers 1..5). Empty until two people have answered. */
  counts: Record<string, number[]>;
  needs: string[];
}

export type AskKind = 'money' | 'housing' | 'ride' | 'legal' | 'bills' | 'help' | 'other';
export const ASK_KINDS: AskKind[] = ['money', 'housing', 'ride', 'bills', 'legal', 'other'];
export type AskResponse = 'holding' | 'yes' | 'family' | 'struggling';
/** "Before you say yes": the loved one asked a family helper for something. Helpers only. */
export interface Ask {
  id: string;
  /** Who was asked (or, for 'help', the person asking for help). */
  memberId: string;
  kind: AskKind;
  note: string;
  amount?: number;
  response: AskResponse;
  createdAt: string;
}

/** The pact's answer to each kind of ask. */
export type PactAnswerKind = 'money' | 'housing' | 'ride' | 'bills' | 'legal';
export const PACT_ANSWER_KINDS: PactAnswerKind[] = ['money', 'housing', 'ride', 'bills', 'legal'];
export interface PactBody {
  goal: string;
  /** What we will do (for each other and for our loved one). */
  will: string[];
  /** What we won't do. */
  wont: string[];
  answers: Partial<Record<PactAnswerKind, string>>;
  /** What we're asking of our loved one, in words written for them. */
  invitation: string;
}
export interface Pact {
  id: string;
  body: PactBody;
  /** Set by the server: every change is a new version that everyone signs again. */
  version: number;
  updatedBy?: string;
  updatedAt: string;
}
export interface PactSignature {
  id: string;
  memberId: string;
  version: number;
  signedAt: string;
}

export type ScriptKind = AskKind | 'use';
/** "Our words": a line the family agreed to use in a hard moment. Helpers only. */
export interface FamilyScript {
  id: string;
  kind: ScriptKind;
  situation: string;
  words: string;
  createdBy?: string;
  createdAt: string;
}

export interface TreatmentOption {
  name: string;
  phone?: string;
  url?: string;
  note?: string;
}
/** Everything ready for the moment the window opens. Helpers only. */
export interface TreatmentPlanData {
  options: TreatmentOption[];
  insurance: string;
  driver: string;
  bag: string[];
  invitation: string;
  /** Who's best placed to make the invitation. */
  messengerId?: string;
}
export interface TreatmentPlan {
  id: string;
  data: TreatmentPlanData;
  updatedAt: string;
}

/** Trust Ladder: what rebuilds trust in early recovery, and what it earns back. */
export interface TrustStep {
  id: string;
  title: string;
  requirement: string;
  /** Days in recovery this step needs (counted from the family's recovery start day). */
  days?: number;
  status: 'working' | 'earned' | 'paused';
  agreements: Record<string, Agreement>;
  earnedAt?: string;
  createdBy?: string;
  createdAt: string;
}

export interface ProgramProgress {
  memberId: string;
  /** Lesson key, e.g. 'a3' (active track) or 'r2' (recovery track). */
  lesson: string;
  doneAt: string;
}

export interface FamilyMeetingRecord {
  id: string;
  heldAt: string;
  topic: string;
  decisions: string[];
  attendees: string[];
  createdBy?: string;
}

export interface FamilyState {
  /** Local demo personas only. Synced programs never enter the family cache. */
  demoPrograms?: import('./lib/familyPrograms').DemoPrograms;
  version: 1;
  familyId?: string;
  inviteCode?: string;
  /** People who joined with the code and are waiting for a parent/partner to approve them. */
  pendingMembers?: Member[];
  /** True while the family has Family Plus (its own subscription or included by a practice). */
  premium?: boolean;
  plan?: FamilyPlanStatus;
  /** Connected professionals, their tasks, messages and sessions. */
  care?: FamilyCare;
  familyName: string;
  currentMemberId: string;
  recoveryStartDay: string;
  /**
   * The recovery start day as saved for the family; null when none is saved (no days count is shown). Left out only
   * by local data built before this was tracked (the demo), where the day counts unless the family is still using.
   */
  recoveryStartSaved?: string | null;
  /**
   * Set by Today's "where are things right now?" card (StartDetailsCard) to the stage it saves: that save is where the
   * family started, not a move (families.stage_is_start). Sent only with the edit that set it (src/store/sync.ts);
   * never read back from the server.
   */
  stageStartMark?: FamilyStage;
  members: Member[];
  financeRules: FinanceRules;
  /** Who last changed the money rules, and when (server-set). */
  financeRulesChangedBy?: string;
  financeRulesChangedAt?: string;
  financeRequests: FinanceRequest[];
  meetingGoals: Record<string, number>;
  meetings: MeetingLog[];
  appointments: Appointment[];
  medications: Medication[];
  doseLogs: DoseLog[];
  chat: ChatMessage[];
  chatBlockedCount: number;
  boundaries: Boundary[];
  goals: Goal[];
  relapsePlan: RelapsePlan;
  agenda: AgendaItem[];
  nextFamilyMeeting?: string;
  wins: Win[];
  checkIns: CheckIn[];
  careTeam: CareContact[];
  drugTests: DrugTest[];
  letters: InterventionLetter[];
  conversations: ConversationLog[];
  /** Partner labs that are live, and this family's registered test kits. */
  labs?: LabPartner[];
  labKits?: LabKit[];
  /** A family helper turned Family Insights on (after agreeing to AI processing). */
  insightsEnabled?: boolean;
  /** Newest first; written by the server (Family Insights). */
  insights?: FamilyInsight[];
  /** Each member's answers to the release of the practice that pays for the family (undefined: not read). */
  chatReleases?: ChatRelease[];
  coach: CoachMessage[];
  /* Together */
  stage: FamilyStage;
  /** What's hardest right now (asked at sign-up; picks the family's first step). */
  focus?: FamilyFocus;
  /** When someone finished or dismissed the family's first step on Today. */
  firstStepDoneAt?: string;
  /** When the family started the program (its week count starts here). */
  programStartedAt?: string;
  /** Alignment Check answers (synced: only mine; demo: everyone's). */
  alignment: AlignmentResponse[];
  /** The combined map from the server (synced helpers only; the demo computes it from `alignment`). */
  alignmentMap?: AlignmentRound[];
  asks: Ask[];
  /** At most one: the family's pact. */
  pacts: Pact[];
  signatures: PactSignature[];
  scripts: FamilyScript[];
  /** At most one: the family's treatment plan. */
  treatmentPlans: TreatmentPlan[];
  trustSteps: TrustStep[];
  progress: ProgramProgress[];
  familyMeetings: FamilyMeetingRecord[];
  /* Family safety */
  moments: FamilyMoment[];
  outreach: OutreachMessage[];
  observations: WarningObservation[];
  naloxoneKits: NaloxoneKit[];
  training: SafetyTraining[];
  /** Two-letter U.S. state code (where to get naloxone). */
  homeState?: string;
  /** Weekday (0 = Sunday … 6 = Saturday) → the helper who reaches out that day. */
  outreachRotation: Record<string, string>;
  /** A parent or partner shared the early-warning radar with the person in recovery. */
  radarShared: boolean;
  riskDates: RiskDate[];
  cameHome?: CameHome;
  /* Location check-ins */
  /** Who has said the family may ask where they are (each person turns this on for themselves). */
  locationSharing: LocationSharing[];
  /** "Where are you right now?" requests I sent or was sent (never anyone else's). */
  locationRequests: LocationRequest[];
  /** "I'm here" check-ins: my own, and (for helpers) the family's. */
  locationCheckins: LocationCheckin[];
  /* Documents */
  documents: FamilyDocument[];
  releases: InfoRelease[];
}

/* ---------- Location check-ins ---------- */

/** A place the phone reported, once, when its owner tapped a button. Nothing is ever tracked in the background. */
export interface Place {
  lat: number;
  lng: number;
  /** How sure the phone was, in meters. */
  accuracyM?: number;
  /** A readable address or neighborhood, when the phone could name one. */
  place?: string;
}

export interface LocationSharing {
  memberId: string;
  since: string;
}

export type LocationRequestStatus = 'pending' | 'shared' | 'declined';
export interface LocationRequest {
  id: string;
  requesterId: string;
  targetId: string;
  note: string;
  status: LocationRequestStatus;
  createdAt: string;
  /** Unanswered by then, it lapses (two hours, set by the server). */
  expiresAt: string;
  respondedAt?: string;
  /** Coordinates are kept 90 days; the place name stays. */
  lat?: number;
  lng?: number;
  accuracyM?: number;
  place?: string;
}

export interface LocationCheckin {
  id: string;
  memberId: string;
  kind: 'checkin' | 'meeting';
  /** The meeting log this check-in belongs to. */
  meetingLogId?: string;
  label: string;
  at: string;
  lat?: number;
  lng?: number;
  accuracyM?: number;
  place?: string;
  outAt?: string;
  outLat?: number;
  outLng?: number;
  outPlace?: string;
}

/* ---------- Documents and releases ---------- */

export const DOC_CATEGORIES = ['treatment', 'medical', 'insurance', 'legal', 'release', 'other'] as const;
export type DocCategory = (typeof DOC_CATEGORIES)[number];
/** Who in the family may open a document: everyone, the helpers only, or only whoever added it. */
export type DocAudience = 'family' | 'helpers' | 'mine';
export const DOC_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const;
export type DocType = (typeof DOC_TYPES)[number];
/** The largest file the vault takes (the bucket's own limit). */
export const DOC_MAX_BYTES = 10 * 1024 * 1024;

export interface FamilyDocument {
  id: string;
  uploadedBy: string;
  title: string;
  category: DocCategory;
  /** Storage path (synced) or a local file URI (demo). */
  path: string;
  mime: DocType;
  sizeBytes: number;
  audience: DocAudience;
  sharePro: boolean;
  createdAt: string;
}

export const RELEASE_INFO = ['attendance', 'progress', 'tests', 'medications', 'appointments', 'discharge', 'billing', 'substance_use'] as const;
export type ReleaseInfo = (typeof RELEASE_INFO)[number];
/** A signed permission for a provider to talk with named family members. Never edited; its signer can revoke it. */
export interface InfoRelease {
  id: string;
  signerId: string;
  /** Set when the provider is a practice the family is connected to in the app (that practice can then read it). */
  orgId?: string;
  provider: string;
  /** Family members who may receive the information. */
  recipients: string[];
  /** Their names as written when it was signed. */
  recipientNames: string;
  info: ReleaseInfo[];
  purpose: string;
  /** YYYY-MM-DD */
  expiresOn: string;
  signedName: string;
  signedAt: string;
  revokedAt?: string;
  formVersion: number;
}

/* ---------- Family safety ---------- */

/** "What's happening right now?" — the hard moments families face between "fine" and 911. */
export const SITUATIONS = ['unresponsive', 'suicide', 'angry', 'intoxicated', 'money', 'found', 'missing', 'lying', 'usingAgain', 'refusesHelp', 'wantsHelp', 'leavingTreatment'] as const;
export type Situation = (typeof SITUATIONS)[number];

/** A hard moment a helper handled (helpers only). */
export interface FamilyMoment {
  id: string;
  memberId: string;
  situation: Situation;
  note: string;
  /** The rest of the family's helpers were told (a push notification). */
  toldFamily: boolean;
  createdAt: string;
}

/** Something a helper sent or said to the loved one outside the app (helpers only). */
export interface OutreachMessage {
  createdAt?: string;
  id: string;
  memberId: string;
  channel: 'text' | 'call' | 'visit' | 'other';
  body: string;
  sentAt: string;
}

/** A warning sign someone noticed. Self-reports come from the person in recovery. */
export interface WarningObservation {
  id: string;
  memberId: string;
  sign: string;
  note: string;
  selfReport: boolean;
  createdAt: string;
}

export interface NaloxoneKit {
  id: string;
  holderId?: string;
  location: string;
  /** YYYY-MM-DD */
  expiresOn?: string;
  kind: 'nasal' | 'injection' | 'other';
  createdBy?: string;
  createdAt: string;
}

export interface SafetyTraining {
  memberId: string;
  kind: 'naloxone';
  doneAt: string;
}

/** A date the family marks as hard (an anniversary, a birthday, the day of a loss). */
export interface RiskDate {
  id: string;
  /** YYYY-MM-DD; with `yearly`, only the month and day matter. */
  day: string;
  label: string;
  yearly: boolean;
}

export const CAME_HOME_FROM = ['treatment', 'detox', 'jail', 'hospital', 'other'] as const;
export type CameHomeFrom = (typeof CAME_HOME_FROM)[number];
/** The loved one came home after a stretch without using: tolerance is lower, so overdose risk is higher. */
export interface CameHome {
  from: CameHomeFrom;
  /** YYYY-MM-DD */
  day: string;
  by?: string;
}

/* ---------- Professional layer ---------- */

export type OrgKind = 'treatment_center' | 'interventionist' | 'therapist' | 'coach' | 'sober_living' | 'outpatient' | 'other';
export type Scope = 'money' | 'meetings' | 'appointments' | 'meds' | 'tests' | 'plan' | 'checkins' | 'chat';
export const SCOPES: Scope[] = ['money', 'meetings', 'appointments', 'meds', 'tests', 'plan', 'checkins', 'chat'];
export type Scopes = Record<Scope, boolean>;

export interface Organization {
  id: string;
  name: string;
  kind: OrgKind;
  connectCode?: string;
  staffCode?: string;
  /** FamilyBridge's own crisis line (the founder's account). */
  isCrisisLine?: boolean;
  /** White label (shown to connected families while whiteLabelUntil is in the future). */
  brandName?: string;
  brandLogoPath?: string;
  brandPrimary?: string;
  brandAccent?: string;
  whiteLabelUntil?: string;
  /** Practice plan (billed outside the app, set by an admin). */
  plan?: PracticePlan;
  /** From a connect-code lookup only: the practice's plan is paid, so a family that connects comes under its licence. */
  licenses?: boolean;
  planUntil?: string;
  /** How often the practice pays (null/undefined = not recorded). */
  billingPeriod?: BillingPeriod;
}

export type PracticePlan = 'none' | 'solo' | 'practice' | 'organization';
/** Families a plan covers (null = unlimited). 'none' is a 3-family trial. */
export const PLAN_LIMITS: Record<PracticePlan, number | null> = { none: 3, solo: 15, practice: 50, organization: null };
export type BillingPeriod = 'monthly' | 'quarterly' | 'annual';
export const BILLING_PERIODS: BillingPeriod[] = ['monthly', 'quarterly', 'annual'];
export const PERIOD_MONTHS: Record<BillingPeriod, number> = { monthly: 1, quarterly: 3, annual: 12 };
/** Price per billing period (quarterly saves 5%, annual 15%). Matches familybridgeapp.com/for-providers. */
export const PLAN_PRICES: Record<Exclude<PracticePlan, 'none'>, Record<BillingPeriod, number>> = {
  solo: { monthly: 149, quarterly: 424.99, annual: 1520 },
  practice: { monthly: 399, quarterly: 1137, annual: 4070 },
  organization: { monthly: 1499, quarterly: 4272, annual: 15290 },
};

/** One practice referring a family to the next (e.g. intervention → treatment → sober living). */
export interface CareHandoff {
  id: string;
  familyId: string;
  fromOrgId?: string;
  toOrgId: string;
  fromOrgName: string;
  toOrgName: string;
  toOrgKind: OrgKind;
  note: string;
  includeHistory: boolean;
  includeNotes: boolean;
  endMyCare: boolean;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled';
  decidedAt?: string;
  createdAt: string;
  /** 'invite' = a practice (e.g. after an SOS session) inviting the family to continue as clients. */
  kind?: 'handoff' | 'invite';
}

/** A practice may read an earlier practice's care history for this family. */
export interface HistoryGrant {
  familyId: string;
  orgId: string;
  sourceOrgId: string;
  sourceOrgName: string;
  includeNotes: boolean;
  grantedAt: string;
}

/** Who pays for Family Plus: the family, or a practice that includes it. */
export interface FamilyPlanStatus {
  ownUntil?: string;
  sponsorOrg?: string;
  /** The practice whose paid plan includes this family (its chat and records reach it: see chatRelease.ts). */
  sponsorOrgId?: string;
  sponsorUntil?: string;
}

/**
 * A family member's answer to the release a practice that pays for the family asks for: their own messages, notes,
 * outreach drafts, location check-ins, medications and private documents reach the practice while it stands. A new
 * answer ends the one before (endedAt), so what was shared when stays on record.
 */
export interface ChatRelease {
  id: string;
  memberId: string;
  orgId: string;
  answer: 'signed' | 'declined';
  signedName?: string;
  answeredAt: string;
  endedAt?: string;
  formVersion: number;
  language: 'en' | 'es';
}

export interface Staff {
  id: string;
  orgId: string;
  name: string;
  title: string;
  role: 'owner' | 'staff';
  status: 'active' | 'pending';
  userId?: string;
  /** Gets the morning summary of families that need them (paying practices; on unless they turned it off). */
  digest?: boolean;
}

/** A family's consent for one practice to see (parts of) their data. */
export interface FamilyLink {
  id: string;
  familyId: string;
  orgId: string;
  status: 'active' | 'revoked';
  scopes: Scopes;
  leadStaffId?: string;
  /** Professional's guidance that the family's AI Coach follows. */
  guidance: string;
  createdAt: string;
  /** 'crisis' = a 24-hour SOS session with the FamilyBridge crisis line. */
  kind?: 'ongoing' | 'crisis';
  expiresAt?: string;
  revokedAt?: string;
  /** Why the link ended: the family disconnected, the practice completed care, or it was handed off. */
  endedBy?: 'family' | 'practice' | 'handoff';
  endNote?: string;
  /** The family lets this practice use AI on what it shares (the practice's AI Assistant). Off by default. */
  aiAllowed?: boolean;
  /** When this connection last began: reconnecting starts a new one, unlike createdAt. */
  connectedAt?: string;
  /**
   * Practice side only: the practice's paid plan covers this family, so every area counts as shared (personal items
   * still reach it only under each person's release, which the database applies).
   */
  licensed?: boolean;
  connectedBy?: string;
  /**
   * Crisis rows only: an SOS session that took over this practice's ended ongoing care keeps that end here (when, who,
   * the practice's note). Read only while kind is 'crisis'; undefined on an older server.
   */
  careEndedAt?: string;
  careEndedBy?: 'family' | 'practice' | 'handoff';
  careEndNote?: string;
}

export interface CareTask {
  id: string;
  familyId: string;
  orgId: string;
  assignedMemberId?: string;
  title: string;
  detail?: string;
  dueDay?: string;
  createdByStaffId?: string;
  createdAt: string;
  doneAt?: string;
  doneByMemberId?: string;
}

export interface CareMessage {
  /** Kept from someone in recovery unless they wrote it or it answers them (set by the server as it's written). */
  hiddenFromRecovery?: boolean;
  answersMemberId?: string;
  /** A practice's choice as it writes (the server checks it, and answersMemberId is its other form). */
  audience?: 'everyone' | 'helpers';
  id: string;
  familyId: string;
  orgId: string;
  senderMemberId?: string;
  senderStaffId?: string;
  text: string;
  at: string;
  /** Sent from the SOS screen. */
  urgent?: boolean;
}

export type SessionStatus = 'upcoming' | 'attended' | 'missed' | 'cancelled';
export interface CareSession {
  id: string;
  familyId: string;
  orgId: string;
  staffId?: string;
  at: string;
  kind: string;
  status: SessionStatus;
  summary?: string;
}

export interface ProNote {
  id: string;
  familyId: string;
  orgId: string;
  authorStaffId?: string;
  body: string;
  createdAt: string;
}

export interface AccessEntry {
  id: string;
  familyId: string;
  orgId: string;
  staffId?: string;
  action: string;
  at: string;
}

/** What the family side sees of its professional relationships. */
export interface FamilyCare {
  links: FamilyLink[];
  orgs: Organization[];
  staff: Staff[];
  tasks: CareTask[];
  messages: CareMessage[];
  sessions: CareSession[];
  access: AccessEntry[];
  handoffs?: CareHandoff[];
  /** Offline demo only: the family's SOS allowance (live data comes from crisis_line_status). */
  demoAllowance?: { includedUsed: boolean; credits: number };
}

export interface ProCase {
  link: FamilyLink;
  /** The family's data, limited to what they chose to share. */
  family: FamilyState;
}

export interface ProAssistantMessage {
  id: string;
  from: 'me' | 'ai';
  text: string;
  at: string;
  familyId?: string;
  /** The practice it was asked in: the thread is stored per account, and a family can be linked to two practices. */
  orgId?: string;
}

export interface ProState {
  version: 1;
  org: Organization;
  meId: string;
  staff: Staff[];
  cases: ProCase[];
  tasks: CareTask[];
  messages: CareMessage[];
  sessions: CareSession[];
  notes: ProNote[];
  access: AccessEntry[];
  assistant: ProAssistantMessage[];
  handoffs?: CareHandoff[];
  /** Earlier practices' care history this practice inherited through handoffs (read-only). */
  history?: { grants: HistoryGrant[]; tasks: CareTask[]; messages: CareMessage[]; sessions: CareSession[]; notes: ProNote[] };
}
