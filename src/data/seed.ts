import { addDays, dayKey } from '@/lib/dates';
import { uid } from '@/lib/id';
import { DEMO_LOGO } from '@/data/demoLogo';
import { DEMO_BILL_IMAGE, DEMO_PAID_IMAGE, DEMO_RECEIPT_IMAGE } from '@/data/demoMoney';
import { emptyDocuments } from '@/lib/documentRules';
import { emptyLocation } from '@/lib/locationRules';
import { emptySafety } from '@/lib/safety';
import type { FamilyCare, FamilyState } from '@/types';

/** A realistic demo family so every tool has something to show on first launch. */
/** The demo family's id: the state a cold start shows until a family is read (also behind the offline screen). */
export const DEMO_FAMILY_ID = 'demo-family-carter';

export function seedFamily(now: Date = new Date()): FamilyState {
  const d = (n: number) => dayKey(addDays(now, n));
  const at = (n: number, h: number, m = 0) => {
    const x = addDays(now, n);
    x.setHours(h, m, 0, 0);
    return x.toISOString();
  };
  const familyKey = DEMO_FAMILY_ID;
  const jordan = uid();
  const dana = uid();
  const mike = uid();
  const sam = uid();
  const family = [jordan, dana, mike, sam];

  const allAgree = (except?: string) =>
    Object.fromEntries(family.map((id) => [id, id === except ? 'discuss' : 'agree'])) as Record<string, 'agree' | 'discuss'>;

  const bigBookLog = uid();
  const sertraline = uid();
  const naltrexone = uid();

  const doseLogs = [];
  for (let i = 1; i <= 6; i++) {
    if (i !== 3) doseLogs.push({ medId: sertraline, day: d(-i), time: '08:00', takenAt: at(-i, 8, 10) });
    doseLogs.push({ medId: naltrexone, day: d(-i), time: '08:00', takenAt: at(-i, 8, 12) });
  }

  return {
    version: 1,
    familyId: familyKey,
    familyName: 'The Carter Family',
    currentMemberId: dana,
    recoveryStartDay: d(-94),
    members: [
      { id: jordan, name: 'Jordan', role: 'recovery', relation: 'Son · in recovery', color: '#1F6F78' },
      { id: dana, name: 'Dana', role: 'parent', relation: 'Mom', color: '#EE9B4A' },
      { id: mike, name: 'Mike', role: 'parent', relation: 'Dad', color: '#3E6FB0' },
      { id: sam, name: 'Sam', role: 'sibling', relation: 'Sister', color: '#7A5C99' },
    ],
    financeRules: { monthlyCap: 600, noCash: true, requireReceipt: true, approvalsNeeded: 2, proofForBills: true },
    // Proof for money requests, one request in each state (the website tour shows them; demoMoney.ts has the images,
    // and every AI note here is a sample: nothing in the demo is read by the AI).
    financeRequests: [
      // Waiting on Mike's vote (the tour's bus pass).
      { id: uid(), requesterId: jordan, amount: 85, purpose: 'Monthly bus pass to get to IOP and work', category: 'transport', payTo: 'vendor', status: 'pending', votes: { [dana]: 'yes' }, receiptConfirmed: false, createdAt: at(0, 9, 5) },
      // A bill sent with its proof; the AI's (sample) note says it fits.
      { id: uid(), requesterId: jordan, amount: 96.4, purpose: 'Electric and water bill', category: 'utility', payTo: 'vendor', status: 'pending', votes: {}, receiptConfirmed: false, createdAt: at(-1, 19, 20),
        proofPath: DEMO_BILL_IMAGE, proofCheck: { verdict: 'looks_ok', reasons: [], seen: { total: 96.4, date: d(-6), business: 'Sample Utility Co.' }, sample: true } },
      // Approved this morning: the pump receipt is owed, so Jordan can't ask for more until he sends it.
      { id: uid(), requesterId: jordan, amount: 60, purpose: 'Gas to get to work this week', category: 'fuel', payTo: 'reimburse', status: 'approved', votes: { [dana]: 'yes', [mike]: 'yes' }, receiptConfirmed: false, createdAt: at(-1, 8), decidedAt: at(0, 10, 30), receiptOwed: true },
      // Groceries: the receipt came back $40 over (a gift card on it); the AI's (sample) note flags it for a parent.
      { id: uid(), requesterId: jordan, amount: 60, purpose: 'Groceries for the week', category: 'food', payTo: 'reimburse', status: 'approved', votes: { [dana]: 'yes', [mike]: 'yes' }, receiptConfirmed: false, createdAt: at(-4, 11), decidedAt: at(-4, 13),
        receiptOwed: true, receiptPath: DEMO_RECEIPT_IMAGE, receiptSource: 'camera', receiptCheck: { verdict: 'needs_review', reasons: ['amount_higher', 'items_to_look_at'], seen: { total: 100, date: d(-3), business: 'Corner Market' }, sample: true } },
      // Rent, paid online: the confirmation screenshot was accepted by Mike.
      { id: uid(), requesterId: jordan, amount: 350, purpose: 'Sober living rent — week 1 & 2', category: 'rent', payTo: 'vendor', status: 'approved', votes: { [dana]: 'yes', [mike]: 'yes' }, receiptConfirmed: true, createdAt: at(-9, 10), decidedAt: at(-9, 14),
        receiptOwed: true, receiptPath: DEMO_PAID_IMAGE, receiptSource: 'library', receiptCheck: { verdict: 'looks_ok', reasons: [], seen: { total: 350, date: d(-9), business: 'Sample Sober Living' }, sample: true }, receiptAcceptedBy: mike, receiptAcceptedAt: at(-8, 9) },
      { id: uid(), requesterId: jordan, amount: 120, purpose: 'Cash for "some stuff I need"', category: 'other', payTo: 'cash', status: 'declined', votes: { [dana]: 'no', [mike]: 'no' }, receiptConfirmed: false, createdAt: at(-14, 18), decidedAt: at(-14, 19) },
    ],
    meetingGoals: { [jordan]: 5, [dana]: 2, [mike]: 1, [sam]: 1 },
    meetings: [
      { id: uid(), memberId: jordan, type: 'AA', name: 'Sunrise Serenity Group', date: d(-1), verification: 'sponsor', takeaway: 'Talked about HALT — hungry, angry, lonely, tired.' },
      // Checked in from his phone: the tracker shows the place and how long he stayed (seedLocation).
      { id: bigBookLog, memberId: jordan, type: 'AA', name: 'Big Book Study', date: d(-2), verification: 'location' },
      { id: uid(), memberId: jordan, type: 'SMART', name: 'SMART Recovery Online', date: d(-3), verification: 'self' },
      { id: uid(), memberId: dana, type: 'Al-Anon', name: 'Hope for Today Al-Anon', date: d(-2), verification: 'self', takeaway: 'I can love him without managing his recovery.' },
      { id: uid(), memberId: mike, type: 'CRAFT group', name: 'CRAFT Family Skills (Zoom)', date: d(-5), verification: 'self' },
      { id: uid(), memberId: jordan, type: 'NA', name: 'Clean and Serene NA', date: d(-9), verification: 'self' },
      // A thinner month before: "What changed lately" has something to compare the last two weeks' four meetings with.
      { id: uid(), memberId: jordan, type: 'AA', name: 'Sunrise Serenity Group', date: d(-22), verification: 'self' },
      { id: uid(), memberId: jordan, type: 'AA', name: 'Big Book Study', date: d(-30), verification: 'self' },
    ],
    appointments: [
      { id: uid(), memberId: jordan, kind: 'IOP', title: 'Intensive outpatient', provider: 'Pathways IOP', at: at(0, 18), status: 'upcoming' },
      { id: uid(), memberId: jordan, kind: 'psychiatry', title: 'Med management', provider: 'Dr. Alvarez', at: at(2, 11, 30), status: 'upcoming' },
      { id: uid(), memberId: jordan, kind: 'drug-test', title: 'Random UA', provider: 'Pathways IOP', at: at(-3, 9), status: 'attended', note: 'Negative' },
      { id: uid(), memberId: jordan, kind: 'therapy', title: 'Individual therapy', provider: 'Kim Lee, LPC', at: at(-5, 16), status: 'attended' },
      { id: uid(), memberId: dana, kind: 'therapy', title: 'My own therapy', provider: 'Dr. Patel', at: at(3, 12), status: 'upcoming' },
      { id: uid(), memberId: dana, kind: 'family-therapy', title: 'Family session', provider: 'Rachel M.', at: at(5, 19), status: 'upcoming' },
    ],
    medications: [
      { id: sertraline, memberId: jordan, name: 'Sertraline', dose: '50 mg', purpose: 'Depression / anxiety', times: ['08:00'], refillDate: d(4), shareWithFamily: true },
      { id: naltrexone, memberId: jordan, name: 'Naltrexone', dose: '50 mg', purpose: 'Reduces alcohol cravings', times: ['08:00'], refillDate: d(12), shareWithFamily: true },
    ],
    doseLogs,
    chat: [
      { id: uid(), memberId: mike, text: 'Jordan — 90 days. Proud of you, bud.', at: at(-4, 19, 2) },
      { id: 'demo-chat-jordan-90', memberId: jordan, text: 'Thanks dad. Honestly didn\'t think I\'d get here.', at: at(-4, 19, 20) },
      { id: uid(), memberId: 'system', senderStaffId: DEMO_STAFF.rachel, orgId: DEMO_ORG_ID, replyTo: 'demo-chat-jordan-90', text: 'Jordan, you did the work to get here. Mike — that message was exactly the kind of short, warm encouragement we talked about. 👏', at: at(-4, 20, 5) },
      { id: uid(), memberId: dana, text: 'Family session is coming up. Sam, can you join on Zoom?', at: at(-1, 12, 40) },
      { id: uid(), memberId: sam, text: 'Yep I\'ll be there', at: at(-1, 13, 5) },
    ],
    chatBlockedCount: 0,
    boundaries: [
      { id: uid(), ownerId: dana, category: 'money', ifText: 'Jordan asks for cash', thenText: 'we pay the bill or vendor directly — never cash', agreements: allAgree(), log: [{ day: d(-14), held: true, note: 'Declined cash request calmly.' }] },
      { id: uid(), ownerId: mike, category: 'home', ifText: 'there is any alcohol or drug use in our home', thenText: 'Jordan will return to sober living that same day', agreements: allAgree(), log: [] },
      { id: uid(), ownerId: dana, category: 'communication', ifText: 'a conversation turns to yelling', thenText: 'I will pause it and we will pick it up within 24 hours', agreements: allAgree(sam), log: [] },
      { id: uid(), ownerId: jordan, category: 'communication', ifText: 'I\'m having a hard day', thenText: 'I will tell someone before it becomes a crisis — and you won\'t lecture me', agreements: allAgree(mike), log: [] },
    ],
    goals: [
      { id: uid(), title: 'Stay in IOP through graduation', ownerId: jordan, why: 'Building structure for the first 6 months.', steps: [{ text: 'Attend 3x/week', done: true }, { text: 'Complete relapse-prevention workbook', done: false }, { text: 'Graduation', done: false }], dueDay: d(40) },
      { id: uid(), title: 'Weekly family meeting — no skipping', ownerId: 'family', why: 'Get on the same page before small things become big things.', steps: [{ text: 'Pick a standing time', done: true }, { text: '4 meetings in a row', done: false }] },
      { id: uid(), title: 'Stop checking Jordan\'s location', ownerId: dana, why: 'Trust gets rebuilt with actions, and my anxiety is mine to manage.', steps: [{ text: 'Talk to my therapist about it', done: true }, { text: 'One week without checking', done: false }] },
    ],
    relapsePlan: {
      warningSigns: ['Skipping meetings or IOP', 'Isolating in his room', 'Asking for cash', 'Seeing old friends from using days', 'Not sleeping'],
      steps: [
        { who: 'Jordan', action: 'Call my sponsor and tell one family member the same day.' },
        { who: 'Dana & Mike', action: 'Stay calm. No lecture. Ask: "What do you need right now?"' },
        { who: 'Family', action: 'Call Rachel (coach) to schedule a family session within 48 hours.' },
        { who: 'Jordan', action: 'Go back to daily meetings and add an extra IOP day.' },
      ],
      whatWeWillNotDo: ['Give cash', 'Keep it a secret from each other', 'Threaten things we won\'t follow through on'],
      updatedAt: at(-10, 20),
    },
    agenda: [
      { id: uid(), text: 'Sam\'s concerns about the "pause if yelling" boundary', addedBy: sam, done: false, source: 'boundary' },
      { id: uid(), text: 'Plan for Jordan\'s birthday — sober celebration ideas', addedBy: dana, done: false, source: 'manual' },
    ],
    nextFamilyMeeting: at(3, 19),
    wins: [
      { id: uid(), memberId: jordan, text: 'Hit 90 days sober 🎉', at: at(-4, 18), cheers: [dana, mike, sam] },
      { id: uid(), memberId: dana, text: 'Said no to a cash request without yelling. First time.', at: at(-14, 20), cheers: [mike] },
      { id: uid(), memberId: sam, text: 'Went to my first Alateen meeting', at: at(-6, 21), cheers: [dana, jordan] },
    ],
    checkIns: [
      { id: uid(), memberId: jordan, day: d(-1), mood: 4, stress: 2, craving: 2, selfCare: ['meeting', 'exercise'] },
      { id: uid(), memberId: dana, day: d(-1), mood: 3, stress: 4, selfCare: ['walk'] },
    ],
    careTeam: [
      { id: uid(), name: 'Rachel M.', role: 'Family recovery coach', phone: '555-0142' },
      { id: uid(), name: 'Kim Lee, LPC', role: 'Jordan\'s therapist', phone: '555-0199', forMemberId: jordan },
      { id: uid(), name: 'Dr. Alvarez', role: 'Psychiatrist', phone: '555-0167', forMemberId: jordan },
      { id: uid(), name: 'Tom (sponsor)', role: 'AA sponsor', phone: '555-0110', forMemberId: jordan },
      { id: uid(), name: 'Pathways IOP', role: 'Treatment program', phone: '555-0100', forMemberId: jordan },
    ],
    drugTests: [
      { id: uid(), memberId: jordan, day: d(-3), kind: 'urine', source: 'program', result: 'negative', substances: [], observed: true, note: 'Random UA at Pathways', createdAt: at(-3, 10) },
      { id: uid(), memberId: jordan, day: d(-10), kind: 'saliva', source: 'lab', result: 'negative', substances: [], observed: true, labId: 'demo-lab', note: '10-panel oral fluid · final', createdAt: at(-8, 10) },
      { id: uid(), memberId: jordan, day: d(-17), kind: 'saliva', source: 'home', result: 'negative', substances: [], observed: true, loggedByMemberId: dana, createdAt: at(-17, 20) },
      { id: uid(), memberId: jordan, day: d(-24), kind: 'urine', source: 'program', result: 'dilute', substances: [], observed: false, note: 'Retested next day — negative', createdAt: at(-24, 10) },
    ],
    letters: [
      {
        id: uid(),
        authorId: dana,
        recipient: 'Jordan',
        body: "Jordan, I love you more than anything. I still remember you at six, teaching Sam to ride her bike and running next to her the whole way.\n\nWhen you were using, I stopped sleeping. The night you didn't come home in March, I sat by the window until 4 a.m. I was so scared I would get a call.\n\nYou always lie to me and I'm tired of it.\n\nI'm asking you to go to Pathways today. Everything is ready.",
        status: 'draft',
        shareFamily: false,
        sharePro: false,
        updatedAt: at(-2, 21),
        feedback: {
          overall: 'This letter is full of love and a vivid, specific memory — that will land. One line slips into blame and could make Jordan defensive right when you want him listening.',
          tone: 'mixed',
          strengths: ['Opens with love and a specific memory ("teaching Sam to ride her bike")', 'Describes a real moment with an "I" statement ("I sat by the window until 4 a.m.")', 'Makes a clear, loving ask with help already arranged'],
          concerns: [{ quote: "You always lie to me and I'm tired of it.", issue: '"Always" + blame', suggestion: 'When I didn\'t know what was true, I felt alone and scared.' }],
          missing: ['requestBoundary'],
          readMinutes: 1.5,
          at: at(-2, 21, 5),
        },
      },
    ],
    conversations: [
      { id: uid(), memberId: sam, day: d(-1), channel: 'in_person', theirMood: 'receptive', helpMentioned: true, summary: 'Walked the dog with Jordan. He said work has been stressful and an old friend (Tyler) keeps texting him. He said maybe he should tell Kim about it. I just listened.', source: 'manual' },
      { id: uid(), memberId: mike, day: d(-2), channel: 'phone', theirMood: 'defensive', helpMentioned: false, summary: 'Asked if he was still going to meetings every day. He got short with me and said "I\'m handling it, dad."', source: 'manual' },
    ],
    labs: [{ id: 'demo-lab', name: 'Partner Lab (sample)', kitKinds: ['saliva'] }],
    labKits: [{ id: uid(), memberId: jordan, labId: 'demo-lab', kitCode: 'SK-204817', status: 'received', statusAt: at(-1, 15), registeredBy: dana }],
    insights: [
      {
        id: 'demo-insight-1',
        createdAt: at(0, 7, 30),
        trigger: 'daily',
        data: {
          version: 2,
          headline: 'Jordan told Sam about stress and an old using friend, and wondered about bringing it to Kim. A good week to keep things warm and let him lead.',
          safety: null,
          said: [
            { quote: 'He said maybe he should tell Kim about it.', source: "Sam's conversation log, yesterday", meaning: 'He brought up getting support himself. Reinforcing that, without pushing, keeps it his.' },
            { quote: 'an old friend (Tyler) keeps texting him', source: "Sam's conversation log, yesterday", meaning: 'A risk he was willing to talk about: something to add to Thursday\'s family session.' },
          ],
          nextStep: 'Sam follows up casually: "I\'m really glad you told me about Tyler. Want me to sit with you while you text Kim?" Dana and Mike notice anything he does, without asking about it first.',
          // Kept neutral for app builds up to 6.3.x (see legacyFields in supabase/functions/insights).
          stage: 'unknown',
          window: {
            state: 'closed',
            confidence: 'low',
            why: '',
            signals: [
              { quote: 'He said maybe he should tell Kim about it.', source: "Sam's conversation log, yesterday", meaning: 'He brought up getting support himself. Reinforcing that, without pushing, keeps it his.' },
              { quote: 'an old friend (Tyler) keeps texting him', source: "Sam's conversation log, yesterday", meaning: 'A risk he was willing to talk about: something to add to Thursday\'s family session.' },
            ],
            move: 'Sam follows up casually: "I\'m really glad you told me about Tyler. Want me to sit with you while you text Kim?" Dana and Mike notice anything he does, without asking about it first.',
            timing: '',
          },
          messengers: [],
          coaching: [
            { memberId: dana, working: 'You held the cash boundary calmly and brought up the family session without pressure.', shifts: [], nextLine: 'I noticed how hard you\'re working. Anything I can take off your plate this week?' },
            { memberId: mike, working: '"Proud of you, bud" landed — Jordan answered warmly right away.', shifts: [{ said: 'Are you still going to meetings every day?', instead: "I saw you made it to Tuesday's Big Book study — that's great." }], nextLine: 'Want to grab breakfast Saturday? My treat, no agenda.' },
            { memberId: sam, working: 'You listened without fixing — and he opened up about Tyler. That\'s exactly right.', shifts: [], nextLine: "I'm really glad you told me. Want me to sit with you while you text Kim?" },
          ],
          drift: [
            { area: 'goal', title: '"Stop checking location" is stalled', detail: 'One step done out of two for over a week. Worth bringing to your own therapy session Thursday.', severity: 'low', memberId: dana },
            { area: 'communication', title: 'Questions that feel like checking up', detail: 'Direct "are you still…" questions got a defensive reply. Reinforcing what he did works better.', severity: 'medium', memberId: mike },
          ],
          patterns: ['Talks where someone listened without asking for proof went calmly.', 'The family is consistent on money — keep that going.'],
          nextSteps: ['Sam checks in with Jordan casually in the next 48 hours.', 'Mike swaps one check-up question for one specific compliment this week.', 'Bring "old friends texting" to Thursday\'s family session agenda.'],
        },
      },
    ],
    coach: [],
    ...seedTogether({ jordan, dana, mike, sam }, at, now),
    ...seedSafety({ jordan, dana, mike, sam }, d, at),
    ...seedLocation({ jordan, dana, meetingLogId: bigBookLog }, at),
    ...emptyDocuments(),
    documents: seedDocuments({ jordan, dana, mike }, at),
    releases: seedReleases({ jordan, dana, mike }, d, at),
    premium: true,
    insightsEnabled: true,
    plan: { sponsorOrg: 'Harbor Recovery', sponsorUntil: '2099-01-01T00:00:00.000Z' },
    care: seedCare(familyKey, { jordan, dana, mike }, d, at),
  };
}

