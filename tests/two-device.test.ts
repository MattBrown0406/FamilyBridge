import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onlineManager } from '@tanstack/react-query';
import { baseFamily, familyHarness7, tick, win, type Harness7 } from './helpers/familyHarness7';

async function settle(h: Harness7) {
  for (let i = 0; i < 5; i++) { await h.idle(); await h.runTimers(); await tick(); }
}

for (const first of [0, 1]) test('two devices offline, reconnect ' + (first ? 'B then A' : 'A then B'), async () => {
  const fam = baseFamily();
  fam.appointments = [{ id: 'visit', memberId: 'm1', kind: 'therapy', title: 'Visit', provider: '', at: '2026-10-10T10:00:00Z', status: 'upcoming' }];
  const families = { fam };
  onlineManager.setOnline(true);
  const phones = [familyHarness7({ families }), familyHarness7({ families })];
  const decisions = ['attended', 'missed'];
  try {
    for (const h of phones) {
      h.io.nextUid = 'u1';
      await h.render().signIn('a@example.test', 'pw');
      await settle(h);
    }
    for (const [i, h] of phones.entries()) {
      h.setOnline(false);
      h.render().update((s: any) => ({ ...s, appointments: [{ ...s.appointments[0], status: decisions[i] }] }));
      h.render().update(win('win' + i));
      await settle(h);
      assert.equal(h.render().waitingToSend, 2);
    }
    const a = phones[first], b = phones[1 - first];
    // TanStack shares one online manager in this process. Disconnect B's listener until B gets its network back.
    b.client.unmount();
    a.setOnline(true);
    await settle(a);
    assert.equal(fam.appointments[0].status, decisions[first]);
    assert.equal(b.render().waitingToSend, 2);
    b.setOnline(false);
    b.client.mount();
    b.setOnline(true);
    await settle(b);
    assert.equal(fam.appointments[0].status, decisions[first]);
    assert.deepEqual(fam.wins.map((w: any) => w.id).sort(), ['win0', 'win1']);
    for (const phone of phones) {
      await phone.render().refresh();
      await settle(phone);
      assert.equal(phone.render().waitingToSend, 0);
      assert.equal(phone.render().state.appointments[0].status, decisions[first]);
      assert.equal(phone.render().state.wins.length, 2);
    }
    const refused = b.client.getMutationCache().getAll().filter((m) => m.state.data);
    assert.equal(refused.length, 1, 'only the conflicting edit needs review');
  } finally { phones.forEach((h) => h.unmount()); onlineManager.setOnline(true); }
});

test('a refused offline edit survives a restart for review, never auto-sends and leaves with the family', async () => {
  onlineManager.setOnline(true);
  const a = familyHarness7();
  a.io.nextUid = 'u1';
  await a.render().signIn('a@example.test', 'pw');
  await settle(a);
  a.setOnline(false);
  a.render().update(win('hold'));
  await a.idle();
  a.io.refuse = (e: any) => e.table === 'wins' ? 'refused' : null;
  a.setOnline(true);
  await settle(a);
  await a.persisted();
  a.unmount();

  const b = familyHarness7({ disk: a.disk, session: { user: { id: 'u1' }, access_token: 't-u1' }, families: a.families });
  try {
    b.render();
    await settle(b);
    const rejected = () => b.client.getMutationCache().getAll().filter((m) => m.state.data);
    assert.equal(rejected().length, 1);
    assert.equal(b.render().waitingToSend, 0);
    assert.deepEqual(b.io.pushes, []);
    b.familyCache.forgetFamilies('u1');
    assert.equal(rejected().length, 0);
  } finally { b.unmount(); }
});
