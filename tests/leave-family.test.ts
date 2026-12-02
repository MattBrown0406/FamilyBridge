// "Leave this family": a member can take themselves out of a family without deleting their account. Until now the only
// ways out were being removed by a parent or partner, or Delete my account; someone approved into the wrong family had
// no other way. remove_member already allows removing yourself, and refuses the family's last account.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule, tick } from './helpers/module';

const hooks = () => {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
  };
  return { react, run: (C: () => any) => { at = 0; return C(); } };
};
const el = (type: any, props: any) => ({ type, props });
const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find(n.props?.children, pred); };
const texts = (n: any, out: string[] = []): string[] => { if (typeof n === 'string') out.push(n); else if (Array.isArray(n)) n.forEach((x) => texts(x, out)); else if (n && typeof n === 'object') texts(n.props?.children, out); return out; };

const ME = { id: 'm-me', userId: 'u-me', name: 'Dana', role: 'sibling' };
const MOM = { id: 'm-mom', userId: 'u-mom', name: 'Mom', role: 'parent' };
const KID = { id: 'm-kid', name: 'Sam', role: 'recovery' }; // added without a phone: no account
const GONE = { id: 'm-gone', userId: undefined, left: true, name: 'Lee', role: 'spouse' };

function mount(o: { members: any[]; mode?: string; me?: any; rpc?: (name: string, args: any) => Promise<{ error: { message: string } | null }>; supabase?: boolean; stillIn?: () => Promise<{ data: any; error: any }> }) {
  const h = hooks();
  const calls: [string, any][] = [];
  let reads = 0;
  // "Is this account still on its member row?" (asked only when remove_member's answer doesn't say): the filters asked
  // with, and the answer. By default the row is still theirs.
  const asked: Record<string, string>[] = [];
  const from = (table: string) => ({ select: () => { const q: Record<string, string> = { table }; const b: any = { eq: (c: string, v: string) => { q[c] = v; return b; }, limit: async () => { asked.push(q); return o.stillIn ? o.stillIn() : { data: [{ id: q.id }], error: null }; } }; return b; } });
  // Once the server has taken the member out, the next read finds no family (FamilyStore's loadSynced → 'noFamily').
  const store = { state: { familyId: 'fam-1', familyName: 'The Rivers', members: o.members }, me: o.me ?? ME, mode: o.mode ?? 'synced', refresh: async () => { reads++; if (calls.length) store.mode = 'noFamily'; } };
  // The real "was it the connection?" test (the rest of that file is the store's cache and queue, not needed here).
  const familyData = loadModule('src/data/familyData.ts', { '@/data/familyCache': {}, '@/data/features': {}, '@/data/online': {}, '@/data/writeQueue': {}, '@/lib/featureSwitches': { featureOn: () => true } });
  const rpc = async (name: string, args: any) => { calls.push([name, args]); return o.rpc ? o.rpc(name, args) : { error: null }; };
  const { LeaveFamily, onlyAccount } = loadModule('src/components/LeaveFamily.tsx', {
    react: h.react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, v?: any) => (v?.family ? `${k}|${v.family}` : k) }) }, 'react-native': { View: 'View' },
    // The real confirm button would need two taps; here its props are what the test presses.
    '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' }, '@/components/ui': { Small: 'Small' },
    '@/lib/removeErrors': loadModule('src/lib/removeErrors.ts', {}),
    '@/data/familyData': { isNetworkFailure: familyData.isNetworkFailure },
    '@/lib/supabase': { supabase: o.supabase === false ? null : { rpc, from } },
    '@/store/FamilyStore': { useFamily: () => store }, '@/theme': { colors: {}, space: () => 0 },
  });
  const render = () => h.run(LeaveFamily);
  return { render, calls, asked, reads: () => reads, store, onlyAccount };
}
const button = (tree: any) => find(tree, (p) => p.title === 'leave.button');