export const DEMO_ORG_ID = 'demo-org-harbor';
/** The demo practice is on the white-label plan, so the family demo shows its brand. */
export const DEMO_BRAND = { brandName: 'Harbor Recovery', brandLogoPath: DEMO_LOGO, brandPrimary: '#2B4C8C', brandAccent: '#8FC1E8', plan: 'organization' as const, planUntil: '2099-01-01T00:00:00.000Z' };
export const DEMO_STAFF = { rachel: 'demo-staff-rachel', marcus: 'demo-staff-marcus', priya: 'demo-staff-priya' };

/** The Carters' connected practice (fictional), shared by the family demo and the professional demo. */
function seedCare(familyId: string, m: { jordan: string; dana: string; mike: string }, d: (n: number) => string, at: (n: number, h: number, mm?: number) => string): FamilyCare {
  const orgId = DEMO_ORG_ID;
  return {
    orgs: [
      { id: orgId, name: 'Harbor Recovery Partners', kind: 'interventionist', ...DEMO_BRAND },
      { id: 'demo-org-summit', name: 'Summit Treatment Center', kind: 'treatment_center' },
    ],
    staff: [
      { id: DEMO_STAFF.rachel, orgId, name: 'Rachel M.', title: 'Family recovery coach', role: 'owner', status: 'active' },
      { id: DEMO_STAFF.marcus, orgId, name: 'Marcus T.', title: 'Family therapist', role: 'staff', status: 'active' },
    ],
    links: [{
      // The journey so far: 30 days of residential treatment, then Harbor took over.
      id: 'demo-link-summit', familyId, orgId: 'demo-org-summit', status: 'revoked', createdAt: at(-96, 10), revokedAt: at(-62, 12), endedBy: 'practice',
      endNote: 'Jordan completed 30 days of residential treatment. So proud of this family.', kind: 'ongoing', guidance: '',
      scopes: { money: true, meetings: true, appointments: true, meds: true, plan: true, checkins: true, tests: true, chat: false },
    }, {
      id: 'demo-link-carter', familyId, orgId, status: 'active', leadStaffId: DEMO_STAFF.rachel, createdAt: at(-60, 10),
      scopes: { money: true, meetings: true, appointments: true, meds: true, plan: true, checkins: true, tests: true, chat: true },
      guidance: 'We are using CRAFT with this family. Encourage positive reinforcement for sober behavior, calm natural consequences, and no ultimatums. Dana is working on stepping back from monitoring; support her self-care. Mike tends to lecture — suggest short, warm check-ins instead.',
    }],
    handoffs: [
      {
        id: 'demo-handoff-1', familyId, fromOrgId: 'demo-org-summit', toOrgId: orgId, fromOrgName: 'Summit Treatment Center', toOrgName: 'Harbor Recovery', toOrgKind: 'interventionist',
        note: 'Jordan is discharging after 30 days. Recommend weekly family coaching, IOP 3x/week and sober living. Mom is ready to step back from monitoring; Dad benefits from structure.',
        includeHistory: true, includeNotes: false, endMyCare: true, status: 'accepted', decidedAt: at(-62, 12), createdAt: at(-63, 9),
      },
      {
        id: 'demo-handoff-2', familyId, fromOrgId: orgId, toOrgId: 'demo-org-pathways', fromOrgName: 'Harbor Recovery', toOrgName: 'Pathways Outpatient', toOrgKind: 'outpatient',
        note: 'Jordan is ready to step down from IOP to weekly outpatient therapy with Pathways. We will stay involved for family coaching through the transition.',
        includeHistory: true, includeNotes: false, endMyCare: false, status: 'pending', createdAt: at(-1, 16),
      },
    ],
    tasks: [
      { id: 'demo-task-1', familyId, orgId, assignedMemberId: m.dana, title: 'Go to two Al-Anon meetings this week', dueDay: d(3), createdByStaffId: DEMO_STAFF.rachel, createdAt: at(-4, 9) },
      { id: 'demo-task-2', familyId, orgId, assignedMemberId: m.mike, title: 'Practice one 5-minute check-in with Jordan — listen, no advice', dueDay: d(-1), createdByStaffId: DEMO_STAFF.rachel, createdAt: at(-6, 9) },
      { id: 'demo-task-3', familyId, orgId, assignedMemberId: m.jordan, title: 'Finish relapse-prevention worksheet, section 2', dueDay: d(5), createdByStaffId: DEMO_STAFF.marcus, createdAt: at(-2, 15) },
      { id: 'demo-task-4', familyId, orgId, title: 'Hold your weekly family meeting', detail: 'Use the 4-step format in the app. 30 minutes max.', dueDay: d(-3), createdByStaffId: DEMO_STAFF.rachel, createdAt: at(-9, 9), doneAt: at(-3, 20), doneByMemberId: m.dana },
    ],
    messages: [
      { id: 'demo-cm-1', familyId, orgId, senderStaffId: DEMO_STAFF.rachel, text: 'Great work holding the line on the cash request last week. That consistency matters more than any single conversation.', at: at(-13, 10) },
      { id: 'demo-cm-2', familyId, orgId, senderMemberId: m.dana, text: 'Thank you. It was hard. Mike and I are more on the same page now.', at: at(-13, 19) },
      { id: 'demo-cm-2b', familyId, orgId, senderStaffId: DEMO_STAFF.rachel, text: 'That shows. Proud of you both — see you at the next session.', at: at(-12, 8, 40) },
      { id: 'demo-cm-3', familyId, orgId, senderStaffId: DEMO_STAFF.rachel, text: 'Ahead of the family session: Sam still wants to talk about the "pause if yelling" boundary — let\'s give her the floor first.', at: at(-1, 9, 30) },
      { id: 'demo-cm-4', familyId, orgId, senderMemberId: m.dana, text: 'Will do. Should we bring up Jordan\'s birthday plans too?', at: at(-1, 12) },
      { id: 'demo-cm-5', familyId, orgId, senderStaffId: DEMO_STAFF.rachel, text: 'Yes — sober celebration ideas are a great, positive topic. Keep it short.', at: at(-1, 14, 10) },
    ],
    sessions: [
      { id: 'demo-s-1', familyId, orgId, staffId: DEMO_STAFF.marcus, at: at(-12, 19), kind: 'family_session', status: 'attended', summary: 'Worked on I-statements. Everyone practiced one. Next: agree on the "pause" boundary.' },
      { id: 'demo-s-2', familyId, orgId, staffId: DEMO_STAFF.rachel, at: at(-5, 19), kind: 'family_session', status: 'attended', summary: 'Celebrated 90 days. Mike shared how hard it is not to lecture. Homework: 5-minute listening check-ins.' },
      { id: 'demo-s-3', familyId, orgId, staffId: DEMO_STAFF.rachel, at: at(5, 19), kind: 'family_session', status: 'upcoming' },
    ],
    access: [
      { id: 'demo-a-1', familyId, orgId, staffId: DEMO_STAFF.rachel, action: 'viewed_overview', at: at(-1, 9, 20) },
      { id: 'demo-a-2', familyId, orgId, staffId: DEMO_STAFF.marcus, action: 'viewed_plan', at: at(-2, 14, 50) },
      { id: 'demo-a-3', familyId, orgId, staffId: DEMO_STAFF.rachel, action: 'viewed_overview', at: at(-5, 17) },
    ],
  };
}

