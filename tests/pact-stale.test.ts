// Round 55: a save from a stale pact or treatment-plan sheet overwrote another helper's save. The sheet's edit was
// taken when Edit (or Start) was pressed, but the update was built on the store's copy, which a realtime or foreground
// reload had already replaced with the other helper's version, so the server's version check matched and their change
// was erased. The sheet now remembers what it was opened from and saves nothing if the pact moved on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';
import * as types from '../src/types';

const together = loadModule('src/lib/together.ts', { '@/lib/dates': { addDays: () => new Date(), dayKey: () => '', daysBetween: () => 0 }, '@/lib/recoveryDays': { daysInRecovery: () => 0 } });
const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-11-02' }, '@/store/careMap': {} });
const LISTS = ['financeRequests', 'meetings', 'appointments', 'medications', 'doseLogs', 'checkIns', 'careContacts', 'drugTests', 'letters', 'alignment', 'asks', 'pacts', 'signatures', 'scripts', 'treatmentPlans', 'trustSteps', 'progress', 'familyMeetings', 'chat', 'wins', 'boundaries', 'goals', 'agenda', 'conversationLogs', 'moments', 'observations', 'naloxoneKits', 'safetyTraining', 'outreach', 'insights', 'coach'];
/** A screen's small state as the whole family pushDiff diffs. */
const full = (x: any) => ({ familyName: 'F', meetingGoals: {}, relapsePlan: {}, outreachRotation: [], riskDates: [], care: null, ...Object.fromEntries(LISTS.map((k) => [k, []])), ...x, members: [], financeRules: {}, familyId: 'fam' });
/** Server rows: treatment_plans { id: { data, updated_at } }, family_pacts { id: { body, version } }. */
const serverClient = (family: any) => ({
  from: (t: string) => ({
    update: (patch: any) => ({ eq: (_c: string, id: string) => ({ eq: (col: string, v: any) => ({ select: async () => {
      const row = family.server[t]?.[id];
      if (!row || row[col] !== v) return { data: [], error: null };
      Object.assign(row, patch);
      if (t === 'family_pacts') row.version++;
      return { data: [{ id }], error: null };
    } }) }) }),
  }),
});
const fromServer = (family: any) => {
  const sv = family.server;
  return {
    ...family.state,
    ...(sv.treatment_plans ? { treatmentPlans: Object.entries(sv.treatment_plans).map(([id, r]: any) => ({ id, data: structuredClone(r.data), updatedAt: r.updated_at })) } : {}),
    ...(sv.family_pacts ? { pacts: Object.entries(sv.family_pacts).map(([id, r]: any) => ({ id, body: structuredClone(r.body), version: r.version, updatedAt: '' })) } : {}),
  };
};
const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
const text = (n: any): string[] => (n == null || n === false ? [] : typeof n === 'string' ? [n] : Array.isArray(n) ? n.flatMap(text) : typeof n === 'object' ? text(n.props?.children) : []);