test('a member leaves: asks first, removes their own member row, and the app reads the account again (no family now)', async () => {
  const h = mount({ members: [ME, MOM, KID] });
  const b = button(h.render());
  assert.ok(b, 'the button is there for a signed-in member');
  assert.equal(b.message, 'leave.confirm|The Rivers', 'the question names the family');
  assert.equal(b.confirmTitle, 'leave.button');
  assert.deepEqual(h.calls, [], 'nothing happens until the question is answered');
  await b.onConfirm();
  assert.deepEqual(h.calls, [['remove_member', { p_member: 'm-me' }]]);
  assert.equal(h.reads(), 1);
  assert.equal(h.store.mode, 'noFamily');
  assert.equal(h.render(), null, 'gone once the account has no family');
});

test('the family\'s last account can\'t leave: told why and what to do instead, with nothing asked of the server', async () => {
  // Only members without an account, or who have left, beside them.
  const h = mount({ members: [ME, KID, GONE] });
  await button(h.render()).onConfirm();
  assert.deepEqual(h.calls, []);
  assert.deepEqual(texts(h.render()), ['leave.lastAccount']);
  assert.equal(h.reads(), 0);
  // The server's own refusal (the other account left a moment ago) reads the same.
  const raced = mount({ members: [ME, MOM], rpc: async () => ({ error: { message: 'last_account' } }) });
  await button(raced.render()).onConfirm();
  assert.equal(raced.calls.length, 1);
  assert.deepEqual(texts(raced.render()), ['leave.lastAccount']);
  assert.equal(raced.reads(), 0, 'still in the family: nothing to read again');
  assert.equal(raced.store.mode, 'synced');
});

test('a failure says so and leaves them in the family; a second try clears the note', async () => {
  let down = true;
  const h = mount({ members: [ME, MOM], rpc: async () => { if (down) throw new TypeError('Network request failed'); return { error: null }; } });
  await button(h.render()).onConfirm();
  assert.deepEqual(texts(h.render()), ['leave.failed']);
  assert.equal(h.store.mode, 'synced');
  // No answer came, so it asked whether the account is still on its row (it is): still in the family, nothing read again.
  assert.deepEqual(h.asked, [{ table: 'family_members', id: 'm-me', user_id: 'u-me' }]);
  assert.equal(h.reads(), 0);
  const refused = mount({ members: [ME, MOM], rpc: async () => ({ error: { message: 'no such member' } }) });
  await button(refused.render()).onConfirm();
  assert.deepEqual(texts(refused.render()), ['leave.failed']);
  // A plain refusal is not asked about.
  const plain = mount({ members: [ME, MOM], rpc: async () => ({ error: { message: 'permission denied' } }) });
  await button(plain.render()).onConfirm();
  assert.deepEqual(texts(plain.render()), ['leave.failed']);
  assert.deepEqual(plain.asked, []);
  down = false;
  await button(h.render()).onConfirm(); await tick();
  assert.equal(h.store.mode, 'noFamily');
});