export function emptyFamily(familyName: string, you: { name: string; role: FamilyState['members'][number]['role']; relation: string }, color: string): FamilyState {
  const base = seedFamily();
  const me = uid();
  return {
    ...base,
    familyName,
    currentMemberId: me,
    recoveryStartDay: dayKey(),
    members: [{ id: me, name: you.name, role: you.role, relation: you.relation, color }],
    financeRequests: [],
    meetingGoals: {},
    meetings: [],
    appointments: [],
    medications: [],
    doseLogs: [],
    chat: [],
    boundaries: [],
    goals: [],
    relapsePlan: { warningSigns: [], steps: [], whatWeWillNotDo: [] },
    agenda: [],
    nextFamilyMeeting: undefined,
    wins: [],
    checkIns: [],
    careTeam: [],
    drugTests: [],
    letters: [],
    conversations: [],
    insights: [],
    coach: [],
    premium: false,
    plan: undefined,
    ...emptySafety(),
    ...emptyLocation(),
    ...emptyDocuments(),
    homeState: undefined,
    cameHome: undefined,
  };
}

/** Location: Jordan lets the family ask, checked in (and out) at a meeting two days ago, and answered Dana once. */
function seedLocation(p: { jordan: string; dana: string; meetingLogId: string }, at: (n: number, h: number, m?: number) => string): Pick<FamilyState, 'locationSharing' | 'locationRequests' | 'locationCheckins'> {
  return {
    locationSharing: [{ memberId: p.jordan, since: at(-20, 9) }],
    locationRequests: [
      { id: uid(), requesterId: p.dana, targetId: p.jordan, note: 'Just checking you got to work okay.', status: 'shared', createdAt: at(-1, 8, 40), expiresAt: at(-1, 10, 40), respondedAt: at(-1, 8, 52), lat: 34.1478, lng: -118.1445, accuracyM: 20, place: 'Colorado Blvd, Pasadena, CA' },
    ],
    locationCheckins: [
      { id: uid(), memberId: p.jordan, kind: 'meeting', meetingLogId: p.meetingLogId, label: 'Big Book Study', at: at(-2, 18, 58), lat: 34.1561, lng: -118.1319, accuracyM: 15, place: 'Community Center, Pasadena, CA', outAt: at(-2, 20, 4), outLat: 34.1561, outLng: -118.1319, outPlace: 'Community Center, Pasadena, CA' },
    ],
  };
}

