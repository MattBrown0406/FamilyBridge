// Letters: "Use this" writes the suggestion as it is, even with $$, $& or $' in it (they were read as replace patterns).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

test("a suggestion with $$, $& and $' replaces the quote word for word", () => {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { at++; },
  };
  const el = (type: any, props: any, key?: any) => ({ type, props, key });
  const members = [{ id: 'dana', name: 'Dana', role: 'parent' }, { id: 'jordan', name: 'Jordan', role: 'recovery' }];
  const suggestion = "I put $$500 aside, $& and $' too";
  const feedback = { tone: 'warm', readMinutes: 1, overall: 'ok', strengths: [], missing: [], concerns: [{ quote: 'You owe me money', issue: 'blame', suggestion }] };
  const letter = { id: 'l1', authorId: 'dana', recipient: 'Jordan', body: 'Dear Jordan. You owe me money. Love, Mom', status: 'draft', shareFamily: false, sharePro: false, updatedAt: '2026-11-01T00:00:00Z', feedback };
  const state = { members, letters: [letter] };
  const { default: Letters } = loadModule('app/tools/letters.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, '@/components/AiConsent': { useAiConsent: () => ({}) }, '@/components/PlusUpsell': { PlusUpsell: 'PU', usePlus: () => ({}) },
    'expo-router': { Stack: { Screen: 'S' }, router: {} }, react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { ActivityIndicator: 'AI', Pressable: 'Pressable', Switch: 'Switch', View: 'View' }, '@/components/unsavedChanges': { confirmLeave: async () => true, useUnsavedGuard() {} }, '@/components/ConfirmButton': { ConfirmButton: 'CB' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': { relTime: () => '' }, '@/lib/familyGuard': { forFamily: (x: any) => x },
    '@/lib/limits': { LIMITS: { letterBody: 10000, letterRecipient: 100 }, limitTyped: (_a: string, x: string) => x, overLimit: () => false }, '@/lib/docAi': { readDocument: async () => null }, '@/lib/id': { uid: () => 'x' },
    '@/lib/letters': { withFeedback: (x: any) => x }, '@/lib/scores': { canManageFamily: () => true, recoveryMember: () => members[1] }, '@/lib/errors': { friendlyError: (m: string) => m }, '@/lib/supabase': { supabase: null },
    '@/store/FamilyStore': { useFamily: () => ({ state, me: members[0], member: (id: string) => members.find((m) => m.id === id), mode: 'demo', update: () => {} }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; return all(Letters()); };
  render().find((n) => n.type === 'Pressable' && n.key === 'l1').props.onPress();
  render().find((n) => n.props?.title === 'fb.use').props.onPress();
  const body = render().find((n) => n.type === 'Field' && n.props.multiline).props.value;
  assert.equal(body, `Dear Jordan. ${suggestion}. Love, Mom`);
});
