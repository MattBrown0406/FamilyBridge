// Round 74: set_link_guidance refuses a lead who isn't on the team ('staff not on this team', P0002) and writes
// nothing. The professional's save is a refusal: rolled back on screen, with a message the app knows.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as careMap from '../src/store/careMap';
import { loadModule } from './helpers/module';
import { proStoreHarness } from './helpers/proStore';

const { pushProDiff } = loadModule('src/store/proSync.ts', { '@/store/careMap': careMap, '@/store/sync': { loadFamily: async () => ({}) } });
const errors = loadModule('src/lib/errors.ts', { '@/i18n': { __esModule: true, default: { t: (k: string) => k } } });

const practice = (lead: string | undefined) => ({ version: 1, org: { id: 'o1' }, meId: 's1', staff: [{ id: 's1', status: 'active' }, { id: 's2', status: 'active' }], tasks: [], messages: [], sessions: [], notes: [], access: [], assistant: [],
  cases: [{ link: { id: 'l1', familyId: 'f1', guidance: 'g', leadStaffId: lead }, family: { chat: [], drugTests: [] } }] });
const setLead = (lead: string | undefined) => (s: any) => ({ ...s, cases: s.cases.map((c: any) => ({ ...c, link: { ...c.link, leadStaffId: lead } })) });
const refusing = (calls: any[]) => ({
  rpc: (fn: string, args: any) => { calls.push([fn, args]); return Promise.resolve({ data: null, error: { code: 'P0002', message: 'staff not on this team' } }); },
});

test('round 74: a lead the server refuses as not on the team is a refused save, with a message the app knows', async () => {
  const calls: any[] = [];
  const r = await pushProDiff(refusing(calls), practice('s1'), setLead('gone')(practice('s1')));
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'set_link_guidance');
  assert.deepEqual(calls[0][1].p_fields, ['lead']);
  assert.equal(r.errors.length, 1);
  assert.equal(errors.friendlyError(r.errors[0]), 'common:errors.changedElsewhere');
});

test('round 74: no lead is sent as null, never an empty string', async () => {
  const calls: any[] = [];
  const sb = { rpc: (fn: string, args: any) => { calls.push([fn, args]); return Promise.resolve({ error: null }); } };
  await pushProDiff(sb, practice('s1'), setLead('')(practice('s1')));
  await pushProDiff(sb, practice('s1'), setLead(undefined)(practice('s1')));
  assert.deepEqual(calls.map((c) => c[1].p_lead), [null, null]);
});

test('round 74: the store rolls the refused lead back on screen', async () => {
  const h = proStoreHarness();
  h.io.load = async () => practice('s1');
  h.render(); await h.flush();
  assert.equal(h.value.pro.cases[0].link.leadStaffId, 's1');
  const calls: any[] = [];
  h.io.push = (_sb: any, prev: any, next: any) => pushProDiff(refusing(calls), prev, next);
  const outcome = h.value.update(setLead('s2'));
  await h.flush();
  assert.equal(await outcome, 'refused');
  assert.equal(h.value.pro.cases[0].link.leadStaffId, 's1', 'rolled back to the lead the server has');
  assert.equal(h.value.error, 'not saved: no family_links row was changed');
  assert.equal(h.value.errorKind, 'save');
});