/**
 * The papers a family keeps reaching for. In the demo there is no file behind them (nothing is uploaded): they show
 * who can open each one, and what the practice sees.
 */
function seedDocuments(p: { jordan: string; dana: string; mike: string }, at: (n: number, h: number, m?: number) => string): FamilyState['documents'] {
  return [
    { id: uid(), uploadedBy: p.dana, title: 'Court date notice', category: 'legal', path: '', mime: 'application/pdf', sizeBytes: 96_000, audience: 'helpers', sharePro: false, createdAt: at(-9, 9) },
    { id: uid(), uploadedBy: p.jordan, title: 'Aftercare schedule', category: 'treatment', path: '', mime: 'image/jpeg', sizeBytes: 780_000, audience: 'family', sharePro: true, createdAt: at(-30, 12) },
    { id: uid(), uploadedBy: p.mike, title: 'Insurance card, front and back', category: 'insurance', path: '', mime: 'image/jpeg', sizeBytes: 1_240_000, audience: 'helpers', sharePro: false, createdAt: at(-38, 18) },
    { id: uid(), uploadedBy: p.dana, title: 'Discharge plan from Summit', category: 'treatment', path: '', mime: 'application/pdf', sizeBytes: 412_000, audience: 'family', sharePro: true, createdAt: at(-40, 10) },
  ];
}

