import { emptyDocuments } from '@/lib/documentRules';
import { emptyLocation } from '@/lib/locationRules';
import { emptySafety } from '@/lib/safety';
import { emptyTogether } from '@/lib/together';
import { addDays, dayKey } from '@/lib/dates';
import { uid } from '@/lib/id';
import { DEMO_BRAND, DEMO_ORG_ID, DEMO_STAFF, seedFamily } from '@/data/seed';
import type { CareMessage, CareSession, CareTask, FamilyState, ProCase, ProNote, ProState, Scopes } from '@/types';

const ALL: Scopes = { money: true, meetings: true, appointments: true, meds: true, plan: true, checkins: true, tests: true, chat: false };

interface Profile {
  familyName: string;
  lovedOne: [string, string]; // name, relation
  parent: [string, string];
  daysSober: number;
  /** Substance found on a recent program drug test. */
  positiveTest?: string;
  adherence: number; // 0..1 over last 7 days
  craving: number;
  lastCheckInDaysAgo: number;
  meetingsThisWeek: number;
  meetingGoal: number;
  missedAppt?: string;
  cashRequest?: boolean;
  boundarySlip?: boolean;
  win?: string;
  scopes?: Partial<Scopes>;
  lead: string;
}

/** Build a believable family snapshot from a few dials, so the caseload shows every status. */
function makeFamily(p: Profile, now: Date): { family: FamilyState; ids: { loved: string; parent: string } } {
  const at = (n: number, h: number) => {
    const x = addDays(now, n);
    x.setHours(h, 0, 0, 0);
    return x.toISOString();
  };
  const loved = uid();
  const parent = uid();
  const med = uid();
  const doseDays = Math.round(p.adherence * 7);
  const f: FamilyState = {
    ...emptyTogether(),
    ...emptySafety(),
    ...emptyLocation(),
    ...emptyDocuments(),
    version: 1,
    familyId: uid(),
    familyName: p.familyName,
    currentMemberId: parent,
    recoveryStartDay: dayKey(addDays(now, -p.daysSober)),
    // Families with sober days are in recovery, so the caseload shows their day line (an 'active' family has none).
    stage: p.daysSober > 0 ? 'recovery' : 'active',
    members: [
      { id: loved, name: p.lovedOne[0], role: 'recovery', relation: p.lovedOne[1], color: '#1F6F78', userId: 'x' },
      { id: parent, name: p.parent[0], role: 'parent', relation: p.parent[1], color: '#EE9B4A', userId: 'y' },
    ],
    financeRules: { monthlyCap: 400, noCash: true, requireReceipt: true, approvalsNeeded: 1 },
    financeRequests: p.cashRequest
      ? [{ id: uid(), requesterId: loved, amount: 200, purpose: 'Cash — "need it for stuff"', category: 'other', payTo: 'cash', status: 'declined', votes: { [parent]: 'no' }, receiptConfirmed: false, createdAt: at(-2, 21), decidedAt: at(-2, 22) }]
      : [],
    meetingGoals: { [loved]: p.meetingGoal, [parent]: 1 },
    meetings: Array.from({ length: p.meetingsThisWeek }, (_, i) => ({ id: uid(), memberId: loved, type: 'AA' as const, name: 'Home group', date: dayKey(addDays(now, -i)), verification: 'sponsor' as const })),
    appointments: [
      ...(p.missedAppt ? [{ id: uid(), memberId: loved, kind: 'IOP' as const, title: p.missedAppt, provider: 'Program', at: at(-1, 18), status: 'missed' as const }] : []),
      { id: uid(), memberId: loved, kind: 'therapy' as const, title: 'Individual therapy', provider: 'Therapist', at: at(-4, 15), status: 'attended' as const },
      { id: uid(), memberId: loved, kind: 'psychiatry' as const, title: 'Med management', provider: 'Psychiatrist', at: at(3, 11), status: 'upcoming' as const },
    ],
    medications: [{ id: med, memberId: loved, name: 'Naltrexone', dose: '50 mg', purpose: 'Cravings', times: ['08:00'], shareWithFamily: true }],
    doseLogs: Array.from({ length: doseDays }, (_, i) => ({ medId: med, day: dayKey(addDays(now, -(i + 1))), time: '08:00', takenAt: at(-(i + 1), 8) })),
    chat: [],
    chatBlockedCount: 0,
    boundaries: [
      { id: uid(), ownerId: parent, category: 'money', ifText: `${p.lovedOne[0]} asks for cash`, thenText: 'we pay the bill directly', agreements: { [parent]: 'agree', [loved]: 'agree' }, log: p.boundarySlip ? [{ day: dayKey(addDays(now, -2)), held: false, note: 'Gave $40 after an argument.' }] : [{ day: dayKey(addDays(now, -6)), held: true }] },
    ],
    goals: [{ id: uid(), title: 'Complete IOP', ownerId: loved, why: 'Structure for the first months.', steps: [{ text: 'Attend 3x/week', done: true }, { text: 'Graduate', done: false }] }],
    relapsePlan: { warningSigns: ['Skipping meetings', 'Isolating', 'Asking for cash'], steps: [{ who: p.lovedOne[0], action: 'Call sponsor same day' }], whatWeWillNotDo: ['Give cash'] },
    agenda: [],
    wins: p.win ? [{ id: uid(), memberId: loved, text: p.win, at: at(-1, 19), cheers: [parent] }] : [],
    checkIns: p.lastCheckInDaysAgo >= 0 ? [{ id: uid(), memberId: loved, day: dayKey(addDays(now, -p.lastCheckInDaysAgo)), mood: p.craving >= 7 ? 2 : 4, stress: p.craving >= 7 ? 8 : 3, craving: p.craving, selfCare: ['meeting'] }] : [],
    careTeam: [],
    drugTests: p.positiveTest
      ? [{ id: uid(), memberId: loved, day: dayKey(addDays(now, -2)), kind: 'urine', source: 'program', result: 'positive', substances: [p.positiveTest], observed: true, createdAt: at(-2, 10) }]
      : [{ id: uid(), memberId: loved, day: dayKey(addDays(now, -5)), kind: 'urine', source: 'program', result: 'negative', substances: [], observed: true, createdAt: at(-5, 10) }],
    letters: [],
    conversations: [],
    coach: [],
  };
  return { family: f, ids: { loved, parent } };
}