type Fam = {
  state: any; refuse?: string | null; queue?: { prev: any; next: any; resolve: (r: string | null) => void }[];
  server?: any; script?: string[]; offline?: boolean; gate?: Promise<void>; polls?: number; sent?: number; gen?: number; read?: () => void;
};
function mount(path: string, family: Fam) {
  const slots: any[] = []; let at = 0;
  const react = { useRef: (current: any) => ({ current }), useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; } };
  const updates: any[] = [];
  const me = { id: 'a', role: 'parent', name: 'A' };
  // Like FamilyStore.save: shows the edit at once and resolves with the refusal, or null. A closure that returns the
  // same state sends nothing. Three ways to drive it:
  // - server: the real pushDiff against a small server (it sends only what changed and matches on the store's copy).
  //   Each sent save takes the next outcome from `script` (default ok): ok (refused if it matches nothing), lost
  //   (written, but the answer is lost), kept (never arrived; another edit is on top, so the store keeps it on
  //   screen), offline (never arrived; undone). A refusal is then read back, and the read put on screen (readGen moves
  //   on), unless the family is offline: then it is undone to what was on screen before. `gate` holds a save.
  // - queue: the test resolves each save; refuse: every save is refused and undone.
  const saveDouble = (fn: any) => {
    updates.push(fn);
    const prev = family.state;
    const next = fn(prev);
    if (next === prev) return Promise.resolve(null);
    family.state = next;
    if (family.queue) return new Promise((resolve) => family.queue!.push({ prev, next, resolve }));
    if (family.server) return serverSave(prev, next);
    if (family.refuse) { family.state = prev; return Promise.resolve(family.refuse); }
    return Promise.resolve(null);
  };
  const serverSave = async (prev: any, next: any) => {
    const how = family.script?.shift() ?? 'ok';
    if (family.gate) await family.gate;
    const arrives = how === 'ok' || how === 'lost';
    // What pushDiff sends (to the real server only if it arrives).
    const target = arrives ? family : { server: structuredClone(family.server) };
    const r = await sync.pushDiff(serverClient(target), full(prev), full(next));
    family.sent = (family.sent ?? 0) + r.sent;
    const refusal = how === 'ok' ? r.errors[0] ?? null : how === 'lost' ? 'timeout' : 'network request failed';
    if (!refusal) return null;
    if (how === 'kept') return refusal;
    if (how === 'offline' || family.offline) family.state = prev;
    else readBack();
    return refusal;
  };
  // A read of the family put on screen: the server's copy.
  const readBack = () => {
    family.state = fromServer(family);
    family.gen = (family.gen ?? 0) + 1;
  };
  family.read = readBack;
  const pollDouble = async () => {
    family.polls = (family.polls ?? 0) + 1;
    if (family.offline) return;
    if (family.server) readBack();
    else family.gen = (family.gen ?? 0) + 1;
  };
  const { default: Screen } = loadModule(path, {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'S' }, router: { push() {} } }, react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o?.returnObjects ? [] : k) }) }, 'react-native': { Pressable: 'P', View: 'V', Linking: {} },
    '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' }, '@/components/callNumber': { callNumber() {} }, '@/components/unsavedChanges': { confirmLeave: async () => true, useUnsavedGuard() {} },
    '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Sam', helper: true, demo: false }) },
    '@/components/useBusy': { useOncePerRender: () => (fn: any) => fn, useBusy: () => ({ busy: false, isBusy: () => false, guard: (fn: any) => fn() }) },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': { fmtWhen: () => '', money: () => '', relTime: () => '' },
    '@/lib/financeRules': { neededWith: () => 1 }, '@/lib/id': { uid: () => 'new-id' }, '@/lib/limits': { clip: (s: string) => s },
    '@/lib/scores': { agreedBoundaryCount: () => 0, isApprover: () => true }, '@/lib/together': together,
    '@/lib/errors': { friendlyError: (m: string) => `friendly:${m}` },
    '@/store/FamilyStore': { useFamily: () => ({ state: family.state, me, member: () => me, mode: 'synced', update: (fn: any) => { updates.push(fn); family.state = fn(family.state); }, save: saveDouble, poll: pollDouble, readGen: () => family.gen ?? 0 }) },
    '@/theme': { colors: {}, space: () => 0 }, '@/types': types,
  });
  const render = () => { at = 0; return Screen(); };
  const find = (pred: (n: any) => boolean) => all(render()).find(pred);
  return { render, find, updates, nodes: () => all(render()), words: () => text(render()) };
}

const v3 = { goal: 'original', will: ['a'], wont: [], answers: {}, invitation: '' };
const fam = (pacts: any[]) => ({ state: { members: [], signatures: [], scripts: [], boundaries: [], financeRules: {}, pacts } });
const press = (h: ReturnType<typeof mount>, title: string) => h.find((n) => n.props?.title === title).props.onPress();

test('round 55: a pact sheet whose pact another helper saved meanwhile saves nothing and shows theirs', () => {
  for (const change of [true, false]) {
    const f = fam([{ id: 'p1', body: v3, version: 3, updatedAt: '' }]);
    const h = mount('app/tools/pact.tsx', f);
    press(h, 'pact.edit');
    if (change) h.find((n) => n.props?.label === 'pact.goal').props.onChangeText('mine');
    // Helper B saved; a reload put version 4 into the store while the sheet was open.
    f.state = { ...f.state, pacts: [{ id: 'p1', body: { ...v3, will: ['a', 'B added this'] }, version: 4, updatedAt: '' }] };
    press(h, 'pact.save');
    assert.equal(h.updates.length, 0, `nothing saved (${change ? 'edited' : 'unchanged'})`);
    assert.ok(h.words().includes('common:errors.savedByAnother'));
    // The sheet stays open on B's version, so the edit can be made again on top of it, and then it saves.
    assert.ok(h.nodes().some((n) => n.props?.value === 'B added this'));
    h.find((n) => n.props?.label === 'pact.goal').props.onChangeText('mine');
    press(h, 'pact.save');
    assert.equal(h.updates.length, 1);
    assert.deepEqual(f.state.pacts[0].body.will, ['a', 'B added this']);
    assert.equal(f.state.pacts[0].body.goal, 'mine');
    assert.equal(f.state.pacts[0].version, 5);
  }
});

test('round 55: Start from the template saves nothing if another helper created the pact meanwhile', () => {
  const f = fam([]);
  const h = mount('app/tools/pact.tsx', f);
  press(h, 'pact.start');
  h.find((n) => n.props?.label === 'pact.goal').props.onChangeText('ours');
  f.state = { ...f.state, pacts: [{ id: 'p1', body: v3, version: 1, updatedAt: '' }] };
  press(h, 'pact.save');
  assert.equal(h.updates.length, 0);
  assert.equal(f.state.pacts[0].body.goal, 'original');
  assert.ok(h.words().includes('common:errors.savedByAnother'));
});

