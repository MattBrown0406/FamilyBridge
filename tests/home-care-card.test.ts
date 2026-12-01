// Home's care-team card shows only the practices a family works with now: an ended practice (handed off,
// disconnected, an expired SOS session) never titles it, fills it with its last message or counts its sessions/tasks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const live = (l: any) => l.status === 'active' && (!l.expiresAt || new Date(l.expiresAt).getTime() > Date.now());
const future = new Date(Date.now() + 3 * 864e5).toISOString();

function card(care: any) {
  const el = (type: any, props: any) => ({ type, props });
  const pushed: any[] = [];
  const deps = {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: { push: (r: any) => pushed.push(r) } },
    react: {}, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => k + (o ? JSON.stringify(o) : '') }) },
    'react-native': { Pressable: 'P', Text: 'T', View: 'V' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { fmtWhen: () => 'Wed' }, '@/store/careMap': { isLinkLive: live },
    '@/store/FamilyStore': { useFamily: () => ({ me: { id: 'me' } }) },
    '@/store/useCare': { useCare: () => ({ care, canToggleTask: () => true }) },
    '@/theme': { colors: {}, space: () => 0 },
  };
  const tree = loadModule('src/components/care/CareTeamCard.tsx', deps).CareTeamCard();
  const out: string[] = [];
  const walk = (n: any) => { if (n == null || n === false) return; if (typeof n === 'string') return void out.push(n); if (Array.isArray(n)) return n.forEach(walk); if (typeof n === 'object') { if (n.props?.text) out.push(n.props.text); walk(n.props?.children); } };
  walk(tree);
  const press = (n: any): any => (n?.props?.onPress ? n.props.onPress : Array.isArray(n?.props?.children) ? n.props.children.map(press).find(Boolean) : n?.props?.children ? press(n.props.children) : null);
  tree && press(tree)();
  return { out, pushed, tree };
}

test('after a handoff from A to B: B titles the card, and A\'s message, session and task are not shown', () => {
  const care = {
    links: [{ id: 'la', orgId: 'A', status: 'revoked', kind: 'ongoing' }, { id: 'lb', orgId: 'B', status: 'active', kind: 'ongoing' }],
    orgs: [{ id: 'A', name: 'Harbor', kind: 'therapist' }, { id: 'B', name: 'Pathways', kind: 'outpatient' }],
    staff: [{ id: 'sa', orgId: 'A', name: 'Dana' }, { id: 'sb', orgId: 'B', name: 'Kim' }],
    tasks: [{ id: 't1', orgId: 'A', title: 'Go to Al-Anon', createdAt: '2026-10-01T00:00:00Z' }],
    sessions: [{ id: 's1', orgId: 'A', status: 'upcoming', at: future }],
    messages: [
      { id: 'm1', orgId: 'A', senderMemberId: 'me', at: '2026-10-20T00:00:00Z', text: 'thanks' },
      { id: 'm2', orgId: 'A', senderStaffId: 'sa', at: '2026-10-25T00:00:00Z', text: 'Wishing you well at Pathways' },
    ],
  };
  const { out, pushed } = card(care);
  assert.ok(out.includes('Pathways'), 'titled with the live practice');
  assert.ok(!out.includes('Harbor'));
  assert.ok(!out.includes('Wishing you well at Pathways'), "the ended practice's message is not shown");
  assert.ok(!out.some((s) => s.startsWith('nextSession')), "the ended practice's session is not shown");
  assert.ok(!out.some((s) => s.startsWith('yourTasks')), "the ended practice's task is not counted");
  assert.deepEqual(pushed, [{ pathname: '/tools/professional/[orgId]', params: { orgId: 'B' } }]);
});

test("the live practice's own message, session and tasks still show", () => {
  const care = {
    links: [{ id: 'la', orgId: 'A', status: 'revoked', kind: 'ongoing' }, { id: 'lb', orgId: 'B', status: 'active', kind: 'ongoing' }],
    orgs: [{ id: 'A', name: 'Harbor', kind: 'therapist' }, { id: 'B', name: 'Pathways', kind: 'outpatient' }],
    staff: [{ id: 'sb', orgId: 'B', name: 'Kim' }],
    tasks: [{ id: 't1', orgId: 'A' }, { id: 't2', orgId: 'B' }, { id: 't3', orgId: 'B' }],
    sessions: [{ id: 's1', orgId: 'B', status: 'upcoming', at: future }],
    messages: [{ id: 'm2', orgId: 'B', senderStaffId: 'sb', at: '2026-10-25T00:00:00Z', text: 'Welcome' }],
  };
  const { out } = card(care);
  assert.ok(out.includes('Welcome'));
  assert.ok(out.some((s) => s.startsWith('nextSession')));
  assert.ok(out.includes('yourTasks{"count":2}'), 'counts only the live practice\'s tasks');
});

