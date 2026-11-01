// Right now: "N helpers were told" only once the moment has saved (the notification goes out with the save). A save
// that fails is undone, so the screen says no one was told and puts the call buttons there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deferred, loadModule, tick } from './helpers/module';

function mount(save: (fn: any) => Promise<string | null>) {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
  };
  const el = (type: any, props: any) => ({ type, props });
  const state = { members: [{ id: 'me', role: 'parent' }, { id: 'dad', role: 'parent', userId: 'u2' }], moments: [], stage: 'active', relapsePlan: { steps: [], whatWeWillNotDo: [] } };
  const { default: RightNow } = loadModule('app/tools/right-now.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'S' }, router: { push: () => {} }, useLocalSearchParams: () => ({ s: 'angry' }) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o?.returnObjects ? [] : o && 'count' in o ? `${k}#${o.count}` : k) }) },
    'react-native': { Pressable: 'P', StyleSheet: { create: (s: any) => s }, Switch: 'Switch', Text: 'Text', View: 'View' },
    '@/components/safety/SafetyBits': { EmergencyButtons: 'EmergencyButtons', NaloxoneWhere: 'NW', OverdoseSteps: 'OS', SITUATION_ICON: {} },
    '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Sam', helper: true, demo: false }) },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': { relTime: () => '' },
    '@/lib/errors': { friendlyError: () => 'auth:errors.offline' }, '@/lib/id': { uid: () => 'id1' }, '@/lib/limits': { clip: (s: string) => s },
    '@/lib/safety': { boundariesFor: () => [], recentMoments: () => [], scriptsFor: () => [], SITUATION_DEFS: { angry: { danger: false, links: [] }, money: { danger: false, links: [] } }, situationsFor: () => [] },
    '@/store/FamilyStore': { useFamily: () => ({ state, me: state.members[0], member: () => undefined, save }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
    '@/types': { SITUATIONS: ['angry', 'money'] },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; return all(RightNow()); };
  const texts = () => render().flatMap((n) => (Array.isArray(n.props?.children) ? n.props.children : [n.props?.children])).filter((c: any) => typeof c === 'string');
  const button = () => render().find((n) => n.props?.icon === 'bookmark')?.props;
  const field = () => render().find((n) => n.props?.label === 'rightNow.note')?.props;
  // Picking another situation, as the "pick another" list does (sel is the screen's first state).
  const pick = (s: string) => { slots[0] = s; slots[1] = ''; };
  return { render, texts, button, field, pick };
}

test('right now: "helpers were told" waits for the save, with a saving state meanwhile', async () => {
  const landed = deferred<string | null>();
  const s = mount(() => landed.promise);
  const going = s.button().onPress();
  await tick();
  assert.equal(s.button().disabled, true, 'saving');
  assert.equal(s.button().title, 'common:actions.oneMoment');
  assert.ok(!s.texts().includes('rightNow.savedTold#1'), 'not "told" before the save lands');
  landed.resolve(null);
  await going;
  assert.ok(s.texts().includes('rightNow.savedTold#1'));
});

test('right now: a failed save says no one was told, with the call buttons, and can be tried again', async () => {
  const s = mount(async () => 'network down');
  await s.button().onPress();
  const tree = s.render();
  assert.ok(!s.texts().includes('rightNow.savedTold#1'), 'never "told"');
  assert.ok(s.texts().includes('rightNow.notToldFailed'));
  // (The situation's own lines are at the top; these are with the failure.)
  assert.ok(tree.some((n) => n.type === 'EmergencyButtons' && String(n.props.lines) === 'call911,call988'), 'the call buttons are with the failure');
  assert.equal(s.button().disabled, false, 'Save is there to try again');
});

test('right now: picking another situation while a save runs keeps its note and the first one\'s failure', async () => {
  const answers = [deferred<string | null>(), deferred<string | null>()];
  let n = 0;
  const s = mount(() => answers[n++].promise);
  s.field().onChangeText('He threw a chair');
  const first = s.button().onPress();
  await tick();
  s.pick('money');
  s.field().onChangeText('Asked for $200');
  answers[0].resolve('network down');
  await first;
  assert.equal(s.field().value, 'Asked for $200', 'the new situation\'s note is kept');
  s.pick('angry');
  assert.ok(s.texts().includes('rightNow.notToldFailed'), 'the first situation still says no one was told');
  // A success that lands after switching leaves the other situation's note alone too.
  s.pick('money');
  s.field().onChangeText('Asked for $200');
  const second = s.button().onPress();
  await tick();
  s.pick('angry');
  s.field().onChangeText('Calmer now');
  answers[1].resolve(null);
  await second;
  assert.equal(s.field().value, 'Calmer now');
});