test('round 55: with no one else saving, an unchanged pact saves nothing and an edit saves the next version', async () => {
  const f = fam([{ id: 'p1', body: v3, version: 3, updatedAt: '' }]);
  const h = mount('app/tools/pact.tsx', f);
  press(h, 'pact.edit');
  await press(h, 'pact.save');
  assert.equal(h.updates.length, 0);
  assert.ok(!h.nodes().some((n) => n.props?.title === 'pact.save'), 'sheet closed');
  press(h, 'pact.edit');
  h.find((n) => n.props?.label === 'pact.goal').props.onChangeText('mine');
  await press(h, 'pact.save');
  assert.equal(f.state.pacts[0].version, 4);
  assert.equal(f.state.pacts[0].body.goal, 'mine');
  // Round 55 (a11y): each will/won't line field has a name.
  press(h, 'pact.edit');
  const lines = h.nodes().filter((n) => n.type === 'Field' && n.props?.maxLength === 200);
  assert.deepEqual(lines.map((n) => n.props.accessibilityLabel), ['pact.will 1']);
});

test('round 55: a treatment-plan draft whose plan another helper saved meanwhile saves nothing and shows theirs', async () => {
  const plan = (driver: string, at: string) => ({ id: 'tp', data: { options: [], insurance: '', driver, bag: [], invitation: '' }, updatedAt: at });
  const f = { state: { members: [], asks: [], treatmentPlans: [plan('Ann', '2026-11-01T10:00:00.000Z')] } };
  const h = mount('app/tools/treatment-plan.tsx', f);
  h.render();
  f.state = { ...f.state, treatmentPlans: [plan('Bo', '2026-11-01T11:00:00.000Z')] };
  press(h, 'treatment.save');
  assert.equal(h.updates.length, 0);
  assert.equal(f.state.treatmentPlans[0].data.driver, 'Bo');
  assert.ok(h.words().includes('common:errors.savedByAnother'));
  // The draft is now theirs. Saving it unchanged saves nothing and shows no Saved (round 56); an edit of one's own on
  // top of it saves.
  await press(h, 'treatment.save');
  assert.equal(h.updates.length, 0);
  assert.ok(!h.nodes().some((n) => n.props?.text === 'treatment.saved'));
  assert.ok(h.words().includes('common:errors.savedByAnother'), 'the note stays');
  h.find((n) => n.props?.value === 'Bo').props.onChangeText('Bo, then me');
  await press(h, 'treatment.save');
  assert.equal(h.updates.length, 1);
  assert.equal(f.state.treatmentPlans[0].data.driver, 'Bo, then me');
  assert.ok(h.nodes().some((n) => n.props?.text === 'treatment.saved'));
  assert.ok(!h.words().includes('common:errors.savedByAnother'));
});

const plan = (driver: string, at: string) => ({ id: 'tp', data: { options: [], insurance: '', driver, bag: [], invitation: '' }, updatedAt: at });
const fields = (h: ReturnType<typeof mount>) => h.nodes().filter((n) => n.type === 'Field').map((n) => n.props.value);

// Round 56: the plan screen moved its base to the new time straight after the save whether or not it landed. After a
// refused save the store goes back to the old plan, so the next Save took it for another helper's save: it replaced
// the draft with the old plan, said someone else had changed it, and saved nothing. "Saved" also showed for a save
// that never went out.
test('round 56: a refused treatment-plan save keeps the draft and its base, so the retry saves it', async () => {
  const original = plan('Ann', '2026-11-01T10:00:00.000Z');
  const f: any = { state: { members: [], asks: [], treatmentPlans: [original] }, refuse: 'network request failed' };
  const h = mount('app/tools/treatment-plan.tsx', f);
  h.render();
  h.find((n) => n.props?.value === 'Ann').props.onChangeText('Me, driving');
  await press(h, 'treatment.save');
  assert.equal(h.updates.length, 1);
  assert.equal(f.state.treatmentPlans[0], original, 'the store went back to the plan from before');
  assert.ok(!h.nodes().some((n) => n.props?.text === 'treatment.saved'), 'no Saved for a refused save');
  assert.ok(h.words().includes('friendly:network request failed'), 'says why');
  assert.ok(!h.words().includes('common:errors.savedByAnother'));
  assert.ok(fields(h).includes('Me, driving'), 'draft kept');
  // Back online: Save again sends the same draft, built on the same plan.
  f.refuse = null;
  await press(h, 'treatment.save');
  assert.equal(h.updates.length, 2);
  assert.ok(!h.words().includes('common:errors.savedByAnother'));
  assert.equal(f.state.treatmentPlans[0].data.driver, 'Me, driving');
  assert.ok(h.nodes().some((n) => n.props?.text === 'treatment.saved'));
  assert.ok(!h.words().includes('friendly:network request failed'));
});

