// The admin overview gives null for a count it couldn't read (6068baf). An unread crisis-line count is not "none":
// the Overview says it couldn't check, instead of dropping the "no crisis line" warning without a word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadModule } from './helpers/module';

const PATH = 'app/admin/index.tsx';
const source = (p: string) => (process.env.AUDIT_BASELINE ? execFileSync('git', ['show', `${process.env.AUDIT_BASELINE}:${p}`], { encoding: 'utf8' }) : readFileSync(p, 'utf8'));
const el = (type: any, props: any) => ({ type, props });
const find = (n: any, pred: (x: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (pred(n)) return n; return find(n.props?.children, pred); };
const texts = (n: any): string[] => (typeof n === 'string' ? [n] : !n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(texts) : texts(n.props?.children));

function section(name: string, data: Record<string, unknown>) {
  const deps: Record<string, any> = {};
  for (const [, s] of source(PATH).matchAll(/from '([^']+)'/g)) deps[s] = new Proxy({}, { get: (_o, k) => String(k) });
  Object.assign(deps, {
    // AdminHome's first state is the section shown; the rest keep their initial values.
    react: { useState: (() => { let first = true; return (i: any) => [first ? ((first = false), name) : i, () => {}]; })() },
    '@/components/useBusy': { useBusy: () => ({ busy: false, guard: (f: any) => f }) },
    '@/lib/configFlag': { flagOn: (v: unknown) => v === true },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: (ns: string) => ({ t: (k: string) => `${ns}:${k}` }) },
    'expo-router': { Stack: { Screen: 'StackScreen' }, router: {} },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'admin', signOut: () => {}, leaveDemo: () => {} }) },
    '@/components/admin/useAdmin': { useAdminQuery: () => ({ data, error: null, reload: () => {} }), useAdminApi: () => ({}) },
    '@/theme': { colors: {}, radius: {}, space: () => 0, textColor: (c: string) => c },
  });
  const { default: AdminHome } = loadModule(PATH, deps);
  const fn = name[0].toUpperCase() + name.slice(1);
  const gate = find(AdminHome(), (n) => typeof n.type === 'function' && n.type.name === fn);
  assert.ok(gate, `the ${fn} section`);
  return gate.type(gate.props);
}

const counts = { accounts: 3, families: 2, practices: 1, pendingMembers: 0, pendingStaff: 0, activeCrisis: 0, premiumFamilies: 0, config: {} };

test('admin Overview: an unread crisis-line count says it could not check (en and es)', () => {
  const unread = texts(section('overview', { ...counts, crisisLines: null }));
  assert.ok(unread.includes('admin:crisisLineUnknown'), `${unread}`);
  assert.ok(!unread.includes('admin:noCrisisLine'), 'not claimed as none');
  const none = texts(section('overview', { ...counts, crisisLines: 0 }));
  assert.ok(none.includes('admin:noCrisisLine') && !none.includes('admin:crisisLineUnknown'), 'none read: the warning as before');
  const one = texts(section('overview', { ...counts, crisisLines: 1 }));
  assert.ok(!one.includes('admin:noCrisisLine') && !one.includes('admin:crisisLineUnknown'), 'one set up: neither');
  const want: Record<string, string> = {
    en: "We couldn't check whether a crisis line is set up. Open Practices to check.",
    es: 'No pudimos comprobar si hay una línea de crisis configurada. Abre Consultas para revisarlo.',
  };
  for (const l of ['en', 'es']) assert.equal(JSON.parse(readFileSync(`src/locales/${l}/admin.json`, 'utf8')).crisisLineUnknown, want[l]);
});

test('AdminOverview types every count as number | null', () => {
  const api = source('src/lib/adminApi.ts');
  const body = api.match(/export interface AdminOverview \{([\s\S]*?)\n\}/)![1];
  for (const k of ['accounts', 'families', 'practices', 'pendingMembers', 'pendingStaff', 'activeCrisis', 'premiumFamilies', 'crisisLines']) {
    assert.match(body, new RegExp(`\\b${k}: number \\| null;`), k);
  }
});

// Round 84: config is null when app_config couldn't be read; flagOn(undefined) would show every switch as off.
test('admin Settings: unread settings show no switches, only a line and a way to read again (en and es)', () => {
  const unread = section('settings', { ...counts, crisisLines: 1, config: null });
  assert.equal(find(unread, (n) => n.type === 'Switch'), null, 'no switch shown as off');
  const gate = find(unread, (n) => n.type === 'AdminLoading');
  assert.ok(gate, 'the read-again state');
  assert.equal(gate.props.error, 'admin:settings.unread');
  assert.equal(typeof gate.props.reload, 'function');
  const read = section('settings', { ...counts, crisisLines: 1, config: { crisis_requires_plus: true } });
  const sw = find(read, (n) => n.type === 'Switch');
  assert.ok(sw && sw.props.value === true, 'read settings: the switch as stored');
  const want: Record<string, string> = { en: "We couldn't read the settings.", es: 'No pudimos leer la configuración.' };
  for (const l of ['en', 'es']) assert.equal(JSON.parse(readFileSync(`src/locales/${l}/admin.json`, 'utf8')).settings.unread, want[l]);
  assert.match(source('src/lib/adminApi.ts'), /config: Record<string, unknown> \| null;/);
});
