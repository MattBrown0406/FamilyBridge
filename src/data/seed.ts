import { addDays, dayKey } from '@/lib/dates';
import { uid } from '@/lib/id';
import type { FamilyState } from '@/types';

/** A realistic demo family so every tool has something to show on first launch. */
export function seedFamily(now: Date = new Date()): FamilyState {
  const d = (n: number) => dayKey(addDays(now, n));
  const at = (n: number, h: number, m = 0) => {
    const x = addDays(now, n);
    x.setHours(h, m, 0, 0);
    return x.toISOString();
  };
  const jordan = uid();
  const dana = uid();
  const mike = uid();
  const sam = uid();
  const counselor = uid();
  const family = [jordan, dana, mike, sam];

  const allAgree = (except?: string) =>
    Object.fromEntries(family.map((id) => [id, id === except ? 'discuss' : 'agree'])) as Record<string, 'agree' | 'discuss'>;

  const sertraline = uid();
  const naltrexone = uid();

  const doseLogs = [];
  for (let i = 1; i <= 6; i++) {
    if (i !== 3) doseLogs.push({ medId: sertraline, day: d(-i), time: '08:00', takenAt: at(-i, 8, 10) });
    doseLogs.push({ medId: naltrexone, day: d(-i), time: '08:00', takenAt: at(-i, 8, 12) });
  }

  return {
    version: 1,
    familyName: 'The Carter Family',
    currentMemberId: dana,
    recoveryStartDay: d(-94),
    members: [
      { id: jordan, name: 'Jordan', role: 'recovery', relation: 'Son · in recovery', color: '#1F6F78' },
      { id: dana, name: 'Dana', role: 'parent', relation: 'Mom', color: '#EE9B4A' },
      { id: mike, name: 'Mike', role: 'parent', relation: 'Dad', color: '#3E6FB0' },
      { id: sam, name: 'Sam', role: 'sibling', relation: 'Sister', color: '#7A5C99' },
      { id: counselor, name: 'Rachel M.', role: 'professional', relation: 'Family recovery coach', color: '#5E9E6E' },
    ],
    financeRules: { monthlyCap: 600, noCash: true, requireReceipt: true, approvalsNeeded: 2 },
    financeRequests: [
      { id: uid(), requesterId: jordan, amount: 85, purpose: 'Monthly bus pass to get to IOP and work', category: 'transport', payTo: 'vendor', status: 'pending', votes: { [dana]: 'yes' }, receiptConfirmed: false, createdAt: at(0, 9, 5) },
      { id: uid(), requesterId: jordan, amount: 350, purpose: 'Sober living rent — week 1 & 2', category: 'rent', payTo: 'vendor', status: 'approved', votes: { [dana]: 'yes', [mike]: 'yes' }, receiptConfirmed: true, createdAt: at(-9, 10), decidedAt: at(-9, 14) },
      { id: uid(), requesterId: jordan, amount: 120, purpose: 'Cash for "some stuff I need"', category: 'other', payTo: 'cash', status: 'declined', votes: { [dana]: 'no', [mike]: 'no' }, receiptConfirmed: false, createdAt: at(-14, 18), decidedAt: at(-14, 19) },
    ],
    meetingGoals: { [jordan]: 5, [dana]: 2, [mike]: 1, [sam]: 1 },
    meetings: [
      { id: uid(), memberId: jordan, type: 'AA', name: 'Sunrise Serenity Group', date: d(-1), verification: 'sponsor', takeaway: 'Talked about HALT — hungry, angry, lonely, tired.' },
      { id: uid(), memberId: jordan, type: 'AA', name: 'Tuesday Big Book Study', date: d(-2), verification: 'photo' },
      { id: uid(), memberId: jordan, type: 'SMART', name: 'SMART Recovery Online', date: d(-3), verification: 'self' },
      { id: uid(), memberId: dana, type: 'Al-Anon', name: 'Hope for Today Al-Anon', date: d(-2), verification: 'self', takeaway: 'I can love him without managing his recovery.' },
      { id: uid(), memberId: mike, type: 'CRAFT group', name: 'CRAFT Family Skills (Zoom)', date: d(-5), verification: 'self' },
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
      { id: uid(), memberId: mike, text: 'Jordan — 90 days last week. Proud of you, bud.', at: at(-4, 19, 2) },
      { id: uid(), memberId: jordan, text: 'Thanks dad. Honestly didn\'t think I\'d get here.', at: at(-4, 19, 20) },
      { id: uid(), memberId: dana, text: 'Family session is Thursday at 7. Sam, can you join on Zoom?', at: at(-1, 12, 40) },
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
    coach: [],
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
    coach: [],
  };
}