test('round 56: a plan save the update declines (another helper saved just before) shows no Saved', async () => {
  const f: any = { state: { members: [], asks: [], treatmentPlans: [plan('Ann', '2026-11-01T10:00:00.000Z')] } };
  const h = mount('app/tools/treatment-plan.tsx', f);
  h.render();
  h.find((n) => n.props?.value === 'Ann').props.onChangeText('Me, driving');
  // B's save lands after this render, so the screen's own check passes, and the store's update declines.
  const save = h.find((n) => n.props?.title === 'treatment.save').props.onPress;
  const theirs = plan('Bo', '2026-11-01T11:00:00.000Z');
  f.state = { ...f.state, treatmentPlans: [theirs] };
  await save();
  assert.equal(f.state.treatmentPlans[0], theirs, 'B kept');
  assert.ok(!h.nodes().some((n) => n.props?.text === 'treatment.saved'), 'no Saved for a save that never went out');
  // December 2 (deep-B 8): with changes typed here, neither side is replaced. What was typed stays, a card says the
  // plan changed, and the helper picks: see theirs, or keep this one.
  assert.ok(h.words().includes('treatment.changedUnder'));
  assert.ok(!h.words().includes('common:errors.savedByAnother'));
  assert.ok(fields(h).includes('Me, driving') && !fields(h).includes('Bo'), 'what was typed is still there');
  press(h, 'treatment.seeTheirs');
  assert.ok(fields(h).includes('Bo') && !fields(h).includes('Me, driving'), 'their plan shown, on request');
  assert.ok(!h.words().includes('treatment.changedUnder'));
  h.find((n) => n.props?.value === 'Bo').props.onChangeText('Bo, then me');
  await press(h, 'treatment.save');
  assert.equal(f.state.treatmentPlans[0].data.driver, 'Bo, then me');
  assert.ok(h.nodes().some((n) => n.props?.text === 'treatment.saved'));
});

test('round 56: a refused pact save opens the sheet again with the draft, and the retry saves it', async () => {
  const f: any = { state: { members: [], signatures: [], scripts: [], boundaries: [], financeRules: {}, pacts: [{ id: 'p1', body: v3, version: 3, updatedAt: '' }] }, refuse: 'network request failed' };
  const h = mount('app/tools/pact.tsx', f);
  press(h, 'pact.edit');
  h.find((n) => n.props?.label === 'pact.goal').props.onChangeText('mine');
  await press(h, 'pact.save');
  assert.equal(f.state.pacts[0].version, 3, 'the store went back to version 3');
  assert.ok(h.nodes().some((n) => n.props?.title === 'pact.save'), 'sheet open again');
  assert.equal(h.find((n) => n.props?.label === 'pact.goal').props.value, 'mine', 'draft kept');
  assert.ok(h.words().includes('friendly:network request failed'));
  assert.ok(!h.words().includes('common:errors.savedByAnother'));
  f.refuse = null;
  await press(h, 'pact.save');
  assert.equal(f.state.pacts[0].version, 4);
  assert.equal(f.state.pacts[0].body.goal, 'mine');
  assert.ok(!h.nodes().some((n) => n.props?.title === 'pact.save'), 'sheet closed');
});

// Round 56: the stale note said only "changed on another device", and Save on the other helper's version then closed
// the pact sheet as unchanged (or showed Saved on the plan), so it looked as if one's own edit had landed.
test('round 56: after a stale pact save, Save on their version keeps the sheet open with the note; an edit saves', async () => {
  const f = fam([{ id: 'p1', body: v3, version: 3, updatedAt: '' }]);
  const h = mount('app/tools/pact.tsx', f);
  press(h, 'pact.edit');
  h.find((n) => n.props?.label === 'pact.goal').props.onChangeText('mine');
  f.state = { ...f.state, pacts: [{ id: 'p1', body: { ...v3, goal: 'theirs' }, version: 4, updatedAt: '' }] };
  await press(h, 'pact.save');
  await press(h, 'pact.save');
  assert.equal(h.updates.length, 0);
  assert.ok(h.nodes().some((n) => n.props?.title === 'pact.save'), 'sheet still open');
  assert.ok(h.words().includes('common:errors.savedByAnother'));
  h.find((n) => n.props?.label === 'pact.goal').props.onChangeText('mine again');
  await press(h, 'pact.save');
  assert.equal(f.state.pacts[0].version, 5);
  assert.equal(f.state.pacts[0].body.goal, 'mine again');
  for (const l of ['en', 'es']) assert.match(JSON.parse(require('node:fs').readFileSync(`src/locales/${l}/common.json`, 'utf8')).errors.savedByAnother, /\S/);
});

