// ProStore.update resolves with its own save's outcome: 'refused' once the server refused it and it was rolled back,
// 'saved' when it went through. A screen goes by this, since the rollback read clears `error` in the same render that
// brings the old value back (and only sets it again after).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proStoreHarness } from './helpers/proStore';

const practice = (guidance: string) => ({ version: 1, org: { id: 'o1' }, meId: 's1', staff: [], tasks: [], messages: [], sessions: [], notes: [], access: [], assistant: [],
  cases: [{ link: { id: 'l1', familyId: 'f1', guidance }, family: {} }] });
const setGuidance = (g: string) => (s: any) => ({ ...s, cases: s.cases.map((c: any) => ({ ...c, link: { ...c.link, guidance: g } })) });

test('a refused save resolves refused (after its rollback); a saved one resolves saved', async () => {
  const h = proStoreHarness();
  h.io.load = async () => practice('old');
  h.render(); await h.flush();
  assert.equal(h.value.pro.cases[0].link.guidance, 'old');

  h.io.push = async () => ({ errors: ['permission denied'], events: [] });
  const refused = h.value.update(setGuidance('new'));
  await h.flush();
  assert.equal(await refused, 'refused');
  assert.equal(h.value.pro.cases[0].link.guidance, 'old', 'rolled back');

  h.io.push = async () => ({ errors: [], events: [] });
  h.io.load = async () => practice('new');
  const saved = h.value.update(setGuidance('new'));
  await h.flush();
  assert.equal(await saved, 'saved');
});

test('a save whose push throws resolves refused', async () => {
  const h = proStoreHarness();
  h.io.load = async () => practice('old');
  h.render(); await h.flush();
  h.io.push = async () => { throw new Error('offline'); };
  const p = h.value.update(setGuidance('new'));
  await h.flush();
  assert.equal(await p, 'refused');
});