export function seedPractice(now: Date = new Date()): ProState {
  const orgId = DEMO_ORG_ID;
  const cases: ProCase[] = [];
  const tasks: CareTask[] = [];
  const messages: CareMessage[] = [];
  const sessions: CareSession[] = [];
  const notes: ProNote[] = [];
  const h = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * 3600e3).toISOString();
  const link = (familyId: string, lead: string, scopes: Scopes, guidance: string, daysAgo: number) => ({
    id: uid(), familyId, orgId, status: 'active' as const, scopes, leadStaffId: lead, guidance, createdAt: addDays(now, -daysAgo).toISOString(),
  });

  // The Carters: the same family as the family-side demo.
  const carter = seedFamily(now);
  const care = carter.care!;
  // In the practice demo the Carters also share chat (so Family Insights show) and Dana shared her letter.
  const harbor = care.links.find((l) => l.orgId === DEMO_ORG_ID)!;
  const carterLink = { ...harbor, scopes: { ...harbor.scopes, chat: true } };
  cases.push({ link: carterLink, family: { ...carter, care: undefined, letters: carter.letters.map((l) => ({ ...l, sharePro: true })), members: carter.members.map((m) => ({ ...m, userId: 'x' })) } });
  tasks.push(...care.tasks);
  messages.push(...care.messages);
  sessions.push(...care.sessions);
  notes.push({ id: uid(), familyId: carter.familyId!, orgId, authorStaffId: DEMO_STAFF.rachel, body: 'Dana still checks Jordan\'s location daily — working on it in her own therapy. Mike improving on listening. Strong family overall.', createdAt: h(30) });

  const profiles: (Profile & { guidance: string; msgs?: [('family' | 'pro'), string, number][]; task?: [string, number]; note?: string })[] = [
    {
      familyName: 'The Nguyen Family', lovedOne: ['Danny', 'Son'], parent: ['Linh', 'Mom'], daysSober: 23, positiveTest: 'fentanyl', adherence: 3 / 7, craving: 8, lastCheckInDaysAgo: 0,
      meetingsThisWeek: 1, meetingGoal: 5, missedAppt: 'IOP group', lead: DEMO_STAFF.rachel,
      guidance: 'Early recovery — keep messages short and warm. Linh is frightened; help her separate worry from action.',
      msgs: [['family', 'Danny didn\'t go to IOP last night and slept all day. I don\'t know what to do.', 7]],
      task: ['Call Danny\'s IOP counselor together', -1],
      note: 'High risk window. Consider moving family session up. Check naltrexone refill.',
    },
    {
      familyName: 'The Brooks Family', lovedOne: ['Tasha', 'Wife'], parent: ['Kevin', 'Husband'], daysSober: 61, adherence: 6 / 7, craving: 3, lastCheckInDaysAgo: 1,
      meetingsThisWeek: 3, meetingGoal: 4, cashRequest: true, boundarySlip: true, lead: DEMO_STAFF.marcus,
      guidance: 'Kevin struggles with holding money boundaries under pressure. Rehearse short scripts; praise consistency.',
      msgs: [['pro', 'How did the conversation about the credit card go?', 50], ['family', 'Not great. I caved and gave her $40. Then she asked for cash again today.', 20]],
      note: 'Pattern: Kevin gives in after arguments. Work on the "pause" tool.',
    },
    {
      familyName: 'The Alvarez Family', lovedOne: ['Marisol', 'Daughter'], parent: ['Rosa', 'Mom'], daysSober: 188, adherence: 1, craving: 1, lastCheckInDaysAgo: 0,
      meetingsThisWeek: 3, meetingGoal: 3, win: 'Six months sober — cake and a family dinner 🎂', lead: DEMO_STAFF.rachel,
      guidance: 'Maintenance phase. Celebrate progress and keep the family meeting habit going.',
      msgs: [['family', 'Six months today! Thank you for everything.', 26], ['pro', 'Congratulations Marisol and Rosa! This is huge. See you at your next session.', 24]],
    },
    {
      familyName: 'The Patel Family', lovedOne: ['Ravi', 'Brother'], parent: ['Anita', 'Sister'], daysSober: 44, adherence: 6 / 7, craving: 4, lastCheckInDaysAgo: 4,
      meetingsThisWeek: 2, meetingGoal: 4, lead: DEMO_STAFF.marcus, scopes: { money: false },
      guidance: 'Ravi lives at our sober living home. Anita is supportive but far away; focus on connection, not monitoring.',
      task: ['Ravi: complete house chore chart for the week', -2],
    },
  ];

  for (const p of profiles) {
    const { family, ids } = makeFamily(p, now);
    const scopes = { ...ALL, ...(p.scopes ?? {}) };
    const l = link(family.familyId!, p.lead, scopes, p.guidance, 30 + Math.round(p.daysSober / 2));
    cases.push({ link: l, family });
    for (const [who, text, hoursAgo] of p.msgs ?? []) {
      messages.push({ id: uid(), familyId: family.familyId!, orgId, text, at: h(hoursAgo), ...(who === 'pro' ? { senderStaffId: p.lead } : { senderMemberId: ids.parent }) });
    }
    if (p.task) tasks.push({ id: uid(), familyId: family.familyId!, orgId, assignedMemberId: ids.parent, title: p.task[0], dueDay: dayKey(addDays(now, p.task[1])), createdByStaffId: p.lead, createdAt: h(96) });
    if (p.note) notes.push({ id: uid(), familyId: family.familyId!, orgId, authorStaffId: p.lead, body: p.note, createdAt: h(10) });
    const when = addDays(now, 2 + profiles.indexOf(p));
    when.setHours([10, 13, 16, 18][profiles.indexOf(p) % 4], 0, 0, 0);
    sessions.push({ id: uid(), familyId: family.familyId!, orgId, staffId: p.lead, at: when.toISOString(), kind: 'family_session', status: 'upcoming' });
  }

  // A family that reached the practice through a 24-hour SOS session (messages only).
  {
    const { family, ids } = makeFamily({ familyName: 'The Ortiz Family', lovedOne: ['Luis', 'Son'], parent: ['Elena', 'Mom'], daysSober: 0, adherence: 0, craving: 0, lastCheckInDaysAgo: -1, meetingsThisWeek: 0, meetingGoal: 0, lead: DEMO_STAFF.rachel }, now);
    family.familyId = 'demo-family-ortiz';
    const none = { money: false, meetings: false, appointments: false, meds: false, tests: false, plan: false, checkins: false, chat: false };
    cases.push({ link: { ...link(family.familyId, DEMO_STAFF.rachel, none, '', 0), kind: 'crisis', expiresAt: new Date(now.getTime() + 18 * 3600e3).toISOString() }, family });
    messages.push(
      { id: uid(), familyId: 'demo-family-ortiz', orgId, senderMemberId: ids.parent, text: 'My son came home high again and I found pills in his room. I don\'t know what to do. Please help.', at: h(6), urgent: true },
      { id: uid(), familyId: 'demo-family-ortiz', orgId, senderStaffId: DEMO_STAFF.rachel, text: 'I\'m here, Elena. Is Luis safe right now? Let\'s make a plan for tonight together.', at: h(5.5) },
    );
  }

  return {
    version: 1,
    org: { id: orgId, name: 'Harbor Recovery Partners', kind: 'interventionist', connectCode: 'HARBOR24', staffCode: 'STAFF-7Q2', ...DEMO_BRAND },
    meId: DEMO_STAFF.rachel,
    staff: [
      { id: DEMO_STAFF.rachel, orgId, name: 'Rachel M.', title: 'Family recovery coach', role: 'owner', status: 'active' },
      { id: DEMO_STAFF.marcus, orgId, name: 'Marcus T.', title: 'Family therapist', role: 'staff', status: 'active' },
      { id: DEMO_STAFF.priya, orgId, name: 'Priya S.', title: 'Case manager', role: 'staff', status: 'pending' },
    ],
    cases,
    tasks,
    messages,
    sessions,
    notes,
    access: [],
    assistant: [],
    // The Carters came to Harbor from Summit Treatment Center, with their history.
    handoffs: (care.handoffs ?? []).filter((h) => h.toOrgId === orgId || h.fromOrgId === orgId),
    history: {
      grants: [{ familyId: carter.familyId!, orgId, sourceOrgId: 'demo-org-summit', sourceOrgName: 'Summit Treatment Center', includeNotes: false, grantedAt: h(62 * 24) }],
      sessions: [
        { id: uid(), familyId: carter.familyId!, orgId: 'demo-org-summit', at: h(63 * 24), kind: 'discharge', status: 'attended', summary: 'Discharge planning with the family. Jordan completed 30 days residential; step-down to IOP 3x/week and sober living. Naltrexone started.' },
        { id: uid(), familyId: carter.familyId!, orgId: 'demo-org-summit', at: h(80 * 24), kind: 'family_session', status: 'attended', summary: 'Family weekend. Dana and Mike practiced I-statements; Jordan shared his relapse triggers (old friends, cash on hand).' },
      ],
      tasks: [
        { id: uid(), familyId: carter.familyId!, orgId: 'demo-org-summit', title: 'Remove alcohol from the house before discharge', createdAt: h(70 * 24), doneAt: h(64 * 24) },
        { id: uid(), familyId: carter.familyId!, orgId: 'demo-org-summit', title: 'Set up a sober living interview', createdAt: h(70 * 24), doneAt: h(65 * 24) },
      ],
      messages: [],
      notes: [],
    },
  };
}
