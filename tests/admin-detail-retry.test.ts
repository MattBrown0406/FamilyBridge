// Admin family / practice detail: a failed read or a deleted record shows its error with Try again and Back (back where
// it came from, or to the console when opened directly), not a bare error with no way out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadModule } from './helpers/module';

const source = (p: string) => (process.env.AUDIT_BASELINE ? execFileSync('git', ['show', `${process.env.AUDIT_BASELINE}:${p}`], { encoding: 'utf8' }) : readFileSync(p, 'utf8'));
const el = (type: any, props: any) => ({ type, props });
const all = (n: any, out: any[] = []): any[] => { if (!n || typeof n !== 'object') return out; if (Array.isArray(n)) { n.forEach((x) => all(x, out)); return out; } if (n.props) out.push(n); all(n.props?.children, out); return out; };

function routerStub(canGoBack: boolean) {
  const calls: string[] = [];
  return { calls, router: { canGoBack: () => canGoBack, back: () => calls.push('back'), replace: (to: string) => calls.push(`replace:${to}`), push: () => {} } };
}
// The shared component, rendered for real so the screen's tree holds its buttons.
function adminLoading(router: any) {
  const { AdminLoading } = loadModule('src/components/admin/AdminLoading.tsx', {
    'expo-router': { router }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { ActivityIndicator: 'AI' },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/theme': { colors: {}, space: () => 0 },
  });
  return AdminLoading;
}

function render(path: string, canGoBack: boolean, error: string | null) {
  const { calls, router } = routerStub(canGoBack);
  let reloads = 0;
  const specs = [...source(path).matchAll(/from '([^']+)'/g)].map((m) => m[1]);
  const deps: Record<string, any> = {};
  for (const s of specs) deps[s] = new Proxy({}, { get: (_o, k) => String(k) });
  // (Older screens don't use it, and there it may not exist.)
  let AdminLoading: any = 'AdminLoading';
  try { AdminLoading = adminLoading(router); } catch { /* not in this tree */ }
  Object.assign(deps, {
    react: { useState: (i: any) => [typeof i === 'function' ? i() : i, () => {}] },
    'react/jsx-runtime': { jsx: (type: any, props: any) => (type === AdminLoading ? AdminLoading(props) : el(type, props)), jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'expo-router': { Stack: { Screen: 'S' }, router, useLocalSearchParams: () => ({ id: 'gone' }) },
    '@/components/admin/useAdmin': { useAdminQuery: () => ({ data: null, error, reload: async () => { reloads++; }, api: {} }) },
    '@/components/admin/AdminLoading': { AdminLoading },
    '@/components/useBusy': { useBusy: () => ({ busy: false, guard: (f: any) => f(), isBusy: () => false }) },
    '@/theme': { colors: {}, space: () => 0 },
    '@/types': { BILLING_PERIODS: ['monthly', 'annual'], PERIOD_MONTHS: {}, PLAN_PRICES: {} },
  });
  const { default: Screen } = loadModule(path, deps);
  const tree = all(Screen());
  return { tree, calls, reloads: () => reloads };
}

for (const path of ['app/admin/family/[id].tsx', 'app/admin/practice/[id].tsx']) {
  test(`${path}: a failed read offers Try again and Back`, () => {
    const v = render(path, true, 'Not found');
    assert.ok(v.tree.some((n) => n.type === 'Small' && n.props.children === 'Not found'));
    const retry = v.tree.find((n) => n.type === 'Button' && n.props.title === 'common:actions.tryAgain');
    assert.ok(retry, 'Try again');
    void retry.props.onPress();
    assert.equal(v.reloads(), 1);
    const back = v.tree.find((n) => n.type === 'Button' && n.props.title === 'common:actions.back');
    assert.ok(back, 'Back');
    back.props.onPress();
    assert.deepEqual(v.calls, ['back']);
  });
  test(`${path}: opened directly, Back goes to the console`, () => {
    const v = render(path, false, 'Not found');
    v.tree.find((n) => n.type === 'Button' && n.props.title === 'common:actions.back').props.onPress();
    assert.deepEqual(v.calls, ['replace:/admin']);
  });
}

test('the console lists keep Try again with no Back; a running read shows a spinner', () => {
  const AdminLoading = adminLoading(routerStub(true).router);
  const failed = all(AdminLoading({ error: 'x', reload: () => {} }));
  assert.ok(failed.some((n) => n.props.title === 'common:actions.tryAgain'));
  assert.ok(!failed.some((n) => n.props.title === 'common:actions.back'));
  assert.equal(AdminLoading({ error: null, reload: () => {} }).type, 'AI');
});
