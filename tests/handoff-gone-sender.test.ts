// A pending referral whose sending practice was deleted (from_org set null, only its stored name left): the card
// no longer says that practice steps back or that its history and notes go along.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

function texts(h: any): string[] {
  const slots: any[] = []; let at = 0;
  const react = { useEffect: () => {}, useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => (slots[k] = v)]; } };
  const el = (type: any, props: any) => ({ type, props });
  const { HandoffReview } = loadModule('src/components/care/HandoffReview.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: {} },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { Pressable: 'P', View: 'V' },
    '@/components/care/ScopeToggles': { ScopeToggles: 'ST' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/store/careMap': { isLinkLive: (l: any) => l.status === 'active' },
    '@/store/useCare': { useCare: () => ({ care: { links: [] }, canDecide: true, decideHandoff: async () => null, defaultScopes: {} }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const out: string[] = [];
  const walk = (n: any) => { if (n == null) return; if (typeof n === 'string') return void out.push(n); if (Array.isArray(n)) return n.forEach(walk); if (typeof n === 'object') { walk(n.props?.children); } };
  walk(HandoffReview({ h }));
  return out;
}

const base = { id: 'h1', familyId: 'f1', toOrgId: 'o2', fromOrgName: 'Harbor', toOrgName: 'Pathways', toOrgKind: 'outpatient', note: '', includeHistory: true, includeNotes: true, endMyCare: true, status: 'pending', createdAt: '2026-11-01T00:00:00Z' };

test('a referral from a deleted practice says it is gone and that no history goes along', () => {
  const gone = texts({ ...base, fromOrgId: undefined });
  assert.ok(gone.includes('handoff.fromGoneHistory'));
  assert.ok(gone.includes('handoff.fromGone'));
  for (const k of ['handoff.historyYes', 'handoff.notesYes', 'handoff.fromSteps', 'handoff.fromStays']) assert.ok(!gone.includes(k), k);
  const goneStays = texts({ ...base, fromOrgId: '', endMyCare: false, includeHistory: false });
  assert.ok(goneStays.includes('handoff.fromGone') && !goneStays.includes('handoff.fromStays') && !goneStays.includes('handoff.historyNo'));
});

test('a referral from a practice that still exists reads as before', () => {
  const live = texts({ ...base, fromOrgId: 'o1' });
  for (const k of ['handoff.historyYes', 'handoff.notesYes', 'handoff.fromSteps']) assert.ok(live.includes(k), k);
  assert.ok(!live.includes('handoff.fromGone') && !live.includes('handoff.fromGoneHistory'));
  assert.ok(texts({ ...base, fromOrgId: 'o1', endMyCare: false }).includes('handoff.fromStays'));
});

test('the new lines are in en and es, with the same placeholders', () => {
  for (const l of ['en', 'es']) {
    const h = JSON.parse(readFileSync(`src/locales/${l}/careTeam.json`, 'utf8')).handoff;
    assert.match(h.fromGoneHistory, /\{\{from\}\}/);
    assert.match(h.fromGoneHistory, /\{\{to\}\}/);
    assert.match(h.fromGone, /\{\{from\}\}/);
  }
});
