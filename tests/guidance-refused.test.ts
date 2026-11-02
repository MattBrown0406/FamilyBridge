// Pro Plan guidance, with the real ProStore timing: the rollback read of a refused save brings the old guidance back
// in the same render that clears `error`. The card goes by its save's own outcome, so it keeps what was typed and says
// it wasn't saved (A1); and a lasting error for another family doesn't make a teammate's later edit look like this
// person's failed save (A2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';
import { proStoreHarness } from './helpers/proStore';

const practice = (guidance: string) => ({ version: 1, org: { id: 'o1' }, meId: 's1', staff: [], tasks: [], messages: [], sessions: [], notes: [], access: [], assistant: [],
  cases: [{ link: { id: 'l1', familyId: 'f1', guidance }, family: {} }] });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);

function mount(h: ReturnType<typeof proStoreHarness>) {
  const { GuidanceCard } = loadModule('src/components/pro/GuidanceCard.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, react: h.react, 'react/jsx-runtime': { jsx: h.jsx, jsxs: h.jsx },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { TextInput: 'TextInput' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/guidanceDraft': { GUIDANCE_MAX: 2000 }, '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  h.mountView((v) => {
    const c = v.pro.cases[0];
    return GuidanceCard({ guidance: c.link.guidance, save: (g: string) => v.update((s: any) => ({ ...s, cases: s.cases.map((x: any) => ({ ...x, link: { ...x.link, guidance: g } })) })) });
  });
  const nodes = () => all(h.view);
  return {
    type: (v: string) => { nodes().find((n) => n.type === 'TextInput').props.onChangeText(v); h.render(); },
    save: () => nodes().find((n) => n.props?.title === 'common:actions.save' || n.props?.title === 'saved').props.onPress(),
    draft: () => nodes().find((n) => n.type === 'TextInput').props.value,
    notSaved: () => nodes().some((n) => n.props?.children === 'guidanceNotSaved'),
  };
}

test('A1: online refused save keeps the typed text and says it wasn\'t saved', async () => {
  const h = proStoreHarness();
  h.io.load = async () => practice('old');
  h.render(); await h.flush();
  const card = mount(h);
  card.type('new guidance');
  h.io.push = async () => ({ errors: ['permission denied'], events: [] });
  const saving = card.save();
  await h.flush(); await saving; await h.flush();
  assert.equal(h.value.pro.cases[0].link.guidance, 'old', 'the store rolled back');
  assert.equal(card.draft(), 'new guidance', 'what was typed stays');
  assert.equal(card.notSaved(), true);
  // Saving again works and clears the note.
  h.io.push = async () => ({ errors: [], events: [] });
  h.io.load = async () => practice('new guidance');
  const again = card.save(); await h.flush(); await again; await h.flush();
  assert.equal(card.notSaved(), false);
  assert.equal(card.draft(), 'new guidance');
});

test('A2: a teammate\'s edit after a confirmed save is followed, even while another family\'s load error shows', async () => {
  const h = proStoreHarness();
  h.io.load = async () => practice('old');
  h.render(); await h.flush();
  const card = mount(h);
  card.type('mine');
  const saving = card.save(); await h.flush(); await saving; await h.flush();
  assert.equal(h.value.error, null);
  // A teammate changes it; the re-read can't read another family, so pro:loadFailed shows from then on.
  h.io.load = async (_sb: unknown, _m: any, _u: string, _l: any, opts: any) => { opts?.onUnreadable?.(); return practice('theirs'); };
  await h.value.refresh(); await h.flush();
  assert.equal(h.value.error, 'pro:loadFailed');
  assert.equal(card.draft(), 'theirs', 'follows the teammate, so Save can\'t write the old text over theirs');
  assert.equal(card.notSaved(), false);
});

test('mid-edit: a teammate\'s change doesn\'t overwrite what this person is typing', async () => {
  const h = proStoreHarness();
  h.io.load = async () => practice('old');
  h.render(); await h.flush();
  const card = mount(h);
  card.type('typing');
  h.io.load = async () => practice('theirs');
  await h.value.refresh(); await h.flush();
  assert.equal(card.draft(), 'typing');
});

test('M1: a refused save with another Plan edit saved on top: the later reload keeps the typed text', async () => {
  const h = proStoreHarness();
  h.io.load = async () => practice('old');
  h.render(); await h.flush();
  const card = mount(h);
  card.type('new guidance');
  let release!: (v: any) => void;
  let calls = 0;
  h.io.push = async () => (++calls === 1 ? new Promise((r) => { release = r; }) : { errors: [], events: [] });
  const saving = card.save(); await h.flush();
  // Lead staff picked on the same tab while the guidance save is out: it saves on top, so no rollback runs.
  const lead = h.value.update((s: any) => ({ ...s, cases: s.cases.map((x: any) => ({ ...x, link: { ...x.link, leadStaffId: 's2' } })) }));
  await h.flush();
  release({ errors: ['permission denied'], events: [] });
  await saving; await h.flush(); await lead; await h.flush();
  // The read scheduled after the refusal brings the server's copy back.
  h.io.load = async () => practice('old');
  for (const [id, fn] of [...h.timers]) { h.timers.delete(id); await fn(); }
  await h.flush();
  assert.equal(h.value.pro.cases[0].link.guidance, 'old');
  assert.equal(card.draft(), 'new guidance', 'what was typed stays');
  assert.equal(card.notSaved(), true);
  // Once they act (save again, it goes through), a teammate's later edit is followed again.
  h.io.load = async () => practice('new guidance');
  const again = card.save(); await h.flush(); await again; await h.flush();
  assert.equal(card.notSaved(), false);
  h.io.load = async () => practice('theirs');
  await h.value.refresh(); await h.flush();
  assert.equal(card.draft(), 'theirs');
});

test('M1: after a refusal and more typing, a teammate\'s edit doesn\'t overwrite the draft', async () => {
  const h = proStoreHarness();
  h.io.load = async () => practice('old');
  h.render(); await h.flush();
  const card = mount(h);
  card.type('new');
  h.io.push = async () => ({ errors: ['permission denied'], events: [] });
  const saving = card.save(); await h.flush(); await saving; await h.flush();
  assert.equal(card.draft(), 'new');
  card.type('new, edited');
  h.io.load = async () => practice('theirs');
  await h.value.refresh(); await h.flush();
  assert.equal(card.draft(), 'new, edited', 'mid-edit: kept');
});