/** A release Jordan signed so the family's practice can talk with Dana and Mike. */
function seedReleases(p: { jordan: string; dana: string; mike: string }, d: (n: number) => string, at: (n: number, h: number, m?: number) => string): FamilyState['releases'] {
  return [{
    id: uid(), signerId: p.jordan, orgId: DEMO_ORG_ID, provider: 'Harbor Recovery', recipients: [p.dana, p.mike], recipientNames: 'Dana, Mike',
    info: ['attendance', 'progress', 'discharge'], purpose: 'So my family can support my recovery.', expiresOn: d(320), signedName: 'Jordan Carter', signedAt: at(-45, 15), formVersion: 1,
  }];
}

/** Family safety: a quiet week with two warning signs, two Narcan kits (one expiring soon) and a texting rotation. */
function seedSafety(p: { jordan: string; dana: string; mike: string; sam: string }, d: (n: number) => string, at: (n: number, h: number, m?: number) => string): Pick<FamilyState, 'moments' | 'outreach' | 'observations' | 'naloxoneKits' | 'training' | 'homeState' | 'outreachRotation' | 'radarShared' | 'riskDates'> {
  return {
    moments: [
      { id: uid(), memberId: p.mike, situation: 'money', note: 'Asked for $60 "for gas". Told him we pay bills directly and offered to fill the tank.', toldFamily: true, createdAt: at(-6, 19, 40) },
      { id: uid(), memberId: p.dana, situation: 'lying', note: 'Said he went to IOP; the program said he left early.', toldFamily: true, createdAt: at(-12, 21) },
    ],
    outreach: [
      { id: uid(), memberId: p.dana, channel: 'text', body: 'Morning! Proud of you for getting up early for work this week. Dinner Sunday?', sentAt: at(0, 7, 45) },
      { id: uid(), memberId: p.sam, channel: 'text', body: 'Hey, thinking of you. Want to grab tacos Saturday? My treat.', sentAt: at(-1, 17, 20) },
      { id: uid(), memberId: p.mike, channel: 'call', body: 'Quick call about the game — kept it light.', sentAt: at(-3, 19) },
    ],
    observations: [
      { id: uid(), memberId: p.sam, sign: 'Seeing old friends from using days', note: 'Tyler keeps texting him.', selfReport: false, createdAt: at(-1, 21) },
      { id: uid(), memberId: p.dana, sign: 'Not sleeping', note: 'Light on in his room at 3 a.m. two nights in a row.', selfReport: false, createdAt: at(-2, 8) },
      { id: uid(), memberId: p.mike, sign: 'Skipping meetings or IOP', note: '', selfReport: false, createdAt: at(-12, 20) },
    ],
    naloxoneKits: [
      { id: uid(), holderId: p.dana, location: 'Kitchen drawer by the fridge', expiresOn: d(320), kind: 'nasal', createdBy: p.dana, createdAt: at(-40, 12) },
      { id: uid(), holderId: p.mike, location: 'Mike’s work bag', expiresOn: d(41), kind: 'nasal', createdBy: p.mike, createdAt: at(-300, 12) },
    ],
    training: [
      { memberId: p.dana, kind: 'naloxone', doneAt: at(-40, 12, 30) },
      { memberId: p.sam, kind: 'naloxone', doneAt: at(-20, 18) },
    ],
    homeState: 'CA',
    outreachRotation: { 0: p.dana, 1: p.dana, 3: p.mike, 5: p.sam },
    radarShared: false,
    riskDates: [{ id: uid(), day: d(9), label: 'Jordan’s birthday', yearly: true }],
  };
}

