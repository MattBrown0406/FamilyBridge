// Admin actions with a wide blast radius ask first and name the consequence; "Connected families" counts only families
// connected now; an SOS session that ran out isn't shown as running; lists at the server's limit say so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';
import { miniReact, nodes, texts } from './helpers/miniReact';
import * as types from '../src/types';

const lib = () => loadModule('src/lib/adminLinks.ts', { '@/lib/serverClock': { serverNowMs: () => Date.parse('2026-11-01T12:00:00Z') } });
const PAST = '2026-11-01T11:00:00Z'; const SOON = '2026-11-01T13:00:00Z';

function confirmSwitch(value: boolean, run: (v: boolean) => any) {
  const m = miniReact();
  const { ConfirmSwitch } = loadModule('src/components/admin/ConfirmSwitch.tsx', {
    react: m.react, 'react/jsx-runtime': { jsx: m.jsx, jsxs: m.jsx, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Switch: 'Switch', View: 'V' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/theme': { colors: {}, space: () => 0 },
  });
  const view = () => m.render(() => ConfirmSwitch({ title: 'T', body: 'B', value, messageOn: 'ON?', messageOff: 'OFF?', onConfirm: run }));
  return { view, sw: () => nodes(view()).find((n) => n.type === 'Switch').props, press: (title: string) => nodes(view()).find((n) => n.props?.title === title).props.onPress() };
}

test('ConfirmSwitch: flipping asks first and names the consequence; nothing runs until confirmed', async () => {
  const runs: boolean[] = [];
  const s = confirmSwitch(false, (v) => { runs.push(v); });
  assert.ok(!texts(s.view()).includes('ON?'));
  s.sw().onValueChange(true);
  assert.deepEqual(runs, []);
  assert.ok(texts(s.view()).includes('ON?'));
  assert.equal(s.sw().disabled, true, 'no second flip while it asks');
  await s.press('confirm.turnOn');
  assert.deepEqual(runs, [true]);
  assert.ok(!texts(s.view()).includes('ON?'));
});

test('ConfirmSwitch: Cancel changes nothing and the switch goes back; turning off has its own wording', () => {
  const runs: boolean[] = [];
  const s = confirmSwitch(true, (v) => { runs.push(v); });
  s.sw().onValueChange(false);
  assert.ok(texts(s.view()).includes('OFF?'));
  assert.equal(s.sw().value, false, 'shows what it is asking about');
  s.press('common:actions.cancel');
  assert.deepEqual(runs, []);
  assert.equal(s.sw().value, true);
});

function practiceScreen(o: { families?: any[]; run?: (a: any) => Promise<void>; isCrisisLine?: boolean } = {}) {
  const m = miniReact();
  const p: any = { id: 'p1', name: 'Alpha', kind: 'therapist', createdAt: '2026-01-01T00:00:00Z', connectCode: 'C', staffCode: 'S', isCrisisLine: !!o.isCrisisLine, staff: [{ id: 's1', name: 'Kim', title: '', role: 'staff', status: 'active' }, { id: 's2', name: 'Lee', title: '', role: 'owner', status: 'active' }], families: o.families ?? [] };
  const runs: any[] = [];
  const api = { run: async (a: any) => { runs.push(a); if (o.run) await o.run(a); } };
  const { default: Screen } = loadModule('app/admin/practice/[id].tsx', {
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({ id: 'p1' }) }, react: m.react, 'react/jsx-runtime': { jsx: m.jsx, jsxs: m.jsx, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, a?: any) => (a?.count !== undefined ? `${k}#${a.count}` : k) }) }, 'react-native': { ActivityIndicator: 'AI', Text: 'T', View: 'V' },
    '@/components/admin/ConfirmSwitch': { ConfirmSwitch: 'CS' }, '@/components/admin/DangerConfirm': { DangerConfirm: 'DC' }, '@/components/admin/useAdmin': { useAdminQuery: () => ({ data: p, error: null, reload: async () => {}, api }) },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/adminLinks': lib(), '@/lib/dates': { dayKey: () => '', fmtDay: () => '', fmtWhen: (x: string) => x }, '@/theme': { colors: {}, space: () => 0 }, '@/types': types,
    '@/components/ConfirmButton': { ConfirmButton: 'CB' }, '@/components/useBusy': { useBusy: () => ({ busy: false, isBusy: () => false, guard: (fn: any) => fn() }) },
  });
  const view = () => m.render(() => Screen());
  return { view, all: () => nodes(view()), runs };
}

test('practice: Make owner and Make staff ask first, naming the person', () => {
  const s = practiceScreen();
  for (const [title, key] of [['makeOwner', 'confirm.makeOwner'], ['makeStaff', 'confirm.makeStaff']]) {
    const b = s.all().find((n) => n.props?.title === title);
    assert.equal(b.type, 'CB', title);
    assert.equal(b.props.message, key);
  }
  const owner = s.all().find((n) => n.props?.title === 'makeOwner').props;
  owner.onConfirm();
  assert.deepEqual(s.runs, [{ action: 'staff.update', id: 's1', role: 'owner' }]);
});