// Round 56: the stale check compared only the version. A sheet opened on this device's own optimistic v2 (its save on
// the way) matched another helper's real v2 once that save was refused, and the next save erased their pact.
test('round 56: a pact with the same version but another body counts as changed', async () => {
  const body = (goal: string) => ({ goal, will: [], wont: [], answers: {}, invitation: '' });
  assert.equal(together.pactSaveOutcome({ id: 'p', body: body('B'), version: 2, updatedAt: 'x' }, { version: 2, body: body('A') }, body('A2')), 'stale');
  assert.equal(together.pactSaveOutcome({ id: 'p', body: body('A'), version: 2, updatedAt: 'x' }, { version: 2, body: body('A') }, body('A2')), 'save');
  // On the screen: Edit while the optimistic v2 is shown, the save is refused, and the reload brings B's v2.
  const f = fam([{ id: 'p1', body: body('A'), version: 2, updatedAt: '' }]);
  const h = mount('app/tools/pact.tsx', f);
  press(h, 'pact.edit');
  h.find((n) => n.props?.label === 'pact.goal').props.onChangeText('A2');
  f.state = { ...f.state, pacts: [{ id: 'p1', body: body('B'), version: 2, updatedAt: '' }] };
  await press(h, 'pact.save');
  assert.equal(h.updates.length, 0);
  assert.equal(f.state.pacts[0].body.goal, 'B', 'B kept');
  assert.ok(h.words().includes('common:errors.savedByAnother'));
});

// Round 57: two saves in a row. A refused save that isn't the newest edit isn't undone by the store, but the screens
// always put the base back, so the next Save took the store's copy for another helper's and dropped the draft; one
// result could also reopen the pact sheet over what was being typed. Now one save at a time, and after a refusal the
// next Save builds on whatever the store shows: the version from before (undone) or the refused one (kept).
const button = (h: ReturnType<typeof mount>, pred: (n: any) => boolean) => h.nodes().find((n) => n.type === 'Button' && pred(n));

test('round 57: the plan Save waits for the save on its way; a second tap sends nothing', async () => {
  const f: any = { state: { members: [], asks: [], treatmentPlans: [plan('Ann', '2026-11-01T10:00:00.000Z')] }, queue: [] };
  const h = mount('app/tools/treatment-plan.tsx', f);
  h.render();
  h.find((n) => n.props?.value === 'Ann').props.onChangeText('Me 1');
  const onPress = h.find((n) => n.props?.title === 'treatment.save').props.onPress;
  const p1 = onPress();
  onPress(); // a second tap before the screen draws again
  const b = button(h, (n) => n.props.icon === 'save');
  assert.equal(b.props.disabled, true);
  assert.equal(b.props.title, 'common:actions.saving');
  assert.equal(f.queue.length, 1);
  f.queue[0].resolve(null); await p1;
  assert.equal(button(h, (n) => n.props.icon === 'save').props.disabled, false);
  assert.ok(h.nodes().some((n) => n.props?.text === 'treatment.saved'));
  for (const l of ['en', 'es']) assert.match(JSON.parse(require('node:fs').readFileSync(`src/locales/${l}/common.json`, 'utf8')).actions.saving, /\S/);
});


