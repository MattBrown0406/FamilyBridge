// Family screen: an approver can make a new invite code (regenerate_family_code), after a confirmation that says the
// old code stops working for anyone who hasn't joined and that members already in stay. The new code shows at once;
// a refused or failed call says so. Members who can't manage the family see no button.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

function mount(me: any, rpc: (name: string, args: any) => Promise<any>) {
  const slots: any[] = []; let at = 0;
  const react = { useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; }, useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; } };
  const el = (type: any, props: any) => ({ type, props });
  const members = [{ id: 'p', name: 'Pat', role: 'parent', userId: 'u1', color: '#000' }, { id: 's', name: 'Sam', role: 'sibling', userId: 'u2', color: '#111' }];
  const state: any = { familyId: 'f1', familyName: 'Fam', inviteCode: 'OLD12345', members };
  const calls: any[] = []; let refreshed = 0;
  const { default: Family } = loadModule('app/tools/family.tsx', {
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'expo-router': { Stack: { Screen: 'S' }, router: {} }, '@/components/AccountSection': { AccountSection: 'AS' }, react,
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { Alert: {}, Platform: { OS: 'ios' }, Pressable: 'P', Share: {}, Text: 'Text', View: 'View' },
    '@/components/admin/AdminEntry': { AdminEntry: 'AE' }, '@/components/LanguagePicker': { LanguagePicker: 'LP' }, '@/components/PendingApprovals': { PendingApprovals: 'PA' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': { dayKey: () => '2026-11-02', parseDay: () => new Date(), fmtDay: () => '' },
    '@/lib/id': { uid: () => 'x' }, '@/lib/labels': { memberRelation: () => '' },
    '@/lib/errors': { friendlyError: (m: string) => m }, '@/store/FamilyStore': { useFamily: () => ({ state, me: members.find((m) => m.id === me)!, mode: 'synced', update: () => {}, reset: () => {}, signOut: async () => {}, leaveDemo: () => {}, isAdmin: false, refresh: async () => { refreshed++; } }) },
    '@/theme': { colors: {}, memberPalette: ['#000'], space: () => 0 }, '@/lib/supabase': { supabase: { rpc: async (n: string, a: any) => (calls.push([n, a]), rpc(n, a)) } },
    '@/lib/scores': loadModule('src/lib/scores.ts', { '@/lib/dates': { addDays: () => new Date(), dayKey: () => '', isThisMonth: () => true, isThisWeek: () => true }, './recoveryRows': loadModule('src/lib/recoveryRows.ts', { './milestone': {} }), './milestone': {} }),
    '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' }, '@/components/together/StagePicker': { StagePicker: 'SP' },
    '@/lib/links': { inviteLink: (c: string) => `https://x/join/${c}` }, '@/lib/recoveryDays': { savedStartDay: () => null }, '@/lib/removeErrors': { removeMemberErrorKey: () => 'k' },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; return all(Family()); };
  const newCodeButton = () => render().find((n) => n.type === 'ConfirmButton' && n.props.title === 'newCode.button');
  const texts = () => render().flatMap((n) => (typeof n.props?.children === 'string' ? [n.props.children] : Array.isArray(n.props?.children) ? n.props.children.filter((c: any) => typeof c === 'string') : []));
  return { newCodeButton, texts, calls, refreshed: () => refreshed, state, render };
}

test('an approver makes a new code: it shows at once, the family re-reads, and the link uses it', async () => {
  const m = mount('p', async () => ({ data: 'NEW98765', error: null }));
  const b = m.newCodeButton();
  assert.equal(b.props.message, 'newCode.confirm');
  await b.props.onConfirm();
  assert.deepEqual(m.calls, [['regenerate_family_code', { p_family: 'f1' }]]);
  assert.equal(m.refreshed(), 1);
  const shown = m.texts();
  assert.ok(shown.includes('NEW98765') && !shown.includes('OLD12345'), String(shown));
  assert.ok(shown.includes('https://x/join/NEW98765'));
  assert.ok(shown.includes('newCode.done'));
});

