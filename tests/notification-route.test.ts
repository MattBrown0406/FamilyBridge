// Tapping a notification opens what it's about (November 20): every event the server pushes, both sides of the app.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

const { routeForNotification } = loadModule('src/lib/notificationRoute.ts', {});

const fam = (o: any = {}) => ({ mode: 'family' as const, ...o });
const pro = (o: any = {}) => ({ mode: 'practice' as const, ...o });
const go = (event: string, ctx: any, id: string | undefined = 'x') => routeForNotification(id === undefined ? { event } : { event, id }, ctx);
const page = (orgId: string, tab?: string) => ({ pathname: '/tools/professional/[orgId]', params: tab ? { orgId, tab } : { orgId } });
const file = (id: string, tab?: string) => ({ pathname: '/pro/family/[id]', params: tab ? { id, tab } : { id } });

/** The notify function's Event type, read from its source, plus the two pushes sent by functions of their own. */
const notifyEvents = (() => {
  const src = readFileSync('supabase/functions/notify/index.ts', 'utf8');
  const m = src.match(/type Event = ([^;]+);/);
  assert.ok(m, 'notify has an Event type');
  return [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
})();
/**
 * Every event any edge function puts in a push (`data: { event: '…' }`), swept from the functions' sources, so a push
 * added in a function of its own can't be left without a route again (the lab result's was: tapping it opened nothing).
 */
const pushedElsewhere = (() => {
  const { readdirSync, existsSync } = require('node:fs') as typeof import('node:fs');
  const found = new Set<string>();
  for (const dir of readdirSync('supabase/functions')) {
    const file = `supabase/functions/${dir}/index.ts`;
    if (dir === 'notify' || !existsSync(file)) continue;
    for (const m of readFileSync(file, 'utf8').matchAll(/data: \{\s*event: '([a-z_]+)'/g)) found.add(m[1]);
  }
  return [...found];
})();
const ALL = [...new Set([...notifyEvents, ...pushedElsewhere])];

test('pattern-shifts and pro-digest still send the events mapped here', () => {
  assert.match(readFileSync('supabase/functions/pattern-shifts/index.ts', 'utf8'), /data: \{ event: 'pattern_shift', id: familyId \}/);
  assert.match(readFileSync('supabase/functions/pro-digest/index.ts', 'utf8'), /data: \{ event: 'pro_digest' \}/);
  // A Family Insights read (often its safety check): Insights, where the warning is first.
  assert.match(readFileSync('supabase/functions/insights/index.ts', 'utf8'), /data: \{ event: 'insight', id \}/);
});

// With nothing loaded yet: where each event leads on each side (null: stays put). Every event is listed.
const EXPECTED: Record<string, { family: unknown; practice: unknown }> = {
  member_pending: { family: '/tools/family', practice: null },
  finance_request: { family: '/tools/finances', practice: null },
  finance_vote: { family: '/tools/finances', practice: null },
  finance_receipt: { family: '/tools/finances', practice: null },
  finance_receipt_decision: { family: '/tools/finances', practice: null },
  pause: { family: '/chat', practice: null },
  appointment_missed: { family: '/tools/appointments', practice: null },
  win: { family: '/tools/wins', practice: null },
  boundary_proposed: { family: '/tools/boundaries', practice: null },
  care_message: { family: '/tools/professionals', practice: '/pro/inbox' },
  care_task: { family: '/tools/professionals', practice: null },
  crisis_started: { family: '/tools/crisis', practice: '/pro/inbox' },
  handoff_request: { family: '/tools/professionals', practice: null },
  handoff_accepted: { family: '/tools/professionals', practice: '/pro' },
  care_completed: { family: '/tools/professionals', practice: null },
  pro_chat: { family: '/chat', practice: null },
  ask: { family: '/', practice: null },
  pact_updated: { family: '/tools/pact', practice: null },
  trust_earned: { family: '/tools/trust', practice: null },
  moment: { family: '/tools/right-now', practice: null },
  warning_sign: { family: '/tools/radar', practice: null },
  came_home: { family: '/tools/radar', practice: null },
  location_request: { family: '/tools/location', practice: null },
  location_answer: { family: '/tools/location', practice: null },
  directory_request: { family: null, practice: '/pro/inbox' },
  directory_answer: { family: '/tools/find-professional', practice: null },
  listing_pending: { family: null, practice: null },
  listing_changed: { family: null, practice: null },
  practice_full: { family: null, practice: '/pro/billing' },
  report_authorization: { family: '/', practice: null },
  pattern_shift: { family: '/tools/insights', practice: null },
  insight: { family: '/tools/insights', practice: null },
  pro_digest: { family: null, practice: '/pro' },
  lab_result: { family: '/tools/drug-tests', practice: null },
};

test('every event the server pushes has a route on each side', () => {
  assert.ok(notifyEvents.length >= 29, 'read the whole Event type');
  assert.deepEqual([...pushedElsewhere].sort(), ['insight', 'lab_result', 'pattern_shift', 'pro_digest'], 'the pushes sent by functions of their own');
  // Only an event that can't be pushed (email only) or is the other side's may stay put; none stays put on both sides.
  for (const e of ALL) if (e !== 'listing_pending' && e !== 'listing_changed') assert.ok(EXPECTED[e]?.family || EXPECTED[e]?.practice, `${e} opens something`);
  // Each fixed route is a screen that exists.
  const { existsSync } = require('node:fs') as typeof import('node:fs');
  for (const e of ALL) for (const r of [EXPECTED[e]?.family, EXPECTED[e]?.practice]) {
    if (typeof r !== 'string' || r === '/') continue;
    const at = r === '/pro' ? 'app/pro/(tabs)/index.tsx' : r.startsWith('/pro/') && !existsSync(`app${r}.tsx`) ? `app/pro/(tabs)${r.slice(4)}.tsx` : r === '/chat' ? 'app/(tabs)/chat.tsx' : `app${r}.tsx`;
    assert.ok(existsSync(at), `${e}: ${r} is a screen (${at})`);
  }
  assert.deepEqual([...ALL].sort(), Object.keys(EXPECTED).sort(), 'the table here lists exactly the events pushed');
  for (const e of ALL) {
    assert.deepEqual(go(e, fam()), EXPECTED[e].family, `${e} (family)`);
    assert.deepEqual(go(e, pro()), EXPECTED[e].practice, `${e} (practice)`);
  }
});

test('never a practice screen in family mode, never a family screen in practice mode', () => {
  const s = (h: unknown) => (typeof h === 'string' ? h : (h as { pathname: string } | null)?.pathname ?? '');
  for (const e of ALL) {
    for (const admin of [false, true]) {
      const f = s(go(e, fam({ isAdmin: admin })));
      const p = s(go(e, pro({ isAdmin: admin })));
      assert.ok(!f.startsWith('/pro'), `${e} in family mode: ${f}`);
      assert.ok(!p || p.startsWith('/pro') || p === '/admin', `${e} in practice mode: ${p}`);
    }
  }
  // Family-only events in practice mode stay put; practice-only ones in family mode too.
  assert.equal(go('finance_request', pro()), null);
  assert.equal(go('pattern_shift', pro()), null);
  assert.equal(go('pro_digest', fam()), null);
  assert.equal(go('directory_request', fam()), null);
});

test('a listing waiting for review opens Admin, for admins only (either side)', () => {
  assert.equal(go('listing_pending', fam({ isAdmin: true })), '/admin');
  assert.equal(go('listing_pending', pro({ isAdmin: true })), '/admin');
  assert.equal(go('listing_pending', fam()), null);
  assert.equal(go('listing_pending', pro({ isAdmin: false })), null);
  assert.equal(go('listing_changed', fam({ isAdmin: true })), '/admin');
  assert.equal(go('listing_changed', pro()), null);
});

test('family: a practice row the app has opens that practice’s page', () => {
  const family = {
    links: [{ id: 'link-1', orgId: 'org-a', status: 'active', kind: 'ongoing' }, { id: 'sos-1', orgId: 'crisis-line', status: 'active', kind: 'crisis' }],
    messages: [{ id: 'msg-1', orgId: 'org-a' }],
    tasks: [{ id: 'task-1', orgId: 'org-b' }],
    handoffs: [{ id: 'h-1', toOrgId: 'org-c' }],
  };
  assert.deepEqual(go('care_message', fam({ family }), 'msg-1'), page('org-a', 'messages'));
  assert.deepEqual(go('care_task', fam({ family }), 'task-1'), page('org-b', 'tasks'));
  assert.deepEqual(go('care_completed', fam({ family }), 'link-1'), page('org-a'));
  assert.deepEqual(go('handoff_accepted', fam({ family }), 'h-1'), page('org-c'));
  assert.deepEqual(go('crisis_started', fam({ family }), 'sos-1'), page('crisis-line', 'messages'));
  // Not loaded yet (or another id): Our Professionals.
  assert.equal(go('care_message', fam({ family }), 'msg-2'), '/tools/professionals');
  assert.equal(go('care_task', fam({ family }), 'msg-1'), '/tools/professionals');
  assert.equal(go('care_completed', fam({ family })), '/tools/professionals');
  // A referral or an invitation is reviewed on Our Professionals.
  assert.equal(go('handoff_request', fam({ family }), 'h-1'), '/tools/professionals');
});

test('family: a report authorization opens the practice when there is only one, else Today', () => {
  const one = { links: [{ id: 'l', orgId: 'org-a', status: 'active', kind: 'ongoing' }, { id: 's', orgId: 'crisis-line', status: 'active', kind: 'crisis' }, { id: 'old', orgId: 'org-z', status: 'revoked' }] };
  assert.deepEqual(go('report_authorization', fam({ family: one })), page('org-a'));
  const two = { links: [...one.links, { id: 'l2', orgId: 'org-b', status: 'active' }] };
  assert.equal(go('report_authorization', fam({ family: two })), '/');
  assert.equal(go('report_authorization', fam({ family: { links: [] } })), '/');
});

test('family: the loved one asking for help opens the plan; another ask opens One voice', () => {
  const family = { asks: [{ id: 'help-1', kind: 'help' }, { id: 'money-1', kind: 'money' }] };
  assert.equal(go('ask', fam({ family }), 'help-1'), '/tools/treatment-plan');
  assert.equal(go('ask', fam({ family }), 'money-1'), '/tools/ask');
  assert.equal(go('ask', fam({ family }), 'new'), '/');
});

test('practice: a family message or SOS opens that family’s messages; an accepted handoff its file', () => {
  const practice = {
    cases: [{ link: { id: 'sos-1', familyId: 'fam-1' } }, { link: { id: 'link-2', familyId: 'fam-2' } }],
    messages: [{ id: 'msg-1', familyId: 'fam-3' }],
    handoffs: [{ id: 'h-1', familyId: 'fam-4' }],
  };
  assert.deepEqual(go('care_message', pro({ practice }), 'msg-1'), file('fam-3', 'messages'));
  assert.deepEqual(go('crisis_started', pro({ practice }), 'sos-1'), file('fam-1', 'messages'));
  assert.deepEqual(go('handoff_accepted', pro({ practice }), 'h-1'), file('fam-4'));
  assert.equal(go('care_message', pro({ practice }), 'msg-9'), '/pro/inbox');
  assert.equal(go('crisis_started', pro({ practice }), 'nope'), '/pro/inbox');
  assert.equal(go('handoff_accepted', pro({ practice }), 'nope'), '/pro');
  // pro_digest carries no id.
  assert.equal(go('pro_digest', pro({ practice }), undefined), '/pro');
});

test('reminders open their own screens, in family mode only, and only the known ones', () => {
  for (const route of ['/tools/medications', '/tools/appointments', '/tools/naloxone', '/tools/outreach']) {
    assert.equal(routeForNotification({ route }, fam()), route);
    assert.equal(routeForNotification({ route }, pro()), null);
  }
  assert.equal(routeForNotification({ route: '/pro/billing' }, fam()), null);
  assert.equal(routeForNotification({ route: 'https://example.com' }, fam()), null);
  // The reminders still carry these routes.
  const src = readFileSync('src/lib/reminders.ts', 'utf8');
  for (const route of ['/tools/medications', '/tools/appointments', '/tools/naloxone', '/tools/outreach']) assert.ok(src.includes(`data: { route: '${route}' }`), route);
});

test('unknown events and malformed data stay put', () => {
  for (const ctx of [fam({ isAdmin: true }), pro({ isAdmin: true })]) {
    assert.equal(go('something_new', ctx), null);
    assert.equal(go('', ctx), null);
    assert.equal(go('__proto__', ctx), null);
    assert.equal(go('constructor', ctx), null);
    assert.equal(routeForNotification(null, ctx), null);
    assert.equal(routeForNotification(undefined, ctx), null);
    assert.equal(routeForNotification('pause', ctx), null);
    assert.equal(routeForNotification({}, ctx), null);
    assert.equal(routeForNotification({ event: 42, id: 'x' }, ctx), null);
  }
});

test('the root layout listens for taps (native only), waits for the account, follows each tap once', () => {
  const layout = readFileSync('app/_layout.tsx', 'utf8');
  assert.match(layout, /<NotificationTaps \/>/);
  const taps = readFileSync('src/components/NotificationTaps.tsx', 'utf8');
  assert.match(taps, /if \(Platform\.OS === 'web'\) return;/);
  assert.match(taps, /addNotificationResponseReceivedListener\(take\)/);
  assert.match(taps, /getLastNotificationResponseAsync\(\)/);
  assert.match(taps, /sub\.remove\(\)/);
  assert.match(taps, /handled\.has\(/);
  assert.match(taps, /mode === 'synced' && !!state\.familyId/);
  assert.match(taps, /mode === 'pro' && !proLoading && at === 'pro'/);
});