// Rounds 57 to 60: saving again after a refused save. The store may keep a refused edit on screen (another edit was on
// top), which the server never had: a save built on it changes no row, or, for a pact with the same text, sends nothing.
// A refusal can also come for a save that did reach the server (its answer lost), and the read-back then shows the
// same copy the refused save put on screen. So a sheet doesn't trust the copy on screen after its refusal until a read
// has been put on screen since (readGen): Save then reads first and sends nothing while no read can show. Once a read
// shows, the copy is the server's: the sheet's own (the one it was taken from, or its refused save that landed after
// all) is built on, anything else is another helper's. Every case below, for both sheets, runs the real pushDiff.
const t0 = '2026-11-01T10:00:00.000Z';
type Sheet = {
  name: string; path: string; save: string; family: () => Fam; start: (h: any) => void; edit: (h: any, v: string) => void;
  draft: (h: any) => string | null; server: (f: any) => string; done: (h: any) => boolean; teammate: (f: any) => void; orig: string;
};
const driverField = (h: any) => h.find((n: any) => n.props?.placeholder === 'treatment.driverPlaceholder');
const goalField = (h: any) => h.find((n: any) => n.props?.label === 'pact.goal');
const SHEETS: Sheet[] = [
  {
    name: 'plan', path: 'app/tools/treatment-plan.tsx', save: 'treatment.save', orig: 'Ann',
    family: () => { const p = plan('Ann', t0); return { state: { members: [], asks: [], treatmentPlans: [p] }, server: { treatment_plans: { tp: { data: structuredClone(p.data), updated_at: t0 } } } }; },
    start: (h) => h.render(),
    edit: (h, v) => driverField(h).props.onChangeText(v),
    draft: (h) => driverField(h).props.value,
    server: (f) => f.server.treatment_plans.tp.data.driver,
    // Done: the Saved pill.
    done: (h) => h.nodes().some((n: any) => n.props?.text === 'treatment.saved'),
    teammate: (f) => { const r = f.server.treatment_plans.tp; f.server.treatment_plans.tp = { data: { ...r.data, driver: 'Teammate' }, updated_at: '2026-11-01T11:00:00.000Z' }; },
  },
  {
    name: 'pact', path: 'app/tools/pact.tsx', save: 'pact.save', orig: 'original',
    family: () => ({ ...fam([{ id: 'p1', body: v3, version: 3, updatedAt: '' }]), server: { family_pacts: { p1: { body: structuredClone(v3), version: 3 } } } }),
    start: (h) => press(h, 'pact.edit'),
    edit: (h, v) => goalField(h).props.onChangeText(v),
    // null: the sheet is closed.
    draft: (h) => goalField(h)?.props.value ?? null,
    server: (f) => f.server.family_pacts.p1.body.goal,
    // Done: the sheet closed.
    done: (h) => !goalField(h),
    teammate: (f) => { const r = f.server.family_pacts.p1; r.body = { ...r.body, goal: 'Teammate' }; r.version++; },
  },
];
// A step: edit text, save with the outcome of the save it sends, go offline or online, a teammate's save on the server,
// or a read put on screen (the store's own reload).
type Step = ['edit', string] | ['save', string?] | ['offline'] | ['online'] | ['teammate'] | ['read'] | ['press', string];
// What a step leaves: requests sent, the server's text, the draft (pact: null when the sheet is closed), the note
// (first: the refusal's reason; another: savedByAnother; none) and whether it shows as saved.
type Want = { sent: number; server: string; draft?: string | null; note: 'net' | 'timeout' | 'another' | 'under' | 'none'; done: boolean };
const noteOf = (h: any) => {
  const w = h.words();
  return w.includes('common:errors.savedByAnother') ? 'another' : w.includes('treatment.changedUnder') ? 'under' : w.includes('friendly:timeout') ? 'timeout' : w.includes('friendly:network request failed') ? 'net' : 'none';
};
async function run(sheet: Sheet, steps: [Step, Want?][], label: string) {
  const f = sheet.family();
  const h = mount(sheet.path, f);
  sheet.start(h);
  for (const [i, [step, want]] of steps.entries()) {
    if (step[0] === 'edit') sheet.edit(h, step[1]);
    else if (step[0] === 'save') { f.script = step[1] ? [step[1]] : []; await press(h, sheet.save); f.script = []; }
    else if (step[0] === 'offline') f.offline = true;
    else if (step[0] === 'online') f.offline = false;
    else if (step[0] === 'teammate') sheet.teammate(f);
    else if (step[0] === 'read') f.read!();
    else if (step[0] === 'press') press(h, step[1]);
    if (!want) continue;
    const at = `${sheet.name} ${label} step ${i + 1}`;
    assert.equal(f.sent ?? 0, want.sent, `${at}: sent`);
    assert.equal(sheet.server(f), want.server, `${at}: server`);
    if ('draft' in want) assert.equal(sheet.draft(h), want.draft, `${at}: draft`);
    assert.equal(noteOf(h), want.note, `${at}: note`);
    assert.equal(sheet.done(h), want.done, `${at}: saved/closed`);
  }
}