test('a refused or failed call shows an error and keeps the old code', async () => {
  for (const r of [async () => ({ data: null, error: { message: 'not an approver' } }), async () => ({ data: null, error: null })]) {
    const m = mount('p', r);
    await m.newCodeButton().props.onConfirm();
    const shown = m.texts();
    assert.ok(shown.includes('newCode.failed') && shown.includes('OLD12345'));
    assert.equal(m.refreshed(), 0);
  }
});

test('a member who can\'t manage the family sees no New code', () => {
  assert.equal(mount('s', async () => ({ data: 'X', error: null })).newCodeButton(), undefined);
});

test('the confirmation says the old code stops working and joined members stay, in en and es', () => {
  const en = JSON.parse(readFileSync('src/locales/en/family.json', 'utf8')).newCode;
  const es = JSON.parse(readFileSync('src/locales/es/family.json', 'utf8')).newCode;
  assert.match(en.confirm, /stop working/); assert.match(en.confirm, /already joined/);
  assert.match(es.confirm, /dejarán de funcionar/); assert.match(es.confirm, /ya se unieron/);
  for (const k of ['button', 'confirmTitle', 'confirm', 'done', 'failed']) assert.ok(en[k] && es[k], k);
});

test('a newer code made by another approver replaces the one made here (shown, shared and no "done" line)', async () => {
  const m = mount('p', async () => ({ data: 'NEW98765', error: null }));
  await m.newCodeButton().props.onConfirm();
  assert.ok(m.texts().includes('NEW98765'), 'shown while the family still has the old code');
  m.state.inviteCode = 'NEW98765';
  assert.ok(m.texts().includes('NEW98765') && m.texts().includes('newCode.done'), 'and once the family reads it');
  m.state.inviteCode = 'THEIRS11';
  const shown = m.texts();
  assert.ok(shown.includes('THEIRS11') && !shown.includes('NEW98765'), String(shown));
  assert.ok(shown.includes('https://x/join/THEIRS11'));
  assert.ok(!shown.includes('newCode.done'));
});

test('synced: member cards are not announced as buttons (switching is for the demo)', () => {
  const m = mount('p', async () => ({ data: null, error: null }));
  const cards = m.render().filter((n) => n.type === 'P' && n.props.children?.props?.children?.[0]?.type === 'Avatar');
  assert.ok(cards.length >= 2);
  for (const c of cards) {
    assert.equal(c.props.accessibilityRole, undefined);
    assert.equal(c.props.disabled, true);
    assert.equal(c.props.onPress, undefined);
  }
});

test('an approver can remove a member who has no account (remove_member), with its own confirmation', async () => {
  const m = mount('p', async () => ({ data: null, error: null }));
  m.state.members.push({ id: 'g', name: 'Gran', role: 'grandparent', color: '#222' });
  const removes = () => m.render().filter((n) => n.type === 'ConfirmButton' && String(n.props.title).startsWith('remove.button'));
  const gran = removes().find((n) => n.props.message === 'remove.confirmNoAccount');
  assert.ok(gran, 'Remove offered for the member with no account');
  assert.equal(removes().filter((n) => n.props.message === 'remove.confirm').length, 1, 'Sam (with an account) as before; not yourself');
  await gran.props.onConfirm();
  assert.deepEqual(m.calls.at(-1), ['remove_member', { p_member: 'g' }]);
  assert.equal(m.refreshed(), 1);
  for (const l of ['en', 'es']) assert.match(JSON.parse(readFileSync(`src/locales/${l}/family.json`, 'utf8')).remove.confirmNoAccount, /\{\{name\}\}/, l);
});

test('a member who can\'t manage the family gets no Remove for anyone', () => {
  const m = mount('s', async () => ({ data: null, error: null }));
  m.state.members.push({ id: 'g', name: 'Gran', role: 'grandparent', color: '#222' });
  assert.equal(m.render().filter((n) => n.type === 'ConfirmButton' && String(n.props.title).startsWith('remove.button')).length, 0);
});