/** Together: the Carters are ~3 months into recovery — mostly aligned, still split on how much to trust and check. */
function seedTogether(p: { jordan: string; dana: string; mike: string; sam: string }, at: (n: number, h: number, m?: number) => string, now: Date): Pick<FamilyState, 'stage' | 'programStartedAt' | 'alignment' | 'asks' | 'pacts' | 'signatures' | 'scripts' | 'treatmentPlans' | 'trustSteps' | 'progress' | 'familyMeetings'> {
  const round = dayKey(now).slice(0, 7);
  const last = new Date(now.getFullYear(), now.getMonth() - 1, 15);
  const lastRound = dayKey(last).slice(0, 7);
  const r = (memberId: string, rd: string, answers: Record<string, number>, need = '', shareNeed = false) => ({ id: uid(), memberId, round: rd, answers, need, shareNeed, updatedAt: at(-2, 20) });
  const pactId = uid();
  return {
    stage: 'recovery',
    programStartedAt: at(-10, 19),
    alignment: [
      r(p.dana, round, { trust: 3, money: 4, monitor: 3, slip: 3, past: 3, talkRecovery: 3, secrets: 2, hope: 4, holding: 3, united: 4 }, "I need us to stop talking about Jordan's choices behind his back.", true),
      r(p.mike, round, { trust: 2, money: 5, monitor: 4, slip: 4, past: 4, talkRecovery: 4, secrets: 2, hope: 3, holding: 3, united: 3 }, 'Back each other up in front of Jordan, even when we disagree in private.', true),
      r(p.sam, round, { trust: 4, money: 4, monitor: 2, slip: 3, past: 3, talkRecovery: 3, secrets: 3, hope: 5, holding: 4, united: 4 }),
      r(p.dana, lastRound, { trust: 2, money: 4, monitor: 4, slip: 2, past: 3, talkRecovery: 3, secrets: 3, hope: 3, holding: 2, united: 3 }),
      r(p.mike, lastRound, { trust: 1, money: 5, monitor: 5, slip: 5, past: 5, talkRecovery: 5, secrets: 3, hope: 2, holding: 2, united: 2 }),
      r(p.sam, lastRound, { trust: 4, money: 3, monitor: 2, slip: 3, past: 2, talkRecovery: 3, secrets: 4, hope: 4, holding: 3, united: 3 }),
    ],
    asks: [
      { id: uid(), memberId: p.dana, kind: 'money', note: 'Asked for $60 "for gas and stuff"', amount: 60, response: 'holding', createdAt: at(-1, 17, 40) },
      { id: uid(), memberId: p.mike, kind: 'ride', note: 'Ride to IOP Thursday', response: 'yes', createdAt: at(-3, 8, 15) },
      { id: uid(), memberId: p.dana, kind: 'bills', note: 'Phone bill is past due', amount: 45, response: 'family', createdAt: at(-5, 12, 5) },
      { id: uid(), memberId: p.sam, kind: 'money', note: 'Borrow $20 until Friday', amount: 20, response: 'holding', createdAt: at(-6, 21, 30) },
    ],
    pacts: [{
      id: pactId,
      version: 2,
      updatedBy: p.dana,
      updatedAt: at(-2, 21),
      body: {
        goal: "Support Jordan's recovery as one team — and take care of ourselves along the way.",
        will: ['Tell each other when Jordan asks one of us for something', 'Say what we see calmly, without lecturing', 'Celebrate progress out loud', 'Go to our own support meetings'],
        wont: ['Give cash', 'Keep secrets from each other about Jordan', "Make threats we won't carry out"],
        answers: {
          money: 'We pay bills or vendors directly — never cash.',
          housing: 'Jordan lives in sober living. Moving home is a family decision after 6 months.',
          ride: 'Rides to meetings, IOP and work are always a yes.',
          bills: 'We cover his phone bill directly while he is in IOP.',
          legal: "We won't pay fines or bail. We'll help him find a lawyer.",
        },
        invitation: "Jordan, we're with you. Keep going to IOP and meetings, and tell one of us when a day is hard — we'll listen without lecturing.",
      },
    }],
    signatures: [
      { id: uid(), memberId: p.dana, version: 2, signedAt: at(-2, 21, 5) },
      { id: uid(), memberId: p.mike, version: 2, signedAt: at(-2, 22) },
      { id: uid(), memberId: p.jordan, version: 2, signedAt: at(-1, 9) },
      { id: uid(), memberId: p.sam, version: 1, signedAt: at(-12, 20) },
    ],
    scripts: [
      { id: uid(), kind: 'money', situation: 'Jordan asks for cash', words: "I love you, and I'm not going to give cash. I'm glad to pay that bill directly — send it to me.", createdBy: p.dana, createdAt: at(-12, 20) },
      { id: uid(), kind: 'use', situation: 'Jordan seems off or skips IOP', words: "I noticed you missed IOP today. I'm not upset — I care about you. Is everything okay?", createdBy: p.mike, createdAt: at(-12, 20) },
      { id: uid(), kind: 'housing', situation: 'Jordan asks to move back home', words: "We'd love that when the time is right. Let's bring it to the family meeting and look at the plan together.", createdBy: p.dana, createdAt: at(-9, 20) },
    ],
    treatmentPlans: [{
      id: uid(),
      updatedAt: at(-12, 20),
      data: {
        options: [
          { name: 'Pathways IOP — add days', phone: '555-0100', note: 'Kim can add a 4th day the same week' },
          { name: 'Lakeview Recovery (residential)', phone: '555-0177', note: 'Takes our insurance; call admissions first' },
        ],
        insurance: "Blue Shield PPO — card in Dana's wallet; pre-auth notes on the fridge",
        driver: 'Mike',
        bag: ['ID and insurance card', 'A week of clothes', 'Medications in their bottles', 'Phone charger', 'A few phone numbers written down'],
        invitation: "Jordan, we love you and we're not angry. A bed is ready at Harbor today. Will you let us take you?",
        messengerId: p.sam,
      },
    }],
    trustSteps: [
      { id: uid(), title: 'Car keys back', requirement: '90 days, IOP attendance, and a daily check-in', days: 90, status: 'earned', agreements: { [p.dana]: 'agree', [p.mike]: 'agree', [p.sam]: 'agree', [p.jordan]: 'agree' }, earnedAt: at(-3, 18), createdBy: p.mike, createdAt: at(-60, 20) },
      { id: uid(), title: 'Managing his own paycheck', requirement: '120 days and a monthly budget he shares with Dana', days: 120, status: 'working', agreements: { [p.dana]: 'agree', [p.mike]: 'agree', [p.sam]: 'agree', [p.jordan]: 'agree' }, createdBy: p.dana, createdAt: at(-30, 20) },
      { id: uid(), title: 'Weekends at home', requirement: '150 days, and a family session with Kim first', days: 150, status: 'working', agreements: { [p.dana]: 'agree', [p.mike]: 'discuss', [p.jordan]: 'agree' }, createdBy: p.dana, createdAt: at(-9, 20) },
    ],
    progress: [
      { memberId: p.dana, lesson: 'r1', doneAt: at(-9, 21) },
      { memberId: p.mike, lesson: 'r1', doneAt: at(-8, 7) },
      { memberId: p.sam, lesson: 'r1', doneAt: at(-8, 22) },
      { memberId: p.dana, lesson: 'r2', doneAt: at(-2, 21) },
      { memberId: p.sam, lesson: 'r2', doneAt: at(-1, 22) },
    ],
    familyMeetings: [
      { id: uid(), heldAt: at(-4, 19), topic: 'How much should we check on Jordan?', decisions: ["Dana stops checking Jordan's location", "Jordan shares a weekly 'how I'm doing' at the meeting"], attendees: [p.dana, p.mike, p.jordan, p.sam], createdBy: p.dana },
    ],
  };
}
