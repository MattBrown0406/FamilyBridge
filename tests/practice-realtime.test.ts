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
