import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as careMap from '../src/store/careMap';
import { loadModule, tick } from './helpers/module';
import { proStoreHarness } from './helpers/proStore';

// Deep audit (December 2): the Chat tab re-reads its one family every 20 s (ProStore.readOneFamily, loadProFamily), and
// that read left out what the caseload read passes for a family the practice's plan covers. It came back with no
// release answers and replaced the family on screen: "Shared with you: Mom, Dad" turned into "Haven't answered the
// release yet", Insights locked, and the Caseload listed the family under "Release not answered yet".

const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-12-02' }, '@/store/careMap': careMap });
const proSync = loadModule('src/store/proSync.ts', { '@/store/careMap': careMap, '@/store/sync': sync });
const TABLES = sync.SYNCED_TABLES.slice(sync.SYNCED_TABLES.indexOf('lab_kits') + 1) as string[];
const release = { id: 'r1', family_id: 'f', member_id: 'm1', org_id: 'o1', answer: 'signed', signed_name: 'Mom', answered_at: '2026-11-25T00:00:00Z', ended_at: null, form_version: 2, language: 'en' };
const membership = { orgId: 'o1', staffId: 's1', status: 'active' };

/** A server with one family linked to practice o1 (paid or not). Counts every request by table or function. */
function server(plan: 'solo' | 'none') {
  const asked: Record<string, number> = {};
  const answer = (name: string, args?: any) => {
    asked[name] = (asked[name] ?? 0) + 1;
    if (name === 'rpc:load_family_bundle') return { data: Object.fromEntries(TABLES.map((t) => [t, []])), error: null };
    if (name === 'rpc:pro_family') return { data: { id: args.fid, name: 'F' }, error: null };
    if (name === 'rpc:family_plan_status') return { data: {}, error: null };
    if (name === 'rpc:server_now') return { data: null, error: null };
    if (name === 'organizations') return { data: { id: 'o1', name: 'P', kind: 'interventionist', plan, plan_until: plan === 'none' ? null : '2099-01-01T00:00:00Z' }, error: null };
    if (name === 'family_links') return { data: [{ id: 'l', family_id: 'f', org_id: 'o1', status: 'active', scopes: { chat: true }, kind: 'ongoing', created_at: '2026-10-01T00:00:00Z' }], error: null };
    if (name === 'family_members') return { data: [{ id: 'm1', family_id: 'f', name: 'Mom', role: 'parent', relation: '', color: '#000', user_id: 'u1', status: 'active' }], error: null };
    if (name === 'chat_releases') return { data: [release], error: null };
    return { data: [], error: null };
  };
  const read = (name: string, args?: any) => {
    const chain: any = {
      select: () => chain, eq: () => chain, neq: () => chain, in: () => chain, or: () => chain, order: () => chain, limit: () => chain, single: () => chain, range: () => chain,
      then: (a: any, b: any) => tick().then(() => answer(name, args)).then(a, b),
    };
    return chain;
  };
  return { asked, sb: { from: (t: string) => read(t), rpc: (fn: string, args: any) => read(`rpc:${fn}`, args), auth: {} } };
}

test('one family read by itself is the family the caseload read gave (a family the practice pays for)', async () => {
  const whole = server('solo');
  const practice = await proSync.loadPractice(whole.sb, membership, 'u', { assistant: [] }, {});
  const c = practice.cases[0];
  assert.equal(c.link.licensed, true);
  assert.equal(c.family.chatReleases.length, 1, 'the caseload read has the release answers');

  const one = server('solo');
  const family = await proSync.loadProFamily(one.sb, 'f', 'u', { licensed: !!c.link.licensed });
  assert.equal(one.asked.chat_releases, 1, 'asked for the release answers');
  assert.deepEqual(family, c.family, 'the same family either way: nothing on screen is lost to the 20 s read');
});

test('one family read by itself: a family the practice does not pay for is not asked for release answers', async () => {
  const whole = server('none');
  const practice = await proSync.loadPractice(whole.sb, membership, 'u', { assistant: [] }, {});
  assert.equal(!!practice.cases[0].link.licensed, false);
  assert.equal(whole.asked.chat_releases, undefined, 'the caseload read asks for none');

  const one = server('none');
  const family = await proSync.loadProFamily(one.sb, 'f', 'u', { licensed: false });
  assert.equal(one.asked.chat_releases, undefined, 'nor does the one-family read');
  assert.deepEqual(family, practice.cases[0].family);
  // And with nothing said (an older caller): as before.
  const bare = server('none');
  assert.deepEqual(await proSync.loadProFamily(bare.sb, 'f', 'u'), family);
  assert.equal(bare.asked.chat_releases, undefined);
});

test('the store reads an open file with its link\'s licence, and keeps the release answers on screen', async () => {
  const signed = { id: 'r1', memberId: 'm1', orgId: 'o1', answer: 'signed', answeredAt: '2026-11-25T00:00:00.000Z' };
  const state = { version: 1, org: { id: 'o1' }, meId: 's1', staff: [], tasks: [], messages: [], sessions: [], notes: [], access: [], assistant: [],
    cases: [
      { link: { id: 'l-paid', familyId: 'paid', scopes: {}, licensed: true }, family: { tag: 'caseload', chatReleases: [signed] } },
      { link: { id: 'l-free', familyId: 'free', scopes: {} }, family: { tag: 'caseload', chatReleases: [] } },
    ] };
  const h = proStoreHarness();
  h.io.load = async (_sb, _m, _u, _local, opts) => { opts.onFamiliesRead?.(['paid', 'free']); return state; };
  h.render(); await h.flush();

  const asked: [string, unknown][] = [];
  // The server's answer follows what was asked, as the real read's does (see the tests above).
  h.io.loadFamily = async (_sb, fid, _u, opts) => { asked.push([fid, opts]); return { tag: 'poll', chatReleases: opts?.licensed ? [signed] : [] }; };
  h.value.poll('paid'); await h.flush();
  h.value.poll('free'); await h.flush();
  assert.deepEqual(asked, [['paid', { licensed: true }], ['free', { licensed: false }]]);
  const paid = h.value.caseById('paid');
  assert.equal(paid.family.tag, 'poll', 'the 20 s read is shown');
  assert.deepEqual(paid.family.chatReleases, [signed], 'with the release answers still there');
  assert.equal(paid.link.licensed, true);
});
