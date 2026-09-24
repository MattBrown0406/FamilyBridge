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
}

export type PayMethod = 'vendor' | 'reimburse' | 'cash';
export type RequestStatus = 'pending' | 'approved' | 'declined';
export type Vote = 'yes' | 'no';

export interface FinanceRequest {
  id: string;
  requesterId: string;
  amount: number;
  purpose: string;
  category: 'rent' | 'transport' | 'phone' | 'food' | 'medical' | 'legal' | 'other';
  payTo: PayMethod;
  status: RequestStatus;
  votes: Record<string, Vote>;
  receiptConfirmed: boolean;
  /** Storage path (synced) or local file URI (demo) of the receipt photo. */
  receiptPath?: string;
  createdAt: string;
  decidedAt?: string;
}

export interface FinanceRules {
  monthlyCap: number;
  noCash: boolean;
  requireReceipt: boolean;
  approvalsNeeded: number;
}

export type MeetingType = 'AA' | 'NA' | 'SMART' | 'Celebrate Recovery' | 'Al-Anon' | 'Nar-Anon' | 'CRAFT group' | 'Other';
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
  source?: 'boundary' | 'manual';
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
}

export interface FamilyState {
  version: 1;
  familyId?: string;
  inviteCode?: string;
  /** People who joined with the code and are waiting for a parent/partner to approve them. */
  pendingMembers?: Member[];
  /** True while any family member has an active subscription. */
  premium?: boolean;
  familyName: string;
  currentMemberId: string;
  recoveryStartDay: string;
  members: Member[];
  financeRules: FinanceRules;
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
  coach: CoachMessage[];
}
