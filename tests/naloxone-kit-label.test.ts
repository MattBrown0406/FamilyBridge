// Naloxone: a kit row tells a screen reader the kit itself (where, who has it, type, status), with "Edit kit" as the
// hint, not only "Edit kit".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

test('a kit row is labelled with its location, holder, type and status; Edit kit is the hint', () => {
  const SRC = 'app/tools/naloxone.tsx';
  const el = (type: any, props: any, key?: any) => ({ type, props, key });
  const names = new Proxy({}, { get: (_o, k) => (k === '__esModule' ? false : String(k)) });
  const deps: Record<string, any> = {};
  for (const m of readFileSync(SRC, 'utf8').matchAll(/from '([^']+)'/g)) deps[m[1]] = names;
  const members = [{ id: 'ann', name: 'Ann', role: 'parent' }];
  const kit = { id: 'k1', location: 'Kitchen drawer', holderId: 'ann', kind: 'nasal', expiresOn: '2027-01-01', createdBy: 'ann' };
  Object.assign(deps, {
    '@/components/useBusy': { useOncePerRender: () => (fn: any) => fn, useBusy: () => ({ busy: false, isBusy: () => false, guard: (fn: any) => fn() }) },
    react: { useEffect: () => {}, useState: (v: any) => [typeof v === 'function' ? v() : v, () => {}] },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o ? `${k}(${Object.values(o).join(',')})` : k) }) },
    'expo-router': { Stack: { Screen: 'S' } },
    '@/data/naloxone': loadModule('src/data/naloxone.ts', {}),
    '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Sam', helper: true }) },
    '@/lib/safety': { kitStatus: () => 'ok', lowerTolerance: () => null, naloxoneReadiness: () => ({ attention: [], trained: [], people: [] }) },
    '@/lib/dates': { addDays: (d: Date) => d, dayKey: () => '2026-11-02', fmtDay: (d: string) => d, fmtDayYear: (d: string) => d, parseDay: (d: string) => new Date(d) },
    '@/lib/limits': { clip: (s: string) => s },
    '@/store/FamilyStore': { useFamily: () => ({ state: { naloxoneKits: [kit], members, training: [], homeState: null }, me: members[0], member: (id: string) => members.find((m) => m.id === id), update: () => {}, mode: 'synced' }) },
    '@/components/safety/SafetyBits': { KIT_STATUS_COLOR: { ok: '#000' }, OverdoseSteps: 'OS' },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
    'react-native': { Linking: {}, Pressable: 'Pressable', StyleSheet: { create: (s: any) => s }, Switch: 'Switch', Text: 'Text', View: 'View' },
  });
  const { default: Naloxone } = loadModule(SRC, deps);
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const row = all(Naloxone()).find((n) => n.type === 'Pressable' && n.props.accessibilityHint === 'naloxone.edit');
  assert.ok(row, 'Edit kit is the hint');
  assert.equal(row.props.accessibilityLabel, 'Kitchen drawer, naloxone.heldBy(Ann) · naloxone.kinds.nasal, naloxone.status.ok(2027-01-01)');
});
