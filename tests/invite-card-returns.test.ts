import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inviteCardHidden, nextInviteCardMark, readInviteCardMark } from '../src/lib/inviteCardSnooze';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 20);

test('"Not now" puts the invite card away for 3 days, then 14, then for good', () => {
  const first = nextInviteCardMark(null, 'fam1', NOW);
  assert.deepEqual(first, { id: 'fam1', at: NOW, n: 1 });
  assert.equal(inviteCardHidden(first, 'fam1', NOW + 2 * DAY), true);
  assert.equal(inviteCardHidden(first, 'fam1', NOW + 3 * DAY), false, 'back after 3 days');

  const second = nextInviteCardMark(first, 'fam1', NOW + 3 * DAY);
  assert.equal(second.n, 2);
  assert.equal(inviteCardHidden(second, 'fam1', NOW + 16 * DAY), true);
  assert.equal(inviteCardHidden(second, 'fam1', NOW + 17 * DAY), false, 'back after 14 more days');

  const third = nextInviteCardMark(second, 'fam1', NOW + 17 * DAY);
  assert.equal(inviteCardHidden(third, 'fam1', NOW + 400 * DAY), true, 'a third "Not now" is final');
});

test('the mark belongs to one family, and an older install is offered the invitation once more', () => {
  const mark = nextInviteCardMark(null, 'fam1', NOW);
  assert.equal(inviteCardHidden(mark, 'fam2', NOW), false, 'another family on this phone');
  assert.equal(nextInviteCardMark(mark, 'fam2', NOW).n, 1, 'counting starts again for another family');
  assert.equal(inviteCardHidden(null, 'fam1', NOW), false);
  assert.equal(inviteCardHidden(mark, null, NOW), false);

  // Before this change only the family id was stored and the card never returned.
  const old = readInviteCardMark('fam1');
  assert.deepEqual(old, { id: 'fam1', at: 0, n: 1 });
  assert.equal(inviteCardHidden(old, 'fam1', NOW), false, 'shows once more');
  assert.equal(nextInviteCardMark(old, 'fam1', NOW).n, 2, 'and the next "Not now" counts as the second');
});

test('stored marks are read back, and a clock set back never hides the card for longer', () => {
  const mark = nextInviteCardMark(null, 'fam1', NOW);
  assert.deepEqual(readInviteCardMark(JSON.stringify(mark)), mark);
  assert.equal(readInviteCardMark(null), null);
  assert.equal(readInviteCardMark(''), null);
  assert.equal(inviteCardHidden(mark, 'fam1', NOW - 30 * DAY), false);
});

test('"Not now" is kept on the phone for that family, and sign-out clears it', async () => {
  const { loadModule } = await import('./helpers/module');
  const disk = new Map<string, string>();
  const AsyncStorage = {
    getItem: async (k: string) => disk.get(k) ?? null,
    setItem: async (k: string, v: string) => { disk.set(k, v); },
    removeItem: async (k: string) => { disk.delete(k); },
    multiRemove: async (ks: string[]) => { ks.forEach((k) => disk.delete(k)); },
  };
  const pc = loadModule('src/lib/pendingConnect.ts', { '@react-native-async-storage/async-storage': { __esModule: true, default: AsyncStorage } });

  assert.equal(await pc.inviteCardDismissed('fam1'), false, 'shown at first');
  await pc.dismissInviteCard('fam1');
  assert.equal(await pc.inviteCardDismissed('fam1'), true, 'put away right after "Not now"');
  assert.equal(await pc.inviteCardDismissed('fam2'), false, 'another family is still offered it');
  assert.equal(JSON.parse(disk.get('fb.inviteCardDismissed')!).n, 1);

  // An install from before this change stored only the family id: offered once more, then counted as the second.
  disk.set('fb.inviteCardDismissed', 'fam1');
  assert.equal(await pc.inviteCardDismissed('fam1'), false);
  await pc.dismissInviteCard('fam1');
  assert.equal(JSON.parse(disk.get('fb.inviteCardDismissed')!).n, 2);

  await pc.clearPendingCodes();
  assert.equal(await pc.inviteCardDismissed('fam1'), false, 'sign-out clears it');
});
