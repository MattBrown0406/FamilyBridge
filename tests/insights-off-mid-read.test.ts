// A read refused with insights_off (Insights turned off in the family since this screen read it) says so in its own
// words, not the off card's pitch as an error, and reads the family again so the off card shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadModule, tick } from './helpers/module';

const PATH = 'app/tools/insights.tsx';
const source = (p: string) => (process.env.AUDIT_BASELINE ? execFileSync('git', ['show', `${process.env.AUDIT_BASELINE}:${p}`], { encoding: 'utf8' }) : readFileSync(p, 'utf8'));
const el = (type: any, props: any) => ({ type, props });
const find = (n: any, pred: (x: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (pred(n)) return n; return find(n.props?.children, pred); };
const texts = (n: any): string[] => (typeof n === 'string' ? [n] : !n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(texts) : texts(n.props?.children));

test('Insights: a read refused as insights_off shows its own line and reloads the family (en and es)', async () => {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (i: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof i === 'function' ? i() : i; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (i: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: i }; return slots[k]; },
  };
  let reloads = 0;
  const state: any = { familyId: 'f1', insightsEnabled: true, insights: [], conversations: [], members: [] };
  const deps: Record<string, any> = {};
  for (const [, s] of source(PATH).matchAll(/from '([^']+)'/g)) deps[s] = new Proxy({}, { get: (_o, k) => String(k) });
  Object.assign(deps, {
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: (ns: string) => ({ t: (k: string) => `${ns}:${k}` }) },
    'expo-router': { Stack: { Screen: 'StackScreen' }, router: { push: () => {} } },
    'react-native': { ActivityIndicator: 'AI', Switch: 'Switch', View: 'View' },
    '@/lib/insights': { InsightsFreeLimit: class extends Error {}, refreshInsights: async () => { throw new Error('insights_off'); } },
    '@/lib/familyGuard': { forFamily: (_f: string, fn: any) => fn },
    '@/lib/supabase': { supabase: {} },
    '@/lib/serverClock': { serverNowMs: () => Date.now() },
    '@/lib/errors': { friendlyError: (m: string) => m },
    '@/lib/scores': { recoveryMember: () => ({ id: 'r', name: 'Sam' }) },
    '@/components/AiConsent': { useAiConsent: () => ({ request: async () => true }) },
    '@/components/PlusUpsell': { usePlus: () => true, FreeLeft: 'FreeLeft', PlusUpsell: 'PlusUpsell' },
    '@/lib/freeAi': { useFreeAi: () => ({ usedUp: false, left: null, refresh: async () => 1, markUsedUp: () => {} }) },
    '@/store/FamilyStore': { useFamily: () => ({ state, me: { id: 'm', role: 'parent' }, member: () => null, mode: 'synced', update: () => {}, save: async () => null, refresh: async () => { reloads++; } }) },
    '@/theme': { colors: {}, space: () => 0, textColor: (c: string) => c },
  });
  const { default: Insights } = loadModule(PATH, deps);
  const draw = () => { at = 0; return Insights(); };
  await find(draw(), (n) => n.type === 'Button' && n.props.title === 'insights:refresh').props.onPress();
  for (let i = 0; i < 3; i++) await tick();
  const shown = texts(draw());
  assert.ok(shown.includes('insights:offNow'), `${shown}`);
  assert.ok(!find(draw(), (n) => n.type === 'Small' && n.props.children === 'insights:off.body'), 'not the pitch as an error');
  assert.equal(reloads, 1, 'the family is read again, so the off card shows');
  const want: Record<string, string> = { en: 'Family Insights was turned off in your family.', es: 'Family Insights se desactivó en tu familia.' };
  for (const l of ['en', 'es']) assert.equal(JSON.parse(readFileSync(`src/locales/${l}/insights.json`, 'utf8')).offNow, want[l]);
});