test('a crisis line after its SOS session ran out: no card; with an ongoing link to it as well, the card is that practice', () => {
  const past = new Date(Date.now() - 864e5).toISOString();
  const sos = { id: 'lc', orgId: 'C', status: 'active', kind: 'crisis', expiresAt: past };
  const base = { orgs: [{ id: 'C', name: 'Crisis Line', kind: 'crisis', isCrisisLine: true }], staff: [], tasks: [], sessions: [], messages: [{ id: 'm', orgId: 'C', senderStaffId: 'x', at: '2026-10-25T00:00:00Z', text: 'Here for you' }] };
  assert.equal(card({ ...base, links: [sos] }).tree, null, 'only an expired SOS session: the card is hidden');
  const { out } = card({ ...base, links: [sos, { id: 'lo', orgId: 'C', status: 'active', kind: 'ongoing' }] });
  assert.ok(out.includes('Crisis Line'));
});

test("two practices: a reply to one practice doesn't hide the other's unanswered message", () => {
  const care = {
    links: [{ id: 'la', orgId: 'A', status: 'active', kind: 'ongoing' }, { id: 'lb', orgId: 'B', status: 'active', kind: 'ongoing' }],
    orgs: [{ id: 'A', name: 'Harbor', kind: 'therapist' }, { id: 'B', name: 'Pathways', kind: 'outpatient' }],
    staff: [{ id: 'sa', orgId: 'A', name: 'Dana' }, { id: 'sb', orgId: 'B', name: 'Kim' }],
    tasks: [], sessions: [],
    messages: [
      { id: 'b1', orgId: 'B', senderStaffId: 'sb', at: '2026-10-24T00:00:00Z', text: 'Can we move Thursday?' },
      { id: 'a1', orgId: 'A', senderStaffId: 'sa', at: '2026-10-25T00:00:00Z', text: 'How did it go?' },
      { id: 'a2', orgId: 'A', senderMemberId: 'me', at: '2026-10-26T00:00:00Z', text: 'Good, thanks' },
    ],
  };
  const { out } = card(care);
  assert.ok(out.includes('Can we move Thursday?'), "B's message is still new: this person hasn't written to B since");
  assert.ok(out.some((s) => s.startsWith('newFrom') && s.includes('Kim')));
  assert.ok(!out.includes('How did it go?'), "A's message was answered");
  // Once they answer B too, nothing is new.
  const answered = card({ ...care, messages: [...care.messages, { id: 'b2', orgId: 'B', senderMemberId: 'me', at: '2026-10-27T00:00:00Z', text: 'Sure' }] });
  assert.ok(!answered.out.includes('Can we move Thursday?'));
  // Of two unanswered messages, the newest is shown.
  const both = card({ ...care, messages: [care.messages[0], care.messages[1]] });
  assert.ok(both.out.includes('How did it go?'));
});

test('Today makes rows from the same rules (7.0: a new message and open tasks, no card of their own)', () => {
  assert.ok(existsSync('src/components/care/CareTeamCard.tsx'));
  const rows = readFileSync('src/components/today/useCareTodos.ts', 'utf8');
  assert.match(rows, /import \{ careNews \} from '@\/components\/care\/CareTeamCard'/);
  assert.match(rows, /const \{ links, myTasks, fresh \} = careNews\(care, me\.id, canToggleTask\);/);
  assert.match(readFileSync('src/components/today/TodayFocus.tsx', 'utf8'), /const todos = \[\.\.\.own, \.\.\.useCareTodos\(\)\];/);
  assert.doesNotMatch(readFileSync('app/(tabs)/index.tsx', 'utf8'), /<CareTeamCard \/>/);
});

test('a 24-hour SOS link shows its messages but counts no tasks or sessions: the family has no tab to open them in', () => {
  const care = {
    links: [{ id: 'lc', orgId: 'C', status: 'active', kind: 'crisis', expiresAt: future }],
    orgs: [{ id: 'C', name: 'Crisis line', kind: 'interventionist' }],
    staff: [{ id: 'sc', orgId: 'C', name: 'Dana' }],
    tasks: [{ id: 't1', orgId: 'C', title: 'Go to Al-Anon', createdAt: '2026-10-01T00:00:00Z' }],
    sessions: [{ id: 's1', orgId: 'C', status: 'upcoming', at: future }],
    messages: [{ id: 'm1', orgId: 'C', senderStaffId: 'sc', at: '2026-10-25T00:00:00Z', text: 'I am here' }],
  };
  const { out } = card(care);
  assert.ok(out.includes('Crisis line'));
  assert.ok(out.includes('I am here'), 'the conversation still shows');
  assert.ok(!out.some((s) => s.startsWith('nextSession')));
  assert.ok(!out.some((s) => s.startsWith('yourTasks')));
});