test('practice: the crisis-line switch asks first; a refusal (only one practice can be it) shows under it', async () => {
  const s = practiceScreen({ run: async () => { throw new Error('admin:errors.crisisLineTaken'); } });
  const sw = s.all().find((n) => n.type === 'CS').props;
  assert.equal(sw.messageOn, 'confirm.crisisLineOn');
  assert.equal(sw.messageOff, 'confirm.crisisLineOff');
  await sw.onConfirm(true);
  assert.deepEqual(s.runs, [{ action: 'practice.crisisLine', id: 'p1', value: true }]);
  assert.ok(texts(s.view()).includes('admin:errors.crisisLineTaken'));
});

test('practice: the heading counts only live links; an expired SOS link is muted and says Ended, not a green Crisis session', () => {
  const families = [
    { linkId: 'a', familyId: 'fa', name: 'Live', kind: 'ongoing', status: 'active', expiresAt: null, createdAt: '' },
    { linkId: 'b', familyId: 'fb', name: 'Revoked', kind: 'ongoing', status: 'revoked', expiresAt: null, createdAt: '' },
    { linkId: 'c', familyId: 'fc', name: 'Expired', kind: 'crisis', status: 'active', expiresAt: PAST, createdAt: '' },
    { linkId: 'd', familyId: 'fd', name: 'SOS now', kind: 'crisis', status: 'active', expiresAt: SOON, createdAt: '' },
  ];
  const all = practiceScreen({ families }).all();
  assert.equal(all.find((n) => n.props?.title?.startsWith?.('connectedFamilies')).props.title, 'connectedFamilies#2');
  const pills = all.filter((n) => n.type === 'Pill' && /crisisSession|linkStatus/.test(n.props.text)).map((n) => n.props.text);
  assert.deepEqual(pills, ['linkStatus.active', 'linkStatus.revoked', 'crisisSessionEnded', 'crisisSession']);
  const small = all.filter((n) => n.type === 'Small').flatMap((n) => texts(n));
  assert.ok(small.includes('endedAt'), 'ended, in the past tense');
  assert.equal(small.filter((x) => x === 'endsAt').length, 1, 'only the running session has an end ahead');
});

test('adminLinkLive / adminLinkExpired', () => {
  const l = lib();
  assert.equal(l.adminLinkLive({ status: 'active', expiresAt: null }), true);
  assert.equal(l.adminLinkLive({ status: 'revoked', expiresAt: SOON }), false);
  assert.equal(l.adminLinkLive({ status: 'active', expiresAt: PAST }), false);
  assert.equal(l.adminLinkExpired({ status: 'active', expiresAt: PAST }), true);
  assert.equal(l.adminLinkExpired({ status: 'revoked', expiresAt: PAST }), false, 'disconnected, not run out');
});

test('adminListCapped: the server\'s flag, or a full list with a higher count, or a full search', () => {
  const full = new Array(200).fill(0);
  const l = lib();
  assert.equal(l.adminListCapped(Object.assign([1], { capped: true }), null, false), true);
  assert.equal(l.adminListCapped([1, 2], 500, false), false, 'not full');
  assert.equal(l.adminListCapped(full, 201, false), true);
  assert.equal(l.adminListCapped(full, 200, false), false, 'exactly all of them');
  assert.equal(l.adminListCapped(full, undefined, false), false, 'count not read yet');
  assert.equal(l.adminListCapped(full, 200, true), true, 'a search: the tile counts everything');
});

test('readAdminList: a plain list, or { rows, capped }', () => {
  const api = loadModule('src/lib/adminApi.ts', { '@/i18n': { default: { t: (k: string) => k }, __esModule: true }, '@/data/proSeed': {}, '@/data/seed': {}, '@/lib/errors': { functionFailure: async () => ({}) }, '@/lib/supabase': { supabase: null } });
  const plain = api.readAdminList([{ id: 1 }], 'families');
  assert.equal(plain.length, 1);
  assert.equal(plain.capped, undefined);
  const meta = api.readAdminList({ families: [{ id: 1 }, { id: 2 }], capped: true }, 'families');
  assert.equal(meta.length, 2);
  assert.equal(meta.capped, true);
  assert.equal(api.readAdminList(null, 'families').length, 0);
});

test('a second crisis line\'s refusal reads as that, and deleting the crisis line keeps its own wording', () => {
  const src = readFileSync('src/lib/adminApi.ts', 'utf8');
  assert.ok(src.indexOf('^crisis_line$') < src.indexOf('crisis[ _]line'), 'the exact code is checked first');
  for (const l of ['en', 'es']) {
    const a = JSON.parse(readFileSync(`src/locales/${l}/admin.json`, 'utf8'));
    assert.ok(a.errors.crisisLineTaken);
    assert.match(a.deletePracticeBody, /App Store/);
    assert.match(a.deletePracticeBody, /Apple/);
    for (const k of ['crisisLineOn', 'crisisLineOff', 'crisisPlusOn', 'crisisPlusOff', 'makeOwner', 'makeStaff', 'turnOn', 'turnOff']) assert.ok(a.confirm[k], `${l} ${k}`);
  }
});