for (const sheet of SHEETS) {
  const O = sheet.orig;
  const closedOr = (v: string) => (sheet.name === 'pact' ? null : v);
  test(`saving again (${sheet.name}): 1. refused, kept on screen; no read can show; Save sends nothing and keeps the draft`, async () => {
    await run(sheet, [
      [['edit', 'X']], [['save', 'kept'], { sent: 1, server: O, draft: 'X', note: 'net', done: false }],
      [['offline']], [['save'], { sent: 1, server: O, draft: 'X', note: 'net', done: false }],
      [['save'], { sent: 1, server: O, draft: 'X', note: 'net', done: false }],
    ], '1');
  });
  test(`saving again (${sheet.name}): 2. refused, kept; the read before the retry shows the server's copy; it saves`, async () => {
    await run(sheet, [
      [['edit', 'X']], [['save', 'kept']],
      [['save'], { sent: 2, server: 'X', draft: closedOr('X'), note: 'none', done: true }],
    ], '2');
    // The same with the store's own reload landing first.
    await run(sheet, [
      [['edit', 'X']], [['save', 'kept']], [['read']],
      [['save'], { sent: 2, server: 'X', draft: closedOr('X'), note: 'none', done: true }],
    ], '2b');
  });
  test(`saving again (${sheet.name}): 3. the answer was lost but the save landed; the read-back shows it; Save goes on`, async () => {
    // Unchanged: the plan saves the same text again on its own copy; the pact has nothing new and closes as saved.
    await run(sheet, [
      [['edit', 'X']], [['save', 'lost'], { sent: 1, server: 'X', draft: 'X', note: 'timeout', done: false }],
      [['save'], { sent: sheet.name === 'pact' ? 1 : 2, server: 'X', draft: closedOr('X'), note: 'none', done: true }],
    ], '3');
    // Retyped: saves the new text on top of it.
    await run(sheet, [
      [['edit', 'X']], [['save', 'lost']], [['edit', 'Y']],
      [['save'], { sent: 2, server: 'Y', draft: closedOr('Y'), note: 'none', done: true }],
    ], '3b');
  });
  test(`saving again (${sheet.name}): 4. undone offline, then a retry whose answer is lost and read back, then Save`, async () => {
    await run(sheet, [
      [['edit', 'X']], [['save', 'offline'], { sent: 1, server: O, draft: 'X', note: 'net', done: false }],
      [['save', 'lost'], { sent: 2, server: 'X', draft: 'X', note: 'timeout', done: false }],
      [['save'], { sent: sheet.name === 'pact' ? 2 : 3, server: 'X', draft: closedOr('X'), note: 'none', done: true }],
    ], '4');
  });
  test(`saving again (${sheet.name}): 5. another helper's save lands before the retry: theirs is shown, nothing sent`, async () => {
    if (sheet.name === 'plan') {
      // The plan screen keeps what was typed and asks (December 2): nothing is sent, and neither side is replaced.
      await run(sheet, [
        [['edit', 'X']], [['save', 'kept']], [['teammate']],
        [['save'], { sent: 1, server: 'Teammate', draft: 'X', note: 'under', done: false }],
        [['save'], { sent: 1, server: 'Teammate', draft: 'X', note: 'under', done: false }],
        // See theirs: the draft is theirs now, and an edit of one's own on top of it saves.
        [['press', 'treatment.seeTheirs'], { sent: 1, server: 'Teammate', draft: 'Teammate', note: 'none', done: false }],
        [['edit', 'Teammate, X']], [['save'], { sent: 2, server: 'Teammate, X', draft: 'Teammate, X', note: 'none', done: true }],
      ], '5 see theirs');
      // Keep mine: the next Save replaces theirs with this draft, because the helper chose to.
      await run(sheet, [
        [['edit', 'X']], [['save', 'kept']], [['teammate']],
        [['save'], { sent: 1, server: 'Teammate', draft: 'X', note: 'under', done: false }],
        [['press', 'treatment.keepMine'], { sent: 1, server: 'Teammate', draft: 'X', note: 'none', done: false }],
        [['save'], { sent: 2, server: 'X', draft: 'X', note: 'none', done: true }],
      ], '5 keep mine');
      return;
    }
    await run(sheet, [
      [['edit', 'X']], [['save', 'kept']], [['teammate']],
      [['save'], { sent: 1, server: 'Teammate', draft: 'Teammate', note: 'another', done: false }],
      // Saving theirs unchanged saves nothing; an edit of one's own on top of it saves.
      [['save'], { sent: 1, server: 'Teammate', draft: 'Teammate', note: 'another', done: false }],
      [['edit', 'Teammate, X']], [['save'], { sent: 2, server: 'Teammate, X', draft: closedOr('Teammate, X'), note: 'none', done: true }],
    ], '5');
  });
  test(`saving again (${sheet.name}): 6. a third press after two refusals, with and without retyping`, async () => {
    for (const retype of [false, true]) {
      const last = retype ? 'Y' : 'X';
      // Kept, then a retry that is refused offline (undone, no read shows), then a third press.
      await run(sheet, [
        [['edit', 'X']], [['save', 'kept']],
        [['save', 'offline'], { sent: 2, server: O, draft: 'X', note: 'net', done: false }],
        ...(retype ? [[['edit', 'Y']] as [Step]] : []),
        [['offline']], [['save'], { sent: 2, server: O, draft: last, note: 'net', done: false }],
        [['online']], [['save'], { sent: 3, server: last, draft: closedOr(last), note: 'none', done: true }],
      ], `6 ${retype ? 'retyped' : 'same'}`);
    }
  });
  test(`saving again (${sheet.name}): 7. an unchanged Save`, async () => {
    // With nothing typed: the pact has nothing new to sign and closes; the plan saves the same plan again.
    await run(sheet, [[['save'], { sent: sheet.name === 'pact' ? 0 : 1, server: O, draft: closedOr(O), note: 'none', done: true }]], '7');
  });
  test(`saving again (${sheet.name}): 8. Save while one is on its way sends nothing more`, async () => {
    const f = sheet.family();
    let release!: () => void;
    f.gate = new Promise<void>((r) => { release = r; });
    const h = mount(sheet.path, f);
    sheet.start(h);
    sheet.edit(h, 'X');
    const first = press(h, sheet.save);
    // The pact sheet is closed while its save is on its way; the plan's Save shows Saving… and is disabled.
    if (sheet.name === 'plan') {
      const b = button(h, (n) => n.props.icon === 'save');
      assert.equal(b.props.disabled, true);
      assert.equal(b.props.title, 'common:actions.saving');
      b.props.onPress();
    } else {
      const edit = button(h, (n) => n.props.icon === 'create-outline');
      assert.equal(edit.props.disabled, true);
      edit.props.onPress();
      assert.ok(!goalField(h), 'no sheet while the save is on its way');
    }
    release();
    await first;
    await new Promise((r) => setImmediate(r));
    assert.equal(h.updates.length, 1);
    assert.equal(f.sent, 1);
    assert.equal(sheet.server(f), 'X');
  });
}

