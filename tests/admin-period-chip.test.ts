// A billing-period or plan chip tapped while another admin action runs changes nothing (it was dropped by the busy
// guard while the screen kept the new period for Extend and the prices), both chip rows are disabled meanwhile, and
// an active plan's period changes on screen only once its save went through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deferred, loadModule, tick } from './helpers/module';

function mount(opts: { failPeriod?: boolean } = {}) {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
  };
  const useBusy = loadModule('src/components/useBusy.ts', { react });
  const gate = deferred<void>(); const runs: any[] = [];
  const api = {
    run: (x: any) => {
      runs.push(x);
      if (x.action === 'practice.crisisLine') return gate.promise;
      if (opts.failPeriod && x.action === 'practice.plan' && x.until === p.planUntil) return Promise.reject(new Error('offline'));
      return Promise.resolve();
    },
  };
  const p = { id: 'p1', name: 'P', kind: 'coach', createdAt: '2026-10-01T00:00:00Z', connectCode: 'C', staffCode: 'S', isCrisisLine: false, plan: 'solo', planUntil: '2099-01-01T00:00:00Z', billingPeriod: 'annual', billing: null, staff: [], families: [] };
  const el = (type: any, props: any) => ({ type, props });
  const { default: AdminPractice } = loadModule('app/admin/practice/[id].tsx', {
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({ id: 'p1' }) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { ActivityIndicator: 'AI', Switch: 'SW', Text: 'T', View: 'V' },
    '@/components/admin/DangerConfirm': { DangerConfirm: 'DC' },
    '@/components/admin/ConfirmSwitch': { ConfirmSwitch: 'CS' },
    '@/lib/adminLinks': { adminLinkLive: () => true, adminLinkExpired: () => false, ADMIN_LIST_MAX: 200, adminListCapped: () => false },
    '@/components/admin/AdminLoading': { AdminLoading: 'AdminLoading' },
    '@/components/admin/useAdmin': { useAdminQuery: () => ({ data: p, error: null, reload: async () => {}, api }) },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { dayKey: () => '', fmtDay: () => '', fmtWhen: () => '' },
    '@/theme': { colors: {}, space: () => 0 },
    '@/types': { BILLING_PERIODS: ['monthly', 'annual'], PERIOD_MONTHS: { monthly: 1, annual: 12 }, PLAN_PRICES: { solo: { monthly: 1, annual: 10 }, practice: { monthly: 1, annual: 10 }, organization: { monthly: 1, annual: 10 } } },
    '@/components/ConfirmButton': { ConfirmButton: 'CB' },
    '@/components/useBusy': useBusy,
  });
  const all = (n: any, out: any[] = []): any[] => { if (!n || typeof n !== 'object') return out; if (Array.isArray(n)) { n.forEach((x) => all(x, out)); return out; } if (n.props) out.push(n); all(n.props?.children, out); return out; };
  const render = () => { at = 0; const tree = all(AdminPractice()); return { tree, plans: tree.filter((n) => n.type === 'Chips')[0].props, periods: tree.filter((n) => n.type === 'Chips')[1].props, extend: tree.find((n) => n.type === 'Button' && String(n.props.title).startsWith('planExtend.')).props, removeCard: tree.some((n) => n.props.title === 'confirm.removePlanYes') }; };
  // Starts the slow crisis-line switch; wrapped so awaiting this doesn't wait for the action itself.
  const slow = async () => { const running = render().tree.find((n) => n.type === 'CS').props.onConfirm(true); await tick(); return { running }; };
  return { render, slow, gate, runs };
}

test('a period chip tapped during another action saves nothing and leaves Extend on the saved period', async () => {
  const m = mount();
  const { running } = await m.slow();
  const v = m.render();
  assert.equal(v.periods.disabled, true, 'period chips disabled while busy');
  assert.equal(v.plans.disabled, true, 'plan chips disabled while busy');
  v.periods.onChange('monthly'); // landed anyway
  m.gate.resolve(); await running; await tick();
  const after = m.render();
  assert.equal(m.runs.filter((r) => r.action === 'practice.plan').length, 0, 'no period save');
  assert.equal(after.periods.disabled, false);
  assert.equal(after.extend.title, 'planExtend.annual', 'Extend still on the saved period');
  after.extend.onPress(); await tick();
  assert.equal(m.runs.at(-1).period, 'annual');
});

test('a plan chip tapped during another action leaves the open "Remove plan?" card as it was', async () => {
  const m = mount();
  m.render().plans.onChange('none'); // opens the confirm card
  assert.equal(m.render().removeCard, true);
  const { running } = await m.slow();
  m.render().plans.onChange('practice');
  assert.equal(m.render().removeCard, true, 'not closed by an ignored tap');
  m.gate.resolve(); await running; await tick();
  assert.equal(m.runs.filter((r) => r.action === 'practice.plan').length, 0);
});

test('an active plan switches period on screen only once the save went through', async () => {
  const ok = mount();
  ok.render().periods.onChange('monthly'); await tick(); await tick();
  assert.equal(ok.runs.at(-1).period, 'monthly');
  assert.equal(ok.render().extend.title, 'planExtend.monthly');
  const failed = mount({ failPeriod: true });
  failed.render().periods.onChange('monthly'); await tick(); await tick();
  assert.equal(failed.runs.at(-1).period, 'monthly', 'the save was sent');
  assert.equal(failed.render().extend.title, 'planExtend.annual', 'a failed save leaves Extend on the saved period');
});
