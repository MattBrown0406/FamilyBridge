// The Pro Hub's live channel hears every practice table in the realtime publication, each filtered to this practice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as careMap from '../src/store/careMap';
import { loadModule } from './helpers/module';

const { subscribePractice } = loadModule('src/store/proSync.ts', { '@/store/careMap': careMap, '@/store/sync': { loadFamily: async () => ({}) } });

test('subscribePractice listens to pro_notes (and the other practice tables) with the org_id filter', () => {
  const ons: any[] = [];
  const ch: any = { on: (_kind: string, filter: any, cb: () => void) => { ons.push({ ...filter, cb }); return ch; }, subscribe: () => ch };
  const onChange = () => {};
  subscribePractice({ channel: () => ch } as any, 'org1', onChange);
  const notes = ons.find((o) => o.table === 'pro_notes');
  assert.ok(notes, JSON.stringify(ons.map((o) => o.table)));
  assert.deepEqual({ event: notes.event, schema: notes.schema, filter: notes.filter }, { event: '*', schema: 'public', filter: 'org_id=eq.org1' });
  assert.equal(typeof notes.cb, 'function');
  for (const t of ['family_links', 'care_tasks', 'care_messages', 'care_sessions', 'org_staff', 'care_history_access']) assert.ok(ons.some((o) => o.table === t && o.filter === 'org_id=eq.org1'), t);
});

test('round 66: a guidance or lead edit sends only the field it changed (set_link_guidance p_fields)', async () => {
  const { pushProDiff } = loadModule('src/store/proSync.ts', { '@/store/careMap': careMap, '@/store/sync': { loadFamily: async () => ({}) } });
  const empty = { version: 1, org: { id: 'o' }, meId: 's1', staff: [], cases: [], tasks: [], messages: [], sessions: [], notes: [], access: [], assistant: [] };
  const caseOf = (link: any) => ({ link: { id: 'l1', familyId: 'f1', orgId: 'o', ...link }, family: { drugTests: [], chat: [] } });
  const sent = async (before: any, after: any) => {
    const calls: any[] = [];
    const sb: any = { rpc: async (fn: string, args: any) => { calls.push({ fn, args }); return { error: null }; }, from: () => { throw new Error('no table write expected'); } };
    await pushProDiff(sb, { ...empty, cases: [caseOf(before)] }, { ...empty, cases: [caseOf(after)] });
    return calls;
  };
  const lead = await sent({ guidance: 'g', leadStaffId: 's1' }, { guidance: 'g', leadStaffId: 's2' });
  assert.deepEqual(lead, [{ fn: 'set_link_guidance', args: { p_link: 'l1', p_guidance: 'g', p_lead: 's2', p_fields: ['lead'] } }]);
  const guidance = await sent({ guidance: 'g', leadStaffId: 's1' }, { guidance: 'h', leadStaffId: 's1' });
  assert.deepEqual(guidance.map((c) => c.args.p_fields), [['guidance']]);
  const both = await sent({ guidance: 'g', leadStaffId: 's1' }, { guidance: 'h' });
  assert.deepEqual(both.map((c) => c.args), [{ p_link: 'l1', p_guidance: 'h', p_lead: null, p_fields: ['guidance', 'lead'] }]);
  assert.deepEqual(await sent({ guidance: 'g', leadStaffId: 's1' }, { guidance: 'g', leadStaffId: 's1' }), [], 'nothing changed: nothing sent');
});