test('round 58: Edit and Start wait for a pact save on its way', async () => {
  const f: any = { ...fam([{ id: 'p1', body: v3, version: 3, updatedAt: '' }]), queue: [] };
  const h = mount('app/tools/pact.tsx', f);
  press(h, 'pact.edit');
  h.find((n) => n.props?.label === 'pact.goal').props.onChangeText('mine 1');
  const p1 = press(h, 'pact.save');
  const edit = button(h, (n) => n.props.icon === 'create-outline');
  assert.equal(edit.props.disabled, true);
  edit.props.onPress(); // tapped anyway
  assert.ok(!h.nodes().some((n) => n.props?.label === 'pact.goal'), 'no sheet while the save is on its way');
  f.queue[0].resolve(null); await p1;
  assert.equal(button(h, (n) => n.props.icon === 'create-outline').props.disabled, false);
});

// Round 58 (L4): typing during "Saving…" showed Saved, though the newest typing wasn't in that save.
test('round 58: a plan changed while its save was on its way shows no Saved', async () => {
  const f: any = { state: { members: [], asks: [], treatmentPlans: [plan('Ann', t0)] }, queue: [] };
  const h = mount('app/tools/treatment-plan.tsx', f);
  h.render();
  h.find((n) => n.props?.value === 'Ann').props.onChangeText('Me 1');
  const p1 = press(h, 'treatment.save');
  h.find((n) => n.props?.value === 'Me 1').props.onChangeText('Me 12');
  f.queue[0].resolve(null); await p1;
  assert.ok(!h.nodes().some((n) => n.props?.text === 'treatment.saved'));
  assert.ok(fields(h).includes('Me 12'));
  const p2 = press(h, 'treatment.save');
  f.queue[1].resolve(null); await p2;
  assert.ok(h.nodes().some((n) => n.props?.text === 'treatment.saved'));
});


// December 2 (deep-B 8): the plan screen copied the plan once when it opened. Another helper's save reached this phone
// but not this screen, which went on showing the old plan until Save, and then replaced what was typed with theirs.
test('deep-B 8: with nothing typed, the plan on screen follows another helper\'s save', () => {
  const f: any = { state: { members: [], asks: [], treatmentPlans: [plan('Ann', t0)] } };
  const h = mount('app/tools/treatment-plan.tsx', f);
  h.render();
  f.state = { ...f.state, treatmentPlans: [plan('Bo', '2026-11-01T11:00:00.000Z')] };
  // The draw that sees their save takes it over; the next one shows it. No note, and no card: nothing was lost.
  h.render();
  assert.ok(fields(h).includes('Bo') && !fields(h).includes('Ann'));
  assert.equal(noteOf(h), 'none');
  assert.equal(h.updates.length, 0);
});

test('deep-B 8: with changes typed, their save shows a card at once and the draft stays', () => {
  const f: any = { state: { members: [], asks: [], treatmentPlans: [plan('Ann', t0)] } };
  const h = mount('app/tools/treatment-plan.tsx', f);
  h.render();
  h.find((n) => n.props?.value === 'Ann').props.onChangeText('Me');
  assert.equal(noteOf(h), 'none');
  f.state = { ...f.state, treatmentPlans: [plan('Bo', '2026-11-01T11:00:00.000Z')] };
  // Before any Save: the card is there, and what was typed still is.
  assert.equal(noteOf(h), 'under');
  assert.ok(fields(h).includes('Me') && !fields(h).includes('Bo'));
  assert.equal(h.updates.length, 0);
});
