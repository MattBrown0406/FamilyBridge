// Admin actions run one at a time: a double tap on Grant a free session (or Reset password) calls the server once,
// and the buttons are disabled until it has finished.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deferred, loadModule, tick } from './helpers/module';

const hooks = () => {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
  };
  return { react, reset: () => { at = 0; } };
};

test('useBusy ignores a second run while the first is under way', async () => {
  const h = hooks();
  const { useBusy } = loadModule('src/components/useBusy.ts', { react: h.react });
  const gate = deferred<void>(); let calls = 0;
  h.reset(); const first = useBusy().guard(async () => { calls++; await gate.promise; });
  h.reset(); assert.equal(useBusy().busy, true);
  h.reset(); await useBusy().guard(async () => { calls++; }); // the double tap
  assert.equal(calls, 1);
  gate.resolve(); await first;
  h.reset(); assert.equal(useBusy().busy, false);
  h.reset(); await useBusy().guard(async () => { calls++; });
  assert.equal(calls, 2, 'a later tap runs again');
});

test('admin family: a double tap on Grant a free session grants once', async () => {
  const h = hooks();
  const useBusy = loadModule('src/components/useBusy.ts', { react: h.react });
  const answer = deferred<void>(); const runs: any[] = [];
  const api = { run: (x: any) => { runs.push(x.action); return answer.promise; } };
  const f = { id: 'f1', name: 'Fam', createdAt: '2026-10-01T00:00:00Z', inviteCode: 'X', members: [], links: [], crisis: { includedRemaining: 0, credits: 0, sessions: [] } };
  const el = (type: any, props: any) => ({ type, props });
  const { default: AdminFamily } = loadModule('app/admin/family/[id].tsx', {
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({ id: 'f1' }) },
    react: h.react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { ActivityIndicator: 'AI', View: 'V' },
    '@/components/admin/DangerConfirm': { DangerConfirm: 'DC' },
    '@/components/admin/ConfirmSwitch': { ConfirmSwitch: 'CS' },
    '@/lib/adminLinks': { adminLinkLive: () => true, adminLinkExpired: () => false, ADMIN_LIST_MAX: 200, adminListCapped: () => false },
    '@/components/admin/useAdmin': { useAdminQuery: () => ({ data: f, error: null, reload: async () => {}, api }) },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { dayKey: () => '', fmtDay: () => '', fmtWhen: () => '' },
    '@/lib/adminMembers': { splitMembers: () => ({ current: [], former: [] }) },
    '@/lib/labels': { memberRelation: () => '' },
    '@/theme': { colors: {}, space: () => 0 },
    '@/components/ConfirmButton': { ConfirmButton: 'CB' },
    '@/components/useBusy': useBusy,
  });
  const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find(n.props?.children, pred); };
  const grant = () => { h.reset(); return find(AdminFamily(), (p) => p.title === 'crisis.grant'); };
  const tap = grant().onPress;
  const first = tap(); tap(); // the second lands before the re-render
  await tick();
  assert.deepEqual(runs, ['crisis.grantCredit']);
  assert.equal(grant().disabled, true, 'disabled while it runs');
  answer.resolve(); await first; await tick();
  assert.equal(grant().disabled, false);
});

test('the other admin actions share the guard', () => {
  const idx = readFileSync('app/admin/index.tsx', 'utf8');
  assert.match(idx, /title=\{t\('resetPassword'\)\} disabled=\{busy\}/);
  assert.match(idx, /const run = \(fn: \(\) => Promise<void>, done: string\) =>\s+guard\(/);
  assert.match(idx, /disabled=\{busy\}[\s\S]{0,200}onConfirm=\{\(v\) =>\s+guard\(/, 'the crisis-Plus switch');
  const pr = readFileSync('app/admin/practice/[id].tsx', 'utf8');
  assert.match(pr, /const act = \(fn: \(\) => Promise<void>\) =>\s+guard\(/);
  for (const k of ['planExtend.${period}`)}', "confirm.removePlanYes')}"]) assert.ok(pr.includes(`${k} disabled={busy}`), k);
  for (const k of ['makeOwner', 'makeStaff']) assert.match(pr, new RegExp(`title=\\{t\\('${k}'\\)\\} message=\\{[^}]+\\}\\)?\\} disabled=\\{busy\\}`), k);
  for (const p of ['src/components/ConfirmButton.tsx', 'src/components/admin/DangerConfirm.tsx']) assert.match(readFileSync(p, 'utf8'), /if \(running\.current\) return;/, p);
});