test('the request went through but its answer was lost: they have left, and the app goes on (no "Couldn\'t leave" for good)', async () => {
  const gone = async () => ({ data: [], error: null }); // the row no longer holds this account
  // The connection dropped on the way back, as supabase reports it (an error, not a throw) and as a throw.
  for (const rpc of [async () => ({ error: { message: 'TypeError: Network request failed' } }), async () => { throw new TypeError('Failed to fetch'); }]) {
    const h = mount({ members: [ME, MOM], rpc: rpc as any, stillIn: gone });
    await button(h.render()).onConfirm();
    assert.deepEqual(h.asked, [{ table: 'family_members', id: 'm-me', user_id: 'u-me' }]);
    assert.equal(h.reads(), 1, 'the account is read again');
    assert.equal(h.store.mode, 'noFamily');
    assert.equal(h.render(), null, 'on to onboarding, with no error');
  }
  // The second try after such a first one: the server says "no such member" (the row has no account any more).
  const again = mount({ members: [ME, MOM], rpc: async () => ({ error: { message: 'no such member' } }), stillIn: gone });
  await button(again.render()).onConfirm();
  assert.equal(again.reads(), 1);
  assert.equal(again.store.mode, 'noFamily');
  // Offline (the question can't be asked either): the note says to check the connection, and nothing else happens
  // (no read that would put the offline screen up for a tap).
  const offline = mount({ members: [ME, MOM], rpc: async () => ({ error: { message: 'Network request failed' } }), stillIn: async () => ({ data: null, error: { message: 'Network request failed' } }) });
  await button(offline.render()).onConfirm();
  assert.deepEqual(texts(offline.render()), ['leave.failed']);
  assert.equal(offline.reads(), 0);
  assert.equal(offline.store.mode, 'synced');
  const thrown = mount({ members: [ME, MOM], rpc: async () => { throw new TypeError('Network request failed'); }, stillIn: async () => { throw new TypeError('Network request failed'); } });
  await button(thrown.render()).onConfirm();
  assert.deepEqual(texts(thrown.render()), ['leave.failed']);
  assert.equal(thrown.reads(), 0);
  // The words that mean "left already".
  const { alreadyLeft } = loadModule('src/lib/removeErrors.ts', {});
  assert.equal(alreadyLeft('no such member'), true);
  assert.equal(alreadyLeft('last_account'), false);
  assert.equal(alreadyLeft(null), false);
});

test('only for a real, signed-in family member: not the demo, not a viewed member with no account', () => {
  assert.equal(mount({ members: [ME, MOM], mode: 'demo' }).render(), null);
  assert.equal(mount({ members: [ME, MOM], supabase: false }).render(), null);
  assert.equal(mount({ members: [KID, MOM], me: KID }).render(), null);
  const h = mount({ members: [ME, MOM] });
  assert.equal(h.onlyAccount([ME, MOM], 'm-me'), false);
  assert.equal(h.onlyAccount([ME, KID, GONE], 'm-me'), true);
  assert.equal(h.onlyAccount([ME, { ...MOM, left: true }], 'm-me'), true, 'a member who left still shows, without counting');
});

test('Family Members offers it beside Sign out, and the server lets a member remove themselves (not the last account)', () => {
  const fam = readFileSync('app/tools/family.tsx', 'utf8');
  assert.match(fam, /\{synced \? \(\s*<>\s*\{\/\*[^*]*\*\/\}\s*<LeaveFamily \/>\s*<Button title=\{t\('signOut'\)\}/);
  // The newest remove_member: yourself, or a parent/partner; the last account is refused; the row is kept as "left".
  const dir = 'supabase/migrations';
  const sql = readdirSync(dir).sort().map((f) => readFileSync(`${dir}/${f}`, 'utf8')).join('\n');
  const fn = sql.slice(sql.lastIndexOf('create or replace function public.remove_member(p_member uuid)'));
  const body = fn.slice(0, fn.indexOf('end $$;'));
  assert.match(body, /if target\.user_id <> auth\.uid\(\) and not is_family_approver\(target\.family_id\) then\s*raise exception 'only a parent or partner can remove someone';/);
  assert.match(body, /raise exception 'last_account'/);
  assert.match(body, /update family_members set user_id = null, left_at = now\(\) where id = p_member;/);
});

test('the words exist in English and Spanish (tú), with the family\'s name in the question', () => {
  for (const lang of ['en', 'es']) {
    const leave = JSON.parse(readFileSync(`src/locales/${lang}/family.json`, 'utf8')).leave;
    assert.deepEqual(Object.keys(leave), ['button', 'confirm', 'lastAccount', 'failed'], lang);
    assert.match(leave.confirm, /\{\{family\}\}/, lang);
    for (const v of Object.values(leave) as string[]) assert.ok(v.trim().length > 10 && !/—/.test(v), `${lang}: ${v}`);
  }
  const es = JSON.parse(readFileSync('src/locales/es/family.json', 'utf8')).leave;
  assert.doesNotMatch(Object.values(es).join(' '), /\b(usted|su cuenta|pierde el|agregó)\b/i, 'tú, not usted');
});
