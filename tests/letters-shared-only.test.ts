// Letters: "Shared with me" lists only other members' letters they shared with the family. In the demo every letter is
// on the phone, so a private one showed there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

test('a private letter by someone else is not listed as shared', () => {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => (slots[k] = v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { at++; },
  };
  const el = (type: any, props: any, key?: any) => ({ type, props, key });
  const members = [{ id: 'dana', name: 'Dana', role: 'parent' }, { id: 'sam', name: 'Sam', role: 'sibling' }, { id: 'jordan', name: 'Jordan', role: 'recovery' }];
  const letter = (id: string, shareFamily: boolean) => ({ id, authorId: 'sam', recipient: 'Jordan', body: 'b', status: 'ready', shareFamily, sharePro: false, updatedAt: '2026-11-01T00:00:00Z' });
  const state = { members, letters: [letter('open', true), letter('private', false)] };
  const { default: Letters } = loadModule('app/tools/letters.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, '@/components/AiConsent': { useAiConsent: () => ({}) }, '@/components/PlusUpsell': { PlusUpsell: 'PU', usePlus: () => ({}) },
    'expo-router': { Stack: { Screen: 'S' }, router: {} }, react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { ActivityIndicator: 'AI', Pressable: 'Pressable', Switch: 'Switch', View: 'View' }, '@/components/ConfirmButton': { ConfirmButton: 'CB' }, '@/components/unsavedChanges': { confirmLeave: async () => true, useUnsavedGuard() {} },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': { relTime: () => '' }, '@/lib/familyGuard': { forFamily: (x: any) => x },
    '@/lib/limits': { LIMITS: { letterBody: 10000 }, limitTyped: (x: string) => x, overLimit: () => false }, '@/lib/docAi': { readDocument: async () => null }, '@/lib/id': { uid: () => 'x' },
    '@/lib/letters': { withFeedback: (x: any) => x }, '@/lib/scores': { canManageFamily: () => true, recoveryMember: () => members[2] }, '@/lib/errors': { friendlyError: (m: string) => m }, '@/lib/supabase': { supabase: null },
    '@/store/FamilyStore': { useFamily: () => ({ state, me: members[0], member: (id: string) => members.find((m) => m.id === id), mode: 'demo', update: () => {} }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const nodes = all(Letters());
  const section = nodes.find((n) => n.type === 'Section' && n.props.title === 'shared');
  assert.ok(section, 'the shared one is listed');
  assert.deepEqual(all(section.props.children).filter((n) => n.type === 'Pressable').map((n) => n.key), ['open']);
});
