import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';
import * as serverClock from '../src/lib/serverClock';

// Round 43: a practice's staff member who wrote to a family is removed (remove_staff, account deletion, a deleted
// practice): care_messages.sender_staff_id and chat_messages.sender_staff_id are set null on delete. Their replies must
// stay the practice's, not turn into the family's (or into app notices in the family chat).
const careMap = loadModule('src/store/careMap.ts', { '@/lib/serverClock': serverClock });
const dk = loadModule('src/lib/dayKeys.ts', {});
const signals = loadModule('src/lib/signals.ts', { './serverClock': serverClock, './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}), './dayKeys': dk });
const outcomeDates = { ...dk, daysBetween: (a: Date, b: Date) => Math.round((dk.parseDay(dk.dayKey(b)).getTime() - dk.parseDay(dk.dayKey(a)).getTime()) / 864e5) };
const outcomes = loadModule('src/lib/outcomes.ts', {
  '@/lib/serverClock': serverClock, '@/lib/signals': signals, '@/lib/dates': outcomeDates, '@/lib/recoveryDays': loadModule('src/lib/recoveryDays.ts', { '@/lib/dates': outcomeDates }),
});
const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-11-01' }, '@/store/careMap': careMap });

const H = 3600e3;
const now = new Date('2026-11-01T12:00:00Z');
const iso = (h: number) => new Date(now.getTime() - h * H).toISOString();
const rows = [
  { id: 'm1', family_id: 'f', org_id: 'o', sender_member_id: 'dana', sender_staff_id: null, text: 'Can we move Thursday?', at: iso(30), urgent: false },
  // Marcus's reply; Marcus has since been removed from the practice.
  { id: 'm2', family_id: 'f', org_id: 'o', sender_member_id: null, sender_staff_id: null, text: 'Sure, Friday at 6 works.', at: iso(29), urgent: false },
];

test('round 43: a reply from a staff member removed since stays the practice\'s reply', () => {
  const msgs: any[] = rows.map((r) => careMap.messageFrom(r));
  assert.equal(msgs[0].senderMemberId, 'dana');
  assert.equal(msgs[0].senderStaffId, undefined);
  assert.equal(msgs[1].senderMemberId, undefined);
  assert.equal(signals.awaitingReplySince(msgs), null, 'answered');
  assert.equal(signals.medianReplyHours(msgs), 1);
  assert.ok(careMap.isFormerStaff(msgs[1].senderStaffId), 'from a former team member');
  const family: any = { members: [], appointments: [], drugTests: [], medications: [], doseLogs: [], checkIns: [], meetings: [], meetingGoals: {}, financeRequests: [], boundaries: [], wins: [], chat: [], insights: [] };
  const scopes: any = { money: false, meetings: false, appointments: false, meds: false, tests: false, plan: false, checkins: false, chat: false };
  const sig = signals.computeSignals({ family, scopes, tasks: [], messages: msgs, orgId: 'o', now });
  assert.ok(!sig.some((s: any) => s.key === 'awaitingReply' || s.key === 'urgentMessage'), JSON.stringify(sig));
  // Never written back as a staff id the server doesn't know.
  assert.equal(careMap.messageTo(msgs[1]).sender_staff_id, null);
  assert.equal(careMap.messageTo({ ...msgs[1], senderStaffId: 'st-1' }).sender_staff_id, 'st-1');
});

test('round 43: the outcomes report doesn\'t count a former team member\'s message as the family engaging', () => {
  const msgs = [careMap.messageFrom({ ...rows[1], at: '2026-10-10T12:00:00Z' })];
  const fam = { familyName: 'F', recoveryStartDay: '2026-09-01', checkIns: [], meetings: [], drugTests: [] };
  const cases = [{ link: { id: 'l', familyId: 'f', createdAt: '2026-08-01T00:00:00Z', kind: 'ongoing' }, family: fam }];
  const r = outcomes.outcomesReport({ cases, sessions: [], tasks: [], messages: msgs }, '2026-10', '2026-11-05');
  assert.equal(r.engaged, 0);
});

// A minimal PostgREST double for loadFamily: every table answers its rows (families one row), rpcs answer empty.
function db(tables: Record<string, any[]>) {
  return {
    rpc: async () => ({ data: [], error: null }),
    from(t: string) {
      const rowsOf = () => tables[t] ?? [];
      const q: any = {
        select: () => q, eq: () => q, in: () => q, order: () => q, limit: () => q, range: () => q, or: () => q, gt: () => q, gte: () => q, lt: () => q, neq: () => q, is: () => q,
        single: async () => ({ data: rowsOf()[0] ?? null, error: null }),
        maybeSingle: async () => ({ data: rowsOf()[0] ?? null, error: null }),
        then: (ok: any, bad: any) => Promise.resolve({ data: rowsOf(), error: null }).then(ok, bad),
      };
      return q;
    },
  } as any;
}

test('round 43: a family chat post from a removed staff member is a practice post, not an app notice; pauses stay notices', async () => {
  const chat = [
    { id: 'c1', family_id: 'f', member_id: 'dana', kind: 'message', text: 'hi', at: iso(5), sender_staff_id: null, org_id: null, reply_to: null },
    { id: 'c2', family_id: 'f', member_id: null, kind: 'message', text: 'Great progress this week.', at: iso(4), sender_staff_id: null, org_id: 'o', reply_to: null },
    { id: 'c3', family_id: 'f', member_id: null, kind: 'pause', text: 'Dana asked for a pause', at: iso(3), sender_staff_id: null, org_id: null, reply_to: null },
    { id: 'c4', family_id: 'f', member_id: null, kind: 'message', text: 'From a current one', at: iso(2), sender_staff_id: 'st-1', org_id: 'o', reply_to: null },
  ];
  const s = await sync.loadFamily(db({ families: [{ id: 'f', name: 'F' }], family_members: [{ id: 'dana', name: 'Dana', role: 'parent', status: 'active', user_id: 'u1' }], chat_messages: chat }), 'f', 'u1', { coach: [], chatBlockedCount: 0 });
  const by = Object.fromEntries(s.chat.map((m: any) => [m.id, m]));
  assert.equal(by.c1.memberId, 'dana');
  assert.equal(by.c1.senderStaffId, undefined);
  assert.ok(by.c2.senderStaffId, 'shown as a practice post (the family chat draws those by senderStaffId)');
  assert.ok(careMap.isFormerStaff(by.c2.senderStaffId), 'a former team member\'s post');
  assert.equal(by.c2.orgId, 'o');
  assert.equal(by.c3.memberId, 'system');
  assert.equal(by.c3.senderStaffId, undefined, 'a pause notice stays an app notice');
  assert.equal(by.c4.senderStaffId, 'st-1');
});

test('round 43: the conversation names a removed staff member\'s reply "Former team member", on the practice\'s side', () => {
  const slots: any[] = [];
  let at = 0;
  const react = { useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; }, useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; } };
  const el = (type: any, props: any) => ({ type, props });
  const { Thread } = loadModule('src/components/care/Thread.tsx', {
    '@expo/vector-icons': { Ionicons: 'Ionicons' }, react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'Fragment' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Pressable: 'Pressable', StyleSheet: { create: (s: any) => s }, Text: 'Text', TextInput: 'TextInput', View: 'View' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { fmtTime: () => '', relTime: () => '' },
    '@/lib/limits': { LIMITS: { message: 4000 }, limitTyped: (_a: string, b: string) => b, overLimit: () => false },
    '@/lib/moderation': { moderate: () => null },
    '@/store/careMap': careMap,
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const msgs: any[] = rows.map((r) => careMap.messageFrom(r));
  const bubbles = (mineIs: 'family' | 'pro') => {
    at = 0;
    const tree = Thread({ messages: msgs, mineIs, nameOf: (m: any) => (m.senderMemberId ? 'Dana' : ''), onSend: () => {}, placeholder: '', empty: '' });
    // The bubbles are the one list among the thread's children (a "Show earlier" button may come before it).
    const list = tree.props.children.find((c: any) => Array.isArray(c));
    return list.map((b: any) => ({ align: b.props.style.alignItems, name: b.props.children[0].props.children[0].props.children }));
  };
  assert.deepEqual(bubbles('family'), [{ align: 'flex-end', name: 'Dana' }, { align: 'flex-start', name: 'common:formerStaff' }]);
  assert.deepEqual(bubbles('pro'), [{ align: 'flex-start', name: 'Dana' }, { align: 'flex-end', name: 'common:formerStaff' }]);
});
