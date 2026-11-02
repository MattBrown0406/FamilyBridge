// Drives the real referral sheet in ProJourney (transpiled) with a small hook runner and a fake Supabase: the practice
// the sheet shows is always the one create_handoff is sent the code of.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deferred, loadModule, tick } from './helpers/module';

const ORGS: Record<string, any> = { ABC12345: { id: 'o-abc', name: 'Alpha Recovery', kind: 'outpatient' }, XYZ78900: { id: 'o-xyz', name: 'Zeta Center', kind: 'sober_living' } };

function mount() {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
  };
  const lookups: { code: string; answer: ReturnType<typeof deferred<void>> }[] = [];
  const handoffs: string[] = [];
  const supabase = {
    rpc: (fn: string, args: any) => {
      if (fn === 'preview_org') {
        const answer = deferred<void>();
        lookups.push({ code: args.p_code, answer });
        return answer.promise.then(() => ({ data: ORGS[args.p_code] ? [ORGS[args.p_code]] : [], error: null }));
      }
      if (fn === 'create_handoff') { handoffs.push(args.p_to_code); return Promise.resolve({ error: null }); }
      return Promise.resolve({ error: null });
    },
  };
  const pro = { org: { id: 'o-me', name: 'Me' }, handoffs: [], history: null };
  const row = { c: { link: { id: 'l1', familyId: 'f1', kind: 'ongoing' } } };
  const el = (type: any, props: any) => ({ type, props });
  const { ProJourney } = loadModule('src/components/pro/ProJourney.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: {} },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Switch: 'Switch', View: 'V' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { dayKey: () => '', fmtDay: () => '' },
    '@/lib/handoffs': {
      cancelSent: async () => null, crisisJourneyKey: () => '', handoffError: (e: any) => String(e), journeyHandoffs: () => ({ received: [], sent: [] }), noteOwnInvite: () => {},
      offersReferAndComplete: () => true,
      previewOutcome: (data: any[] | null, error: any) => (error ? { target: null, err: 'offline' } : data?.[0] ? { target: data[0], err: null } : { target: null, err: 'notFound' }),
    },
    '@/lib/id': { uid: () => 'id' }, '@/lib/links': loadModule('src/lib/links.ts', {}), '@/lib/shownFile': { isFileShown: () => false },
    '@/lib/limits': { LIMITS: { handoffNote: 2000 }, limitTyped: (_a: string, b: string) => b },
    '@/lib/supabase': { supabase }, '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro' }) },
    '@/store/ProStore': { usePro: () => ({ pro, update: () => {}, refresh: async () => {} }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find(n.props?.children, pred); };
  const render = () => { at = 0; return ProJourney({ row }); };
  const h2 = (): string | null => { const p = find(render(), (q) => q.children && typeof q.children === 'string' && ['Alpha Recovery', 'Zeta Center'].includes(q.children)); return p?.children ?? null; };
  return {
    lookups, handoffs, shown: h2,
    field: () => find(render(), (p) => p.label === 'journey.theirCode'),
    lookUpButton: () => find(render(), (p) => p.title === 'connect.lookUp'),
    send: () => find(render(), (p) => p.title === 'journey.send'),
  };
}

test('editing the code while Look up runs never sends the handoff to a practice the sheet did not show', async () => {
  const s = mount();
  s.field().onChangeText('ABC12345');
  const p = s.lookUpButton().onPress();
  assert.equal(s.field().editable, false, 'the code field is read-only while the lookup runs');
  assert.equal(s.lookUpButton().disabled, true, 'Look up is disabled while it runs');
  s.field().onChangeText('XYZ78900'); // reached anyway
  s.lookups[0].answer.resolve(); await p; await tick();
  assert.equal(s.send(), null, "Alpha's answer is dropped: the field no longer holds its code");
  const q = s.lookUpButton().onPress();
  s.lookups[1].answer.resolve(); await q; await tick();
  assert.equal(s.shown(), 'Zeta Center');
  await s.send().onPress(); await tick();
  assert.deepEqual(s.handoffs, ['XYZ78900']);
});

test('two lookups: only the latest answer shows, and Send uses the code it was found by', async () => {
  const s = mount();
  s.field().onChangeText('ABC12345');
  const first = s.lookUpButton().onPress();
  s.field().onChangeText('XYZ78900');
  const second = s.lookUpButton().onPress(); // pressed anyway
  s.lookups[1].answer.resolve(); await second; await tick();
  s.lookups[0].answer.resolve(); await first; await tick(); // the older answer comes last
  assert.equal(s.shown(), 'Zeta Center', 'the older lookup does not replace the latest');
  await s.send().onPress(); await tick();
  assert.deepEqual(s.handoffs, ['XYZ78900']);
});

test('Send hands off to the code the shown practice was found by', async () => {
  const s = mount();
  s.field().onChangeText('ABC12345');
  const p = s.lookUpButton().onPress();
  s.lookups[0].answer.resolve(); await p; await tick();
  assert.equal(s.shown(), 'Alpha Recovery');
  await s.send().onPress(); await tick();
  assert.deepEqual(s.handoffs, ['ABC12345']);
});

test('round 80: a code typed with a dash or a pasted connect link is looked up and sent cleaned', async () => {
  for (const typed of ['abc-123 45', 'https://familybridge-app.vercel.app/connect/ABC12345']) {
    const s = mount();
    s.field().onChangeText(typed);
    assert.equal(s.field().value, 'ABC12345', typed);
    const p = s.lookUpButton().onPress();
    s.lookups[0].answer.resolve(); await p; await tick();
    assert.equal(s.lookups[0].code, 'ABC12345');
    assert.equal(s.shown(), 'Alpha Recovery');
    await s.send().onPress(); await tick();
    assert.deepEqual(s.handoffs, ['ABC12345']);
  }
});
